package main

import (
	"context"
	"testing"

	"github.com/ali96adil/StageCore/internal/companionchannel"
	"github.com/ali96adil/StageCore/internal/domain"
	"github.com/ali96adil/StageCore/internal/runtimecontrol"
)

type companionControlFixture struct {
	assignment domain.RoleAssignment
	role       domain.MachineRole
	companion  domain.Companion
	session    *domain.Session
}

func (f companionControlFixture) GetActiveRoleAssignmentForCompanion(context.Context, string) (domain.RoleAssignment, error) {
	return f.assignment, nil
}
func (f companionControlFixture) GetMachineRole(context.Context, string) (domain.MachineRole, error) {
	return f.role, nil
}
func (f companionControlFixture) GetCompanion(context.Context, string) (domain.Companion, error) {
	return f.companion, nil
}
func (f companionControlFixture) ActiveSessionForProject(context.Context, string) (*domain.Session, error) {
	return f.session, nil
}

func readyCompanionControlFixture() companionControlFixture {
	snapshot := "snapshot-1"
	return companionControlFixture{
		assignment: domain.RoleAssignment{State: domain.RoleReady, MachineRoleID: "role-1"},
		role:       domain.MachineRole{ID: "role-1", ProjectID: "project-1", RequiredRuntimeSnapshotID: &snapshot, RequiredConfigHash: "config-hash"},
		companion:  domain.Companion{Readiness: domain.CompanionReadinessReady, AppliedRuntimeSnapshotID: &snapshot, ConfigHash: "config-hash"},
		session:    &domain.Session{ID: "session-1", RuntimeSnapshotID: snapshot},
	}
}

func TestCompanionGORequiresOperatorPrincipalInACLQualification(t *testing.T) {
	fixture := readyCompanionControlFixture()
	var dispatched []runtimecontrol.CueRequest
	handler := companionControlSurfaceHandler(projectACLModeQualification, fixture, func(_ context.Context, request runtimecontrol.CueRequest) {
		dispatched = append(dispatched, request)
	})
	handler(context.Background(), companionchannel.ControlSurfaceRequest{
		CompanionID: "companion-1", EventID: "event-1", Action: "GO",
	})
	if len(dispatched) != 0 {
		t.Fatalf("ACL qualification dispatched Companion GO without an attributable Operator grant: %+v", dispatched)
	}
}

func TestLegacyCompanionGOKeepsSnapshotAndAssignmentChecks(t *testing.T) {
	fixture := readyCompanionControlFixture()
	var dispatched []runtimecontrol.CueRequest
	handler := companionControlSurfaceHandler(projectACLModeLegacy, fixture, func(_ context.Context, request runtimecontrol.CueRequest) {
		dispatched = append(dispatched, request)
	})
	handler(context.Background(), companionchannel.ControlSurfaceRequest{
		CompanionID: "companion-1", EventID: "event-1", Action: "GO",
	})
	if len(dispatched) != 1 || dispatched[0].SessionID != "session-1" || dispatched[0].RequestID != "event-1" {
		t.Fatalf("legacy Companion GO dispatch = %+v", dispatched)
	}
	fixture.companion.Readiness = domain.CompanionReadinessBlocked
	dispatched = nil
	blocked := companionControlSurfaceHandler(projectACLModeLegacy, fixture, func(_ context.Context, request runtimecontrol.CueRequest) {
		dispatched = append(dispatched, request)
	})
	blocked(context.Background(), companionchannel.ControlSurfaceRequest{
		CompanionID: "companion-1", EventID: "event-2", Action: "GO",
	})
	if len(dispatched) != 0 {
		t.Fatalf("unready Companion dispatched GO: %+v", dispatched)
	}
}

func TestCompanionControlSurfaceIgnoresNonGOAndInvalidSession(t *testing.T) {
	fixture := readyCompanionControlFixture()
	fixture.session = nil
	var called int
	handler := companionControlSurfaceHandler(projectACLModeLegacy, fixture, func(context.Context, runtimecontrol.CueRequest) { called++ })
	handler(context.Background(), companionchannel.ControlSurfaceRequest{CompanionID: "companion-1", EventID: "event-1", Action: "STOP"})
	handler(context.Background(), companionchannel.ControlSurfaceRequest{CompanionID: "companion-1", EventID: "event-2", Action: "GO"})
	if called != 0 {
		t.Fatalf("unsafe Companion dispatch count = %d", called)
	}
}
