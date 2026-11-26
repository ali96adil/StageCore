package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	lightingcontrollerbundle "github.com/ali96adil/StageCore/extensions/stagecore.lighting-controller"
	stagelasercontrollerbundle "github.com/ali96adil/StageCore/extensions/stagecore.stagelaser-controller"
	tabletcontrollerbundle "github.com/ali96adil/StageCore/extensions/stagecore.tablet-controller"
	"github.com/ali96adil/StageCore/internal/app"
	"github.com/ali96adil/StageCore/internal/clock"
	"github.com/ali96adil/StageCore/internal/companionchannel"
	"github.com/ali96adil/StageCore/internal/config"
	"github.com/ali96adil/StageCore/internal/devicepreflight"
	"github.com/ali96adil/StageCore/internal/deviceprofile"
	"github.com/ali96adil/StageCore/internal/domain"
	"github.com/ali96adil/StageCore/internal/extension"
	"github.com/ali96adil/StageCore/internal/httpapi"
	"github.com/ali96adil/StageCore/internal/livereconcile"
	"github.com/ali96adil/StageCore/internal/offlineclock"
	"github.com/ali96adil/StageCore/internal/preflight"
	"github.com/ali96adil/StageCore/internal/projectaccess"
	"github.com/ali96adil/StageCore/internal/publish"
	"github.com/ali96adil/StageCore/internal/runtimecontrol"
	"github.com/ali96adil/StageCore/internal/securitypreflight"
	"github.com/ali96adil/StageCore/internal/sessionmemory"
	"github.com/ali96adil/StageCore/internal/sessionsafety"
	"github.com/ali96adil/StageCore/internal/showcapsule"
	"github.com/ali96adil/StageCore/internal/showtemplate"
	"github.com/ali96adil/StageCore/internal/simulationcontrol"
	"github.com/ali96adil/StageCore/internal/simulationinput"
	"github.com/ali96adil/StageCore/internal/simulationreport"
	"github.com/ali96adil/StageCore/internal/simulator"
	"github.com/ali96adil/StageCore/internal/stageaudio"
	"github.com/ali96adil/StageCore/internal/storagehealth"
	"github.com/ali96adil/StageCore/internal/timecode"
	"github.com/ali96adil/StageCore/internal/timingintelligence"
	"github.com/ali96adil/StageCore/internal/userauth"
)

type oscInputRuntime interface {
	StartOSCInputForProject(context.Context, string, string) (string, error)
	ServeOSCInput(context.Context) error
}

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	slog.SetDefault(logger)

	cfg, err := config.Load(os.Args[1:])
	if err != nil {
		logger.Error("configuration failed", "error", err)
		os.Exit(2)
	}
	aclMode, modeErr := parseProjectACLMode(os.Getenv("STAGECORE_PROJECT_ACL_MODE"))
	if modeErr != nil {
		logger.Error("Project ACL mode configuration rejected", "error", modeErr)
		os.Exit(2)
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	application, err := app.Open(ctx, cfg)
	if err != nil {
		logger.Error("hub startup failed", "error", err)
		os.Exit(1)
	}
	if path := strings.TrimSpace(os.Getenv("STAGECORE_SIGNED_ACK_CONFIG")); path != "" {
		if err := application.CompanionRuntime.LoadSignedACKConfig(path); err != nil {
			logger.Error("invalid signed application ACK configuration", "error", err)
			os.Exit(1)
		}
	}
	defer application.Close()

	userAuth, err := userauth.New(application.DB.DB)
	if err != nil {
		logger.Error("browser authentication startup failed", "error", err)
		os.Exit(1)
	}
	publisher := publish.New(application.Store, application.Capabilities)
	preflightOptions := []preflight.Option{
		preflight.WithConnectionCheck(application.CompanionRuntime.IsConnected),
		preflight.WithEnvironmentInspection(application.CompanionRuntime.Inspect),
	}
	if os.Getenv("STAGECORE_OFFLINE_RTC_READINESS") == "1" {
		preflightOptions = append(preflightOptions, preflight.WithOfflineRTC(func() (offlineclock.RTC, error) {
			return offlineclock.ReadRTC("/sys/class/rtc/rtc0")
		}))
	}
	basePreflight := preflight.New(application.Store, application.Capabilities, application.StorageHealth, preflightOptions...)
	securityPreflight := securitypreflight.New(
		basePreflight,
		application.Store,
		application.HubSecurity,
		application.SecretStore,
		application.PluginPermissions,
	)
	devicePreflight := devicepreflight.New(
		securityPreflight,
		application.DeviceExperience,
		devicepreflight.WithCompanionAuthority(application.Store),
	)
	timecodeRuntime := timecode.NewRuntimeService(application.Store, application.CueEngine)
	preflightService := timecode.NewPreflightService(devicePreflight, timecodeRuntime)
	// Audio is disabled unless an administrator explicitly configures an
	// already running trusted same-host StageAudio Unix socket. No spawn,
	// package installation, or automatic playback occurs at Hub boot.
	var audioClient httpapi.StageAudioLocal
	if socket := strings.TrimSpace(os.Getenv("STAGECORE_AUDIO_SOCKET")); socket != "" {
		local, clientErr := stageaudio.NewLocalClient(socket)
		if clientErr != nil {
			logger.Warn("StageAudio disabled: invalid local socket configuration", "error", clientErr)
		} else {
			audioClient = local
		}
	}

	var audioFence *stageaudio.ShowFence
	var acquireShowAudioFence func(context.Context) (func(), error)
	if audioClient != nil {
		audioFence = stageaudio.NewShowFence()
		acquireShowAudioFence = func(ctx context.Context) (func(), error) {
			return audioFence.AcquireShow(ctx, audioClient.Call)
		}
	}
	usbManual, err := configuredUSBManual()
	if err != nil {
		logger.Error("manual USB-DMX configuration rejected", "error", err)
		os.Exit(1)
	}
	runtimeControl := runtimecontrol.New(
		application.Store,
		application.Capabilities,
		runtimecontrol.WithSimulationExecutor(simulator.NewSessionExecutorWithDigitalTwin(
			application.Store, application.Capabilities, application.DigitalTwin,
		)),
		runtimecontrol.WithSessionStartGate(sessionsafety.NewStageDeviceSnapshotGate(
			application.Store,
			application.DeviceExperience,
			application.DeviceRuntime,
		)),
		runtimecontrol.WithShowGate(preflightService.ShowGate),
		runtimecontrol.WithShowAdmissionFence(acquireShowAudioFence),
		runtimecontrol.WithManualOutputFence(usbManual.AcquireRuntime, usbManual.SetBlackout),
		runtimecontrol.WithSessionStopSafety(sessionsafety.NewLightingBlackout(
			application.Store,
			application.DeviceExperience,
			application.DeviceRuntime,
		)),
		runtimecontrol.WithRehearsalTabletStop(sessionsafety.NewRehearsalTabletStop(
			application.DeviceExperience,
			application.DeviceRuntime,
		)),
		runtimecontrol.WithEmergencySafety(sessionsafety.NewManagedOutputBlackout(
			application.Store,
			application.DeviceExperience,
			application.DeviceRuntime,
			application.Capabilities,
		)),
	)
	application.CompanionRuntime.SetControlSurfaceHandler(func(ctx context.Context, request companionchannel.ControlSurfaceRequest) {
		if request.Action != "GO" {
			return
		}
		assignment, err := application.Store.GetActiveRoleAssignmentForCompanion(ctx, request.CompanionID)
		if err != nil || assignment.State != domain.RoleReady {
			return
		}
		role, err := application.Store.GetMachineRole(ctx, assignment.MachineRoleID)
		if err != nil || role.RequiredRuntimeSnapshotID == nil || strings.TrimSpace(*role.RequiredRuntimeSnapshotID) == "" {
			return
		}
		companionState, err := application.Store.GetCompanion(ctx, request.CompanionID)
		if err != nil || companionState.Readiness != domain.CompanionReadinessReady ||
			companionState.AppliedRuntimeSnapshotID == nil ||
			strings.TrimSpace(*companionState.AppliedRuntimeSnapshotID) != strings.TrimSpace(*role.RequiredRuntimeSnapshotID) ||
			companionState.ConfigHash != role.RequiredConfigHash {
			return
		}
		session, err := application.Store.ActiveSessionForProject(ctx, role.ProjectID)
		if err != nil || session == nil || session.RuntimeSnapshotID != strings.TrimSpace(*role.RequiredRuntimeSnapshotID) {
			return
		}
		_ = runtimeControl.Go(ctx, runtimecontrol.CueRequest{
			SessionID: session.ID,
			Issuer:    "companion.local_osc:" + request.CompanionID,
			RequestID: request.EventID,
		})
	})

	simulation := simulationcontrol.New(application.Store, application.CueEngine, application.DigitalTwin, runtimeControl)
	if simulation == nil {
		logger.Error("simulation control startup failed")
		os.Exit(1)
	}
	simulationInputs := simulationinput.New(application.Store, application.RoutingEngine)
	if simulationInputs == nil {
		logger.Error("simulation input control startup failed")
		os.Exit(1)
	}
	simulationReports := simulationreport.New(application.Store, application.DeviceExperience, application.DigitalTwin)
	if simulationReports == nil {
		logger.Error("simulation report startup failed")
		os.Exit(1)
	}
	memory := sessionmemory.New(application.Store)
	timing := timingintelligence.New(application.Store, nil)
	showCapsules, err := showcapsule.New(application.Store, application.Vault, clock.Real{})
	if err != nil {
		logger.Error("show capsule startup failed", "error", err)
		os.Exit(1)
	}
	showTemplates, err := showtemplate.NewService(application.Store, showtemplate.BuiltinCatalog())
	if err != nil {
		logger.Error("show template startup failed", "error", err)
		os.Exit(1)
	}
	deviceProfiles := deviceprofile.BuiltinCatalog()
	extensionLibrary, err := extension.NewLibrary(application.Store, application.Software)
	if err != nil {
		logger.Error("extension library startup failed", "error", err)
		os.Exit(1)
	}
	if _, err := extensionLibrary.BootstrapOfficial(ctx, extension.BundledOfficialPackage{
		Manifest:         tabletcontrollerbundle.ManifestBytes(),
		Payload:          tabletcontrollerbundle.PayloadBytes(),
		Platform:         "linux",
		Architecture:     runtime.GOARCH,
		OriginalFilename: tabletcontrollerbundle.ProductID + "-" + tabletcontrollerbundle.Version + ".addon",
		ReleaseNotes:     "Bundled StageCore Tablet Controller ADDON.",
	}, "stagecore:bootstrap"); err != nil {
		if errors.Is(err, domain.ErrShowConfigurationLocked) {
			logger.Warn("official extension bootstrap deferred by SHOW configuration lock", "extension_id", tabletcontrollerbundle.ProductID)
		} else {
			logger.Error("official extension bootstrap failed", "extension_id", tabletcontrollerbundle.ProductID, "error", err)
			os.Exit(1)
		}
	}
	if _, err := extensionLibrary.BootstrapOfficial(ctx, extension.BundledOfficialPackage{
		Manifest:         lightingcontrollerbundle.ManifestBytes(),
		Payload:          lightingcontrollerbundle.PayloadBytes(),
		Platform:         "linux",
		Architecture:     runtime.GOARCH,
		OriginalFilename: lightingcontrollerbundle.ProductID + "-" + lightingcontrollerbundle.Version + ".addon",
		ReleaseNotes:     "Bundled StageCore Lighting Controller ADDON.",
	}, "stagecore:bootstrap"); err != nil {
		if errors.Is(err, domain.ErrShowConfigurationLocked) {
			logger.Warn("official extension bootstrap deferred by SHOW configuration lock", "extension_id", lightingcontrollerbundle.ProductID)
		} else {
			logger.Error("official extension bootstrap failed", "extension_id", lightingcontrollerbundle.ProductID, "error", err)
			os.Exit(1)
		}
	}
	if _, err := extensionLibrary.BootstrapOfficial(ctx, extension.BundledOfficialPackage{
		Manifest:         stagelasercontrollerbundle.ManifestBytes(),
		Payload:          stagelasercontrollerbundle.PayloadBytes(),
		Platform:         "linux",
		Architecture:     runtime.GOARCH,
		OriginalFilename: stagelasercontrollerbundle.ProductID + "-" + stagelasercontrollerbundle.Version + ".addon",
		ReleaseNotes:     "Bundled StageCore StageLaser Controller ADDON.",
	}, "stagecore:bootstrap"); err != nil {
		if errors.Is(err, domain.ErrShowConfigurationLocked) {
			logger.Warn("official extension bootstrap deferred by SHOW configuration lock", "extension_id", stagelasercontrollerbundle.ProductID)
		} else {
			logger.Error("official extension bootstrap failed", "extension_id", stagelasercontrollerbundle.ProductID, "error", err)
			os.Exit(1)
		}
	}
	extensionInstaller, err := extension.NewInstaller(
		extensionLibrary,
		filepath.Join(application.Config.DataRoot, "extensions"),
		extension.WithInstallerCapacityPolicy(storagehealth.NewPolicy(application.Config.RuntimeReserveBytes, application.Config.StorageWarningPercent)),
	)
	if err != nil {
		logger.Error("extension installer startup failed", "error", err)
		os.Exit(1)
	}
	extensionPermissionReviewer, err := extension.NewPermissionReviewer(extensionInstaller)
	if err != nil {
		logger.Error("extension permission review startup failed", "error", err)
		os.Exit(1)
	}
	extensionReadiness, err := extension.NewReadinessAssessor(extensionInstaller, extensionPermissionReviewer)
	if err != nil {
		logger.Error("extension readiness startup failed", "error", err)
		os.Exit(1)
	}
	extensionActivationStager, err := extension.NewActivationStager(extensionInstaller, extensionPermissionReviewer, extensionReadiness)
	if err != nil {
		logger.Error("extension activation staging startup failed", "error", err)
		os.Exit(1)
	}
	extensionRuntimeNetworkBroker, err := extension.NewRuntimeNetworkBroker(extensionInstaller)
	if err != nil {
		logger.Error("extension runtime network broker startup failed", "error", err)
		os.Exit(1)
	}
	extensionRuntimeIsolator, err := extension.NewRuntimeIsolator(
		extensionInstaller,
		extensionPermissionReviewer,
		extensionReadiness,
		"",
		extension.WithRuntimeNetworkBroker(extensionRuntimeNetworkBroker),
	)
	if err != nil {
		logger.Error("extension runtime isolation startup failed", "error", err)
		os.Exit(1)
	}
	extensionRuntimeProbe, err := extension.NewRuntimeProbe(extensionInstaller, extensionRuntimeIsolator)
	if err != nil {
		logger.Error("extension runtime probe startup failed", "error", err)
		os.Exit(1)
	}
	extensionRuntimeSupervisor, err := extension.NewRuntimeSupervisor(extensionInstaller, extensionRuntimeIsolator, extensionRuntimeProbe)
	if err != nil {
		logger.Error("extension runtime supervisor startup failed", "error", err)
		os.Exit(1)
	}
	defer func() {
		if err := extensionRuntimeSupervisor.Close(); err != nil {
			logger.Error("extension runtime supervisor shutdown failed", "error", err)
		}
	}()
	if err := extensionRuntimeSupervisor.ReconcileBounded(ctx); err != nil {
		logger.Warn("one or more enabled extensions failed runtime reconciliation", "error", err)
	}

	audioProjectID := strings.TrimSpace(os.Getenv("STAGECORE_AUDIO_PROJECT_ID"))
	cameraProjectID, cameraRelayAddress, cameraRelayTokenFile := os.Getenv("STAGECORE_CAMERA_VIEW_PROJECT_ID"), os.Getenv("STAGECORE_CAMERA_VIEW_RELAY"), os.Getenv("STAGECORE_CAMERA_VIEW_TOKEN_FILE")
	var projectAccess *projectaccess.Service
	if aclMode == projectACLModeQualification || audioProjectID != "" || cameraProjectID != "" || cameraRelayAddress != "" || cameraRelayTokenFile != "" {
		projectAccess, err = projectaccess.New(application.DB.DB)
		if err != nil {
			logger.Error("Project access service unavailable", "error", err)
			os.Exit(1)
		}
	}
	var audioScope *httpapi.StageAudioProjectScope
	if audioProjectID != "" {
		audioScope = &httpapi.StageAudioProjectScope{ProjectID: audioProjectID, Access: projectAccess, Vault: application.Vault}
	}
	var cameraViewer *httpapi.ProjectCameraViewer
	var cameraAccess *projectaccess.Service
	if cameraProjectID != "" || cameraRelayAddress != "" || cameraRelayTokenFile != "" {
		cameraViewer, err = httpapi.NewProjectCameraViewer(cameraProjectID, cameraRelayAddress, cameraRelayTokenFile)
		if err != nil {
			logger.Error("project camera viewer configuration rejected", "error", err)
			os.Exit(1)
		}
		cameraAccess = projectAccess
	}
	apiOptions := []httpapi.Option{
		httpapi.WithOperatorCameraViewer(userAuth, cameraAccess, cameraViewer),
		httpapi.WithOperatorWeb(),
		httpapi.WithOperatorUSBManualDMX(userAuth, application.Store, usbManual),
		httpapi.WithScopedOperatorStageAudio(userAuth, application.Store, audioClient, application.SecurityAudit, audioFence, audioScope),
		httpapi.WithHubIdentity(application.HubSecurity),
		httpapi.WithFirstOwnerBootstrap(application.HubSecurity, application.SecurityAudit),
		httpapi.WithUserAuth(userAuth, application.HubSecurity, application.SecurityAudit),
		httpapi.WithOperatorProjects(userAuth, application.Store),
		httpapi.WithOperatorDeviceProfiles(userAuth, deviceProfiles),
		httpapi.WithOperatorShowTemplates(userAuth, showTemplates),
		httpapi.WithOperatorExtensionLibrary(userAuth, extensionLibrary, application.SecurityAudit),
		httpapi.WithOperatorExtensionInstaller(userAuth, extensionInstaller, application.SecurityAudit),
		httpapi.WithOperatorExtensionPermissionReview(userAuth, extensionPermissionReviewer, application.SecurityAudit),
		httpapi.WithOperatorExtensionReadiness(userAuth, extensionReadiness),
		httpapi.WithOperatorExtensionActivationStaging(userAuth, extensionActivationStager, application.SecurityAudit),
		httpapi.WithOperatorExtensionRuntimeProbe(userAuth, extensionRuntimeProbe, application.SecurityAudit),
		httpapi.WithOperatorExtensionRuntimeLifecycle(userAuth, extensionRuntimeSupervisor, application.SecurityAudit),
		httpapi.WithOperatorMachineRoles(userAuth, application.Store),
		httpapi.WithOperatorVisualEngine(userAuth, application.Store, application.DeviceExperience),
		httpapi.WithOperatorExecutionEnvironments(userAuth, application.Store),
		httpapi.WithOperatorExecutionEnvironmentCapture(userAuth, application.Store, application.Vault),
		httpapi.WithOperatorExecutionEnvironmentOperations(userAuth, application.Store, application.CompanionRuntime),
		httpapi.WithOperatorConfiguration(userAuth, application.Store),
		httpapi.WithOperatorConfigurationDraft(userAuth, application.Store, application.SecurityAudit),
		httpapi.WithOperatorStageDevices(userAuth, application.DeviceExperience, application.DeviceRuntime, application.Store),
		httpapi.WithOperatorStageDeviceFirmware(userAuth, application.DeviceExperience, application.DeviceUpdateArtifacts, application.DeviceUpdates, application.DeviceRuntime, application.Store, application.SecurityAudit),
		httpapi.WithOperatorStageDeviceSetupMaintenance(userAuth, application.DeviceExperience, application.DeviceRuntime, application.Store, application.SecurityAudit),
		httpapi.WithOperatorTabletController(userAuth, application.DeviceExperience, application.DeviceRuntime, application.Store),
		httpapi.WithOperatorTabletAuthoring(userAuth, application.DeviceExperience, application.Store),
		httpapi.WithOperatorLightingController(userAuth, application.DeviceExperience, application.Store),
		httpapi.WithOperatorStageLaserController(userAuth, application.DeviceExperience, application.Store),
		httpapi.WithOperatorLightingLiveDiagnostics(userAuth, application.Store,
			livereconcile.NewBlockedDiagnosticReader(application.Store, application.DeviceExperience, application.DeviceRuntime)),
		httpapi.WithOperatorLightingCommissioning(userAuth, application.DeviceExperience, application.DeviceRuntime, application.Store),
		httpapi.WithOperatorCuePublish(userAuth, application.Store, publisher),
		httpapi.WithOperatorCueReorder(userAuth, application.Store),
		httpapi.WithOperatorPreflight(userAuth, preflightService),
		httpapi.WithOperatorTimecode(userAuth, timecodeRuntime),
		httpapi.WithOperatorTimingIntelligence(userAuth, timing),
		httpapi.WithOperatorShowCapsules(userAuth, showCapsules, filepath.Join(application.Config.DataRoot, "show-capsules")),
		httpapi.WithOperatorRuntime(userAuth, application.Store, runtimeControl),
		httpapi.WithOperatorHAAuthority(userAuth, application.HAAuthority, application.SecurityAudit),
		httpapi.WithOperatorSimulation(userAuth, simulation),
		httpapi.WithOperatorSimulationInputs(userAuth, simulationInputs),
		httpapi.WithOperatorSimulationReport(userAuth, simulationReports),
		httpapi.WithOperatorMemory(userAuth, application.Store, memory),
		httpapi.WithSecurityOperations(
			userAuth,
			application.Store,
			application.SecretStore,
			application.PluginPermissions,
			application.SecurityAudit,
			application.CompanionAuth,
			application.RefreshPluginPermissions,
		),
		httpapi.WithCompanionAuth(application.CompanionAuth),
		httpapi.WithCompanionRuntime(application.CompanionRuntime),
		httpapi.WithVault(application.Vault),
		httpapi.WithCompanionCaptureUpload(application.CompanionAuth, application.Store, application.Vault, application.Bulk),
		httpapi.WithSoftwareRepository(application.Software),
		httpapi.WithBulkManager(application.Bulk),
		httpapi.WithStorageHealth(application.StorageHealth),
	}
	if aclMode == projectACLModeQualification {
		aclAssembly := httpapi.ProjectACLAssembly{
			Auth: userAuth, Access: projectAccess, Projects: application.Store,
			Vault: application.Vault, Capsules: showCapsules,
			CapsuleRoot: filepath.Join(application.Config.DataRoot, "show-capsules"),
			Audit:       application.SecurityAudit,
		}
		if err := aclAssembly.Validate(); err != nil {
			logger.Error("Project ACL qualification assembly invalid", "error", err)
			os.Exit(1)
		}
		apiOptions = append(apiOptions, httpapi.WithProjectACLAssembly(aclAssembly))
		logger.Warn("Project ACL qualification mode enabled; production cutover readiness remains blocked until Owner preview and release gates pass")
	}
	api := httpapi.New(apiOptions...)
	operatorHandler := httpapi.AuditDeniedRequests(api.Handler(), userAuth, application.SecurityAudit)
	operatorCertificate, operatorHost, operatorPin, err := application.HubSecurity.OperatorTLSCertificate(ctx)
	if err != nil {
		logger.Error("Operator TLS identity startup failed", "error", err)
		os.Exit(1)
	}
	server := &http.Server{
		Addr:              cfg.Listen,
		Handler:           redirectRemoteOperatorHTTP(operatorHandler, operatorHost, cfg.OperatorTLSListen),
		ReadHeaderTimeout: 5 * time.Second,
	}

	httpErrCh := make(chan error, 1)
	operatorTLSErrCh := make(chan error, 1)
	deviceErrCh := make(chan error, 1)
	oscInputErrCh := make(chan error, 1)
	operatorTLSServer, err := startOperatorTLS(operatorHandler, operatorCertificate, cfg.OperatorTLSListen, operatorTLSErrCh)
	if err != nil {
		logger.Error("Operator HTTPS startup failed", "error", err)
		os.Exit(1)
	}
	logger.Info("StageCore Operator HTTPS listening", "listen", cfg.OperatorTLSListen, "host", operatorHost, "tls_sha256", operatorPin)

	var tabletCameraViewer *httpapi.ProjectCameraViewer
	if os.Getenv("STAGECORE_CAMERA_VIEW_TABLETS") == "1" {
		if cameraViewer == nil {
			logger.Error("tablet camera viewing requires project camera viewer configuration")
			os.Exit(1)
		}
		tabletCameraViewer = cameraViewer
	}
	gateway, err := startDeviceGateway(ctx, logger, application, cfg.DeviceListen, tabletCameraViewer, deviceErrCh)
	if err != nil {
		logger.Error("secure device gateway startup failed", "error", err)
		os.Exit(1)
	}
	if cfg.OSCInputListen != "" {
		listen, err := startOSCInput(ctx, application, cfg.OSCInputProjectID, cfg.OSCInputListen, oscInputErrCh)
		if err != nil {
			logger.Error("OSC input startup failed", "error", err)
			os.Exit(1)
		}
		logger.Info("StageCore OSC input listening", "listen", listen, "project_id", cfg.OSCInputProjectID)
	}
	if cfg.MTCInputDevice != "" {
		mtcInput, err := timecode.NewMTCInput(application.Store, timecodeRuntime, cfg.MTCInputDevice, cfg.MTCInputSourceID)
		if err != nil {
			logger.Error("MTC input startup failed", "error", err)
			os.Exit(1)
		}
		go mtcInput.Run(ctx)
		logger.Info("StageCore MTC input configured", "device", cfg.MTCInputDevice, "source_id", cfg.MTCInputSourceID)
	}
	timecodeSupervisor := timecode.NewSupervisor(application.Store, timecodeRuntime)
	go timecodeSupervisor.Run(ctx)
	go func() {
		logger.Info("StageCore Hub listening", "listen", cfg.Listen, "data_root", cfg.DataRoot)
		httpErrCh <- server.ListenAndServe()
	}()

	select {
	case <-ctx.Done():
	case err := <-httpErrCh:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("HTTP server failed", "error", err)
		}
	case err := <-operatorTLSErrCh:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("Operator HTTPS server failed", "error", err)
		}
	case err := <-deviceErrCh:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("secure device gateway failed", "error", err)
		}
	case err := <-oscInputErrCh:
		if err != nil {
			logger.Error("OSC input failed", "error", err)
		}
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := gateway.Shutdown(shutdownCtx); err != nil {
		logger.Error("secure device gateway shutdown failed", "error", err)
	}
	if err := operatorTLSServer.Shutdown(shutdownCtx); err != nil {
		logger.Error("Operator HTTPS shutdown failed", "error", err)
	}
	if err := server.Shutdown(shutdownCtx); err != nil {
		logger.Error("HTTP shutdown failed", "error", err)
	}
}

func startOSCInput(ctx context.Context, runtime oscInputRuntime, projectID, listenAddress string, errCh chan<- error) (string, error) {
	listen, err := runtime.StartOSCInputForProject(ctx, projectID, listenAddress)
	if err != nil {
		return "", err
	}
	go func() {
		errCh <- runtime.ServeOSCInput(ctx)
	}()
	return listen, nil
}
