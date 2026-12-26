package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"slices"

	"github.com/ali96adil/StageCore/internal/domain"
	"github.com/ali96adil/StageCore/internal/projectaccess"
	"github.com/ali96adil/StageCore/internal/store"
	"github.com/ali96adil/StageCore/internal/userauth"
)

type cueReorderRequest struct {
	CueIDs         []string        `json:"cue_ids"`
	ExpectedCueIDs json.RawMessage `json:"expected_cue_ids,omitempty"`
}

func WithOperatorCueReorder(auth *userauth.Service, projectStore *store.Store) Option {
	return withOperatorCueReorder(auth, projectStore, cueReorderHooks{})
}

type cueReorderHooks struct {
	AfterDraft     func()
	BeforeResponse func()
}

func withOperatorCueReorder(auth *userauth.Service, projectStore *store.Store, hooks cueReorderHooks) Option {
	return func(s *Server) {
		if auth == nil || projectStore == nil {
			return
		}
		s.mux.HandleFunc("POST /api/v1/projects/{project_id}/cues/reorder", withPermission(auth, userauth.PermissionProjectEdit, func(w http.ResponseWriter, r *http.Request, session userauth.Session) {
			var body cueReorderRequest
			if !decodeBoundedJSON(w, r, &body) {
				return
			}
			if !recheckProjectMutation(w, r, auth, session, userauth.PermissionProjectEdit, nil, projectaccess.CueEdit) {
				return
			}
			project, err := projectStore.GetProject(r.Context(), r.PathValue("project_id"))
			if err != nil {
				writeProjectStoreError(w, err)
				return
			}
			sourceRevisionID := project.CurrentRevisionID
			sourceCues, err := projectStore.ListCues(r.Context(), sourceRevisionID)
			if err != nil {
				writeJSON(w, http.StatusServiceUnavailable, map[string]any{"error_code": "CUES_UNAVAILABLE"})
				return
			}
			sourceOrder := make([]string, len(sourceCues))
			remaining := make(map[string]bool, len(sourceCues))
			for i, cue := range sourceCues {
				sourceOrder[i] = cue.ID
				remaining[cue.ID] = true
			}
			conflict := func(forked bool) {
				check := recheckProjectMutation
				if forked {
					check = recheckCommittedProjectMutation
				}
				if !check(w, r, auth, session, userauth.PermissionProjectEdit, nil, projectaccess.CueEdit) {
					return
				}
				w.Header().Set("Cache-Control", "no-store")
				writeJSON(w, http.StatusConflict, map[string]any{
					"error_code": "CUE_ORDER_CHANGED", "draft_forked": forked, "retryable": false,
					"effect_may_be_committed": forked,
				})
			}
			if body.ExpectedCueIDs != nil {
				var expected []string
				if err := json.Unmarshal(body.ExpectedCueIDs, &expected); err != nil || expected == nil {
					writeCueMutationError(w, domain.ErrInvalidInput)
					return
				}
				if !slices.Equal(expected, sourceOrder) {
					conflict(false)
					return
				}
			}
			if len(sourceCues) == 0 {
				writeCueMutationError(w, domain.ErrInvalidInput)
				return
			}
			// Reject repeated, foreign and missing IDs before creating a Draft.
			for _, cueID := range body.CueIDs {
				if !remaining[cueID] {
					writeCueMutationError(w, domain.ErrInvalidInput)
					return
				}
				delete(remaining, cueID)
			}
			if len(remaining) != 0 {
				writeCueMutationError(w, domain.ErrInvalidInput)
				return
			}

			writeCtx := store.WithCueDraftHistoryActor(
				projectMutationContext(r, auth, session, userauth.PermissionProjectEdit, nil, projectaccess.CueEdit),
				session.User.ID,
			)
			revision, draftForked, mapping, err := projectStore.EnsureCueReorderDraft(writeCtx, project.ID, session.User.ID, sourceRevisionID)
			if errors.Is(err, domain.ErrConflict) {
				conflict(false)
				return
			}
			if err != nil {
				writeProjectStoreError(w, err)
				return
			}
			if hooks.AfterDraft != nil {
				hooks.AfterDraft()
			}
			orderedIDs := append([]string(nil), body.CueIDs...)
			if draftForked {
				for i, id := range orderedIDs {
					orderedIDs[i] = mapping[id]
					sourceOrder[i] = mapping[sourceOrder[i]]
					if orderedIDs[i] == "" || sourceOrder[i] == "" {
						conflict(true)
						return
					}
				}
			}

			cues, err := projectStore.ReorderDraftCuesIfUnchanged(writeCtx, revision.ID, orderedIDs, sourceOrder)
			if errors.Is(err, domain.ErrConflict) || errors.Is(err, domain.ErrRevisionFrozen) {
				conflict(draftForked)
				return
			}
			if err != nil {
				if writeProjectDraftMutationDenied(w, err, draftForked) {
					return
				}
				writeCueMutationError(w, err)
				return
			}
			items := make([]cueView, 0, len(cues))
			for _, cue := range cues {
				items = append(items, makeCueView(cue))
			}
			if hooks.BeforeResponse != nil {
				hooks.BeforeResponse()
			}
			if !recheckCommittedProjectMutation(w, r, auth, session, userauth.PermissionProjectEdit, nil, projectaccess.CueEdit) {
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"revision": makeRevisionView(revision), "cues": items})
		}))
	}
}
