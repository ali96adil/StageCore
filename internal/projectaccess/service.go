// Package projectaccess implements StageCore's Project-scoped access policy.
// The production Hub defaults to its legacy policy. This service participates
// in the coordinated SC-024 qualification assembly only when explicitly
// selected; migrations and prepared grants alone are not enforcement.
package projectaccess

import (
	"context"
	"database/sql"
 "encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/ali96adil/StageCore/internal/capability"
	"github.com/ali96adil/StageCore/internal/securityaudit"
)

type Permission string

const (
	ProjectView       Permission = "project.view"
	ProjectRename     Permission = "project.rename"
	ProjectEdit       Permission = "project.edit"
	CueEdit           Permission = "cue.edit"
	MediaRead         Permission = "media.read"
	MediaUpload       Permission = "media.upload"
	MediaManage       Permission = "media.manage"
	SnapshotPublish   Permission = "snapshot.publish"
	RehearsalControl  Permission = "rehearsal.control"
	ShowGO            Permission = "show.go"
	ShowStop          Permission = "show.stop"
	ShowBlackoutEngage Permission = "show.blackout.engage"
	ShowEnterExit     Permission = "show.enter_exit"
	DeviceConfigure   Permission = "device.configure"
	LightingManual    Permission = "lighting.manual"
	AudioControl      Permission = "audio.control"
	CapsuleExport     Permission = "capsule.export"
)

var permissionSet = map[Permission]bool{
	ProjectView: true, ProjectRename: true, ProjectEdit: true, CueEdit: true,
	MediaRead: true, MediaUpload: true, MediaManage: true,
	SnapshotPublish: true, RehearsalControl: true, ShowGO: true,
	ShowStop: true, ShowBlackoutEngage: true,
	ShowEnterExit: true, DeviceConfigure: true, LightingManual: true, AudioControl: true,
	CapsuleExport: true,
}

var (
	ErrGrantChanged = errors.New("projectaccess: permissions changed")
	ErrDenied = errors.New("projectaccess: permission denied")
	ErrInvalid = errors.New("projectaccess: invalid grant request")
	ErrNotFound = errors.New("projectaccess: user or project does not exist")
)

type Service struct {
	db *sql.DB
	now func() time.Time
}

func New(db *sql.DB) (*Service, error) {
	if db == nil { return nil, fmt.Errorf("%w: database required", ErrInvalid) }
	return &Service{db: db, now: time.Now}, nil
}

// SetPermissions completely replaces one non-OWNER user's rights to exactly
// one existing Project. An empty list atomically removes their membership and
// all permission grants. Missing ProjectView is invalid for nonempty lists.
// This method is not an HTTP endpoint: a separate authenticated Owner-only,
// audited route must be reviewed before it is exposed to operators.
func (s *Service) SetPermissions(ctx context.Context, actingOwnerID, targetUserID, projectID string, permissions []Permission) error {
	return s.setPermissions(ctx, actingOwnerID, targetUserID, projectID, permissions, nil, nil, nil)
}

// SetPermissionsAudited requires an audit record in the same database
// transaction as the grant mutation. It must be used by the Owner HTTP API,
// unlike the internal fixture helper above; on failure nothing is committed.
func (s *Service) SetPermissionsAudited(ctx context.Context, actingOwnerID, targetUserID, projectID string, permissions []Permission, audit *securityaudit.Service) error {
	return s.SetPermissionsAuditedWithBaseline(ctx, actingOwnerID, targetUserID, projectID, permissions, nil, audit)
}

// SetPermissionsAuditedWithBaseline compares the exact reviewed set in the
// same transaction as replacement or revocation. A nil baseline preserves
// unconditional replacement for existing clients. An empty slice requires NONE.
func (s *Service) SetPermissionsAuditedWithBaseline(ctx context.Context, actingOwnerID, targetUserID, projectID string, permissions, expected []Permission, audit *securityaudit.Service) error {
	if audit == nil { return ErrInvalid }
	var seen map[Permission]bool
	if expected != nil {
		seen = make(map[Permission]bool, len(expected))
		for _, p := range expected {
			if !permissionSet[p] || seen[p] {
				return ErrInvalid
			}
			seen[p] = true
		}
		if len(expected) > 0 && !seen[ProjectView] {
			return ErrInvalid
		}
	}
	// Secret Store redaction queries SQLite. StageCore has one DB connection,
	// therefore prepare audit metadata BEFORE opening the grant transaction.
	grantNames := make([]string, 0, len(permissions))
	for _, permission := range permissions { grantNames = append(grantNames, string(permission)) }
	sort.Strings(grantNames)
	prepared, err := audit.Prepare(ctx, securityaudit.Event{
		EventType: "project.permissions.replace", ActorUserID: actingOwnerID,
		ResourceType: "project", ResourceID: projectID, Result: securityaudit.ResultSuccess,
		Metadata: map[string]any{"target_user_id": targetUserID, "permissions": grantNames},
	})
	if err != nil { return fmt.Errorf("prepare Project access audit: %w", err) }
	return s.setPermissions(ctx, actingOwnerID, targetUserID, projectID, permissions, seen, audit, &prepared)
}

func (s *Service) setPermissions(ctx context.Context, actingOwnerID, targetUserID, projectID string, permissions []Permission, expected map[Permission]bool, audit *securityaudit.Service, prepared *securityaudit.PreparedEvent) error {
	if s == nil { return ErrInvalid }
	actingOwnerID = strings.TrimSpace(actingOwnerID)
	targetUserID = strings.TrimSpace(targetUserID)
	projectID = strings.TrimSpace(projectID)
	if actingOwnerID == "" || targetUserID == "" || projectID == "" {
		return ErrInvalid
	}
	unique := map[Permission]bool{}
	for _, permission := range permissions {
		if !permissionSet[permission] || unique[permission] {
			return fmt.Errorf("%w: unsupported or repeated capability", ErrInvalid)
		}
		unique[permission] = true
	}
	if len(unique)>0 && !unique[ProjectView] {
		return fmt.Errorf("%w: project.view required for a membership", ErrInvalid)
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil { return fmt.Errorf("begin project grants: %w", err) }
	defer tx.Rollback()

	var ownerRole string
	var ownerEnabled int
	err = tx.QueryRowContext(ctx, `SELECT role, enabled FROM local_users WHERE user_id = ?`, actingOwnerID).Scan(&ownerRole, &ownerEnabled)
	if errors.Is(err, sql.ErrNoRows) { return ErrDenied }
	if err != nil { return fmt.Errorf("read granting Owner: %w", err) }
	if ownerRole != "OWNER" || ownerEnabled != 1 { return ErrDenied }

	var targetRole string
	var targetEnabled int
	err = tx.QueryRowContext(ctx, `SELECT role, enabled FROM local_users WHERE user_id = ?`, targetUserID).Scan(&targetRole, &targetEnabled)
	if errors.Is(err, sql.ErrNoRows) { return ErrNotFound }
	if err != nil { return fmt.Errorf("read target user: %w", err) }
	if targetRole == "OWNER" { return fmt.Errorf("%w: Owner always has global access; never use a scoped grant", ErrInvalid) }
	// A disabled account cannot receive additional access, but an Owner must
	// still be able to reduce its stored scope to NONE and remove stale grants.
	if targetEnabled != 1 && len(unique) > 0 { return ErrDenied }
	// VIEWER is a strictly read-only account, even when an Owner specifies
	// broader Project capabilities by mistake. Operators and Technicians may
	// receive extra explicitly scoped rights, but not unknown role strings.
	switch targetRole {
	case "VIEWER":
		for permission := range unique {
			if permission != ProjectView && permission != MediaRead {
				return fmt.Errorf("%w: VIEWER can only view assigned Project and media", ErrDenied)
			}
		}
	case "OPERATOR", "TECHNICIAN":
		// Capability allowlist still applies individually below.
	default:
		return ErrDenied
	}

	var exists int
	err = tx.QueryRowContext(ctx, `SELECT 1 FROM projects WHERE project_id = ?`, projectID).Scan(&exists)
	if errors.Is(err, sql.ErrNoRows) { return ErrNotFound }
	if err != nil { return fmt.Errorf("read target project: %w", err) }

	if expected != nil {
		if err := capability.CheckWriteAuthorization(ctx, tx); err != nil {
			return err
		}
		current, err := readProjectGrants(ctx, tx, projectID, targetUserID)
		if err != nil {
			return err
		}
		// Both sets contain unique, validated capabilities.
		if len(current) != len(expected) {
			return ErrGrantChanged
		}
		for _, permission := range current {
			if !expected[permission] {
				return ErrGrantChanged
			}
		}
	}

	if len(unique) == 0 {
		if _, err := tx.ExecContext(ctx, `DELETE FROM project_memberships WHERE project_id = ? AND user_id = ?`, projectID, targetUserID); err != nil {
			return fmt.Errorf("remove project membership: %w", err)
		}
		if err := writeGrantAudit(ctx, tx, audit, prepared); err != nil { return err }
		if err := capability.CheckWriteAuthorization(ctx, tx); err != nil { return err }
		return tx.Commit()
	}
	nowUS := s.now().UTC().UnixMicro()
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO project_memberships(project_id,user_id,created_by_user_id,created_at_us,updated_at_us)
		VALUES(?,?,?,?,?)
		ON CONFLICT(project_id,user_id) DO UPDATE SET updated_at_us=excluded.updated_at_us
	`,projectID,targetUserID,actingOwnerID,nowUS,nowUS); err != nil {
		return fmt.Errorf("upsert project membership: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM project_permission_grants WHERE project_id = ? AND user_id = ?`,projectID,targetUserID); err != nil {
		return fmt.Errorf("clear old project permissions: %w", err)
	}
	keys := make([]string, 0, len(unique))
	for p := range unique { keys = append(keys,string(p)) }
	sort.Strings(keys)
	for _, permission := range keys {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO project_permission_grants(project_id,user_id,permission,granted_by_user_id,granted_at_us)
			VALUES(?,?,?,?,?)
		`,projectID,targetUserID,permission,actingOwnerID,nowUS); err != nil {
			return fmt.Errorf("grant project permission: %w", err)
		}
	}
	if err := writeGrantAudit(ctx, tx, audit, prepared); err != nil { return err }
	if err := capability.CheckWriteAuthorization(ctx, tx); err != nil { return err }
	if err := tx.Commit(); err != nil { return fmt.Errorf("commit project grants: %w", err) }
	return nil
}

// writeGrantAudit runs BEFORE the grant transaction commits; on failure the
// caller's deferred Rollback undoes the grants as well.
func writeGrantAudit(ctx context.Context, tx *sql.Tx, audit *securityaudit.Service,
	prepared *securityaudit.PreparedEvent) error {
	if audit == nil { return nil } // Internal migration fixture only.
	if prepared == nil { return ErrInvalid }
	_, err := audit.AppendPreparedTx(ctx, tx, *prepared)
	if err != nil { return fmt.Errorf("atomic project permissions audit failed: %w", err) }
	return nil
}

// Check is an explicit live policy evaluation. No cached session claims:
// disabling a user, changing their role, or revoking one grant immediately
// changes the result. Owner override is fetched from current DB state, not
// trusted from a possibly stale browser session. Unknown projects deny.
// Importantly this method alone does not secure existing HTTP endpoints.
func (s *Service) Check(ctx context.Context, userID, projectID string, permission Permission) error {
	return s.CheckAll(ctx, userID, projectID, permission)
}

// CheckAll evaluates compound permissions against one database snapshot.
func (s *Service) CheckAll(ctx context.Context, userID, projectID string, permissions ...Permission) error {
	if s == nil {
		return ErrDenied
	}
	return CheckAllInTransaction(ctx, s.db, userID, projectID, permissions...)
}

// CheckAllInTransaction uses the caller's database snapshot for grant checks.
func CheckAllInTransaction(ctx context.Context, q interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, userID, projectID string, permissions ...Permission) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(projectID) == "" || len(permissions) == 0 {
		return ErrDenied
	}
	for _, permission := range permissions {
		if !permissionSet[permission] {
			return ErrDenied
		}
	}
	encoded, err := json.Marshal(permissions)
	if err != nil {
		return ErrDenied
	}
	var permitted int
	err = q.QueryRowContext(ctx, `
		SELECT CASE WHEN u.role = 'OWNER' THEN 1
			WHEN u.role IN ('OPERATOR','TECHNICIAN','VIEWER')
			 AND EXISTS (SELECT 1 FROM project_permission_grants v
				WHERE v.project_id = p.project_id AND v.user_id = u.user_id AND v.permission = 'project.view')
			 AND NOT EXISTS (
				SELECT 1 FROM json_each(?) required
				WHERE (u.role = 'VIEWER' AND required.value NOT IN ('project.view','media.read'))
				 OR NOT EXISTS (SELECT 1 FROM project_permission_grants g
					WHERE g.project_id = p.project_id AND g.user_id = u.user_id AND g.permission = required.value)
			 ) THEN 1
			ELSE 0 END
		FROM local_users u JOIN projects p ON p.project_id = ?
		WHERE u.user_id = ? AND u.enabled = 1
	`, string(encoded), projectID, userID).Scan(&permitted)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrDenied
	}
	if err != nil {
		return fmt.Errorf("evaluate project access: %w", err)
	}
	if permitted != 1 {
		return ErrDenied
	}
	return nil
}

// AccessibleProjectIDs is the query contract for a future GET /projects
// replacement: Owner sees all; other roles see ONLY explicit project.view
// grants. This helper must not be confused with current unrestricted routes.
func (s *Service) AccessibleProjectIDs(ctx context.Context, userID string) ([]string,error) {
	if s == nil || strings.TrimSpace(userID)=="" { return nil, ErrDenied }
	rows,err:=s.db.QueryContext(ctx,`
		SELECT p.project_id FROM projects p
		JOIN local_users u ON u.user_id=? AND u.enabled=1
		WHERE u.role='OWNER'
			OR (u.role IN ('OPERATOR','TECHNICIAN','VIEWER')
				AND EXISTS (
					SELECT 1 FROM project_permission_grants g
					WHERE g.project_id=p.project_id AND g.user_id=u.user_id
						AND g.permission='project.view'
				))
		ORDER BY p.name COLLATE NOCASE, p.project_id
	`,userID)
	if err!=nil {return nil,fmt.Errorf("list scoped projects: %w",err)}
	defer rows.Close()
	ids:=make([]string,0)
	for rows.Next() {
		var id string
		if err:=rows.Scan(&id);err!=nil{return nil,fmt.Errorf("scan scoped project: %w",err)}
		ids=append(ids,id)
	}
	if err:=rows.Err();err!=nil{return nil,err}
	return ids,nil
}


// PermissionsForUser lists grants for exactly one Project/user. The caller
// must be a currently enabled OWNER; a normal project.view grant is not
// sufficient to inspect who has access. The returned list is not effective
// browser authorization until the project-wide route cutover is complete.
func (s *Service) PermissionsForUser(ctx context.Context, actingOwnerID, targetUserID, projectID string) ([]Permission, error) {
	if s == nil || strings.TrimSpace(actingOwnerID)=="" ||
		strings.TrimSpace(targetUserID)=="" || strings.TrimSpace(projectID)=="" {
		return nil, ErrDenied
	}
	var role string
	var enabled int
	err:=s.db.QueryRowContext(ctx,
		`SELECT role, enabled FROM local_users WHERE user_id=?`,actingOwnerID,
	).Scan(&role,&enabled)
	if errors.Is(err,sql.ErrNoRows){return nil,ErrDenied}
	if err!=nil{return nil,fmt.Errorf("validate access manager: %w",err)}
	if enabled!=1 || role!="OWNER"{return nil,ErrDenied}
	var exists int
	err=s.db.QueryRowContext(ctx,
		`SELECT 1 FROM projects WHERE project_id=?`,projectID).Scan(&exists)
	if errors.Is(err,sql.ErrNoRows){return nil,ErrNotFound}
	if err!=nil{return nil,fmt.Errorf("validate managed Project: %w",err)}
	err=s.db.QueryRowContext(ctx,
		`SELECT 1 FROM local_users WHERE user_id=?`,targetUserID).Scan(&exists)
	if errors.Is(err,sql.ErrNoRows){return nil,ErrNotFound}
	if err!=nil{return nil,fmt.Errorf("validate grant target: %w",err)}
	return readProjectGrants(ctx, s.db, projectID, targetUserID)
}

func readProjectGrants(ctx context.Context, q interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}, projectID, targetUserID string) ([]Permission, error) {
	rows,err:=q.QueryContext(ctx,
		`SELECT permission FROM project_permission_grants
		 WHERE project_id=? AND user_id=? ORDER BY permission`,
		projectID,targetUserID)
	if err!=nil{return nil,fmt.Errorf("read managed Project grants: %w",err)}
	defer rows.Close()
	grants:=make([]Permission,0)
	for rows.Next(){
		var permission Permission
		if err:=rows.Scan(&permission);err!=nil{return nil,err}
		if !permissionSet[permission]{return nil,fmt.Errorf("stored Project capability invalid")}
		grants=append(grants,permission)
	}
	if err:=rows.Err();err!=nil{return nil,err}
	return grants,nil
}
