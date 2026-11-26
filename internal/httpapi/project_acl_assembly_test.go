package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestProjectACLAssemblyFailsClosedWhenIncomplete(t *testing.T) {
	if err := (ProjectACLAssembly{}).Validate(); err == nil {
		t.Fatal("empty Project ACL assembly unexpectedly validated")
	}
	handler := New(WithProjectACLAssembly(ProjectACLAssembly{})).Handler()
	for _, path := range []string{"/health/live", "/api/v1/projects"} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
		if response.Code != http.StatusServiceUnavailable || !strings.Contains(response.Body.String(), "PROJECT_ACCESS_UNAVAILABLE") {
			t.Fatalf("incomplete assembly %s returned %d %s", path, response.Code, response.Body.String())
		}
	}
}
