package httpapi

import (
	"errors"
	"strings"

	"github.com/ali96adil/StageCore/internal/projectaccess"
	"github.com/ali96adil/StageCore/internal/securityaudit"
	"github.com/ali96adil/StageCore/internal/store"
	"github.com/ali96adil/StageCore/internal/userauth"
	"github.com/ali96adil/StageCore/internal/vault"
)

// ProjectACLAssembly collects the dependencies for the staged, whole-router
// Project ACL qualification mode. Existing production handlers receive the
// route grant through WithProjectRouteQualification; this option installs the
// additional ACL-only routes that legacy assembly does not register.
type ProjectACLAssembly struct {
	Auth        *userauth.Service
	Access      *projectaccess.Service
	Projects    *store.Store
	Vault       *vault.Vault
	Capsules    ShowCapsuleService
	CapsuleRoot string
	Audit       *securityaudit.Service
}

func (a ProjectACLAssembly) Validate() error {
	if a.Auth == nil || a.Access == nil || a.Projects == nil || a.Vault == nil ||
		a.Capsules == nil || strings.TrimSpace(a.CapsuleRoot) == "" || a.Audit == nil {
		return errors.New("httpapi: incomplete Project ACL assembly dependencies")
	}
	return nil
}

// WithProjectACLAssembly is the sole Hub assembly entry point for opt-in
// Project ACL qualification. Keep feature-specific routes together so the Hub
// cannot enable Media Upload or another ACL surface by itself. The legacy project,
// show-capsule and device handlers already consume the route qualification
// context, so they must remain registered only once by their normal options.
func WithProjectACLAssembly(assembly ProjectACLAssembly) Option {
	return func(s *Server) {
		if s == nil || s.mux == nil {
			return
		}
		if err := assembly.Validate(); err != nil {
			s.projectACLAssemblyFailure = err
			return
		}
		for _, option := range []Option{
			WithProjectRouteQualification(assembly.Access),
			WithOperatorProjectAccess(assembly.Auth, assembly.Access, assembly.Projects, assembly.Audit),
			WithOwnerProjectCutoverPreview(assembly.Auth, assembly.Access),
			WithOwnerCapsuleImportReview(assembly.Auth, assembly.Capsules, assembly.CapsuleRoot),
			WithOwnerPluginAdministration(assembly.Auth),
			WithScopedProjectFilesRead(assembly.Auth, assembly.Access),
			WithScopedProjectMediaUpload(assembly.Auth, assembly.Access, assembly.Projects, assembly.Vault),
			WithScopedProjectMediaDownload(assembly.Auth, assembly.Access, assembly.Projects, assembly.Vault),
			WithScopedLocalCapsuleExports(assembly.Auth, assembly.Access, assembly.CapsuleRoot),
		} {
			option(s)
		}
	}
}
