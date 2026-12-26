package main

import (
	"context"
	"strings"

	"github.com/ali96adil/StageCore/internal/companionchannel"
	"github.com/ali96adil/StageCore/internal/domain"
	"github.com/ali96adil/StageCore/internal/runtimecontrol"
)

type companionControlSurfaceStore interface {
	GetActiveRoleAssignmentForCompanion(context.Context, string) (domain.RoleAssignment, error)
	GetMachineRole(context.Context, string) (domain.MachineRole, error)
	GetCompanion(context.Context, string) (domain.Companion, error)
	ActiveSessionForProject(context.Context, string) (*domain.Session, error)
}

type companionCueGo func(context.Context, runtimecontrol.CueRequest)

func companionControlSurfaceHandler(
	mode projectACLMode,
	projects companionControlSurfaceStore,
	goCue companionCueGo,
) companionchannel.ControlSurfaceHandler {
	return func(ctx context.Context, request companionchannel.ControlSurfaceRequest) {
		if request.Action != "GO" || projects == nil || goCue == nil {
			return
		}
		// ControlSurfaceRequest identifies only the Companion, not the human
		// Operator/session that authorized GO. Project grants are user-scoped, so
		// qualification mode must not treat a trusted device assignment as a
		// substitute for a live ShowGO grant. Legacy behavior remains compatible.
		if mode == projectACLModeQualification {
			return
		}
		assignment, err := projects.GetActiveRoleAssignmentForCompanion(ctx, request.CompanionID)
		if err != nil || assignment.State != domain.RoleReady {
			return
		}
		role, err := projects.GetMachineRole(ctx, assignment.MachineRoleID)
		if err != nil || role.RequiredRuntimeSnapshotID == nil || strings.TrimSpace(*role.RequiredRuntimeSnapshotID) == "" {
			return
		}
		companionState, err := projects.GetCompanion(ctx, request.CompanionID)
		if err != nil || companionState.Readiness != domain.CompanionReadinessReady ||
			companionState.AppliedRuntimeSnapshotID == nil ||
			strings.TrimSpace(*companionState.AppliedRuntimeSnapshotID) != strings.TrimSpace(*role.RequiredRuntimeSnapshotID) ||
			companionState.ConfigHash != role.RequiredConfigHash {
			return
		}
		session, err := projects.ActiveSessionForProject(ctx, role.ProjectID)
		if err != nil || session == nil || session.RuntimeSnapshotID != strings.TrimSpace(*role.RequiredRuntimeSnapshotID) {
			return
		}
		goCue(ctx, runtimecontrol.CueRequest{
			SessionID: session.ID,
			Issuer:    "companion.local_osc:" + request.CompanionID,
			RequestID: request.EventID,
		})
	}
}
