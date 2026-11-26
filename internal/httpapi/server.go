package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/netip"
	"strings"
	"time"

	"github.com/ali96adil/StageCore/internal/assistant"
	"github.com/ali96adil/StageCore/internal/bulk"
	"github.com/ali96adil/StageCore/internal/companionauth"
	"github.com/ali96adil/StageCore/internal/companionchannel"
	"github.com/ali96adil/StageCore/internal/projectaccess"
	"github.com/ali96adil/StageCore/internal/software"
	"github.com/ali96adil/StageCore/internal/storagehealth"
	"github.com/ali96adil/StageCore/internal/store"
	stagevault "github.com/ali96adil/StageCore/internal/vault"
)

type Server struct {
	mux                       *http.ServeMux
	companionAuth             *companionauth.Service
	companionRuntime          *companionchannel.RuntimeChannel
	vault                     *stagevault.Vault
	companionVaultScope       *store.Store
	projectMediaDownload      bool
	projectMediaUpload        bool
	projectRouteQualification *projectaccess.Service
	projectQualificationSet   bool
	projectACLAssemblyFailure error
	pluginAdminGuard          func(http.ResponseWriter, *http.Request)
	software                  *software.Repository
	bulk                      *bulk.Manager
	storageHealth             *storagehealth.Monitor
	assistantWorkspace        *assistant.WorkspaceService
}

type Option func(*Server)

func WithCompanionAuth(service *companionauth.Service) Option {
	return func(s *Server) { s.companionAuth = service }
}

func WithCompanionRuntime(channel *companionchannel.RuntimeChannel) Option {
	return func(s *Server) { s.companionRuntime = channel }
}

func WithVault(v *stagevault.Vault) Option {
	return func(s *Server) {
		s.vault = v
		if v != nil {
			s.companionVaultScope = v.CompanionScopeStore()
		}
	}
}

// WithCompanionVaultScope overrides the Vault catalog used for Companion read authorization.
// Nil leaves the scope inferred from WithVault in place.
func WithCompanionVaultScope(projects *store.Store) Option {
	return func(s *Server) {
		if projects != nil {
			s.companionVaultScope = projects
		}
	}
}

func WithSoftwareRepository(repository *software.Repository) Option {
	return func(s *Server) { s.software = repository }
}

func WithBulkManager(manager *bulk.Manager) Option {
	return func(s *Server) { s.bulk = manager }
}

func WithStorageHealth(monitor *storagehealth.Monitor) Option {
	return func(s *Server) { s.storageHealth = monitor }
}

// WithAssistantWorkspace installs an optional advisory Assistant service. A nil
// service is the normal offline state: the Operator and all non-Assistant paths
// remain fully functional, while Assistant task endpoints fail closed.
func WithAssistantWorkspace(service *assistant.WorkspaceService) Option {
	return func(s *Server) { s.assistantWorkspace = service }
}

func New(options ...Option) *Server {
	s := &Server{mux: http.NewServeMux()}
	for _, option := range options {
		option(s)
	}
	s.mux.HandleFunc("GET /health/live", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"status": "LIVE"})
	})
	s.mux.HandleFunc("GET /health/ready", s.handleStorageReady)
	if s.companionAuth != nil {
		s.registerCompanionSecurityRoutes()
	}
	if s.companionAuth != nil && s.companionRuntime != nil {
		s.mux.HandleFunc("GET /api/v1/companion/runtime", s.handleCompanionRuntime)
	}
	if s.companionAuth != nil && s.vault != nil {
		s.mux.HandleFunc("GET /api/v1/vault/objects/{content_hash}", s.handleVaultObject)
	}
	if s.software != nil {
		s.mux.HandleFunc("GET /downloads/setup", s.handleSoftwareSetup)
		s.mux.HandleFunc("GET /api/v1/software/packages", s.handleSoftwarePackages)
		s.mux.HandleFunc("GET /downloads/software/{package_id}", s.handleSoftwareDownload)
	}
	return s
}

func (s *Server) handleCompanionRuntime(w http.ResponseWriter, r *http.Request) {
	if !secureDeviceRequest(r) {
		writeJSON(w, http.StatusUpgradeRequired, map[string]any{"error_code": "SECURE_TRANSPORT_REQUIRED"})
		return
	}
	const prefix = "StageCoreSession "
	authorization := r.Header.Get("Authorization")
	if !strings.HasPrefix(authorization, prefix) || strings.TrimSpace(strings.TrimPrefix(authorization, prefix)) == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"error_code": companionauth.CodeSessionInvalid})
		return
	}
	token := strings.TrimSpace(strings.TrimPrefix(authorization, prefix))
	session, err := s.companionAuth.ValidateRuntimeSession(r.Context(), token)
	if err != nil {
		writeCompanionAuthError(w, err)
		return
	}
	s.companionRuntime.ServeWebSocket(w, r, session, token)
}

func (s *Server) Handler() http.Handler {
	if s.pluginAdminGuard == nil && !s.projectQualificationSet && s.projectACLAssemblyFailure == nil {
		return s.mux
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.projectACLAssemblyFailure != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error_code": "PROJECT_ACCESS_UNAVAILABLE"})
			return
		}
		_, pattern := s.mux.Handler(r)
		if s.pluginAdminGuard != nil && isHubPluginAdminPattern(pattern) {
			s.pluginAdminGuard(w, r)
			return
		}
		if s.projectRouteQualification != nil {
			if projectURLPattern(pattern) && !projectRouteIsQualified(pattern) {
				writeJSON(w, http.StatusNotFound, map[string]string{"error_code": "PROJECT_ROUTE_UNQUALIFIED"})
				return
			}
			if projectRouteRequiresACLContext(pattern) {
				r = r.WithContext(context.WithValue(r.Context(), projectQualificationKey{}, s.projectRouteQualification))
			}
		} else if s.projectQualificationSet && (projectURLPattern(pattern) || projectRouteRequiresACLContext(pattern)) {
			// An explicit qualification option with a missing service is a
			// configuration error. Do not silently fall back to global roles.
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error_code": "PROJECT_ACCESS_UNAVAILABLE"})
			return
		}
		s.mux.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

type pairingRequestBody struct {
	CompanionID        string   `json:"companion_id"`
	DisplayName        string   `json:"display_name"`
	Hostname           string   `json:"hostname"`
	Platform           string   `json:"platform"`
	Architecture       string   `json:"architecture"`
	Version            string   `json:"version"`
	Capabilities       []string `json:"capabilities"`
	PublicKeyAlgorithm string   `json:"public_key_algorithm"`
	PublicKeyBase64    string   `json:"public_key_base64"`
	ClientNonceBase64  string   `json:"client_nonce_base64"`
}

type pairingStatusBody struct {
	RequestID   string `json:"request_id"`
	PairingCode string `json:"pairing_code"`
}

type authChallengeBody struct {
	CompanionID string `json:"companion_id"`
}

type authSessionBody struct {
	CompanionID     string `json:"companion_id"`
	ChallengeID     string `json:"challenge_id"`
	SignatureBase64 string `json:"signature_base64"`
}

func (s *Server) registerCompanionSecurityRoutes() {
	s.mux.HandleFunc("POST /api/v1/companion/pairing/requests", s.handlePairingRequest)
	s.mux.HandleFunc("POST /api/v1/companion/pairing/status", s.handlePairingStatus)
	s.mux.HandleFunc("POST /api/v1/companion/auth/challenges", s.handleAuthChallenge)
	s.mux.HandleFunc("POST /api/v1/companion/auth/sessions", s.handleAuthSession)
}

func (s *Server) handlePairingRequest(w http.ResponseWriter, r *http.Request) {
	if !secureDeviceRequest(r) {
		writeJSON(w, http.StatusUpgradeRequired, map[string]any{"error_code": "SECURE_TRANSPORT_REQUIRED"})
		return
	}
	var body pairingRequestBody
	if !decodeBoundedJSON(w, r, &body) {
		return
	}
	receipt, err := s.companionAuth.RequestPairing(r.Context(), companionauth.PairingRequestInput{
		CompanionID: body.CompanionID, DisplayName: body.DisplayName, Hostname: body.Hostname,
		Platform: body.Platform, Architecture: body.Architecture, Version: body.Version,
		Capabilities: body.Capabilities, PublicKeyAlgorithm: body.PublicKeyAlgorithm,
		PublicKeyBase64: body.PublicKeyBase64, ClientNonceBase64: body.ClientNonceBase64,
	})
	if err != nil {
		writeCompanionAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{
		"request_id": receipt.RequestID, "pairing_code": receipt.PairingCode, "expires_at": receipt.ExpiresAt.Format(time.RFC3339Nano),
	})
}

func (s *Server) handlePairingStatus(w http.ResponseWriter, r *http.Request) {
	if !secureDeviceRequest(r) {
		writeJSON(w, http.StatusUpgradeRequired, map[string]any{"error_code": "SECURE_TRANSPORT_REQUIRED"})
		return
	}
	var body pairingStatusBody
	if !decodeBoundedJSON(w, r, &body) {
		return
	}
	status, err := s.companionAuth.PairingStatus(r.Context(), body.RequestID, body.PairingCode)
	if err != nil {
		writeCompanionAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"status": status})
}

func (s *Server) handleAuthChallenge(w http.ResponseWriter, r *http.Request) {
	if !secureDeviceRequest(r) {
		writeJSON(w, http.StatusUpgradeRequired, map[string]any{"error_code": "SECURE_TRANSPORT_REQUIRED"})
		return
	}
	var body authChallengeBody
	if !decodeBoundedJSON(w, r, &body) {
		return
	}
	challenge, err := s.companionAuth.BeginAuthentication(r.Context(), body.CompanionID)
	if err != nil {
		writeCompanionAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"challenge_id": challenge.ChallengeID, "nonce_base64": challenge.NonceBase64, "expires_at": challenge.ExpiresAt.Format(time.RFC3339Nano),
	})
}

func (s *Server) handleAuthSession(w http.ResponseWriter, r *http.Request) {
	if !secureDeviceRequest(r) {
		writeJSON(w, http.StatusUpgradeRequired, map[string]any{"error_code": "SECURE_TRANSPORT_REQUIRED"})
		return
	}
	var body authSessionBody
	if !decodeBoundedJSON(w, r, &body) {
		return
	}
	credential, err := s.companionAuth.CompleteAuthentication(r.Context(), body.CompanionID, body.ChallengeID, body.SignatureBase64)
	if err != nil {
		writeCompanionAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"session_id": credential.SessionID, "session_token": credential.Token, "expires_at": credential.ExpiresAt.Format(time.RFC3339Nano),
	})
}

func decodeBoundedJSON(w http.ResponseWriter, r *http.Request, target any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error_code": "INVALID_REQUEST"})
		return false
	}
	return true
}

func writeCompanionAuthError(w http.ResponseWriter, err error) {
	code := companionauth.ErrorCode(err)
	status := http.StatusBadRequest
	switch code {
	case companionauth.CodeUnpaired, companionauth.CodePairingNotApproved:
		status = http.StatusForbidden
	case companionauth.CodeRevoked, companionauth.CodeIdentityMismatch, companionauth.CodeProofInvalid:
		status = http.StatusUnauthorized
	case companionauth.CodePairingExpired, companionauth.CodeChallengeInvalid, companionauth.CodeSessionInvalid:
		status = http.StatusGone
	}
	writeJSON(w, status, map[string]any{"error_code": code})
}

func secureDeviceRequest(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	host := strings.TrimSpace(r.RemoteAddr)
	if address, err := netip.ParseAddrPort(host); err == nil {
		return address.Addr().IsLoopback()
	}
	address, err := netip.ParseAddr(host)
	return err == nil && address.IsLoopback()
}
