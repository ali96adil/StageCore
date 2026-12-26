package projectaccess

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"

	"github.com/ali96adil/StageCore/internal/userauth"
)

var ErrCutoverPreviewTooLarge = errors.New("projectaccess: cutover preview requires pagination")

// These limits intentionally avoid a misleading partial impact report. A
// cursor/streamed review is required for larger installations.
const (
	maxPreviewUsers    = 128
	maxPreviewProjects = 128
	maxPreviewPairs    = 4096
)

// CutoverProjectLoss identifies a Project visible under the legacy global
// browser role but unavailable under the prepared Project-scoped grant.
// This is Owner-only security metadata, not a public Project listing.
type CutoverProjectLoss struct {
	ProjectID   string `json:"project_id"`
	ProjectName string `json:"project_name"`
}

// CutoverUserImpact compares CURRENT browser route eligibility with prospective
// Project grant eligibility. It is NOT a simulation of dispatch/publish safety.
type CutoverUserImpact struct {
	UserID                                string               `json:"user_id"`
	Username                              string               `json:"username"`
	Role                                  string               `json:"role"`
	Enabled                               bool                 `json:"enabled"`
	LegacyVisibleProjects                 int                  `json:"legacy_visible_projects"`
	PreparedVisibleProjects               int                  `json:"prepared_visible_projects"`
	WillLoseProjectView                   []CutoverProjectLoss `json:"will_lose_project_view"`
	LegacyGOPermittedProjects             int                  `json:"legacy_go_role_eligible_projects"`
	PreparedGOPermittedProjects           int                  `json:"prepared_go_granted_projects"`
	PreparedStopGrantedProjects           int                  `json:"prepared_stop_granted_projects"`
	PreparedBlackoutEngageGrantedProjects int                  `json:"prepared_blackout_engage_granted_projects"`
	GOWithoutIndependentSafety            []CutoverProjectLoss `json:"go_without_independent_safety"`
	WillLoseGORoleEligibility             []CutoverProjectLoss `json:"will_lose_go_role_eligibility"`
}

type CutoverImpactPreview struct {
	ReadOnly                 bool                `json:"read_only"`
	Enforced                 bool                `json:"enforced"`
	ReadyForCutover          bool                `json:"ready_for_cutover"`
	Gates                    []CutoverGate       `json:"gates"`
	Status                   string              `json:"status"`
	ActiveOperationalSession string              `json:"active_operational_session,omitempty"`
	ProjectCount             int                 `json:"project_count"`
	UserCount                int                 `json:"user_count"`
	Users                    []CutoverUserImpact `json:"users"`
	Blockers                 []string            `json:"blockers"`
	AuthorityCaveat          string              `json:"authority_caveat"`
}

// CutoverGate records the read-only evidence used to derive readiness. Gates
// without machine-verifiable evidence remain blockers; callers cannot mark a
// gate ready through this API.
type CutoverGate struct {
	ID         string `json:"id"`
	Verifiable bool   `json:"verifiable"`
	Ready      bool   `json:"ready"`
	Evidence   string `json:"evidence"`
}

type cutoverSubject struct {
	id, username, role string
	enabled            bool
}
type cutoverProject struct{ id, name string }

// PreviewProjectCutover produces an Owner-only, read-only deterministic report
// from one SQLite read transaction. NO permission, session or device is
// modified. Readiness is derived from the reported gates; gates without
// machine-verifiable evidence remain blocked.
//
// Project grants do NOT entitle a non-Owner to see this impact report.
func (s *Service) PreviewProjectCutover(ctx context.Context, actingOwnerID string) (CutoverImpactPreview, error) {
	if s == nil || s.db == nil || strings.TrimSpace(actingOwnerID) == "" {
		return CutoverImpactPreview{}, ErrDenied
	}
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return CutoverImpactPreview{}, fmt.Errorf("open read-only cutover preview: %w", err)
	}
	defer tx.Rollback()

	var role string
	var enabled int
	err = tx.QueryRowContext(ctx,
		`SELECT role, enabled FROM local_users WHERE user_id=?`, actingOwnerID).Scan(&role, &enabled)
	if errors.Is(err, sql.ErrNoRows) {
		return CutoverImpactPreview{}, ErrDenied
	}
	if err != nil {
		return CutoverImpactPreview{}, fmt.Errorf("read cutover reviewer: %w", err)
	}
	if role != "OWNER" || enabled != 1 {
		return CutoverImpactPreview{}, ErrDenied
	}

	projects := make([]cutoverProject, 0)
	rows, err := tx.QueryContext(ctx, `SELECT project_id, name FROM projects ORDER BY name COLLATE NOCASE, project_id LIMIT ?`, maxPreviewProjects+1)
	if err != nil {
		return CutoverImpactPreview{}, fmt.Errorf("read cutover projects: %w", err)
	}
	for rows.Next() {
		var p cutoverProject
		if err := rows.Scan(&p.id, &p.name); err != nil {
			rows.Close()
			return CutoverImpactPreview{}, err
		}
		projects = append(projects, p)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return CutoverImpactPreview{}, err
	}
	if err := rows.Close(); err != nil {
		return CutoverImpactPreview{}, err
	}
	if len(projects) > maxPreviewProjects {
		return CutoverImpactPreview{}, ErrCutoverPreviewTooLarge
	}

	users := make([]cutoverSubject, 0)
	rows, err = tx.QueryContext(ctx,
		`SELECT user_id, username, role, enabled FROM local_users ORDER BY username COLLATE NOCASE, user_id LIMIT ?`,
		maxPreviewUsers+1)
	if err != nil {
		return CutoverImpactPreview{}, fmt.Errorf("read cutover users: %w", err)
	}
	for rows.Next() {
		var u cutoverSubject
		var on int
		if err := rows.Scan(&u.id, &u.username, &u.role, &on); err != nil {
			rows.Close()
			return CutoverImpactPreview{}, err
		}
		u.enabled = on == 1
		users = append(users, u)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return CutoverImpactPreview{}, err
	}
	if err := rows.Close(); err != nil {
		return CutoverImpactPreview{}, err
	}
	if len(users) > maxPreviewUsers || len(users)*len(projects) > maxPreviewPairs {
		return CutoverImpactPreview{}, ErrCutoverPreviewTooLarge
	}

	// Build grant index within the SAME database read transaction so one
	// report cannot combine old Projects with newer user/grant sets.
	grants := make(map[string]map[string]map[Permission]bool)
	rows, err = tx.QueryContext(ctx,
		`SELECT project_id, user_id, permission FROM project_permission_grants ORDER BY project_id,user_id,permission`)
	if err != nil {
		return CutoverImpactPreview{}, fmt.Errorf("read prepared Project grants: %w", err)
	}
	for rows.Next() {
		var p, u string
		var cap Permission
		if err := rows.Scan(&p, &u, &cap); err != nil {
			rows.Close()
			return CutoverImpactPreview{}, err
		}
		if !permissionSet[cap] {
			rows.Close()
			return CutoverImpactPreview{}, fmt.Errorf("stored Project permission is unknown")
		}
		if grants[u] == nil {
			grants[u] = make(map[string]map[Permission]bool)
		}
		if grants[u][p] == nil {
			grants[u][p] = make(map[Permission]bool)
		}
		grants[u][p][cap] = true
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return CutoverImpactPreview{}, err
	}
	if err := rows.Close(); err != nil {
		return CutoverImpactPreview{}, err
	}

	var activeType string
	err = tx.QueryRowContext(ctx,
		`SELECT session_type FROM sessions WHERE status='ACTIVE'
		 ORDER BY CASE session_type WHEN 'SHOW' THEN 0 WHEN 'REHEARSAL' THEN 1 ELSE 2 END,
		  started_at_us DESC LIMIT 1`).Scan(&activeType)
	if errors.Is(err, sql.ErrNoRows) {
		activeType = ""
	} else if err != nil {
		return CutoverImpactPreview{}, fmt.Errorf("read operational state: %w", err)
	}

	gates := []CutoverGate{
		{ID: "PROJECT_DIRECT_ID_AND_DEVICE_ROUTE_CUTOVER_REQUIRED", Evidence: "Route and asynchronous delivery reconciliation is not represented by a verifiable runtime gate."},
		{ID: "EMERGENCY_STOP_AND_BLACKOUT_AUTHORITY_UNRESOLVED", Evidence: "Software and independent STOP/Blackout authority require separate qualification."},
		{ID: "INDEPENDENT_OFFLINE_STOP_PHYSICAL_QUALIFICATION_REQUIRED", Evidence: "No physical offline STOP qualification evidence is available to the read-only preview."},
		{ID: "CAPSULE_IMPORT_VAULT_DOWNLOAD_AND_EVENT_ISOLATION_REQUIRED", Evidence: "The preview cannot attest whole-router Capsule, Vault, media, and event-boundary qualification."},
		{ID: "OWNER_APPROVAL_BACKUP_ROLLBACK_AND_NON_SHOW_VALIDATION_REQUIRED", Evidence: "Approval and installed-copy recovery evidence are external to project-grant state."},
		{ID: "COMPANION_GO_OPERATOR_PRINCIPAL_REQUIRED", Evidence: "The Companion control-surface request has no human Operator/session principal for a live Project grant check."},
	}
	result := CutoverImpactPreview{
		ReadOnly: true, Enforced: false,
		ProjectCount: len(projects), UserCount: len(users),
		Users:           make([]CutoverUserImpact, 0, len(users)),
		AuthorityCaveat: "Legacy GO counts mean only global runtime.control role eligibility; prepared GO counts mean only project.view + show.go grants. Neither asserts a safe physical GO/STOP authorization.",
	}

	activeSessionReady := activeType == ""
	activeSessionEvidence := "No active operational session was observed in this SQLite read transaction."
	if activeType != "" {
		result.ActiveOperationalSession = activeType
		activeSessionReady = false
		activeSessionEvidence = "An active " + activeType + " session was observed."
	}
	gates = append(gates, CutoverGate{ID: "ACTIVE_OPERATIONAL_SESSION_BLOCKS_CUTOVER", Verifiable: true, Ready: activeSessionReady, Evidence: activeSessionEvidence})
	goSafetyGateIndex := len(gates)
	gates = append(gates, CutoverGate{ID: "GO_WITHOUT_INDEPENDENT_STOP_AND_BLACKOUT_GRANTS", Verifiable: true, Ready: true, Evidence: "No prepared GO grant has yet been evaluated."})
	legacyTicketGate := companionUploadIssuerCutoverGate(ctx, tx)
	gates = append(gates, legacyTicketGate)

	unsafeGOGrants := 0
	for _, u := range users {
		impact := CutoverUserImpact{
			UserID: u.id, Username: u.username, Role: u.role, Enabled: u.enabled,
			WillLoseProjectView:        make([]CutoverProjectLoss, 0),
			WillLoseGORoleEligibility:  make([]CutoverProjectLoss, 0),
			GOWithoutIndependentSafety: make([]CutoverProjectLoss, 0),
		}
		legacyView := u.enabled && userauth.Authorize(u.role, userauth.PermissionProjectRead) == nil
		legacyGO := u.enabled && userauth.Authorize(u.role, userauth.PermissionRuntimeControl) == nil
		for _, p := range projects {
			caps := grants[u.id][p.id]
			isOwner := u.enabled && u.role == userauth.RoleOwner
			roleAllows := u.enabled && (u.role == userauth.RoleOperator || u.role == userauth.RoleTechnician || u.role == userauth.RoleViewer)
			preparedView := isOwner || (roleAllows && caps[ProjectView])
			preparedGO := isOwner || (roleAllows && u.role != userauth.RoleViewer && caps[ProjectView] && caps[ShowGO])
			preparedStop := isOwner || (roleAllows && u.role != userauth.RoleViewer && caps[ProjectView] && caps[ShowStop])
			preparedBlackout := isOwner || (roleAllows && u.role != userauth.RoleViewer && caps[ProjectView] && caps[ShowBlackoutEngage])
			if legacyView {
				impact.LegacyVisibleProjects++
			}
			if preparedView {
				impact.PreparedVisibleProjects++
			}
			if legacyGO {
				impact.LegacyGOPermittedProjects++
			}
			if preparedGO {
				impact.PreparedGOPermittedProjects++
			}
			if preparedStop {
				impact.PreparedStopGrantedProjects++
			}
			if preparedBlackout {
				impact.PreparedBlackoutEngageGrantedProjects++
			}
			if preparedGO && (!preparedStop || !preparedBlackout) {
				impact.GOWithoutIndependentSafety = append(impact.GOWithoutIndependentSafety, CutoverProjectLoss{ProjectID: p.id, ProjectName: p.name})
			}
			if legacyView && !preparedView {
				impact.WillLoseProjectView = append(impact.WillLoseProjectView, CutoverProjectLoss{ProjectID: p.id, ProjectName: p.name})
			}
			if legacyGO && !preparedGO {
				impact.WillLoseGORoleEligibility = append(impact.WillLoseGORoleEligibility, CutoverProjectLoss{ProjectID: p.id, ProjectName: p.name})
			}
		}
		if len(impact.GOWithoutIndependentSafety) > 0 {
			unsafeGOGrants += len(impact.GOWithoutIndependentSafety)
		}
		result.Users = append(result.Users, impact)
	}
	if unsafeGOGrants != 0 {
		gates[goSafetyGateIndex].Ready = false
		gates[goSafetyGateIndex].Evidence = fmt.Sprintf("%d prepared GO project grant(s) lack independent STOP or Blackout grants.", unsafeGOGrants)
	} else {
		gates[goSafetyGateIndex].Evidence = "Every prepared GO project grant observed has independent STOP and Blackout grants."
	}
	result.Gates = gates
	result.ReadyForCutover = len(result.Gates) != 0
	for _, gate := range result.Gates {
		if !gate.Verifiable || !gate.Ready {
			result.ReadyForCutover = false
			result.Blockers = append(result.Blockers, gate.ID)
		}
	}
	if result.ReadyForCutover {
		result.Status = "READY_FOR_CUTOVER"
	} else {
		result.Status = "BLOCKED_SECURITY_CUTOVER_INCOMPLETE"
	}
	// Report ordering is tied to the query's stable username ordering, and
	// the nested Project losses are sorted by Project name/id.
	sort.Strings(result.Blockers)
	uniqueBlockers := result.Blockers[:0]
	for _, blocker := range result.Blockers {
		if len(uniqueBlockers) == 0 || uniqueBlockers[len(uniqueBlockers)-1] != blocker {
			uniqueBlockers = append(uniqueBlockers, blocker)
		}
	}
	result.Blockers = uniqueBlockers
	if err := tx.Commit(); err != nil {
		return CutoverImpactPreview{}, fmt.Errorf("close cutover preview transaction: %w", err)
	}
	return result, nil
}

func companionUploadIssuerCutoverGate(ctx context.Context, tx *sql.Tx) CutoverGate {
	gate := CutoverGate{
		ID:       "COMPANION_UPLOAD_ISSUERLESS_TICKETS_REISSUE_REQUIRED",
		Evidence: "The Companion upload ticket issuer schema could not be verified.",
	}
	rows, err := tx.QueryContext(ctx, `PRAGMA table_info(companion_upload_tickets)`)
	if err != nil {
		gate.Evidence = "Could not inspect Companion upload ticket issuer columns: " + err.Error()
		return gate
	}
	columns := make(map[string]bool)
	for rows.Next() {
		var cid int
		var name, columnType string
		var notNull, primaryKey int
		var defaultValue any
		if err := rows.Scan(&cid, &name, &columnType, &notNull, &defaultValue, &primaryKey); err != nil {
			_ = rows.Close()
			gate.Evidence = "Could not read Companion upload ticket schema: " + err.Error()
			return gate
		}
		columns[name] = true
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		gate.Evidence = "Could not read Companion upload ticket schema: " + err.Error()
		return gate
	}
	if err := rows.Close(); err != nil {
		gate.Evidence = "Could not close Companion upload ticket schema read: " + err.Error()
		return gate
	}
	if !columns["issuer_browser_session_id"] || !columns["issuer_requires_project_grants"] {
		gate.Evidence = "The installed schema does not contain browser issuer and Project grant fields; migration 54 or later is required."
		return gate
	}
	var legacyActive int
	if err := tx.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM companion_upload_tickets
		WHERE status='ACTIVE' AND
			(COALESCE(issuer_browser_session_id, '')='' OR issuer_requires_project_grants<>1)
	`).Scan(&legacyActive); err != nil {
		gate.Evidence = "Could not count active issuerless Companion upload tickets: " + err.Error()
		return gate
	}
	gate.Verifiable = true
	gate.Ready = legacyActive == 0
	if gate.Ready {
		gate.Evidence = "No active Companion upload tickets without a required Project grant issuer were observed."
	} else {
		gate.Evidence = fmt.Sprintf("%d active Companion upload ticket(s) lack a required Project grant issuer and must be reissued.", legacyActive)
	}
	return gate
}
