package httpapi

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"go/ast"
	"go/format"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"
)

// The baseline is intentionally reviewed from the CI discovery output. A
// source-level route registration change MUST fail CI until the Project ACL
// and service/device trust-boundary map is re-reviewed. This gate is an
// inventory integrity guard, NOT Project ACL enforcement or a substitute for
// the HTTP integration tests.
//
// REVIEWED SNAPSHOT: edit this digest only together with an explicit
// endpoint security review and its documentation. No production cutover.
const reviewedHTTPRouteInventorySHA256 = "01c481f5e01d0d86ad430dba2d51e558e0c2a56ead10aaf4707cabc62c9db5c2"

// routeRegistration describes a registration expression, not an assumption
// about whether the handler actually enforces the desired Project scope.
type routeRegistration struct {
	Source               string
	Pattern              string
	BrowserAuthenticated bool
}

func collectHTTPRouteRegistrations(t *testing.T) []routeRegistration {
	t.Helper()
	entries, err := os.ReadDir(".")
	if err != nil {
		t.Fatal(err)
	}
	records := make([]routeRegistration, 0, 200)
	seen := make(map[string]struct{})
	for _, entry := range entries {
		filename := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(filename, ".go") ||
			strings.HasSuffix(filename, "_test.go") {
			continue
		}
		set := token.NewFileSet()
		parsed, err := parser.ParseFile(set, filename, nil, 0)
		if err != nil {
			t.Fatalf("parse %s: %v", filename, err)
		}
		ast.Inspect(parsed, func(node ast.Node) bool {
			call, ok := node.(*ast.CallExpr)
			if !ok || len(call.Args) == 0 {
				return true
			}
			selector, ok := call.Fun.(*ast.SelectorExpr)
			if !ok || (selector.Sel.Name != "Handle" &&
				selector.Sel.Name != "HandleFunc") {
				return true
			}
			pattern := ""
			if literal, ok := call.Args[0].(*ast.BasicLit); ok && literal.Kind == token.STRING {
				value, err := strconv.Unquote(literal.Value)
				if err != nil {
					t.Fatalf("unquote handler pattern %s: %v", filename, err)
				}
				pattern = value
			} else {
				// Dynamic/indirect registration patterns are *not* ignored.
				// Their AST representation is inventoried, but must be
				// separately resolved by the human route/security reviewer.
				var output bytes.Buffer
				if err := format.Node(&output, set, call.Args[0]); err != nil {
					t.Fatalf("format dynamic registration %s: %v", filename, err)
				}
				pattern = "DYNAMIC(" + output.String() + ")"
			}
			record := routeRegistration{Source: filename, Pattern: pattern}
			if len(call.Args) > 1 {
				if wrapper, ok := call.Args[1].(*ast.CallExpr); ok {
					if name, ok := wrapper.Fun.(*ast.Ident); ok {
						record.BrowserAuthenticated = name.Name == "withPermission" || name.Name == "withAuthenticatedSession" ||
							// The local StageAudio GET wrapper is exercised through the real router.
							(filename == "operator_stageaudio.go" && name.Name == "get" && strings.HasPrefix(pattern, "GET /api/v1/system/audio/"))
					} else if selector, ok := wrapper.Fun.(*ast.SelectorExpr); ok && filename == "security_operations.go" && selector.Sel.Name == "route" {
						record.BrowserAuthenticated = true
					}
				}
			}
			key := filename + "|" + pattern
			// Distinct occurrences of the same pattern in one source also
			// matter. Duplicates can indicate conditional registration.
			if _, exists := seen[key]; !exists {
				records = append(records, record)
				seen[key] = struct{}{}
			} else {
				// Record duplicate registrations with deterministic sequence
				// information instead of allowing a silent coverage bypass.
				number := 2
				for {
					dup := fmt.Sprintf("%s#%d", pattern, number)
					if _, exists := seen[filename+"|"+dup]; !exists {
						record.Pattern = dup
						records = append(records, record)
						seen[filename+"|"+dup] = struct{}{}
						break
					}
					number++
				}
			}
			return true
		})
	}
	sort.Slice(records, func(i, j int) bool {
		if records[i].Source != records[j].Source {
			return records[i].Source < records[j].Source
		}
		return records[i].Pattern < records[j].Pattern
	})
	return records
}

func TestSC024RegisteredHTTPRoutesMustRemainReviewed(t *testing.T) {
	records := collectHTTPRouteRegistrations(t)
	if len(records) < 100 {
		t.Fatalf("HTTP route audit failed closed: only %d registrations found", len(records))
	}
	lines := make([]string, 0, len(records))
	dynamicCount := 0
	for _, record := range records {
		if strings.HasPrefix(record.Pattern, "DYNAMIC(") {
			dynamicCount++
		}
		lines = append(lines, record.Source+"|"+record.Pattern)
	}
	digest := sha256.Sum256([]byte(strings.Join(lines, "\n") + "\n"))
	actual := hex.EncodeToString(digest[:])
	if actual != reviewedHTTPRouteInventorySHA256 {
		t.Logf("ROUTE_REVIEW_DIGEST=%s COUNT=%d DYNAMIC=%d", actual, len(lines), dynamicCount)
		for _, line := range lines {
			t.Logf("ROUTE_REVIEW_REGISTRATION=%s", line)
		}
		t.Fatalf("SC-024 route inventory changed or is not reviewed: update security inventory, source-route classifications, endpoint bypass tests, and the reviewed SHA together")
	}
}

// A feature-specific scoped endpoint with green tests must not be mistaken
// for a complete ACL rollout. This source gate intentionally checks the
// production assembler, rather than only a test-local httpapi.New(...).
func TestSC024NoPartialProjectACLFeatureActivationInProduction(t *testing.T) {
	guardedOptions := []string{
		"WithOperatorProjectAccess",
		"WithScopedOperatorProjects",
		"WithProjectRouteQualification",
		"WithScopedOperatorShowCapsules",
		"WithScopedProjectMediaDownload",
		"WithScopedOperatorStageDeviceReads",
		"WithOwnerPluginAdministration",
		"WithScopedProjectFilesRead",
		"WithScopedProjectMediaUpload",
		"WithScopedLocalCapsuleExports",
		"WithOwnerCapsuleImportReview",
		"WithOwnerProjectCutoverPreview",
		"WithScopedOutputWatchRead",
		"WithScopedCompanionRoleWatch",
	}
	for _, pattern := range []string{
		filepath.Join("..", "..", "cmd", "stagecore-hub", "*.go"),
		filepath.Join("..", "app", "*.go"),
	} {
		paths, err := filepath.Glob(pattern)
		if err != nil {
			t.Fatal(err)
		}
		if len(paths) == 0 {
			t.Fatalf("missing production source glob %s", pattern)
		}
		for _, filename := range paths {
			if strings.HasSuffix(filename, "_test.go") {
				continue
			}
			source, err := os.ReadFile(filename)
			if err != nil {
				t.Fatal(err)
			}
			options, err := partialProjectACLReferences(string(source), guardedOptions)
			if err != nil {
				t.Fatalf("parse production source %s: %v", filename, err)
			}
			if len(options) > 0 {
				t.Fatalf("partial scoped Project ACL option %q wired in production %s before complete cutover", options[0], filename)
			}
		}
	}
}

func TestSC024ProductionAssemblerUsesSingleQualificationOnlyEntryPoint(t *testing.T) {
	mainPath := filepath.Join("..", "..", "cmd", "stagecore-hub", "main.go")
	source, err := os.ReadFile(mainPath)
	if err != nil {
		t.Fatal(err)
	}
	file, err := parser.ParseFile(token.NewFileSet(), mainPath, source, 0)
	if err != nil {
		t.Fatal(err)
	}
	var assemblyCalls []token.Pos
	var qualificationBodies []*ast.BlockStmt
	ast.Inspect(file, func(node ast.Node) bool {
		switch value := node.(type) {
		case *ast.CallExpr:
			if selector, ok := value.Fun.(*ast.SelectorExpr); ok && selector.Sel.Name == "WithProjectACLAssembly" {
				assemblyCalls = append(assemblyCalls, value.Pos())
			}
		case *ast.IfStmt:
			condition, ok := value.Cond.(*ast.BinaryExpr)
			if !ok || condition.Op != token.EQL {
				return true
			}
			left, leftOK := condition.X.(*ast.Ident)
			right, rightOK := condition.Y.(*ast.Ident)
			if leftOK && rightOK && left.Name == "aclMode" && right.Name == "projectACLModeQualification" {
				qualificationBodies = append(qualificationBodies, value.Body)
			}
		}
		return true
	})
	if len(assemblyCalls) != 1 || len(qualificationBodies) != 1 {
		t.Fatalf("production ACL assembly calls=%d qualification gates=%d, want one each", len(assemblyCalls), len(qualificationBodies))
	}
	call := assemblyCalls[0]
	for _, body := range qualificationBodies {
		if body.Pos() <= call && call <= body.End() {
			return
		}
	}
	t.Fatal("atomic Project ACL assembly must remain inside the explicit qualification-mode gate")
}

func partialProjectACLReferences(source string, guardedOptions []string) ([]string, error) {
	file, err := parser.ParseFile(token.NewFileSet(), "production.go", source, 0)
	if err != nil {
		return nil, err
	}
	guarded := make(map[string]struct{}, len(guardedOptions))
	for _, option := range guardedOptions {
		guarded[option] = struct{}{}
	}
	seen := make(map[string]struct{})
	var references []string
	ast.Inspect(file, func(node ast.Node) bool {
		var name string
		switch expression := node.(type) {
		case *ast.CallExpr:
			switch function := expression.Fun.(type) {
			case *ast.SelectorExpr:
				name = function.Sel.Name
			case *ast.Ident:
				name = function.Name
			}
		case *ast.SelectorExpr:
			name = expression.Sel.Name
		}
		if _, blocked := guarded[name]; blocked {
			if _, added := seen[name]; !added {
				seen[name] = struct{}{}
				references = append(references, name)
			}
		}
		return true
	})
	sort.Strings(references)
	return references, nil
}

func TestSC024ProductionGuardRecognizesAliasedHTTPAPIImport(t *testing.T) {
	const source = `package main
import acl "github.com/ali96adil/StageCore/internal/httpapi"
func assemble() { _ = acl.WithProjectRouteQualification(nil) }
`
	got, err := partialProjectACLReferences(source, []string{"WithProjectRouteQualification"})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0] != "WithProjectRouteQualification" {
		t.Fatalf("aliased scoped ACL option was not recognized: got %v", got)
	}
}

// Camera viewing and StageAudio media remain separate fixed-Project
// integrations. Their per-service Project scoping must stay tied to explicit
// configuration even when the atomic whole-router qualification mode is used.
func TestSC024CameraAndStageAudioProjectScopesRemainOptIn(t *testing.T) {
	mainPath := filepath.Join("..", "..", "cmd", "stagecore-hub", "main.go")
	source, err := os.ReadFile(mainPath)
	if err != nil {
		t.Fatal(err)
	}
	contents := string(source)
	for _, option := range []string{
		"httpapi.WithScopedOperatorStageAudio(userAuth, application.Store, audioClient, application.SecurityAudit, audioFence, audioScope)",
		"httpapi.WithOperatorCameraViewer(userAuth, cameraAccess, cameraViewer)",
	} {
		if !strings.Contains(contents, option) {
			t.Errorf("production feature scope wiring changed; review its Project grant boundary: %s", option)
		}
	}

	assertProductionProjectScopeInitIsGated(t, mainPath, "aclMode == projectACLModeQualification",
		"projectAccess, err = projectaccess.New(application.DB.DB)")
	assertProductionProjectScopeInitIsGated(t, mainPath, "audioProjectID != \"\"",
		"audioScope = &httpapi.StageAudioProjectScope{ProjectID: audioProjectID, Access: projectAccess, Vault: application.Vault}")
	assertProductionProjectScopeInitIsGated(t, mainPath, "cameraProjectID != \"\"",
		"cameraViewer, err = httpapi.NewProjectCameraViewer(cameraProjectID, cameraRelayAddress, cameraRelayTokenFile)",
		"cameraAccess = projectAccess")
}

func assertProductionProjectScopeInitIsGated(t *testing.T, filename, environmentKey string, bodyMarkers ...string) {
	t.Helper()
	set := token.NewFileSet()
	parsed, err := parser.ParseFile(set, filename, nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, marker := range bodyMarkers {
		found := false
		ast.Inspect(parsed, func(node ast.Node) bool {
			statement, ok := node.(*ast.IfStmt)
			if !ok {
				return true
			}
			var block bytes.Buffer
			if err := format.Node(&block, set, statement); err != nil {
				t.Fatalf("format production Project scope guard: %v", err)
			}
			if strings.Contains(block.String(), environmentKey) && strings.Contains(block.String(), marker) {
				found = true
				return false
			}
			return true
		})
		if !found {
			t.Errorf("Project scope initialization %q is no longer guarded by %s in %s", marker, environmentKey, filename)
		}
	}
}

func TestSC024QualifiedBrowserRoutesUseLiveAuthentication(t *testing.T) {
	for _, record := range collectHTTPRouteRegistrations(t) {
		qualified := projectURLPattern(record.Pattern) || projectRouteIsQualified(record.Pattern)
		// Indirect patterns are separately reconciled with the project
		// inventory. All reviewed indirect HTTP routes here are browser APIs.
		if (qualified || strings.HasPrefix(record.Pattern, "DYNAMIC(")) && !record.BrowserAuthenticated {
			t.Errorf("qualification bypass: %s %s lacks the browser middleware", record.Source, record.Pattern)
		}
	}
}

func TestSecurityOperationsRouteWrapperRechecksBeforeDelivery(t *testing.T) {
	source, err := os.ReadFile("security_operations.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, required := range []string{
		"return withPermission(s.users, permission",
		"securityOperationResponseAuthorized(s.users, r, session, permission)",
		"writeSecurityOperationAuthorityEnded(w, isUnsafeMethod(r.Method))",
		"buffered.flush(w)",
	} {
		if !bytes.Contains(source, []byte(required)) {
			t.Errorf("security operations response fence lost %q", required)
		}
	}
}
