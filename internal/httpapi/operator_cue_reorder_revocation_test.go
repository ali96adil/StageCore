package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/ali96adil/StageCore/internal/clock"
	"github.com/ali96adil/StageCore/internal/domain"
	"github.com/ali96adil/StageCore/internal/store"
)

func TestCueReorderSuppressesCommittedResultAfterSessionRevocation(t *testing.T) {
	h := newAuthHarness(t)
	ctx := context.Background()
	owner, err := h.auth.Login(ctx, "owner", h.password, "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	stageStore := store.New(h.db.DB, clock.Real{})
	project, revision, err := stageStore.CreateProject(ctx, store.CreateProjectParams{
		Name:      "cue reorder response boundary",
		CreatedBy: owner.Session.User.ID,
	})
	if err != nil {
		t.Fatal(err)
	}
	first, err := stageStore.CreateCueWithActions(ctx, domain.Cue{RevisionID: revision.ID, DisplayLabel: "1", Name: "First", OrderIndex: 1, Enabled: true}, nil)
	if err != nil {
		t.Fatal(err)
	}
	second, err := stageStore.CreateCueWithActions(ctx, domain.Cue{RevisionID: revision.ID, DisplayLabel: "2", Name: "Second", OrderIndex: 2, Enabled: true}, nil)
	if err != nil {
		t.Fatal(err)
	}
	revoked := false
	handler := New(withOperatorCueReorder(h.auth, stageStore, cueReorderHooks{BeforeResponse: func() {
		revoked = true
		if err := h.auth.Logout(ctx, owner.Token); err != nil {
			t.Fatal(err)
		}
	}})).Handler()
	body, err := json.Marshal(cueReorderRequest{CueIDs: []string{second.ID, first.ID}})
	if err != nil {
		t.Fatal(err)
	}
	request := authenticatedMutationRequest(t, http.MethodPost, "/api/v1/projects/"+project.ID+"/cues/reorder", body, owner.Token, owner.CSRFToken)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if !revoked {
		t.Fatal("response boundary hook did not revoke the Owner session")
	}
	if response.Code != http.StatusForbidden || strings.Contains(response.Body.String(), `"cues"`) {
		t.Fatalf("revoked reorder exposed result: status=%d body=%s", response.Code, response.Body.String())
	}
	if !strings.Contains(response.Body.String(), `"effect_may_be_committed":true`) || !strings.Contains(response.Body.String(), `"retryable":false`) {
		t.Fatalf("revoked reorder response lost commit uncertainty: %s", response.Body.String())
	}
	current, err := stageStore.GetProject(ctx, project.ID)
	if err != nil {
		t.Fatal(err)
	}
	cues, err := stageStore.ListCues(ctx, current.CurrentRevisionID)
	if err != nil || len(cues) != 2 || cues[0].ID != second.ID || cues[1].ID != first.ID {
		t.Fatalf("committed reorder was not retained truthfully: cues=%+v err=%v", cues, err)
	}
}

func TestCueReorderReportsCommittedDraftForkAfterSessionRevocation(t *testing.T) {
	h := newAuthHarness(t)
	ctx := context.Background()
	owner, err := h.auth.Login(ctx, "owner", h.password, "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	stageStore := store.New(h.db.DB, clock.Real{})
	project, revision, err := stageStore.CreateProject(ctx, store.CreateProjectParams{
		Name:      "cue reorder fork revocation",
		CreatedBy: owner.Session.User.ID,
	})
	if err != nil {
		t.Fatal(err)
	}
	first, err := stageStore.CreateCueWithActions(ctx, domain.Cue{RevisionID: revision.ID, DisplayLabel: "1", Name: "First", OrderIndex: 1, Enabled: true}, nil)
	if err != nil {
		t.Fatal(err)
	}
	second, err := stageStore.CreateCueWithActions(ctx, domain.Cue{RevisionID: revision.ID, DisplayLabel: "2", Name: "Second", OrderIndex: 2, Enabled: true}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := stageStore.SetRevisionStatus(ctx, revision.ID, domain.RevisionValidated); err != nil {
		t.Fatal(err)
	}
	handler := New(withOperatorCueReorder(h.auth, stageStore, cueReorderHooks{AfterDraft: func() {
		if err := h.auth.Logout(ctx, owner.Token); err != nil {
			t.Fatal(err)
		}
	}})).Handler()
	body, err := json.Marshal(cueReorderRequest{CueIDs: []string{second.ID, first.ID}})
	if err != nil {
		t.Fatal(err)
	}
	request := authenticatedMutationRequest(t, http.MethodPost, "/api/v1/projects/"+project.ID+"/cues/reorder", body, owner.Token, owner.CSRFToken)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusForbidden || strings.Contains(response.Body.String(), `"cues"`) ||
		!strings.Contains(response.Body.String(), `"effect_may_be_committed":true`) ||
		!strings.Contains(response.Body.String(), `"retryable":false`) {
		t.Fatalf("revoked reorder did not truthfully suppress the partial result: status=%d body=%s", response.Code, response.Body.String())
	}
	after, err := stageStore.GetProject(ctx, project.ID)
	if err != nil || after.CurrentRevisionID == revision.ID {
		t.Fatalf("expected validated revision fork to remain committed: %+v, %v", after, err)
	}
	cues, err := stageStore.ListCues(ctx, after.CurrentRevisionID)
	if err != nil || len(cues) != 2 || cues[0].Name != "First" || cues[1].Name != "Second" {
		t.Fatalf("revoked reorder changed the forked cue order: %+v, %v", cues, err)
	}
}

func TestReviewedCueOrderBeforeAndAfterFork(t *testing.T) {
	h := newAuthHarness(t)
	ctx := context.Background()
	owner, err := h.auth.Login(ctx, "owner", h.password, "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	s := store.New(h.db.DB, clock.Real{})
	project, revision, err := s.CreateProject(ctx, store.CreateProjectParams{Name: "Reviewed order", CreatedBy: owner.Session.User.ID})
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for i, name := range []string{"First", "Second", "Third"} {
		cue, err := s.CreateCueWithActions(ctx, domain.Cue{
			RevisionID: revision.ID, DisplayLabel: name, Name: name, OrderIndex: i + 1, Enabled: true,
		}, nil)
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, cue.ID)
	}
	if err := s.SetRevisionStatus(ctx, revision.ID, domain.RevisionValidated); err != nil {
		t.Fatal(err)
	}
	current := func() string {
		t.Helper()
		p, err := s.GetProject(ctx, project.ID)
		if err != nil {
			t.Fatal(err)
		}
		return p.CurrentRevisionID
	}
	list := func(id string) []domain.Cue {
		t.Helper()
		cues, err := s.ListCues(ctx, id)
		if err != nil || len(cues) != 3 {
			t.Fatalf("list %s: %v %v", id, cues, err)
		}
		return cues
	}
	post := func(order, reviewed []string, hook func(), want int) {
		t.Helper()
		body, err := json.Marshal(map[string][]string{"cue_ids": order, "expected_cue_ids": reviewed})
		if err != nil {
			t.Fatal(err)
		}
		handler := New(withOperatorCueReorder(h.auth, s, cueReorderHooks{AfterDraft: hook})).Handler()
		req := authenticatedMutationRequest(t, http.MethodPost, "/api/v1/projects/"+project.ID+"/cues/reorder", body, owner.Token, owner.CSRFToken)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatalf("got %d want %d: %s", rec.Code, want, rec.Body)
		}
		if want == http.StatusConflict && (!strings.Contains(rec.Body.String(), "CUE_ORDER_CHANGED") ||
			strings.Contains(rec.Body.String(), "First") || rec.Header().Get("Cache-Control") != "no-store") {
			t.Fatalf("unexpected conflict: %s", rec.Body)
		}
	}
	reverse := []string{ids[2], ids[1], ids[0]}
	post(reverse, reverse, nil, http.StatusConflict)
	post([]string{ids[0], ids[0], ids[2]}, ids, nil, http.StatusBadRequest)
	if current() != revision.ID {
		t.Fatal("invalid or stale reorder forked the published source")
	}
	post(reverse, ids, func() {
		draft := current()
		if draft == revision.ID {
			t.Fatal("expected a successor Draft")
		}
		cues := list(draft)
		if _, err := s.ReorderDraftCues(ctx, draft, []string{cues[1].ID, cues[0].ID, cues[2].ID}); err != nil {
			t.Fatal(err)
		}
	}, http.StatusConflict)
	cues := list(current())
	if cues[0].Name != "Second" || cues[1].Name != "First" || cues[2].Name != "Third" {
		t.Fatal("post-fork reorder overwrote the competing edit")
	}
	post([]string{cues[2].ID, cues[1].ID, cues[0].ID}, []string{cues[0].ID, cues[1].ID, cues[2].ID}, nil, http.StatusOK)
	if list(current())[0].Name != "Third" || list(revision.ID)[0].ID != ids[0] {
		t.Fatal("reviewed retry failed or changed the validated source")
	}
}
