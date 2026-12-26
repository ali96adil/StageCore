package httpapi

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/ali96adil/StageCore/internal/capability"
	"github.com/ali96adil/StageCore/internal/projectaccess"
	"github.com/ali96adil/StageCore/internal/runtimecontrol"
	"github.com/ali96adil/StageCore/internal/userauth"
)

type projectQualificationKey struct{}
type projectRouteGrantKey struct{}

type projectRouteGrant struct {
	access *projectaccess.Service
	auth   *userauth.Service
	token  string
	user   userauth.Session
	needed []projectaccess.Permission
}

// WithProjectRouteQualification applies the explicitly reviewed browser route
// policy. Production Hub wiring is limited to the atomic ACL assembly; direct
// use remains available to isolated route-qualification tests.
func WithProjectRouteQualification(access *projectaccess.Service) Option {
	return func(s *Server) {
		s.projectRouteQualification = access
		s.projectQualificationSet = true
	}
}

const projectRoute = "/api/v1/projects/{project_id}"
const envRoute = projectRoute + "/revisions/{revision_id}/execution-environments"
const envItem = envRoute + "/{execution_environment_id}"

var projectRoutePermissions = map[string][]projectaccess.Permission{
	"GET " + cameraViewerPermissionsPath:                                           {projectaccess.ProjectView, projectaccess.MediaRead},
	"GET " + projectRoute + "/cue-action-presets":                                  {projectaccess.CueEdit},
	"POST " + projectRoute + "/cue-action-presets":                                 {projectaccess.CueEdit},
	"DELETE " + projectRoute + "/cue-action-presets/{preset_id}":                   {projectaccess.CueEdit},
	"GET " + projectRoute + "/cue-draft-history":                                   {projectaccess.CueEdit},
	"POST " + projectRoute + "/cue-draft-history":                                  {projectaccess.CueEdit},
	"GET " + projectRoute + "/route-draft-history":                                 {projectaccess.ProjectEdit},
	"POST " + projectRoute + "/route-draft-history":                                {projectaccess.ProjectEdit},
	"GET " + projectRoute + "/input-draft-history":                                 {projectaccess.ProjectEdit},
	"POST " + projectRoute + "/input-draft-history":                                {projectaccess.ProjectEdit},
	"GET " + projectRoute + "/output-draft-history":                                {projectaccess.ProjectEdit},
	"POST " + projectRoute + "/output-draft-history":                               {projectaccess.ProjectEdit},
	"GET " + projectRoute + "/cue-editor-recovery":                                 {projectaccess.CueEdit},
	"PUT " + projectRoute + "/cue-editor-recovery":                                 {projectaccess.CueEdit},
	"DELETE " + projectRoute + "/cue-editor-recovery":                              {projectaccess.CueEdit},
	"GET " + projectRoute + "/cues/{cue_id}/editor-checkpoints":                    {projectaccess.CueEdit},
	"POST " + projectRoute + "/cues/{cue_id}/editor-checkpoints":                   {projectaccess.CueEdit},
	"DELETE " + projectRoute + "/cues/{cue_id}/editor-checkpoints/{checkpoint_id}": {projectaccess.CueEdit},
	"GET " + projectRoute + "/cues":                                                {projectaccess.ProjectView},
	"POST " + projectRoute + "/cues":                                               {projectaccess.CueEdit},
	"POST " + projectRoute + "/cues/reorder":                                       {projectaccess.CueEdit},
	"PUT " + projectRoute + "/cues/{cue_id}":                                       {projectaccess.CueEdit},
	"POST " + projectRoute + "/cues/{cue_id}/duplicate":                            {projectaccess.CueEdit},
	"DELETE " + projectRoute + "/cues/{cue_id}":                                    {projectaccess.CueEdit},
	"POST " + projectRoute + "/publish":                                            {projectaccess.SnapshotPublish},
	"POST " + projectRoute + "/configuration/draft":                                {projectaccess.ProjectEdit},
	"DELETE " + projectRoute + "/configuration/draft":                              {projectaccess.ProjectEdit},
	"GET " + envRoute:                                                                {projectaccess.ProjectView},
	"POST " + envRoute:                                                               {projectaccess.ProjectEdit},
	"PUT " + envItem:                                                                 {projectaccess.ProjectEdit},
	"DELETE " + envItem:                                                              {projectaccess.ProjectEdit},
	"PUT " + envItem + "/machine-role":                                               {projectaccess.ProjectEdit, projectaccess.DeviceConfigure},
	"GET " + envItem + "/rebuild-plan":                                               {projectaccess.ProjectView},
	"PUT " + envItem + "/rebuild-plan":                                               {projectaccess.ProjectEdit},
	"DELETE " + envItem + "/rebuild-plan":                                            {projectaccess.ProjectEdit},
	"POST " + envItem + "/rebuild-plan/seed":                                         {projectaccess.ProjectEdit},
	"GET " + envItem + "/snapshots":                                                  {projectaccess.MediaRead},
	"GET " + envItem + "/snapshots/diff":                                             {projectaccess.MediaRead},
	"GET " + envItem + "/snapshots/{snapshot_id}":                                    {projectaccess.MediaRead},
	"GET " + envItem + "/assets/{asset_key}/vault-status":                            {projectaccess.MediaRead},
	"POST " + envItem + "/assets/{asset_key}/capture":                                {projectaccess.ProjectEdit, projectaccess.MediaUpload},
	"POST " + envItem + "/operations":                                                {projectaccess.RehearsalControl, projectaccess.MediaRead},
	"POST " + envItem + "/oscquery/discover":                                         {projectaccess.ProjectEdit, projectaccess.DeviceConfigure},
	"GET " + projectRoute + "/runtime":                                               {projectaccess.ProjectView},
	"POST " + projectRoute + "/runtime/start":                                        {projectaccess.ProjectView},
	"POST " + projectRoute + "/runtime/go":                                           {projectaccess.ProjectView},
	"POST " + projectRoute + "/runtime/jump":                                         {projectaccess.ProjectView},
	"POST " + projectRoute + "/runtime/pause-cue-scheduling":                         {projectaccess.ProjectView},
	"POST " + projectRoute + "/runtime/resume-cue-scheduling":                        {projectaccess.ProjectView},
	"POST " + projectRoute + "/runtime/stop":                                         {projectaccess.ProjectView},
	"POST " + projectRoute + "/runtime/stop-session":                                 {projectaccess.ProjectView},
	"POST " + projectRoute + "/runtime/emergency-blackout":                           {projectaccess.ProjectView},
	"POST " + projectRoute + "/runtime/project-blackout":                             {projectaccess.ProjectView},
	"DELETE " + projectRoute + "/inputs/{input_id}":                                  {projectaccess.ProjectEdit},
	"DELETE " + projectRoute + "/outputs/{output_id}":                                {projectaccess.ProjectEdit},
	"DELETE " + projectRoute + "/routes/{route_id}":                                  {projectaccess.ProjectEdit},
	"DELETE " + projectRoute + "/targets/{alias_id}":                                 {projectaccess.ProjectEdit},
	"GET " + projectRoute + "/configuration":                                         {projectaccess.ProjectView},
	"POST " + projectRoute + "/inputs":                                               {projectaccess.ProjectEdit},
	"POST " + projectRoute + "/outputs":                                              {projectaccess.ProjectEdit},
	"POST " + projectRoute + "/routes":                                               {projectaccess.ProjectEdit},
	"POST " + projectRoute + "/targets":                                              {projectaccess.ProjectEdit},
	"PUT " + projectRoute + "/inputs/{input_id}":                                     {projectaccess.ProjectEdit},
	"PUT " + projectRoute + "/outputs/{output_id}":                                   {projectaccess.ProjectEdit},
	"PUT " + projectRoute + "/routes/{route_id}":                                     {projectaccess.ProjectEdit},
	"PUT " + projectRoute + "/targets/{alias_id}/configuration":                      {projectaccess.ProjectEdit},
	"DELETE " + projectRoute + "/lighting-controller/configuration/{device_id}":      {projectaccess.DeviceConfigure},
	"GET " + projectRoute + "/lighting-controller/configuration":                     {projectaccess.ProjectView},
	"PUT " + projectRoute + "/lighting-controller/configuration/{device_id}":         {projectaccess.DeviceConfigure},
	"DELETE " + projectRoute + "/machine-roles/{machine_role_id}":                    {projectaccess.DeviceConfigure},
	"DELETE " + projectRoute + "/machine-roles/{machine_role_id}/assignment":         {projectaccess.DeviceConfigure},
	"GET " + projectRoute + "/machine-roles":                                         {projectaccess.ProjectView, projectaccess.DeviceConfigure},
	"POST " + projectRoute + "/machine-roles":                                        {projectaccess.DeviceConfigure},
	"POST " + projectRoute + "/machine-roles/{machine_role_id}/assignment":           {projectaccess.DeviceConfigure},
	"POST " + projectRoute + "/machine-roles/{machine_role_id}/restore":              {projectaccess.DeviceConfigure},
	"POST " + projectRoute + "/machine-roles/{machine_role_id}/retire":               {projectaccess.DeviceConfigure},
	"PUT " + projectRoute + "/machine-roles/{machine_role_id}":                       {projectaccess.DeviceConfigure},
	"PUT " + projectRoute + "/machine-roles/{machine_role_id}/runtime-requirement":   {projectaccess.DeviceConfigure},
	"POST " + projectRoute + "/stage-devices/{device_id}/stagelaser-visual-check":    {projectaccess.DeviceConfigure},
	"PUT " + projectRoute + "/live-video-sources/{source_id}":                        {projectaccess.DeviceConfigure},
	"PUT " + projectRoute + "/stage-devices/{device_id}/show-requirement":            {projectaccess.DeviceConfigure},
	"GET " + projectRoute + "/timing-intelligence":                                   {projectaccess.ProjectView},
	"PUT " + projectRoute + "/timing-intelligence/sessions/{session_id}":             {projectaccess.ProjectEdit},
	"DELETE " + projectRoute + "/simulation/faults":                                  {projectaccess.RehearsalControl},
	"GET " + projectRoute:                                                            {projectaccess.ProjectView},
	"GET " + projectRoute + "/assistant/status":                                      {projectaccess.ProjectView},
	"GET " + projectRoute + "/configuration/lock":                                    {projectaccess.ProjectView},
	"GET " + projectRoute + "/dashboard":                                             {projectaccess.ProjectView},
	"GET " + projectRoute + "/files":                                                 {projectaccess.MediaRead},
	"GET " + projectRoute + "/files/availability":                                    {projectaccess.MediaRead},
	"GET " + projectRoute + "/files/{version_id}/download":                           {projectaccess.MediaRead},
	"POST " + projectRoute + "/files":                                                {projectaccess.MediaUpload},
	"GET " + projectRoute + "/lighting-controller":                                   {projectaccess.ProjectView},
	"GET " + projectRoute + "/lighting-controller/cues":                              {projectaccess.ProjectView},
	"GET " + projectRoute + "/lighting-controller/nodes/{device_id}/live-diagnostic": {projectaccess.ProjectView},
	"GET " + projectRoute + "/live-video-sources":                                    {projectaccess.ProjectView},
	"GET " + projectRoute + "/notes":                                                 {projectaccess.ProjectView},
	"GET " + projectRoute + "/preflight":                                             {projectaccess.ProjectView},
	"GET " + projectRoute + "/sessions":                                              {projectaccess.ProjectView},
	"GET " + projectRoute + "/sessions/{session_id}":                                 {projectaccess.ProjectView},
	"GET " + projectRoute + "/show-capsule/preview":                                  {projectaccess.CapsuleExport, projectaccess.MediaRead},
	"GET " + projectRoute + "/show-capsules/exports":                                 {projectaccess.CapsuleExport, projectaccess.MediaRead},
	"GET " + projectRoute + "/simulation":                                            {projectaccess.ProjectView},
	"GET " + projectRoute + "/simulation/inputs":                                     {projectaccess.ProjectView},
	"GET " + projectRoute + "/simulation/report/{session_id}":                        {projectaccess.ProjectView},
	"GET " + projectRoute + "/stage-devices":                                         {projectaccess.ProjectView},
	"GET " + projectRoute + "/stage-devices/{device_id}/stagelaser-visual-check":     {projectaccess.ProjectView},
	"GET " + projectRoute + "/stagelaser-controller":                                 {projectaccess.ProjectView},
	"GET " + projectRoute + "/tablet-controller":                                     {projectaccess.ProjectView},
	"GET " + projectRoute + "/tablet-controller/commands/{command_id}":               {projectaccess.ProjectView},
	"GET " + projectRoute + "/tablet-controller/scenes":                              {projectaccess.ProjectView},
	"GET " + projectRoute + "/template-export":                                       {projectaccess.CapsuleExport, projectaccess.MediaRead},
	"GET " + projectRoute + "/timecode":                                              {projectaccess.ProjectView},
	"GET " + projectRoute + "/validation":                                            {projectaccess.ProjectView},
	"GET " + projectRoute + "/visual-engine":                                         {projectaccess.ProjectView},
	"PATCH " + projectRoute:                                                          {projectaccess.ProjectRename},
	"PATCH " + projectRoute + "/notes/{note_id}":                                     {projectaccess.ProjectEdit},
	"POST " + projectRoute + "/assistant/proposals/apply":                            {projectaccess.ProjectEdit},
	"POST " + projectRoute + "/assistant/proposals/apply-batch":                      {projectaccess.ProjectEdit},
	"POST " + projectRoute + "/assistant/proposals/preview":                          {projectaccess.ProjectEdit},
	"POST " + projectRoute + "/assistant/tasks":                                      {projectaccess.ProjectView},
	"POST " + projectRoute + "/lighting-controller/cue-actions":                      {projectaccess.CueEdit},
	"POST " + projectRoute + "/notes":                                                {projectaccess.ProjectEdit},
	"POST " + projectRoute + "/notes/{note_id}/reopen":                               {projectaccess.ProjectEdit},
	"POST " + projectRoute + "/notes/{note_id}/resolve":                              {projectaccess.ProjectEdit},
	"POST " + projectRoute + "/show-capsules":                                        {projectaccess.CapsuleExport, projectaccess.MediaRead},
	"POST " + projectRoute + "/simulation/checkpoints":                               {projectaccess.RehearsalControl},
	"POST " + projectRoute + "/simulation/confirm-start":                             {projectaccess.RehearsalControl},
	"POST " + projectRoute + "/simulation/faults":                                    {projectaccess.RehearsalControl},
	"POST " + projectRoute + "/simulation/go":                                        {projectaccess.RehearsalControl},
	"POST " + projectRoute + "/simulation/inputs/inject":                             {projectaccess.RehearsalControl},
	"POST " + projectRoute + "/simulation/reset":                                     {projectaccess.RehearsalControl},
	"POST " + projectRoute + "/simulation/restore":                                   {projectaccess.RehearsalControl},
	"POST " + projectRoute + "/simulation/start":                                     {projectaccess.RehearsalControl},
	"POST " + projectRoute + "/simulation/stop":                                      {projectaccess.RehearsalControl},
	"POST " + projectRoute + "/simulation/targets/state":                             {projectaccess.RehearsalControl},
	"POST " + projectRoute + "/stagelaser-controller/cue-actions":                    {projectaccess.CueEdit},
	"POST " + projectRoute + "/tablet-controller/cue-actions":                        {projectaccess.CueEdit},
	"PUT " + projectRoute + "/visual-engine/mode":                                    {projectaccess.ProjectEdit},
}

// Hub-wide and raw device operations require an Owner during qualification.
// A project configuration grant alone cannot send output.
var ownerRouteQualification = map[string]bool{
	ownerProjectCutoverPreviewRoute:                                                          true,
	"POST " + projectRoute + "/stage-device-commands":                                        true,
	"POST " + projectRoute + "/stage-devices/sync-runtime-snapshot":                          true,
	"POST " + projectRoute + "/stage-devices/{device_id}/lighting-activation":                true,
	"POST " + projectRoute + "/stage-devices/{device_id}/migrate-v2-lighting":                true,
	"POST " + projectRoute + "/stage-devices/{device_id}/stagelaser-assignment":              true,
	"POST " + projectRoute + "/stage-devices/{device_id}/stagelaser-resync":                  true,
	"POST /api/v1/stage-devices/{device_id}/assignment/preflight":                            true,
	"POST /api/v1/stage-devices/{device_id}/assignment/software-transfer":                    true,
	"POST /api/v1/stage-devices/{device_id}/commands":                                        true,
	"POST /api/v1/stage-devices/{device_id}/decommission":                                    true,
	"POST /api/v1/stage-devices/{device_id}/firmware-artifacts":                              true,
	"POST /api/v1/stage-devices/{device_id}/firmware-updates":                                true,
	"POST /api/v1/stage-devices/{device_id}/firmware-updates/{update_id}/send":               true,
	"POST /api/v1/stage-devices/{device_id}/setup-ap-password":                               true,
	"GET " + projectRoute + "/access/users/{user_id}":                                        true,
	"GET /api/v1/show-capsules":                                                              true,
	"GET /api/v1/show-capsules/imports/{capsule_id}/plan":                                    true,
	"GET /api/v1/stage-devices/{device_id}/firmware-artifacts":                               true,
	"GET /api/v1/stage-devices/{device_id}/firmware-updates/{update_id}":                     true,
	"POST " + projectRoute + "/duplicate":                                                    true,
	"POST " + projectRoute + "/lighting-controller/nodes/{device_id}/apply-published-config": true,
	"POST " + projectRoute + "/lighting-controller/nodes/{device_id}/identify":               true,
	"POST " + projectRoute + "/tablet-controller/commands":                                   true,
	"POST " + projectRoute + "/tablet-controller/devices/{device_id}/assign":                 true,
	"POST " + projectRoute + "/tablet-controller/live-flash":                                 true,
	"POST " + projectRoute + "/usb-dmx/manual":                                               true,
	"POST /api/v1/projects":                                                                  true,
	"POST /api/v1/show-templates/{template_id}/materialize":                                  true,
	"POST /api/v1/show-templates/import/materialize":                                         true,
	"POST /api/v1/show-capsules/imports/{capsule_id}/materialize":                            true,
	"PUT " + projectRoute + "/access/users/{user_id}":                                        true,
}

func qualificationAccess(r *http.Request, explicit *projectaccess.Service) *projectaccess.Service {
	if explicit != nil {
		return explicit
	}
	access, _ := r.Context().Value(projectQualificationKey{}).(*projectaccess.Service)
	return access
}

func projectURLPattern(pattern string) bool {
	start := strings.IndexByte(pattern, '/')
	if start < 0 {
		return false
	}
	path := pattern[start:]
	const projects = "/api/v1/projects"
	return path == projects || strings.HasPrefix(path, projects+"/")
}

func projectRouteIsQualified(pattern string) bool {
	return len(projectRoutePermissions[pattern]) != 0 || ownerRouteQualification[pattern] || isHubPluginAdminPattern(pattern) ||
		pattern == "GET /api/v1/projects" || pattern == "GET /api/v1/network/cockpit" ||
		(strings.HasPrefix(pattern, "GET /api/v1/stage-devices/") && pattern != "GET /api/v1/stage-devices/runtime") ||
		strings.Contains(pattern, " /api/v1/system/audio/")
}

func projectRouteRequiresACLContext(pattern string) bool {
	// This upload is authenticated by a Companion runtime session and scoped
	// ticket, not a browser session. It still needs the explicit qualification
	// mode context so issuerless legacy tickets fail closed.
	return projectRouteIsQualified(pattern) || pattern == "PUT /api/v1/companion/capture-uploads/{ticket_id}"
}

func qualifyProjectRoute(w http.ResponseWriter, r *http.Request, auth *userauth.Service, session userauth.Session, token string) (*http.Request, bool) {
	access := qualificationAccess(r, nil)
	needed := projectRoutePermissions[r.Pattern]
	if access == nil {
		return r, true
	}
	if ownerRouteQualification[r.Pattern] || isHubPluginAdminPattern(r.Pattern) {
		if !allowScopedOwner(w, session, access) {
			return r, false
		}
		// Preserve the exact authenticated Owner up to any adapter write.
		ctx := capability.WithDispatchCheck(r.Context(), func(ctx context.Context) error {
			current, err := auth.ValidatePassive(ctx, token)
			if err != nil || current.ID != session.ID || current.User.ID != session.User.ID || current.User.Role != userauth.RoleOwner {
				return projectaccess.ErrDenied
			}
			return nil
		})
		return r.WithContext(ctx), true
	}
	if len(needed) == 0 {
		return r, true
	}
	if !allowScopedProject(w, r, session, access, needed...) {
		return r, false
	}
	grant := projectRouteGrant{access, auth, token, session, needed}
	return r.WithContext(context.WithValue(r.Context(), projectRouteGrantKey{}, grant)), true
}

func currentProjectRouteGrant(r *http.Request) (projectRouteGrant, error) {
	grant, _ := r.Context().Value(projectRouteGrantKey{}).(projectRouteGrant)
	if grant.access == nil {
		return grant, nil
	}
	current, err := grant.auth.ValidatePassive(r.Context(), grant.token)
	if err != nil || current.ID != grant.user.ID || current.User.ID != grant.user.User.ID {
		return grant, projectaccess.ErrDenied
	}
	return grant, grant.access.CheckAll(r.Context(), current.User.ID, strings.TrimSpace(r.PathValue("project_id")), grant.needed...)
}

// scopedProjectRoleMayUseMutation lets OPERATOR and TECHNICIAN accounts use
// capabilities explicitly granted for this Project. The normal role ceiling
// stays in force unless this exact request has already passed the Project
// route policy. VIEWER remains read-only regardless of persisted grants.
func scopedProjectRoleMayUseMutation(role string) bool {
	return role == userauth.RoleOperator || role == userauth.RoleTechnician
}

func scopedProjectRoleMayUsePermission(r *http.Request, role string, permission userauth.Permission) bool {
	if !scopedProjectRoleMayUseMutation(role) {
		return false
	}
	grant, err := currentProjectRouteGrant(r)
	if err != nil || grant.access == nil {
		return false
	}
	return scopedProjectPermissionBackedByACL(permission, grant.needed)
}

func scopedProjectPermissionBackedByACL(permission userauth.Permission, scoped []projectaccess.Permission) bool {
	for _, capability := range scoped {
		switch permission {
		case userauth.PermissionProjectEdit, userauth.PermissionNoteWrite:
			if capability == projectaccess.ProjectEdit || capability == projectaccess.ProjectRename ||
				capability == projectaccess.CueEdit || capability == projectaccess.SnapshotPublish ||
				capability == projectaccess.MediaUpload || capability == projectaccess.MediaManage ||
				capability == projectaccess.DeviceConfigure || capability == projectaccess.RehearsalControl ||
				capability == projectaccess.CapsuleExport || capability == projectaccess.LightingManual ||
				capability == projectaccess.AudioControl {
				return true
			}
		case userauth.PermissionSnapshotPublish:
			if capability == projectaccess.SnapshotPublish {
				return true
			}
		case userauth.PermissionRuntimeControl:
			if capability == projectaccess.RehearsalControl {
				return true
			}
		}
	}
	return false
}

func writeProjectQualificationError(w http.ResponseWriter, err error) bool {
	if err == nil {
		return true
	}
	if errors.Is(err, projectaccess.ErrDenied) || errors.Is(err, projectaccess.ErrNotFound) {
		writeJSON(w, http.StatusNotFound, map[string]any{"error_code": "PROJECT_NOT_FOUND"})
	} else {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"error_code": "PROJECT_ACCESS_UNAVAILABLE"})
	}
	return false
}

func qualifyRuntimeIntent(w http.ResponseWriter, r *http.Request, sessionID string, intent projectaccess.RuntimeIntent) bool {
	grant, err := currentProjectRouteGrant(r)
	if err == nil && grant.access != nil {
		err = grant.access.CheckRuntimeIntent(r.Context(), grant.user.User.ID, r.PathValue("project_id"), sessionID, intent)
	}
	return writeProjectQualificationError(w, err)
}

func recheckCommittedRuntimeIntent(w http.ResponseWriter, r *http.Request, sessionID string, intent projectaccess.RuntimeIntent) bool {
	grant, err := currentProjectRouteGrant(r)
	if err == nil && grant.access != nil {
		err = grant.access.CheckRuntimeIntent(r.Context(), grant.user.User.ID, r.PathValue("project_id"), sessionID, intent)
	}
	if err == nil {
		return true
	}
	w.Header().Set("Cache-Control", "no-store")
	status, code := http.StatusNotFound, "PROJECT_NOT_FOUND"
	if !errors.Is(err, projectaccess.ErrDenied) && !errors.Is(err, projectaccess.ErrNotFound) {
		status, code = http.StatusServiceUnavailable, "PROJECT_ACCESS_UNAVAILABLE"
	}
	writeJSON(w, status, map[string]any{
		"error_code":                     code,
		"effect_may_be_committed":        true,
		"effect_may_have_been_committed": true,
		"retryable":                      false,
	})
	return false
}

func browserCueDispatchContext(r *http.Request, auth *userauth.Service, session userauth.Session, sessionID string, intent projectaccess.RuntimeIntent) context.Context {
	grant, _ := r.Context().Value(projectRouteGrantKey{}).(projectRouteGrant)
	projectID := strings.TrimSpace(r.PathValue("project_id"))
	return runtimecontrol.WithDispatchAuthorization(r.Context(), func(ctx context.Context, req capability.Request) error {
		if req.SessionID != sessionID || req.ProjectID != projectID {
			return projectaccess.ErrDenied
		}
		if err := validateLiveProjectBrowser(r.WithContext(ctx), auth, session, userauth.PermissionRuntimeControl); err != nil {
			return err
		}
		if grant.access == nil {
			return nil
		}
		return grant.access.CheckRuntimeIntent(ctx, session.User.ID, projectID, sessionID, intent)
	})
}
