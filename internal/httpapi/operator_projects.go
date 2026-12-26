package httpapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/ali96adil/StageCore/internal/capability"
	"github.com/ali96adil/StageCore/internal/cuegroup"
	"github.com/ali96adil/StageCore/internal/domain"
	"github.com/ali96adil/StageCore/internal/projectaccess"
	"github.com/ali96adil/StageCore/internal/store"
	"github.com/ali96adil/StageCore/internal/userauth"
)

type createProjectRequest struct {
	Name        string `json:"name"`
	Description string `json:"description"`
}

type duplicateProjectRequest struct {
	Name string `json:"name"`
}

type renameProjectRequest struct {
	Name         string          `json:"name"`
	ExpectedName json.RawMessage `json:"expected_name,omitempty"`
}

type projectView struct {
	ID                string                  `json:"project_id"`
	Name              string                  `json:"name"`
	Description       string                  `json:"description"`
	LifecycleState    domain.ProjectLifecycle `json:"lifecycle_state"`
	CurrentRevisionID string                  `json:"current_revision_id"`
	CreatedAt         time.Time               `json:"created_at"`
	UpdatedAt         time.Time               `json:"updated_at"`
}

type revisionView struct {
	ID               string                `json:"revision_id"`
	RevisionNumber   int64                 `json:"revision_number"`
	Status           domain.RevisionStatus `json:"status"`
	ParentRevisionID *string               `json:"parent_revision_id,omitempty"`
	CreatedAt        time.Time             `json:"created_at"`
}

type snapshotView struct {
	ID              string                       `json:"runtime_snapshot_id"`
	RevisionID      string                       `json:"revision_id"`
	SnapshotVersion int64                        `json:"snapshot_version"`
	Status          domain.RuntimeSnapshotStatus `json:"status"`
	CreatedAt       time.Time                    `json:"created_at"`
}

type sessionView struct {
	RehearsalPurpose  domain.RehearsalPurpose `json:"rehearsal_purpose,omitempty"`
	ID                string                  `json:"session_id"`
	RuntimeSnapshotID string                  `json:"runtime_snapshot_id"`
	Type              domain.SessionType      `json:"type"`
	Status            domain.SessionStatus    `json:"status"`
	StartedAt         time.Time               `json:"started_at"`
}

type cueSummaryView struct {
	ID           string `json:"cue_id"`
	DisplayLabel string `json:"display_label"`
	Name         string `json:"name"`
	OrderIndex   int    `json:"order_index"`
	NotesSummary string `json:"notes_summary"`
}

type dashboardView struct {
	Project             projectView        `json:"project"`
	DraftRevision       revisionView       `json:"draft_revision"`
	PublishedSnapshot   *snapshotView      `json:"published_snapshot"`
	PublicationState    string             `json:"publication_state"`
	UnpublishedChanges  bool               `json:"unpublished_changes"`
	Mode                string             `json:"mode"`
	ActiveSession       *sessionView       `json:"active_session"`
	CurrentCue          *cueSummaryView    `json:"current_cue"`
	NextCue             *cueSummaryView    `json:"next_cue"`
	RuntimeErrorCount   int64              `json:"runtime_error_count"`
	RuntimeWarningCount int64              `json:"runtime_warning_count"`
	Readiness           dashboardReadiness `json:"readiness"`
}

type dashboardReadiness struct {
	Status string `json:"status"`
	Note   string `json:"note"`
}

func WithOperatorProjects(auth *userauth.Service, projectStore *store.Store) Option {
	return withOperatorProjects(auth, projectStore, nil)
}

// WithScopedOperatorProjects is available for cutover qualification only.
func WithScopedOperatorProjects(auth *userauth.Service, projectStore *store.Store, access *projectaccess.Service) Option {
	if access == nil {
		return func(*Server) {}
	}
	return withOperatorProjects(auth, projectStore, access)
}

func withOperatorProjects(auth *userauth.Service, projectStore *store.Store, access *projectaccess.Service) Option {
	return withOperatorProjectsHooks(auth, projectStore, access, operatorProjectHooks{})
}

type operatorProjectHooks struct {
	BeforeResponse      func()
	BeforeErrorResponse func(route string)
}

func withOperatorProjectsHooks(auth *userauth.Service, projectStore *store.Store, access *projectaccess.Service, hooks operatorProjectHooks) Option {
	return func(s *Server) {
		if auth == nil || projectStore == nil {
			return
		}
		registerOperatorProjectRoutes(s.mux, auth, projectStore, access, hooks)
	}
}

func recheckProjectMutation(w http.ResponseWriter, r *http.Request, auth *userauth.Service, session userauth.Session, permission userauth.Permission, access *projectaccess.Service, scoped ...projectaccess.Permission) bool {
	access = qualificationAccess(r, access)
	if access != nil {
		w.Header().Set("Cache-Control", "no-store")
	}
	err := projectMutationAuthorityError(r, auth, session, permission, access, scoped...)
	switch {
	case err == nil:
		return true
	case errors.Is(err, userauth.ErrForbidden):
		writeJSON(w, http.StatusForbidden, map[string]any{"error_code": "FORBIDDEN"})
	case errors.Is(err, projectaccess.ErrDenied), errors.Is(err, projectaccess.ErrNotFound):
		writeJSON(w, http.StatusNotFound, map[string]any{"error_code": "PROJECT_NOT_FOUND"})
	default:
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"error_code": "PROJECT_ACCESS_UNAVAILABLE"})
	}
	return false
}

func projectMutationAuthorityError(r *http.Request, auth *userauth.Service, session userauth.Session, permission userauth.Permission, access *projectaccess.Service, scoped ...projectaccess.Permission) error {
	token, _ := browserSessionToken(r)
	current, err := auth.ValidateCSRF(r.Context(), token, r.Header.Get(csrfHeader))
	roleDenied := err == nil && userauth.Authorize(current.User.Role, permission) != nil
	if roleDenied && access != nil && len(scoped) > 0 && scopedProjectRoleMayUseMutation(current.User.Role) {
		roleDenied = !scopedProjectRoleMayUsePermission(r, current.User.Role, permission)
	}
	if err != nil || current.ID != session.ID || current.User.ID != session.User.ID || roleDenied {
		return userauth.ErrForbidden
	}
	if access == nil {
		return nil
	}
	if len(scoped) == 0 {
		if current.User.Role != userauth.RoleOwner {
			return userauth.ErrForbidden
		}
		return nil
	}
	return access.CheckAll(r.Context(), current.User.ID, strings.TrimSpace(r.PathValue("project_id")), scoped...)
}

func recheckCommittedProjectMutation(w http.ResponseWriter, r *http.Request, auth *userauth.Service, session userauth.Session, permission userauth.Permission, access *projectaccess.Service, scoped ...projectaccess.Permission) bool {
	w.Header().Set("Cache-Control", "no-store")
	access = qualificationAccess(r, access)
	err := projectMutationAuthorityError(r, auth, session, permission, access, scoped...)
	if err == nil {
		return true
	}
	writeCommittedProjectMutationDenied(w, err)
	return false
}

func writeCommittedProjectMutationDenied(w http.ResponseWriter, err error) bool {
	status := http.StatusForbidden
	errorCode := "FORBIDDEN"
	if !errors.Is(err, userauth.ErrForbidden) && !errors.Is(err, projectaccess.ErrDenied) && !errors.Is(err, projectaccess.ErrNotFound) {
		status = http.StatusServiceUnavailable
		errorCode = "PROJECT_ACCESS_UNAVAILABLE"
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, status, map[string]any{
		"error_code":                     errorCode,
		"effect_may_be_committed":        true,
		"effect_may_have_been_committed": true,
		"retryable":                      false,
	})
	return true
}

func projectMutationAccessDenied(err error) bool {
	return errors.Is(err, userauth.ErrForbidden) || errors.Is(err, projectaccess.ErrDenied) || errors.Is(err, projectaccess.ErrNotFound)
}

func writeProjectDraftMutationDenied(w http.ResponseWriter, err error, draftForked bool) bool {
	if draftForked && projectMutationAccessDenied(err) {
		return writeCommittedProjectMutationDenied(w, err)
	}
	return writeProjectMutationDenied(w, err)
}

func projectMutationContext(r *http.Request, auth *userauth.Service, session userauth.Session, permission userauth.Permission, access *projectaccess.Service, scoped ...projectaccess.Permission) context.Context {
	return projectMutationContextForPermissions(r, auth, session, []userauth.Permission{permission}, access, scoped...)
}

func projectMutationContextForPermissions(r *http.Request, auth *userauth.Service, session userauth.Session, permissions []userauth.Permission, access *projectaccess.Service, scoped ...projectaccess.Permission) context.Context {
	qualified := qualificationAccess(r, access) != nil
	projectID := r.PathValue("project_id")
	return capability.WithWriteAuthorization(r.Context(), func(ctx context.Context, tx *sql.Tx) error {
		role, err := auth.SessionRoleInTransaction(ctx, tx, session.ID, session.User.ID)
		if errors.Is(err, userauth.ErrSessionInvalid) {
			return userauth.ErrForbidden
		}
		if err != nil {
			return err
		}
		for _, permission := range permissions {
			if userauth.Authorize(role, permission) != nil &&
				!(qualified && len(scoped) > 0 && scopedProjectRoleMayUseMutation(role) &&
					scopedProjectPermissionBackedByACL(permission, scoped)) {
				return userauth.ErrForbidden
			}
		}
		if !qualified {
			return nil
		}
		if len(scoped) != 0 {
			return projectaccess.CheckAllInTransaction(ctx, tx, session.User.ID, projectID, scoped...)
		}
		if role != userauth.RoleOwner {
			return userauth.ErrForbidden
		}
		return nil
	})
}

func writeProjectMutationDenied(w http.ResponseWriter, err error) bool {
	switch {
	case errors.Is(err, userauth.ErrForbidden):
		writeJSON(w, http.StatusForbidden, map[string]any{"error_code": "FORBIDDEN"})
	case errors.Is(err, projectaccess.ErrDenied):
		writeJSON(w, http.StatusNotFound, map[string]any{"error_code": "PROJECT_NOT_FOUND"})
	default:
		return false
	}
	return true
}

func registerOperatorProjectRoutes(mux *http.ServeMux, auth *userauth.Service, projectStore *store.Store, access *projectaccess.Service, hooks operatorProjectHooks) {
	mux.HandleFunc("GET /api/v1/projects", withPermission(auth, userauth.PermissionProjectRead, func(w http.ResponseWriter, r *http.Request, session userauth.Session) {
		projects, err := projectStore.ListProjects(r.Context())
		if err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]any{"error_code": "PROJECTS_UNAVAILABLE"})
			return
		}
		var allowed map[string]bool
		if access := qualificationAccess(r, access); access != nil {
			ids, err := access.AccessibleProjectIDs(r.Context(), session.User.ID)
			if err != nil {
				writeJSON(w, http.StatusServiceUnavailable, map[string]any{"error_code": "PROJECTS_UNAVAILABLE"})
				return
			}
			allowed = make(map[string]bool, len(ids))
			for _, id := range ids {
				allowed[id] = true
			}
			w.Header().Set("Cache-Control", "no-store")
		}
		items := make([]projectView, 0, len(projects))
		for _, project := range projects {
			if allowed == nil || allowed[project.ID] {
				items = append(items, makeProjectView(project))
			}
		}
		if hooks.BeforeResponse != nil {
			hooks.BeforeResponse()
		}
		if !allowLiveProjectRead(w, r, auth, session, userauth.PermissionProjectRead) {
			return
		}
		if qualifiedAccess := qualificationAccess(r, access); qualifiedAccess != nil {
			ids, err := qualifiedAccess.AccessibleProjectIDs(r.Context(), session.User.ID)
			if err != nil {
				writeJSON(w, http.StatusServiceUnavailable, map[string]any{"error_code": "PROJECTS_UNAVAILABLE"})
				return
			}
			allowed = make(map[string]bool, len(ids))
			for _, id := range ids {
				allowed[id] = true
			}
			current := make([]projectView, 0, len(items))
			for _, item := range items {
				if allowed[item.ID] {
					current = append(current, item)
				}
			}
			items = current
		}
		if !allowLiveProjectRead(w, r, auth, session, userauth.PermissionProjectRead) {
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"projects": items})
	}))

	mux.HandleFunc("POST /api/v1/projects", withPermission(auth, userauth.PermissionProjectEdit, func(w http.ResponseWriter, r *http.Request, session userauth.Session) {
		if !allowScopedOwner(w, session, access) {
			return
		}
		var body createProjectRequest
		if !decodeBoundedJSON(w, r, &body) {
			return
		}
		if !recheckProjectMutation(w, r, auth, session, userauth.PermissionProjectEdit, access) {
			return
		}
		project, revision, err := projectStore.CreateProject(projectMutationContext(r, auth, session, userauth.PermissionProjectEdit, access), store.CreateProjectParams{
			Name: strings.TrimSpace(body.Name), Description: body.Description,
			CreatedBy: session.User.ID, ChangeNote: "Created from Operator Web",
		})
		if err != nil {
			if writeProjectMutationDenied(w, err) {
				return
			}
			status := http.StatusBadRequest
			code := "PROJECT_INVALID"
			if !errors.Is(err, domain.ErrInvalidInput) {
				status = http.StatusServiceUnavailable
				code = "PROJECT_CREATE_FAILED"
			}
			writeJSON(w, status, map[string]any{"error_code": code})
			return
		}
		if hooks.BeforeResponse != nil {
			hooks.BeforeResponse()
		}
		if !recheckCommittedProjectMutation(w, r, auth, session, userauth.PermissionProjectEdit, access) {
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{
			"project":        makeProjectView(project),
			"draft_revision": makeRevisionView(revision),
		})
	}))

	mux.HandleFunc("POST /api/v1/projects/{project_id}/duplicate", withPermission(auth, userauth.PermissionProjectEdit,
		func(w http.ResponseWriter, r *http.Request, session userauth.Session) {
			if !allowScopedOwner(w, session, access) {
				return
			}
			var body duplicateProjectRequest
			if !decodeBoundedJSON(w, r, &body) {
				return
			}
			if !recheckProjectMutation(w, r, auth, session, userauth.PermissionProjectEdit, access) {
				return
			}
			project, revision, err := projectStore.DuplicateProjectAuthoring(
				projectMutationContext(r, auth, session, userauth.PermissionProjectEdit, access), strings.TrimSpace(r.PathValue("project_id")), strings.TrimSpace(body.Name), session.User.ID,
			)
			if err != nil {
				if writeProjectMutationDenied(w, err) {
					return
				}
				code, status := "PROJECT_DUPLICATE_FAILED", http.StatusServiceUnavailable
				switch {
				case errors.Is(err, domain.ErrInvalidInput):
					code, status = "PROJECT_DUPLICATE_INVALID", http.StatusBadRequest
				case errors.Is(err, domain.ErrNotFound):
					code, status = "PROJECT_NOT_FOUND", http.StatusNotFound
				case errors.Is(err, domain.ErrConflict), errors.Is(err, domain.ErrRevisionFrozen):
					code, status = "PROJECT_DUPLICATE_CONFLICT", http.StatusConflict
				}
				writeJSON(w, status, map[string]any{"error_code": code})
				return
			}
			if hooks.BeforeResponse != nil {
				hooks.BeforeResponse()
			}
			if !recheckCommittedProjectMutation(w, r, auth, session, userauth.PermissionProjectEdit, access) {
				return
			}
			writeJSON(w, http.StatusCreated, map[string]any{
				"project":        makeProjectView(project),
				"draft_revision": makeRevisionView(revision),
			})
		},
	))

	renamePermission := userauth.PermissionProjectEdit
	if access != nil {
		renamePermission = userauth.PermissionProjectRead
	}
	// Metadata-only rename: never mutates a Revision, Runtime Snapshot,
	// Cue, Vault object or a running Session. Role permission/CSRF is enforced
	// by the existing Operator session middleware.
	mux.HandleFunc("PATCH /api/v1/projects/{project_id}", withPermission(auth, renamePermission,
		func(w http.ResponseWriter, r *http.Request, session userauth.Session) {
			if !allowScopedProject(w, r, session, access, projectaccess.ProjectRename) {
				return
			}
			var body renameProjectRequest
			if !decodeBoundedJSON(w, r, &body) {
				return
			}
			if !recheckProjectMutation(w, r, auth, session, renamePermission, access, projectaccess.ProjectRename) {
				return
			}
			var expected *string
			if body.ExpectedName != nil {
				if err := json.Unmarshal(body.ExpectedName, &expected); err != nil || expected == nil {
					writeJSON(w, http.StatusBadRequest, map[string]any{"error_code": "PROJECT_NAME_BASELINE_INVALID"})
					return
				}
			}
			project, err := projectStore.RenameProjectIfUnchanged(projectMutationContext(r, auth, session, renamePermission, access, projectaccess.ProjectRename), r.PathValue("project_id"), body.Name, expected)
			if err != nil {
				if writeProjectMutationDenied(w, err) {
					return
				}
				code, status := "PROJECT_RENAME_FAILED", http.StatusServiceUnavailable
				switch {
				case errors.Is(err, domain.ErrConflict):
					w.Header().Set("Cache-Control", "no-store")
					code, status = "PROJECT_NAME_CHANGED", http.StatusConflict
				case errors.Is(err, domain.ErrInvalidInput):
					code, status = "PROJECT_NAME_INVALID", http.StatusBadRequest
				case errors.Is(err, domain.ErrNotFound):
					code, status = "PROJECT_NOT_FOUND", http.StatusNotFound
				}
				writeJSON(w, status, map[string]any{"error_code": code})
				return
			}
			if hooks.BeforeResponse != nil {
				hooks.BeforeResponse()
			}
			if !recheckCommittedProjectMutation(w, r, auth, session, renamePermission, access, projectaccess.ProjectRename) {
				return
			}
			w.Header().Set("Cache-Control", "no-store")
			writeJSON(w, http.StatusOK, map[string]any{"project": makeProjectView(project)})
		},
	))

	mux.HandleFunc("GET /api/v1/projects/{project_id}", withPermission(auth, userauth.PermissionProjectRead, func(w http.ResponseWriter, r *http.Request, session userauth.Session) {
		if !allowScopedProject(w, r, session, access, projectaccess.ProjectView) {
			return
		}
		project, revision, ok := loadProjectAndRevision(w, r, projectStore, func() bool {
			if hooks.BeforeErrorResponse != nil {
				hooks.BeforeErrorResponse("project-read")
			}
			return allowLiveProjectRead(w, r, auth, session, userauth.PermissionProjectRead)
		})
		if !ok {
			return
		}
		if hooks.BeforeResponse != nil {
			hooks.BeforeResponse()
		}
		if !allowLiveProjectRead(w, r, auth, session, userauth.PermissionProjectRead) {
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"project":        makeProjectView(project),
			"draft_revision": makeRevisionView(revision),
		})
	}))

	mux.HandleFunc("GET /api/v1/projects/{project_id}/dashboard", withPermission(auth, userauth.PermissionProjectRead, func(w http.ResponseWriter, r *http.Request, session userauth.Session) {
		if !allowScopedProject(w, r, session, access, projectaccess.ProjectView) {
			return
		}
		project, revision, ok := loadProjectAndRevision(w, r, projectStore, func() bool {
			if hooks.BeforeErrorResponse != nil {
				hooks.BeforeErrorResponse("project-dashboard")
			}
			return allowLiveProjectRead(w, r, auth, session, userauth.PermissionProjectRead)
		})
		if !ok {
			return
		}
		dashboard, err := buildDashboard(r, projectStore, project, revision)
		if err != nil {
			if hooks.BeforeErrorResponse != nil {
				hooks.BeforeErrorResponse("project-dashboard")
			}
			if !allowLiveProjectRead(w, r, auth, session, userauth.PermissionProjectRead) {
				return
			}
			writeJSON(w, http.StatusServiceUnavailable, map[string]any{"error_code": "DASHBOARD_UNAVAILABLE"})
			return
		}
		if hooks.BeforeResponse != nil {
			hooks.BeforeResponse()
		}
		if !allowLiveProjectRead(w, r, auth, session, userauth.PermissionProjectRead) {
			return
		}
		writeJSON(w, http.StatusOK, dashboard)
	}))
}

func loadProjectAndRevision(w http.ResponseWriter, r *http.Request, projectStore *store.Store, recheckBeforeError ...func() bool) (domain.Project, domain.ProjectRevision, bool) {
	recheck := func() bool {
		return len(recheckBeforeError) == 0 || recheckBeforeError[0]()
	}
	projectID := strings.TrimSpace(r.PathValue("project_id"))
	project, err := projectStore.GetProject(r.Context(), projectID)
	if errors.Is(err, domain.ErrNotFound) {
		if !recheck() {
			return domain.Project{}, domain.ProjectRevision{}, false
		}
		writeJSON(w, http.StatusNotFound, map[string]any{"error_code": "PROJECT_NOT_FOUND"})
		return domain.Project{}, domain.ProjectRevision{}, false
	}
	if err != nil {
		if !recheck() {
			return domain.Project{}, domain.ProjectRevision{}, false
		}
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"error_code": "PROJECTS_UNAVAILABLE"})
		return domain.Project{}, domain.ProjectRevision{}, false
	}
	revision, err := projectStore.GetRevision(r.Context(), project.CurrentRevisionID)
	if err != nil {
		if !recheck() {
			return domain.Project{}, domain.ProjectRevision{}, false
		}
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"error_code": "REVISION_UNAVAILABLE"})
		return domain.Project{}, domain.ProjectRevision{}, false
	}
	return project, revision, true
}

func buildDashboard(r *http.Request, projectStore *store.Store, project domain.Project, revision domain.ProjectRevision) (dashboardView, error) {
	snapshot, err := projectStore.LatestPublishedRuntimeSnapshotForProject(r.Context(), project.ID)
	if err != nil {
		return dashboardView{}, err
	}
	activeSession, err := projectStore.ActiveSessionForProject(r.Context(), project.ID)
	if err != nil {
		return dashboardView{}, err
	}

	view := dashboardView{
		Project: makeProjectView(project), DraftRevision: makeRevisionView(revision),
		PublicationState: "NOT_PUBLISHED", UnpublishedChanges: true, Mode: "EDIT",
		Readiness: dashboardReadiness{Status: "NOT_EVALUATED", Note: "Full endpoint/media/storage preflight is delivered in M6 S3."},
	}
	if snapshot != nil {
		value := makeSnapshotView(*snapshot)
		view.PublishedSnapshot = &value
		view.PublicationState = "PUBLISHED"
		view.UnpublishedChanges = snapshot.RevisionID != revision.ID
	}
	if activeSession == nil {
		return view, nil
	}

	sessionValue := makeSessionView(*activeSession)
	view.ActiveSession = &sessionValue
	switch activeSession.Type {
	case domain.SessionShow:
		view.Mode = "SHOW"
	case domain.SessionRehearsal:
		view.Mode = "REHEARSAL"
	default:
		view.Mode = "EDIT"
	}
	view.RuntimeErrorCount, err = projectStore.SessionRuntimeErrorCount(r.Context(), activeSession.ID)
	if err != nil {
		return dashboardView{}, err
	}

	activeSnapshot, err := projectStore.GetRuntimeSnapshot(r.Context(), activeSession.RuntimeSnapshotID)
	if err != nil {
		return dashboardView{}, err
	}
	cues, err := projectStore.ListCues(r.Context(), activeSnapshot.RevisionID)
	if err != nil {
		return dashboardView{}, err
	}
	current, next := currentAndNextCue(cues, activeSession.CurrentCueID)
	view.CurrentCue = current
	view.NextCue = next
	return view, nil
}

func currentAndNextCue(cues []domain.Cue, currentID *string) (*cueSummaryView, *cueSummaryView) {
	parents, err := cuegroup.ParentMap(cues)
	if err != nil {
		parents = map[string]string{}
	}
	isTopLevel := func(cue domain.Cue) bool {
		_, linkedChild := parents[cue.ID]
		return cue.Enabled && !linkedChild
	}
	if currentID == nil {
		for _, cue := range cues {
			if isTopLevel(cue) {
				value := makeCueSummary(cue)
				return nil, &value
			}
		}
		return nil, nil
	}
	var current *cueSummaryView
	foundCurrent := false
	for _, cue := range cues {
		if cue.ID == *currentID {
			value := makeCueSummary(cue)
			current = &value
			foundCurrent = true
			continue
		}
		if foundCurrent && isTopLevel(cue) {
			value := makeCueSummary(cue)
			return current, &value
		}
	}
	return current, nil
}

func makeProjectView(project domain.Project) projectView {
	return projectView{
		ID: project.ID, Name: project.Name, Description: project.Description,
		LifecycleState: project.LifecycleState, CurrentRevisionID: project.CurrentRevisionID,
		CreatedAt: project.CreatedAt, UpdatedAt: project.UpdatedAt,
	}
}

func makeRevisionView(revision domain.ProjectRevision) revisionView {
	return revisionView{
		ID: revision.ID, RevisionNumber: revision.RevisionNumber, Status: revision.Status,
		ParentRevisionID: revision.ParentRevisionID, CreatedAt: revision.CreatedAt,
	}
}

func makeSnapshotView(snapshot domain.RuntimeSnapshot) snapshotView {
	return snapshotView{ID: snapshot.ID, RevisionID: snapshot.RevisionID, SnapshotVersion: snapshot.SnapshotVersion, Status: snapshot.Status, CreatedAt: snapshot.CreatedAt}
}

func makeSessionView(session domain.Session) sessionView {
	return sessionView{ID: session.ID, RuntimeSnapshotID: session.RuntimeSnapshotID, Type: session.Type, Status: session.Status, StartedAt: session.StartedAt, RehearsalPurpose: session.RehearsalPurpose}
}

func makeCueSummary(cue domain.Cue) cueSummaryView {
	return cueSummaryView{ID: cue.ID, DisplayLabel: cue.DisplayLabel, Name: cue.Name, OrderIndex: cue.OrderIndex, NotesSummary: cue.NotesSummary}
}
