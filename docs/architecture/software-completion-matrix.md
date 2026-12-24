# StageCore software completion matrix

Reviewed on `integration/stagecore-rc`: Issue #486 and child Issues #487–#513,
the current source and tests, and the open PRs listed in
[`related-component-qualification-matrix.md`](related-component-qualification-matrix.md).
The latest local/remote SHAs, pending commits, exact-head CI state and recent
verification are recorded in the dated campaign checkpoints. This matrix keeps
software evidence separate from installed application and physical qualification.
Issue status and software status are separate: an open issue can have
implemented code, and a passing software test does not imply physical
qualification.

**SC-010 UI follow-up (2026-11-15):** the preset library now exposes a
localized `role="status"` message when a search returns no saved presets, and
hides it again when results return or the library is empty. Node and real
Chrome regressions cover both transitions; Node also verifies the Arabic
announcement. This improves discoverability but does not close the remaining
keyboard and target-compatibility gaps below.

**SC-008 execution follow-up (2026-11-15):** the nested compound Mixed-Cue
simulation fixture now has a JUMP regression that selects a Cue inside a linked
chain and asserts that only that Cue and its nested subtree execute, the
ancestor and sibling Actions do not replay, the rehearsal cursor moves to the
selected Cue, and the guarded physical executor stays unused. Normal and Race
runs pass; this adds execution evidence without changing the existing Partial
authoring/adapter acceptance status.

The authenticated Runtime HTTP regression now also covers GO through a nested
linked chain followed by a confirmed JUMP directly to an inner compound Cue.
It verifies the command receipt, executed Action set, rehearsal cursor and next
top-level Cue, then ends the session with STOP. The route, Runtime Control and
Cue Engine use only the `sim.test` adapter in this temporary database test;
normal and Race runs pass.

Runtime Control also has a nested STOP regression: the root and inner Mixed
Actions complete while the terminal linked Cue is held behind an 8-second
start delay; STOP returns promptly, cancels the GO and proves the terminal
Action never dispatches. Normal and Race runs use two simulated capabilities.

**Status key:** `Implemented` means the requested behavior is present in code
and has relevant automated checks; `Partial` means code exists but a stated
software acceptance condition remains; `Open` means a reproducible software
gap or missing implementation remains. Hardware is called out separately.

| SC | Requested behavior | Code and test evidence | Remaining software gap / acceptance | Components and hardware boundary |
| --- | --- | --- | --- | --- |
| SC-001 · #486 | Reliable Ableton cue delivery with traceable action outcomes across Hub → Companion → MIDI/OSC → Live. | First-party opt-in Lab integration exists in `tools/receiver-ack-lab/`: signed receiver gateway, application client, Max for Live patch/Live API bridge and Hub/Companion signed-ACK path. Mappings cover track mute/solo, gated arm/transport, exact Clip playback and bound Scene playback. Fake LiveAPI/gateway/Companion tests exercise scope, ACK, deadlines, rebinding, duplicates and reconnect; `node --test tools/receiver-ack-lab/*.test.js` passed 73 tests. Session Memory keeps transport-only evidence distinct. | **Implemented in software; installed integration pending.** Repeated mock/software failure cases pass, but no installed Live/Max version was exercised in this campaign and the reported production misses have not been diagnosed against a copied show. Do not equate application ACK with physical audio output. | Cue Engine, Companion, OSC/MIDI, Node for Max receiver. Only explicit allowlisted application operations are available. Installed Live/Max mapping, quantization and supervised non-show-set acceptance remain integration qualification; no production set changed. |
| SC-002 · #486, #501; #504/#505 | Keep authentication and tablet cues usable after an offline Pi cold boot or clock correction. | `internal/offlineclock/policy.go` has bounded policy tests; monotonic timing is used for elapsed durations. Open stacked Draft PR #504 adds read-only clock dashboard (`27454ad`, Go CI run `39030641841`); PR #505 adds correction preview only (`30ed31e`, run `39033942474`). Both Go 1.26/1.27 checks pass. `TestSessionExpiredDuringForwardClockCorrectionCannotBeReusedAfterCorrection` covers normal requests and passive stream validation, proving an expired browser credential remains retired after a fake wall-clock rollback and that the Owner can log in locally for a fresh session. `TestSessionRenewalRejectsCredentialExpiringDuringRotation` advances the fake clock while replacement token material is generated and proves that renewal rejects and retires the old credential. | **Partial.** The existing PR stack does not write the host clock or provide LAN NTP/RTC recovery; software simulation does not qualify an actual correction, WAN-off cold boot, tablet cookie behavior or reauthentication on Pi. Continue only missing workflow; do not duplicate dashboard/preview. | Hub clock, auth/session, TabletPlayer. Pi 4 RTC/battery and WAN-disconnected cold boot require isolated Pi and later hardware qualification. |
| SC-003 · #486, #503 | Edit Draft channels/aliases for assigned V2 DMX nodes; reject wrong-project, preparing, disabled or unassigned devices. | The `701cd7b` integration source had a confirmed PUT/DELETE legacy `device.ProjectID` guard. PR #503 (`69fc15b`, Core Go 1.26/1.27 run `39030208327`) supplied assignment-aware HTTP + Store checks and V1/V2, channel-add, cross-project and assignment-invariance regressions. Its three implementation/test commits are now on #534 at `e1212d2`; focused normal/Race tests and `go vet ./internal/httpapi ./internal/store` passed locally, and exact-head Core CI passed. | **Software fix present and CI-verified on #534.** PR #503 remains open and unchanged. Pi 4 physical channel-save/publish/rebind and safe-output acceptance remain. SHOW lock and runtime command fences are preserved. | Hub lighting configuration, device assignment, Store and Draft snapshots. Regression is SQLite/test-only; later Pi 4 + node + safe fixture qualification is still required. |
| SC-004 · #486, #500 | Move a Cue directly to a position and drag/reorder without changing Cue identity or links. | `internal/store/cue_reorder.go`, `internal/httpapi/operator_cue_reorder.go`, `cue-studio.js::moveCueToPosition`; reorder and stale-list/revocation tests cover atomic reindex and UI/API contract. | **Implemented in code.** Keep acceptance for large lists, concurrent edit conflicts and linked/composite references in the regression suite. | Store, Cue Studio, project access. No hardware required. |
| SC-005 · #486 | Optional operator labels and colors with useful defaults and non-color cues to meaning. | Cue display-label/color fields, Draft edit persistence and Cue Studio rendering exist; `internal/store/draft_cue_edit_stale_action_test.go` covers stale-edit label/color preservation. Store duplication asserts label/color survive Draft copies; Show Capsule round-trip asserts both survive export/import/materialization. `tests/operator_accessibility.test.js` verifies visible labels and supplemental underline markers. Chrome `TestBrowserCreatesNestedMixedCueChainInDraft` runs the nested Mixed Cue flow at 390×844, measures WCAG contrast against composited browser backgrounds, sends native Tab to the Cue Label field, checks a 3px `:focus-visible` outline, and confirms no page overflow. The current local test fixes dark theme for RTL and light theme for English LTR; both themes exceed 3:1 for every marker (dark: blue 3.24, green 3.57, amber 3.62, purple 3.58; light: blue 4.68, green 4.46, amber 4.41, purple 4.84). The remote `7df82f1` check exposed that a lighter palette fails on the Linux system-light background; the current palette passed focused local normal/Race and exact-head Core CI at `e1212d2`. | **Implemented in code and exact-head CI-verified.** Browser, persistence, copy, and capsule regressions cover non-color labels and every palette color. | Store, Cue Studio, import/export. No hardware required. |
| SC-006 · #486 | Configure and safely apply Rehearsal end actions. | `internal/runtimecontrol/rehearsal_outputs.go` plus `rehearsal_outputs_test.go` exercise configured managed-output shutdown with a test executor. | **Implemented in code.** Keep explicit semantics for audio/external OSC/VDMX and prove idempotent end/retry behavior; do not imply STOP is Blackout. | Runtime Control, Tablet/lighting/native visual safety adapters. Automated paths are simulated; installed outputs require hardware acceptance. |
| SC-007 · #486 | Preview lighting values and copy a tested value into a Draft Cue. | `lighting-authoring.js::readOperation` rejects blank/out-of-range levels, stale aliases and non-integer/out-of-range fade times instead of silently coercing them; stale alias/device/capability API errors map to localized remedies. `tests/lighting_preview.test.js` exercises the actual reader/error mapper. `TestLightingCueActionRejectsInvalidValuesAliasesAndDeviceAssignments` proves the API rejects forged values, stale aliases, disabled nodes and unavailable capabilities before creating target aliases. `TestPreflightWarnsWhenDraftLightingDiffersFromPublishedSnapshot` fingerprints Draft versus immutable Snapshot lighting, names the Snapshot and preserves runtime binding to it. Chrome-backed `TestBrowserLightingPreviewCopiesValuesToDraftWithoutDispatch` simulates continuous levels and blackout, rejects copying an unmapped channel, recovers after selecting a configured channel, saves the copied value into a Draft Cue, and verifies there are no preview requests, runtime Sessions or Published Snapshots. A delayed-translation browser case switches Projects mid-save and proves the pending Cue write cannot cross into the destination Project. A delayed Lighting-model response from the source Project is also released after loading the destination, and must not replace its view. | **Partial.** Preview recovery, preview-to-Draft, in-flight save fencing and stale model-response fencing are qualified. Broader editor behavior across Project reassignment remains open; physical DMX output remains separate. | Lighting authoring, controller API, preflight, snapshot publisher. Automated tests are local/API simulation only; physical DMX output is separate. |
| SC-008 · #487 | Guided unified Cue creation/editing for all Mixed Cue action types. | `internal/operatorweb/static/cue-studio.js`, shared Cue API and composer provide typed authoring alongside specialized Tablet/lighting workspaces. A red-first regression verifies that visible OSC/MIDI edits preserve unknown parameter fields and per-argument OSC metadata. `tests/cue_studio_roundtrip.test.js` executes actual create/edit handlers, reopens payloads, and previews a three-level linked group with five action types. Chrome-backed `TestBrowserCreatesNestedMixedCueChainInDraft` drives the rendered Cue Studio picker/editor, creates three Draft Cues linked across three levels with six ordered Actions and five distinct capabilities, and verifies delays, link IDs and stored ordering in temporary SQLite. It then reopens the parent, edits its name, and verifies both Action IDs and the nested link survive. All targets are SIM; the test does not publish or run Cues. | **Partial.** Isolated browser authoring, edit persistence and nested-chain contracts now pass for the tested capabilities. Complete keyboard/touch/layout acceptance for every adapter and persistence checks through restart/restore. | Cue Studio, Cue APIs, Tablet/lighting/MIDI/OSC/visual action editors. Chrome, SQLite and a simulator alias only; no hardware or output actuation. |
| SC-009 · #488 | Undo/Redo and recoverable Draft editing history. | Cue Studio keeps a bounded in-dialog history for the full Mixed Cue form and native text history. Migration 55 persists Hub recovery with generation fencing; unsaved new Cues recover by User/Project before they have an ID. Browser-local per-editor revisions are keyed by User/Project/Cue and survive closing a tab while offline; matching baselines can be restored, while changed baselines remain review-only. Versioned sessionStorage records migrate to localStorage. Tests cover offline tab-close recovery, account/Project/Cue isolation, stale-base review without applying edits, damaged records, cross-tab late writes, and unsaved new Cues. Migration 59 adds up to 20 named checkpoints per User/Project/Cue. Migration 60 adds a persistent 50-event per-user/per-revision Draft history for Cue create/edit/delete/duplicate/reorder and Assistant Cue proposals. Store restores Cue/Action IDs, fields, linked metadata, ordering and deleted-Cue checkpoints transactionally; revision/hash and checkpoint guards reject stale history, and SHOW configuration lock remains enforced. Migration 65 adds a separate persistent 50-event per-editor Route history for create/edit/delete, including Route/RouteAction IDs and full Route parameters; it records in the same SQLite transaction as the Route mutation, validates revision-bound input/output/Cue references on restore, and rejects changed Route state. Migration 66 adds a separate persistent 50-event per-editor Input history for create/edit/delete, atomically recorded with the Input mutation; Undo/Redo restores stable Input identity, rejects out-of-band changes, and refuses removal while a Route references the Input. Project-edit API controls are `no-store`, editor-scoped and Draft-only, with visible Input Undo/Redo controls. Migration 67 adds separate persistent 50-event per-editor Output history for create/edit/delete, atomically recorded with the Output mutation; Undo/Redo restores stable Output identity, rejects out-of-band changes, and refuses removal while a Route action references the Output. The Configuration page now exposes Output Undo/Redo and safe confirmed delete. The optional history API requires ProjectEdit and rechecks the session/grant; bilingual Draft-only controls appear in Routing & Machine Roles. Tests cover Cue and Route identity restoration, Route create/edit/delete Undo/Redo, editor isolation, out-of-band conflict, active SHOW lock, Assistant Route batch history, API behavior and immutable Published Snapshots. | **Partial.** Cue, Route, Input and Output histories remain separate stacks; cross-entity authoring such as a mixed Assistant batch is not undone as one unit, and Targets still have no durable Undo because alias configuration can contain inline credential-like fields, and copying them into history would extend their retention; target history needs a secret-safe retention design. Cue Undo is rejected when an external Route/rehearsal reference or changed named checkpoint makes Cue removal unsafe. State Backup/Restore now verifies Cue, Route, Input and Output histories survive and remain usable after restore, including stable Cue/Action, Route/RouteAction, Input and Output IDs. Real-Chrome `TestBrowserCueDraftHistoryKeyboardUndoAndTouchRedo` and `TestBrowserRouteDraftHistoryKeyboardUndoAndTouchRedo` cover persistent controls with Meta+Z Undo, Meta+Shift+Z Redo, touch Redo, narrow RTL layout, no page overflow, and confirmation that shortcuts focused in text fields do not traverse history. Branch-after-Undo regressions preserve access to earlier events in Cue, Route, Input and Output stacks. Configuration keyboard shortcuts now resolve to the active Input, Output or Route card; real-Chrome Meta+Z and Meta+Shift+Z acceptance verifies Input/Output stack isolation, stable IDs after Redo and accessible keyboard-shortcut labels. Mixed linked-Cue browser acceptance seeds a parent with parallel OSC and delayed sequential MIDI Actions linked to a Lighting Cue, then verifies Undo removes only the parent and Redo restores its Cue/Action IDs, modes, delay and link policy; after a full page reload the same Draft rows and persisted Undo state return. `TestBrowserCreatesNestedMixedCueChainInDraft` additionally verifies dialog-local Undo/Redo across Cue name, Action mode and linked-child selection; it simulates an offline recovery endpoint and restores a browser-local Mixed-Cue name, Action mode, advanced payload with an opaque field, Action ID and removed Cue link across a browser process restart using the same isolated profile. A fresh browser session is confirmed, the persisted Draft remains at its saved payload until explicit Save, and a concurrent saved edit then marks the candidate stale, exposes it read-only and leaves newer Cue fields untouched. `internal/update/TestIsolatedUpdateRollbackRestoresDatabaseAndPublishedSnapshot` forces candidate-only database writes and a failed postflight, then verifies SQLite integrity, immutable Snapshot bytes, restored ACL grants, and usable Cue/Route Undo and Redo with stable IDs. The browser recovery flow includes explicit local close, cross-tab change notifications, stale-generation review, UTF-8 size checks and latest-only pending writes. Tests in `tests/cue_recovery.test.js` cover lost acknowledgements, failed storage, checkpoint races and session renewal. The browser exercise in `internal/httpapi/testdata/mixed_cue_browser.js` requires the retained copy to survive local close before the browser restart. This covers editing in an already loaded workspace. Opening a fresh client with the Hub unreachable and queuing live controls are outside this flow. Broader stale-baseline variants remain open. | Cue Studio, Routing configuration, Store, SQLite and Project authorization. No hardware required. Tests use Draft databases and simulated records; published Snapshots and production ACL remain unchanged. |
| SC-010 · #489 | Reusable Actions and Cue presets with independent IDs and safe target remapping. | Migrations 56 and 62 and `internal/store/cue_action_presets.go`, `internal/httpapi/operator_cue_action_presets.go`; project/user-scoped Store/API/revocation tests. Presets have a bounded optional description and Cue Studio previews and searches that text with saved content. The existing single-action JSON shape remains unchanged; named multi-action Mixed-Cue presets store ordered action arrays in the same column. Insert creates fresh Action IDs and deep copies. The local library searches nested target/capability/parameter data. Missing Mixed-Cue actions sharing an old target are grouped into a lazily rendered selector for configured current-Project targets; remapping only affects the new Draft copy and warns to verify compatibility. Node tests cover Lighting, MIDI, OSC and Tablet actions, repeated insertion, search, per-target mapping and save payload; Go API tests cover single/multi readback, description persistence/bounds, ordering, fresh identities and ownership/revocation. Real-Chrome `TestBrowserCopiesMixedActionsAcrossProjectsAndMapsTargets` uses native CDP input to type the preset name and description, Tab through Save, and activate it with Enter; it saves the selected Lighting+OSC pair, types a nested-target search with native letters and clears it with Backspace, checks the saved description and payload, opens preview with Enter, Tabs to Insert and activates it with Enter, then verifies ordered copies with fresh Action IDs in an unsaved Draft and its discard guard. It continues the independent cross-Project clipboard remap/touch-Apply flow without publishing or dispatching. | **Partial.** Missing targets remain advisory if left unchanged. Cross-Project/shared-library import is optional future work in #489; native keyboard acceptance covers name/description entry and Save, search typing/clearing, and preview-to-Insert. Broader keyboard acceptance for remaining controls and target compatibility remain open. | Cue Studio and Store. Offline software tests; no hardware required. |
| SC-011 · #490 | One-click, offline show-readiness Preflight with operator-level remedies. | `internal/preflight.Service.Evaluate` validates published Snapshot status, Project/revision identity, manifest hash/schema and validated revision; evaluates required role/capability/config/Snapshot readiness, execution-environment readiness, required media and storage. Hub assembly wires advisory offline-RTC evidence; MIDI Actions are checked against assigned Companion destination inventory, including missing, ambiguous, stale-index and unavailable names, with explicit inventory-only evidence. It compares the current revision's lighting bindings with the selected immutable Runtime Snapshot and reports drift as an advisory warning with a configuration link. RTC guidance explains local sign-in/session impact; a timestamped JSON report exports the already evaluated result without a second read. Preflight/service/environment/MIDI/report tests cover pass/warn/block, mismatch, export and non-actuation paths. | **Partial.** Reconcile other relevant Draft/readiness evidence where trustworthy, add remedies for remaining offline dependencies, and verify freshness/degraded behavior across all evidence sources. Installed Ableton/Max execution readiness still needs explicit ACK or an attended test; inventory and network observations do not prove output. | Hub, Companion, device inventory, media/Snapshot, MIDI, lighting configuration. Software simulation first; installed app, real links and physical device readiness remain hardware/integration qualification. |
| SC-012 · #491 | Fast Cue search/filter/navigation on long lists without changing execution order. | `4352f67` adds client-only search across number, label, name, notes, nested linked actions/targets and multi-filters for action type (including Mixed), enabled state and linked/group state. Search preferences are saved per Project. Node tests cover nested chains, Mixed, combined filters, project isolation, malformed storage and order preservation; `tests/cue_list_filters.test.js` covers a 120-Cue/240-Action linked list. Chrome accepts a 123-Cue list, searches a late-list Cue and an Action inside a three-level Mixed chain, combines Mixed/Linked filters, clears them, and verifies original row order. The overlapping legacy SC-008 search/filter strip was removed from Cue Studio; Draft-history browser acceptance asserts exactly one search field remains, while Inspector navigation and type badges are preserved. Native CDP keyboard input searches and clears the long list, selects Mixed and Linked filters with Home/ArrowDown/Enter, traverses controls with Tab, and activates Clear with Enter in compact 390px RTL and LTR; both paths restore all 123 Cues in original sequence. Native CDP touch also clears the combined filters. RTL/LTR responsive measurements cover 390–1440 CSS px without page or Cue-list overflow. | **Partial.** Compact RTL/LTR native keyboard and touch interaction are covered; add error/readiness filters only if a trustworthy source exists. Current search/filter state does not change execution order, Draft or Snapshot. | Cue Studio, Operator UI. Chrome, temporary SQLite and simulator alias only; no hardware or output actuation. |
| SC-013 · #492 | Explain a Draft Mixed/linked Cue execution plan without actuating hardware. | `cueInspectionTimeline` builds a local Draft-only dispatch schedule across linked Mixed Cues, independent GO-relative Cue delays, action start delays, SEQUENTIAL/PARALLEL/PARALLEL_BARRIER joins, authored `fade_ms`, timeouts, target-map unknowns, and fail-soft/`FAIL_CUE` behavior. Operator-selectable simulations cover a virtual offline target, missing Companion for known MACHINE_ROLE targets, missing DMX for lighting actions, and fixed assumed per-Action latency. The UI explicitly separates simulation from dispatch, application ACK and physical observation. Node tests cover nested branch timing, barriers, fault reasons, strict/fail-soft behavior and prove the planner has no API path; Go Cue Studio contract and `go vet` pass. Chrome `TestBrowserCreatesNestedMixedCueChainInDraft` opens the rendered Draft Inspector for a three-level Mixed chain, verifies all six nested Actions and simulates a virtual offline target; an offline-target scenario blocks all six Actions; a missing-DMX scenario blocks only the Lighting Action; and test-only MACHINE_ROLE metadata makes the missing-Companion scenario block all six. All three previews make no fetch or GO/STOP/Blackout request. | **Partial.** The rendered Draft interaction and browser simulations for offline target, missing DMX and missing Companion are qualified; the Companion case uses test-only Machine Role metadata and makes no connectivity claim. Assumed latency remains hypothetical, and target metadata/readiness freshness and fade semantics beyond `fade_ms` remain open. | Cue Studio, Cue Engine and Digital Twin. Planner tests use in-memory Cues and loaded configuration metadata only; simulation does not call execution APIs or actuate hardware. |
| SC-014 · #493 | Cue Inspector with concise action/link/timing/readiness details and safe quick edits. | `cue-studio.js::cueInspector` provides Draft label/note quick edit, Previous/Next navigation and focused `J`/`K` Inspector shortcuts that ignore editable fields and modifier/composition keys. Chrome accepts a 123-Cue list, opens its first Inspector with native emulated touch, searches and filters without changing sequence order, exercises native `J`, `K`, and Enter navigation, moves focus to each selected Inspector, scrolls it into view, verifies its Action context, and checks disabled list-boundary controls. It opens a three-level Linked Mixed Cue inspector, verifies five capability summaries and linked Cue notes, and simulates the offline-target scenario across six Actions with no network request or GO/STOP/Blackout request. The test edits label/notes through the Draft API, re-reads SQLite, confirms notes render, and verifies Action IDs, capability types and nested links remain intact. A temporary Published Snapshot is created in isolated SQLite, then the browser edits only its successor Draft and checks the exact Snapshot ID, revision, content hash, status and manifest remain unchanged. The Cue list switches to labeled cards through 1080px and retains native table layout at 1440px. The Chrome gate explicitly emulates 390×844 at launch and checks list/document overflow, seven field labels, table semantics, linked Group visibility and Inspector navigation at 390, 720, 768, 1024 and 1440 CSS px in RTL and LTR; its 200% zoom captures use a 720px CSS viewport and DPR 2 without overflow. SC-017's active-SHOW browser gate pins the workspace to Runtime with no Cue Inspector route. | **Partial.** Cue-list horizontal overflow is closed in the tested browser layouts. Complete the all-route visual/screenshots and zoom audit beyond Cue Inspector; physical Android remains hardware qualification. | Cue Studio, validation, responsive Operator UI. Chrome + temporary SQLite + simulator alias only; isolated baseline Snapshot, no runtime session or physical output. |
| SC-015 · #494 | Real Rehearsal report distinguishing Hub dispatch, Companion receipt and externally observed execution. | `internal/sessionmemory` returns project-scoped Cue/Action traces and ACK-derived delivery evidence; `TRANSPORT_ONLY` stays `EXTERNAL_EXECUTION_UNKNOWN`. The local follow-on adds a whitelisted session/safety/device/Companion/simulation event timeline, warning categories/counts without raw warning text, event-category filtering, sanitized JSON export and same-type/same-Project comparison. Comparison pairs Action IDs within Cue ID and repeated-Cue occurrence order, and displays current/compared capability+target, result, ACK-derived evidence, latency, safe error code and unmatched rows. Node and browser regressions cover the 12-column action trace, one-sided rows, recorded-ACK wording, sanitized exports, and separate Stage Device and Companion transport evidence. | **Partial.** Stage Device and authenticated Companion Hub socket transitions are now recorded under the active assigned-role Project, included only within that Project's Session time window, and shown separately from command events. Companion events capture generation and fixed disconnect reasons for socket close, Hub restart, session revocation, connection replacement and Project-scope change. Session Memory projects only allowlisted identifiers/state/reason, caps combined transport history at 500 with an incomplete-history flag, and uses separate partial Project/time indexes for Stage Devices and Companion (Migrations 63–64). These events prove Hub socket transitions only; they do not prove Companion app readiness, adapter endpoint health, ACK, or physical output. Do not infer connectivity from command attempts; keep external execution unknown unless explicit ACK/readback evidence exists. | Runtime Control, Event Store, Companion and adapters. Timeline and comparison use recorded events only; actual Ableton reception, endpoint connection state and output confirmation require adapter evidence/supervised integration. |
| SC-016 · #495 | Copy/paste/duplicate Actions between Cues with safe independent identity and remapping. | Cue Studio uses a session-local clipboard bound to the current editor User session; it can paste into another Project. Single and multi-selected Mixed-Cue copies preserve order, typed payload, delay/timeout, error policy, execution mode, priority and enabled state; paste clears Action IDs and deep-clones each insertion. Cross-Project paste copies Action data only, never device/target configuration. The bulk target-map dialog groups copied Actions by source target and applies a selected destination logical target only to the current Draft; same-name defaults still require explicit Apply and a compatibility warning. Pending mapping is fenced to the destination editor User and Project and discarded when its Draft cards detach. Node tests cover clipboard identity/session isolation, Mixed-Cue ordering, and target-map application. Chrome `TestBrowserCopiesMixedActionsAcrossProjectsAndMapsTargets` copies Lighting+OSC Actions from one temporary Project Draft to another at actual 200% browser zoom in RTL and LTR, verifies the 720px CSS viewport has no document/dialog overflow and the Apply control stays inside the modal, maps both configured targets, verifies fresh identities and preserved payload/ordering, confirms source and destination aliases remain separate, and asserts no publish/runtime operation. Native CDP Enter on an incomplete target selector leaves the dialog open; the target-map fixture applies its destination choices through the actual emulated touchscreen at the visible Apply control. No system clipboard permission, publish, runtime dispatch or hardware is used. | **Partial.** Configured target compatibility remains operator-verified before publishing; native arrow-key selector behavior, touch-based selector choice, and the wider LTR authoring workflow remain to be qualified; the headless fixture does not claim these paths from programmatic option selection. | Cue Studio and Draft Store. Offline software and real-browser fixtures only; no hardware required. |
| SC-017 · #496 | Clear Design/Rehearsal/Show workspaces that expose only appropriate controls. | Existing Operator workspaces, session mode/role gates and Workspace Profile state; when Dashboard/runtime identifies an active SHOW, the Operator returns to Runtime, hides the sidebar and profile control, and skips a remembered authoring page. Runtime retains GO, STOP and Emergency Blackout. `TestShowSessionPinsOperatorToRuntimeWorkspace` checks the contract and runtime controls. Chrome-backed `TestBrowserShowWorkspacePinsRuntime` uses temporary SQLite and a simulator-only adapter to verify a remembered Cues page cannot escape an active SHOW and all safety controls render; normal `runtime/stop-session` runs with a no-op managed-output safety seam and verifies each Session completes. In RTL, real temporary Owner/Technician/Operator/Viewer logins exercise Cues, inactive Runtime and active SHOW at 390×844, 768×1024 and 1280×800 with no horizontal overflow; native CDP Enter and emulated touch navigate to Cues/Runtime for all roles at 390×844 with visible keyboard focus. Technician and Operator can exit isolated SHOW Sessions; Viewer cannot edit or use SHOW GO/STOP/Blackout; Owner safely exits the Viewer-seeded SHOW. The browser confirms only `runtime/stop-session` API mutations. Role/SHOW-lock API tests also cover server-side write gates. `TestBrowserWorkspaceProfileEnterDoesNotDiscardEditorDraft` uses real native Enter on an unsaved custom-profile name and proves the editor remains open and device-local storage stays unchanged until explicit Save; no Hub API is called. | **Partial.** Browser acceptance covers all roles, keyboard/touch navigation, and three target viewports for Cues/Runtime. Workspace Profile Enter/Save is now covered; extend qualification to the other workspace routes and complete physical tablet acceptance. UI hiding remains presentation-only; backend permissions and runtime fences remain authoritative. | Operator shell, runtime, auth. Chrome/API/database fixtures, real test-account sessions, simulator-only adapter and explicit stop-safety seam are temporary/local; no Cue is executed and no hardware or live output is used. Final operator and hardware acceptance remain. |
| SC-018 · #497 | Responsive layout, screen-space and accessible density across desktop/tablet. | Responsive CSS breakpoints and mobile/touch StageAudio/tablet surfaces exist; `tests/operator_accessibility.test.js` verifies the global `:focus-visible` outline for interactive controls. Chrome acceptance verifies horizontal scrolling for Session Memory and prepared Project access at mobile RTL. `TestBrowserCreatesNestedMixedCueChainInDraft` measures the rendered Cue list/Inspector in RTL and LTR at 390×844, 720×900, 768×1024, 1024×768 and 1440×900; all ten views have no document-level horizontal overflow and keep Inspector navigation visible. Its separate real-Chrome zoom run sets the isolated profile to actual 200% browser zoom on a 1440px window, verifies `innerWidth=720` and `devicePixelRatio=2`, and repeats the Cue Inspector visibility/overflow check in RTL and LTR. The Owner Project Access prepared-grant form now has the same actual 200% Chrome check in RTL: `innerWidth=720`, no document or form overflow, warning and Save remain visible, and the unsaved OPERATE selection triggers zero API mutations. Project Files search/clear is checked at actual 200% Chrome zoom, 720 CSS px, Arabic RTL and English LTR, with no page overflow. Both synthetic Project Files views now retain actual-zoom screenshots in [`evidence/sc018-project-files/`](evidence/sc018-project-files/), captured by the same browser gate. Workspace Profile and shared Appearance dialogs are checked at actual 200% RTL and LTR with a 720px CSS viewport: the document fits in both directions and each Save/Close action remains fully inside its dialog; screenshots are retained in [`evidence/sc018-workspace-profile/`](evidence/sc018-workspace-profile/). The first measured RTL views exposed clipped sticky action bars in both dialogs; the shared `.dialog-actions` rule now keeps them within the dialog scroll frame. Captured screenshots and measurements are retained in [`evidence/sc018-cue-inspector/`](evidence/sc018-cue-inspector/), [`evidence/sc018-project-access/`](evidence/sc018-project-access/), and [`evidence/sc018-workspace-profile/`](evidence/sc018-workspace-profile/). The first measured 1024px layout exposed the five-column Cue filter minimum-width overflow (document width 1087px); `app.css` now switches those filters to two columns through 1080px, and the same real-Chrome geometry gate passes. At 390/720/768px the Cue table remains internally horizontally scrollable; at actual 200% its measured client/scroll widths are 660/720px RTL and 660/794px LTR. | **Partial.** The evidence covers Cue list/Inspector, Project Access, Workspace Profile and Appearance, and previously covered Session Memory, not a route-by-route visual inventory. Capture/retain annotated screenshots for additional workspace routes and verify action visibility, density and contrast in those views. Physical tablet fit remains hardware acceptance. | All Operator web workspaces. Browser/emulator only; physical tablet fit is deployment acceptance. |
| SC-019 · #498 | Preview by default; explicit reversible adoption of rehearsal timing into learning. | F-028 timing intelligence, rehearsal purpose/approval API and timing review UI (`internal/timingintelligence`, `internal/store/timing_intelligence.go`, `memory.js`); focused service/store tests. `TestNewRehearsalTimingRequiresReversibleApproval` covers Preview-by-default, active timed approval pending stop, post-stop learning, repeated approval without duplicate samples, AUTO/EXCLUDE reversal, and identical raw observation records before/after approval changes. Runtime exposes timing-review navigation to Owner/Technician for every active Rehearsal and a remembered ended Rehearsal, including Preview; the button only opens Timing, where explicit reversible selection remains the sole approval write. `TestBrowserShowWorkspacePinsRuntime` seeds a temporary active Preview, verifies Owner and Technician navigation, opens the Timing page without an approval write, stops it through the simulated safety seam, and verifies the stopping Technician retains review navigation. Explicit capture Pause/Resume mutations are qualified separately under SC-020. Active SHOW lock is covered by `TestSelectionMutationFailsClosedDuringActiveShow`; only approved timings change learned sample counts. | **Implemented in software; edge-qualified.** The browser gate covers active Preview navigation for Owner/Technician and ended Preview revisit for the stopping user. Extend broader rehearsal summary/revisit UX acceptance. An active INCLUDE remains pending until the rehearsal is completed or intentionally stopped. | Runtime Control, timing intelligence, Store, Operator UI. Temporary SQLite and simulator-only API fixture; no output dispatch or hardware. |
| SC-020 · #499 | Pause/resume timing capture independently of Cue playback. | `internal/store/timing_capture_pause.go`, `internal/timingintelligence`, bilingual timing controls and pause/resume event logic. Lifecycle test closes/reopens SQLite during an active paused Rehearsal, proves repeated Pause is idempotent, simulates a wall-clock jump, preserves raw observations, reanchors on the first post-Resume Cue and learns the following 2-second transition. A Runtime Control/Cue Engine regression completes a simulated GO while paused and confirms its raw timing observation is excluded from learning. HTTP tests verify Owner + CSRF can pause and reject Viewer/missing-CSRF mutation. Chrome `TestBrowserShowWorkspacePinsRuntime` is wired to the real Timing service in the temporary harness; it loads an active Preview's capture control, uses emulated touch to Pause then native Enter to Resume, observes each persisted state, rejects any implicit approval write on page open, and asserts exactly two capture updates in the API trace. Package tests, focused Browser Race and Vet pass. | **Implemented in code; lifecycle and focused browser acceptance pass.** A privileged role can pause/resume capture independently while Cue playback continues under the existing engine regression. Recheck only if Timing page wiring changes; Pi clock qualification remains separate, and the simulated wall-clock jump is not an OS clock-write test. | Store, Runtime Control, Cue Engine, timing UI/API. Temporary SQLite/API fixture, simulated Session and no output dispatch; no hardware or wall-clock change. |
| SC-021 · #502, #506–#508 | Offline local two-deck StageAudio, selectable wired/Bluetooth output and authenticated phone UI. | Open stacked Draft PRs #506 (`3783fdd`, Go run `39035955572`), #507 (`c9440fe`, run `39037378296`) and #508 (`df13c0d`, run `39038867865`) implement engine, output selection and Operator controls. Each has Go 1.26/1.27 CI green. Current integration source also contains StageAudio controller/client/media/show-fence tests. `TestMPVBackendOwnsTwoPrivateProcessesAndCleansUp` launches two fake mpv subprocesses, exchanges only local Unix-socket JSON IPC, surfaces command rejection, reaps both children and removes its private socket directory; the second-deck startup-failure regression proves cleanup of the first deck's resources. `TestMPVBackendMissingBinaryStaysDisabledWithoutRuntimeArtifacts` verifies absent mpv returns the explicit disabled error and creates no runtime files. | **Partial.** Process and absent-binary contracts are host-tested with a fake mpv/PATH. Qualify real mpv startup/exit and sidecar lifecycle, offline file behavior, reconnect/authority loss and output-switch behavior on target ARM64; physical Pi audio acceptance remains open. | Hub StageAudio API, `cmd/stagecore-audio`, mpv/BlueZ, Operator UI. Requires isolated Pi 4 for actual mpv/audio stack, plus analog/Bluetooth output, speakers and supervised listening/STOP tests. |
| SC-022 · #509, #512 | Rename Project without changing stable runtime identities. | `internal/httpapi/operator_projects.go`, `app.js::renameProject`, `operator_project_rename_test.go`; Unicode and duplicated-project rename preserve IDs. Migration 61 narrows the active-SHOW project-row lock to allow only a name plus timestamp update. `operator_project_rename_show_test.go` verifies the active session, published Snapshot and Cue identities remain intact and that unrelated Project-row writes stay locked. | **Implemented in code.** Concurrent rename conflict/last-writer semantics remain to be specified and accepted. | Project API, Store, SQLite migration, Operator UI. No hardware required. |
| SC-023 · #510 | Project-named workspace for media/files, backed by Vault metadata and immutable content. | `internal/projectaccess/project_files.go`, project-file routes/UI, Vault media/assets, duplicate and file contract tests. `WithScopedProjectMediaUpload` adds an opt-in raw streaming endpoint requiring a live `media.upload` grant and CSRF; filename headers are decoded and reduced to basenames, MIME syntax and known-extension category agreement plus a 1 GiB request ceiling are checked, bytes stream through a revalidating reader into Vault staging, SHA-256 identity is registered as managed Project media, and failed/revoked imports remove unreferenced objects. The Files UI offers one-file uploads only when that Project's live grant and the separate upload option are both present. The scoped workspace response includes project-wide entry count and logical byte total across immutable file versions; content-addressed blobs may be physically shared. The bilingual Files page displays project-wide totals separately from current-page categories. Bounded server-side search matches asset names or original filenames; wildcard characters are literal, controls and queries over 128 Unicode characters are rejected, cursors are bound to the normalized query, and the whole-Project usage summary remains unchanged while results are filtered. `TestScopedProjectFilesSearchMatchesNamesAndBindsCursor` covers name/filename matching, literal `%`/`_`/backslash, stable project-wide totals, normalized-query cursor paging, cross-query cursor rejection and invalid bounds. The revoke-at-response test also verifies `match_count` is suppressed after a live grant or session is revoked. The HTTP route test checks search and invalid-length rejection; `tests/project_files.test.js` checks the bilingual search UI, and `TestBrowserScopedProjectFilesShowsUsageAndPageCounts` drives actual Chrome search/clear in Arabic RTL and English LTR at actual 200% zoom (720 CSS px), with no document-level overflow. `TestScopedProjectFilesIsEmptyInitiallyAndFollowsProjectIdentity` verifies empty, populated, duplicated and renamed workspaces; `TestProjectFileWorkspaceBoundsUnpagedListing` verifies safe cursor pagination. `TestScopedProjectMediaUploadRequiresExplicitLiveGrantAndStoresManagedContent` verifies default-off registration, CSRF, malformed/mismatched type and name denial, path stripping, Vault byte identity, Project list/download and cross-Project isolation. `TestScopedProjectMediaUploadStopsOnRevocationAndBoundsRequest` verifies streaming stops on grant revocation without retaining the object and rejects declared oversized uploads. Capsule content remains bound to the selected immutable Runtime Snapshot: all media versions referenced by that Snapshot, including optional Machine Role media, are considered; unreferenced, draft and tablet-only versions are not silently included. `TestSelfContainedCapsuleWarnsAndOmitsUnreferencedProjectFiles` verifies the warning/count and exclusion. `TestSelfContainedMaterializePreservesExecutionEnvironmentAndExtensionAssets` round-trips a content-bound execution-environment project file, a captured environment snapshot object, a capability-selected installed extension software package, and an OSC target Alias with its ProjectConfig through a self-contained Show Capsule; import intentionally clears the device-local `TargetRef` so the restored Project requires host-specific remapping. `TestDuplicateProjectAuthoringProjectWideSettingsAndMedia` verifies duplicate Projects remap typed media, Machine Role and live-source identifiers while preserving literal filename/configuration values that happen to equal source UUIDs. `TestManagedVaultObjectAndSQLiteMetadataSurviveReopen` verifies Vault/SQLite reopen and integrity. | **Partial.** Search/list/upload remain qualification-only and are not assembled in production. MIME and filename-category agreement are checked, but file bytes are not semantically decoded; optional “include every workspace file” portability is not offered, so unreferenced files must be transferred separately from Project Files. Per-Project quotas and delete/retention/ref-count UX remain open because #510 specifies no quota allocation policy; do not invent an admission cap. Existing disk-health signals are global storage/Preflight warnings, not per-Project quotas. Full end-to-end ACL/copy coverage remains. Keep one Vault content authority and reject loose project-independent files. | Project API, Vault, Media, export/import, Tablet/StageAudio. SQLite/content-hash tests; actual media output requires devices. |
| SC-024 · #511 | Simple Owner-managed Project permissions, enforced at every Project/Vault/runtime/realtime boundary; production stays disabled. | `internal/projectaccess/access_level.go` maps View/Edit/Operate and Manage to scoped capabilities, with NONE removing membership; the opt-in Owner API reads/reports `access_level` alongside explicit fine-grained `permissions`. Service/HTTP tests cover mapping, active and disabled-user revocation, Viewer denial, independent STOP/Blackout grants, audit, and `PREPARED_NOT_ENFORCED`; `TestQualifiedShowGOStopAndBlackoutUseIndependentGrants` exercises distinct SHOW permissions through simulated HTTP/runtime dispatch. Real-Chrome `TestBrowserOwnerProjectAccessEditorStoresPreparedLevel` uses temporary SQLite and the optional API to save an `OPERATE` grant, reads back its required permissions, then saves `NONE` and proves the five test permissions are denied. CDP Tab/Enter events traverse the form and activate Load/Save twice; native keyboard type-to-select now chooses OPERATE/NONE in the real browser and enables the guarded actions; focus returns after each async request. The ≤560 px RTL check verifies stacked fields/no page overflow/3px focus outline and emulates touch to open Security; actual 200% Chrome zoom now also verifies the RTL Owner warning, prepared Project grant form and Save control fit a 720px CSS viewport with no page/form overflow, and that preparing OPERATE causes zero API mutations; screenshot and setup are retained in [`evidence/sc018-project-access/`](evidence/sc018-project-access/). It is not physical Android acceptance. Route-inventory hash/dynamic-registration tests guard reviewed paths. `TestQualifiedProjectRoutePermissionMatrix` runs no-op isolated probes for every mapped Project route: exact grants succeed, removing a required capability denies, and access cannot cross Project IDs. `TestQualifiedOwnerRouteMatrix` verifies every mapped Owner-only route accepts Owner and rejects Operator. Neither probe invokes business handlers. `TestQualifiedPluginAdministrationOwnerMatrixForEveryRegisteredRoute` mounts no-op handlers behind the actual Owner plugin guard and verifies Owner/Operator outcomes for all 26 unique patterns in the 28 extension/plugin registrations (catalog sync and bundle import each register twice); business handlers and asynchronous effects are deliberately outside this probe. `/api/v1/events` emits only `session.ready` and keepalive with exact-session fencing and no Project payload; tests assert exact safe fields and close the stream after logout. Companion upload checks the issuing browser session and optional Project grants around bounded transfers/receipts. Runtime intent binds active Session to Project/Snapshot; delayed GO/JUMP revocation tests and owner-only blackout-clear rules are covered. A dispatch-fenced Script Action polls live authority while a child runs and cancels it after observed revocation; delayed local-side-effect regression coverage passes. This is best-effort and does not guarantee subprocess-tree termination or retract prior effects. Scoped StageAudio status/runtime errors, active-SHOW lock responses, and unconfigured-command paths now recheck live Project grants before returning service-state details; red-first revocation tests prove these responses are hidden and no sidecar dispatch crosses the boundary. F-025 execution-environment Vault-status and snapshot list/detail/diff Store errors recheck the live `media.read` grant before returning failure state; red-first temporary-SQLite tests cover Vault status and snapshot-list revocation. Snapshot list/detail/diff now recheck the live ProjectView/session before returning Environment or Snapshot scope mismatch and incompatibility outcomes; red-first three-route SQLite regressions revoke MediaRead at delivery and prove the client sees only `PROJECT_NOT_FOUND`. Execution-environment manifest and Machine Role list errors, plus rebuild-plan GET Store errors, recheck the live `project.view` grant; red-first temporary-SQLite regressions prove revoked operators receive scoped 404 responses instead of Store failure details. Rebuild-plan setup rechecks the live route grant when its Environment manifest read fails, on GET, seed, update and delete; red-first temporary-SQLite coverage proves the revoked GET returns only `PROJECT_NOT_FOUND`. A foreign Environment manifest whose Revision does not match the qualified route now rechecks the live grant before returning the mismatch 404; red-first two-Project SQLite coverage revokes `ProjectView` at that boundary and proves the response contains only `PROJECT_NOT_FOUND`, without revealing `EXECUTION_ENVIRONMENT_NOT_FOUND`. The shared Project/Revision loader also rechecks the route grant before returning its cross-Project Revision mismatch; red-first temporary-SQLite coverage revokes `ProjectView` after the mismatch is detected and proves the response is only `PROJECT_NOT_FOUND`. Execution-environment create/update/Machine-Role bind/delete paths now recheck write errors before returning them and revalidate the committed authority before returning mutation results. Red-first four-route temporary-SQLite tests revoke grants after commit, require a non-retryable committed-effect response, and verify the effects remain stored. Temporary-SQLite fault tests also cover create/update/bind/delete Store write errors and update/bind/delete manifest-read errors: a grant revoked at each error boundary suppresses the generic service failure and returns only `PROJECT_NOT_FOUND`. The bounded Companion operation POST rechecks `RehearsalControl` and `MediaRead` after a failed manifest read; its regression proves revocation returns scoped 404 and dispatches zero runtime operations. Asset manifest read failures for vault-status and capture now recheck the qualified route grant before writing a storage error; a red-first temporary-SQLite regression proves a revoked reader gets only `PROJECT_NOT_FOUND`, with no appended capture error. Capture preflight/frozen-revision, Vault import and manifest-write failures now revalidate the live ProjectEdit+MediaUpload authority before returning; a fault-trigger regression verifies a revoked capture returns only an authorization denial and leaves no unreferenced Vault object. Vault-status Environment/asset scope mismatches also recheck ProjectView before returning 404; temporary-SQLite revocation cases verify only `PROJECT_NOT_FOUND`. The opt-in Owner-only Capsule import review now reauthenticates before filesystem, verification or planning error responses; temporary-root regressions revoke the session at inventory/path failure boundaries and require `SESSION_INVALID`. The Owner Capsule library also reauthenticates before returning inventory storage errors after session revocation. Tablet and StageLaser device-list GET errors recheck `project.view`; red-first temporary-SQLite regressions require the scoped 404 after grant revocation. StageLaser assignment, experimental software-transfer and experimental lighting-activation routes suppress committed result records after Owner-session revocation and return a non-retryable committed-effect response. Red-first HTTP tests use an injected operation hook to revoke after commit; no device socket write is used. ACL-only performance is separate in `sc024-authorization-qualification.md`. | **Partial; production cutover not authorized.** Whole-server endpoint-to-policy and asynchronous-delivery review, deployed Companion compatibility, full installed-copy migration, real systemd/service health, and physical update/rollback acceptance remain open. `TestIsolatedInstalledCopyUpdateAndRollback` exercises the actual update Service, deployment Installer, and verified Snapshotter with disposable roots, fake systemd/Doctor, and loopback readiness; it checks success plus byte-for-byte restoration after readiness or postflight failure. Core CI runs this Linux test under normal and Race instrumentation as root. It does not qualify real systemd, a live Hub process, or the Pi release path. Keep production ACL opt-in/off. | Hub auth/API/store, Vault, snapshots/capsules, Companion/StageAudio/realtime. Software verification uses the optional isolated API; production deployment/cutover is expressly out of scope. |
| SC-025 · #513 | Support DMXking ultraDMX Micro 0084 USB-DMX on Pi 4 alongside V2 nodes. | `internal/usbdmx` contains ENTTEC DMX USB Pro framing, Linux FTDI discovery/port and transmitter/manual API; protocol tests assert the exact 518-byte/512-channel frame and channel bounds. Manual-output tests prove invalid channel count, timed duration, and Hub lease bounds are rejected before opening a port; inclusive 1 ms/10 s timed and 1 ms/60 s continuous endpoints execute through a fake port and stop with a zero request. Linux `WritePacket` has deterministic writer/poller seams and Linux-tagged tests for lossless short writes, EAGAIN/EINTR, zero progress, poll failure, disconnect flags and cancellation after a partial frame. A Linux pipe test exercises default `unix.Write`/`unix.Poll`, complete frame bytes, poll faults, idempotent close and closed-write quarantine without USB hardware; these tests passed in Core Go 1.26/1.27 CI and in the full Linux ARM64 `internal/usbdmx` test binary on Pi 4 (Go 1.27.1, SHA-256 `c50d7d63…`). New `BenchmarkManualContinuousRefreshJitter` drives the real 250 ms ManualOutput ticker into an in-memory port with synthetic CPU contention. At Go CPU 1/4, 100 intervals had refresh P95/P99 `253.7/253.7 ms` and `253.7/253.8 ms`, respectively; P95 jitter was 4.015 ms for both. `/dev` was hidden during all Pi tests. | **Partial.** Software refresh scheduling and Linux pipe/write/poll paths now have ARM64 evidence. Physical DMXking identity/port selection, adapter disconnect/reconnect and tail timing over USB, bus/fixture output, STOP and Blackout still require the isolated Pi 4/0084/DMX fixture bench. A fake port cannot qualify USB transport or physical output. | Hub `internal/usbdmx`, Pi 4 USB/FTDI. Software qualification runs in a device-hidden namespace; physical USB loopback, the 0084 interface, DMX line and safe fixture remain Hardware Qualification Pending. |

SC-023 browser gate: `TestBrowserScopedProjectFilesShowsUsageAndPageCounts` runs
the real Project Files script in headless Chrome against the opt-in authenticated
read route, checks Arabic RTL and English LTR usage totals, page/category labels,
keyboard focus and a 390 px viewport, and verifies upload/download controls stay
absent without their separate grants/options. It uses temporary SQLite and
synthetic Vault metadata only; it does not upload or open media bytes.
`TestScopedProjectFilesRechecksGrantAtResponseDelivery` also seeds private file
metadata and proves a read grant revoked at the response boundary suppresses
the filename, entry count and byte total, under normal and Race execution.

SC-024 Runtime status delivery also rechecks the live Project-view grant before
returning read failures. A red-first test reproduced `PROJECTS_UNAVAILABLE`
after revocation during status construction; the route now returns the scoped
`PROJECT_NOT_FOUND` denial with `no-store`. Focused normal/Race tests and
`go vet ./internal/httpapi` pass. The whole-server ACL audit remains open and
Production ACL stays disabled.

The GET Lighting Configuration error path also rechecks before returning
Store/device details. A SQLite failure plus a grant revoked at the response
boundary previously returned raw `stage_devices` SQL diagnostics; its red-first
regression now requires a scoped denial. The full `TestLightingConfiguration*`
group passes normally and under Race.

The opt-in, read-only Project Capsule export inventory rechecks the exact
session and live `capsule.export` grant after filesystem scanning on both
success and failure. Red-first
`TestScopedCapsuleExportListSuppressesScanErrorAfterGrantRevocation`
reproduced `SCOPED_CAPSULES_UNAVAILABLE` after revocation at a temporary-root
scan failure; the handler now returns the scoped 404. Focused normal/Race tests
and `go vet ./internal/httpapi` pass. The default Hub assembly remains
unchanged.

The Owner-only Stage Device transfer-status and Network Cockpit GETs now also
recheck the live Owner session and role before returning assignment, epoch-ACK
or cockpit read errors. Red-first temporary-SQLite regressions cover assignment
and epoch-ACK failures and Cockpit storage failure; each revokes the Owner
session at the response boundary and requires `SESSION_INVALID`. Focused normal
and Race tests, `go vet ./internal/httpapi`, and full
`go test ./internal/httpapi -count=1` pass (82.613 s).

The Owner-only global Stage Device `inventory` and `unassigned` GETs now also
recheck the live session before returning list/store errors. Red-first
`TestStageDeviceGlobalInventorySuppressesListErrorAfterOwnerRevocation`
covers both routes against temporary SQLite failures; each failed with 503
after logout before the fence and now returns `SESSION_INVALID`. Focused
normal/Race tests, `go vet ./internal/httpapi`, and full
`go test ./internal/httpapi -count=1` pass (82.984 s).

Owner-only direct Stage Device and assignment metadata GETs now recheck the
session/role before returning repository errors too. Red-first
`TestStageDeviceMetadataSuppressesStoreErrorAfterOwnerSessionRevocation`
reproduced 404/503 responses after logout for temporary `stage_devices` and
`stage_device_assignments` failures. Focused normal/Race tests, `go vet
./internal/httpapi`, and full `go test ./internal/httpapi -count=1` pass
(83.553 s).

Owner Project Access GET and pre-mutation active-session errors now recheck
`user.manage` against the exact live session before returning storage details.
Red-first `TestProjectAccessSuppressesPreflightErrorsAfterOwnerSessionRevocation`
covers both temporary `project_permission_grants` and `sessions` read failures;
both previously returned 503 after Owner logout and now return
`SESSION_INVALID`. Focused normal/Race tests and `go vet ./internal/httpapi`
pass; full `go test ./internal/httpapi -count=1` passes (84.061 s).

## Integration and resilience coverage

Existing tests cover substantial network, ACK, retry, duplicate, session,
snapshot, project-scope, blackout and revocation behavior in the Cue Engine,
Runtime Control, device assignment, Companion, Camera Relay and StageAudio
packages. The campaign must close the remaining explicit fault scenarios with
isolated regressions: ACK delay/loss and reconnect per adapter, duplicate
delivery policy, snapshot/project mismatch, session loss, access revocation
during delayed GO, restart and SQLite/Vault integrity, offline operation, and
failed-update rollback. Tests must use fake/simulated outputs. Pi ARM64
integration and actual external-output observations remain separate
qualification evidence.

## Other open repository issues reviewed

The following open issues do not map one-to-one to SC-001–SC-025. They remain
visible here so their software and physical gates are not lost in the feature
matrix:

| Issue | Verified current scope | Software state and safe next action |
| --- | --- | --- |
| [F-027 Session Foundation](../features/F-027-session-foundation-v1.md) | Selected-Cue REHEARSAL stores `MANUAL_CONFIRMATION_REQUIRED`; Cue Engine now checks both the durable boolean and restoration status before accepting GO. A regression uses a fake executor and proves the unconfirmed Cue does not dispatch, create executions, or emit runtime events, including when the redundant boolean is cleared. | **Foundation remains incomplete.** Selected-Cue preparation/state reconstruction and deliberate rehearsal confirmation/resume are still missing; the engine guard intentionally leaves the session unable to execute until those semantics are implemented. Do not treat a selected Cue pointer or the SIMULATION-only confirmation path as proof of reconstructed state. No hardware is needed for the fail-closed software regression. |
| [#455](https://github.com/ali96adil/StageCore/issues/455) | The operator HTTP GO/JUMP path persists and returns a durable `ACCEPTED` schedule before Actions finish. `RuntimeControl` tracks live requests, serializes Cue selection/cursor changes, and arbitrates the resolved linked group by physical device, OSC endpoint, or explicit output group; unknown identity fails closed and `group_name` alone does not merge different devices. Cue Engine now also reserves those identities on the shared Store before creating an execution or advancing a Session, covering direct callers and different Sessions across Engine instances in the Hub process. SIMULATION bypasses physical-output reservations and remains isolated to its Digital Twin. | **Main concurrent GO behavior implemented; current cross-engine regression and existing nested-conflict tests pass.** `TestCueEngineDirectGORejectsOutputHeldByAnotherSession` reproduced two direct Engine instances dispatching to the same device, then verifies rejection before cursor/execution changes and release after completion. `TestOverlappingCueGORejectsSharedPhysicalOutputAcrossNestedCueGroup` covers linked aliases, independent outputs, and release. Remaining: Hub restart remains strict no-replay and marks interrupted work for manual reconciliation; deliberate rehearsal restore is still the incomplete F-027 slice. No physical output was called. |
| [#446](https://github.com/ali96adil/StageCore/issues/446) | StageLaser self-signed Hub TLS bootstrap and certificate pinning. The shared Foundation fix is `12be83968efff876d8cb239b79368b3dafbf044b`; the open StageLaser #56, DMX #39 and Camera #20 Drafts pin it and update their trust-contract checks. Their no-actuation / software-probe CI is green at the reviewed heads. | **Software fix present in qualification candidates.** Do not duplicate the TLS change. These Drafts are not production firmware; certificate pinning, trust enrollment/rotation and pairing still need isolated bench/attended qualification. Keep physical flash, devices and outputs unchanged. |
| [#467](https://github.com/ali96adil/StageCore/issues/467) | Distinguishes an automatically discovered Camera Relay stream from the identity/registration of its ESP32-CAM source. The issue explicitly records that the existing button opens Live Video and does not request a new preview UI. | **Observation / no UI change requested.** Keep source availability separate from camera identity; any future pairing diagnosis must use an isolated or read-only path and must not open the production stream or change Relay/Camera state. |
| [#483](https://github.com/ali96adil/StageCore/issues/483), [#459](https://github.com/ali96adil/StageCore/issues/459) | Cue-authoring freeze and peripheral-before-Hub rollout tracker; both describe deployed-source, verified-backup, compatibility and attended acceptance gates. | **Release / operational gates.** Green CI and this experimental branch do not authorize production authoring, rollout, or device updates. Preserve source pins, independent backups, current Snapshots, and all physical outputs until explicit acceptance. |
| [#429](https://github.com/ali96adil/StageCore/issues/429), [#307](https://github.com/ali96adil/StageCore/issues/307) | StageLaser attended hardware qualification and the final integrated physical rehearsal. | **Hardware Qualification Pending.** Software CI, simulation, and no-actuation checks cannot satisfy relay polarity, optical safety, device playback, integrated output, STOP, or blackout observations. |
| [#535](https://github.com/ali96adil/StageCore/issues/535) | Post-RC Web-first repeat-load optimization, local cache, incremental refresh, safe offline authoring, and installable web shell. The issue explicitly marks this scope non-blocking and says not to implement during the current autonomous SC-024/F-025 campaign; it requires a separate Owner decision. | **Deferred by explicit issue scope.** Do not add PWA/service-worker/cache/offline-queue changes, CI, branch or PR in this campaign. Continue qualifying the existing browser-local recoverable Draft flow under SC-009 and keep Hub state authoritative. |

## Current campaign checkpoint — 2026-11-15 16:50 UTC

Draft PR #534 remains OPEN and Draft on `integration/stagecore-rc`. Remote/PR
HEAD is `993da0848e37511ffeb181188e0fa286dcbc19a9`; local HEAD before this
checkpoint is `4e5e19ee0c68710c0373ace86538e97688d1dd29`, two commits ahead
before this local SC-010 test update. Core run `43737062171` is active on the
exact remote SHA: Go 1.27, Go 1.26 Test and installed-copy rollback passed;
Browser Cue Delivery is running, while Vet, Race and Linux ARM64 are pending.
Companion `43737062177` and Camera Relay `43737062158` passed on the same SHA.
Do not push the local follow-up until Core completes and every exact-head
workflow is green.

The latest Pi 4 Rev 1.4 ARM64 simulations cover flat Mixed Cues, nested linked
compound chains through 100 Cues/200 Actions, scheduling, 4/8-GO bursts,
sustained Rehearsal, STOP/Blackout, Linux `usbdmx` poll/write tests, and
continuous USB-DMX refresh jitter. The full `internal/usbdmx` test binary
passed with `/dev` hidden (Go 1.27.1, binary SHA-256
`a85673eb0c191d5e9a8192d8fa642ddae231303892860aca532d154151643fb4`). The
refresh benchmark uses an in-memory `PacketPort`; with 100 intervals per
setting, P95/P99 refresh intervals were `253.7/253.7 ms` at Go CPU 1 and
`253.7/253.8 ms` at Go CPU 4, with P95 jitter `4.015 ms` in both cases.
Actual USB adapter, DMX line, fixture, and physical blackout acceptance remain
hardware work.

The earlier USB-DMX refresh qualification passed `go test ./internal/usbdmx`,
Race, Vet, Linux ARM64 cross-build, and the Pi ARM64 test binary plus the
in-memory refresh benchmark; `/dev` remained hidden and the test port was
synthetic. Its physical USB, DMX-line, fixture, and blackout limits still
apply.

**Performance checkpoint correction:** the historical Cue Engine and Runtime
Control Pi measurements were built from `a90403b`, not the current source.
`96895ec` added the fail-closed restored-Session state gate to Cue GO and
`85fc149` changed the bounded STOP wait from 2 to 5 seconds; current-source
Pi timing must be measured again. The isolated `stagecore-qualification` SSH
identity check timed out during banner exchange at 16:30 UTC, before identity
verification or remote command. Current-source static ARM64 test binaries were
compiled with Go 1.27.1 at local HEAD `514ba86` into `/tmp`, but were not sent
to or run on a remote host. See
[`cue-execution-performance-qualification.md`](cue-execution-performance-qualification.md)
for their hashes and the historical/current measurement boundary. Do not use
`stagecore-pi`. Production services/data/Vault, physical outputs and firmware
remain untouched; production ACL stays disabled.

The completed local real-Chrome preset tests now cover native focus/save,
search typing/Backspace, preview opening, and Insert activation in the Mixed
Lighting+OSC Draft workflow. Focused normal/Race tests, the full real-Chrome
`^TestBrowser` suite, `go vet ./internal/httpapi`, JavaScript syntax and diff
checks pass. Continue independent software work while the exact-head Core job
runs; after it turns green, push the validated local batch normally and wait
for the new exact-head workflows before another push. Keep the distinction
between missing per-output health evidence and inferred connectivity; no
device's final physical output is claimed healthy without explicit evidence.

## SC-024 read-failure fence update — 2026-11-15

The optional qualification API's Cue, Route, Input and Output Draft-history
GETs and aggregate Project Configuration GET now recheck the exact session and
live project grant after a Store read fails. Red-first regressions revoke the
grant at the failing temporary-SQLite boundary and require a scoped denial
instead of a storage-error response. Focused normal/Race regressions, full
HTTP API verification, `go vet ./internal/httpapi`, and diff checks pass. The
aggregate Project Configuration endpoint applies the same check to Project,
Revision, Target, Input, Output, Route and Cue read failures. This only hardens
the opt-in qualification assembly; the production ACL remains disabled.

The private Cue Editor Recovery, Checkpoint and Action Preset read paths also
recheck the live `CueEdit` grant before returning Store failures. Red-first
temporary-SQLite regressions reproduce and close the revoked-grant error path;
normal and focused Race runs pass. These checks do not qualify production ACL
activation or real hardware.

Project detail and Dashboard error responses now recheck the live project
grant after Project/Revision/runtime snapshot reads fail. Red-first temporary
SQLite coverage exercises both response boundaries. Focused normal/Race
coverage, full HTTP API tests, `go vet ./internal/httpapi`, and diff checks
pass. This remains qualification coverage only.

Cue list and publish-validation read failures also recheck the current
`ProjectView` grant before exposing store status. Red-first temporary-SQLite
tests reproduce and close the revoked-grant path; focused normal verification
and Race, full HTTP API tests, `go vet ./internal/httpapi`, and diff checks
pass. This remains opt-in qualification code.

Session Memory list/detail and Project Notes GET failures now check the live
`ProjectView` grant before returning errors. Temporary-SQLite red-first tests
cover all three paths. Focused normal/Race regressions, full HTTP API tests,
`go vet ./internal/httpapi`, and diff checks pass.

Project Note create/update/resolve/reopen responses now recheck `ProjectEdit`
after commit. Red-first response-boundary regressions prove revoked clients
receive commit uncertainty and no Note details; the committed Note remains.
Focused normal/Race regressions, full HTTP API tests, `go vet
./internal/httpapi`, and diff checks pass.

Configuration lock GET and Draft preflight failures now recheck the live
session and scoped Project grant before returning Store errors. The lock-state
responses also recheck before returning SHOW identifiers. Red-first
temporary-SQLite `TestConfigurationLockStoreErrorsSuppressAfterGrantRevocation`
reproduced stale `PROJECTS_UNAVAILABLE` responses after ProjectView/ProjectEdit
revocation on GET and POST; the new response is the scoped Project denial.
Production ACL remains disabled.

The opt-in Tablet Scene GET also fences Project, Revision, Cue, Alias and
device read failures against the live `ProjectView` grant. Its red-first
temporary-SQLite regression reproduced a second `TABLET_SCENES_UNAVAILABLE`
JSON response being appended after the scoped denial; the handler now stops
after the authorization response. Focused normal/Race tests, full HTTP API
tests, `go vet ./internal/httpapi` and diff checks pass.

The optional Lighting Controller and Lighting Cue GETs now fence Project,
Revision, Cue, Alias, binding and device Store errors against the live
`ProjectView` grant. Red-first `TestLightingCueReadSuppressesStoreErrorAfterGrantRevocation`
reproduced a second `LIGHTING_CUES_UNAVAILABLE` response after the scoped
denial; that response is now suppressed. Focused normal/Race tests and the
full HTTP API suite pass. No device output was dispatched.

The software-only Lighting Diagnostic also rechecks the live ProjectView
grant before returning Project-read errors. Red-first temporary-SQLite
`TestLightingDiagnosticSuppressesProjectReadErrorAfterGrantRevocation`
reproduced a second `PROJECTS_UNAVAILABLE` response after the scoped denial;
the handler now stops after the authorization response. Focused normal/Race
tests and the full HTTP API suite pass. The route does not dispatch output.

The shared F-025 Project/Revision loader also checks the qualified live grant
before returning Store errors, covering Execution Environment list, snapshot,
capture, rebuild-plan and operation entry points. Red-first temporary-SQLite
`TestExecutionEnvironmentRevisionReadSuppressesStoreErrorAfterGrantRevocation`
reproduced a second `EXECUTION_ENVIRONMENTS_UNAVAILABLE` body after the scoped
denial; the handler now stops after authorization fails. Focused normal/Race
tests and the full HTTP API suite pass. Production ACL remains disabled.

F-025 asset-manifest reads for vault-status/capture and rebuild-plan setup now
also fence Store errors against the qualified live grant. Rebuild-plan setup
covers manifest reads for GET/seed/update/delete; source Snapshot reads for
seed recheck `ProjectEdit` before returning even `NotFound`. Red-first
temporary-SQLite revocation tests prove the scoped denial suppresses the
stale capture, setup, and seed errors. The full HTTP API suite, focused Race
coverage, and `go vet ./internal/httpapi` pass. This remains opt-in
qualification code; Production ACL remains disabled.

The rebuild-plan seed route also rechecks `ProjectEdit` after a successful
existing-plan read and before returning a conflict that includes the private
plan ID. A red-first revocation regression reproduced the ID disclosure and
now requires the scoped denial. Focused Race, full HTTP API and vet checks
pass.

Successful F-025 rebuild-plan seed/update/delete responses also recheck
ProjectEdit after the write commits. Red-first response-boundary coverage
proves the committed result stays in SQLite but its plan details are hidden
when authority is revoked; the response marks commit uncertainty and is not
retryable. Production Project ACL remains disabled.

The seed route also rechecks ProjectEdit after a Store error reading an
existing rebuild plan. A red-first temporary-SQLite schema fault reproduced
the stale seed failure after grant revocation; the corrected route returns
only the scoped denial.

Before seed returns source/project mismatch or unsupported-plan results, it
also checks the live ProjectEdit grant after reading the source Snapshot. A
red-first temporary SQLite regression proves revoked clients receive the
scoped denial rather than the unsupported-source response.

F-025 rebuild-plan write errors from seed/update/delete now recheck the live
route grant before returning Store failure details. A red-first temporary
SQLite trigger test reproduces and closes the revoked ProjectEdit response
on seed; production ACL remains disabled.

The operation and VDMX OSCQuery routes now recheck the live qualified route
before returning an Environment/Revision-scope mismatch. OSCQuery also fences
unbound/missing Machine Role and unassigned Companion outcomes. Red-first
temporary-SQLite regressions revoke the relevant project grant at the response
boundary; OSCQuery returns `FORBIDDEN` without disclosing the scoped resource
outcome. The regression covers foreign Revision, unbound Machine Role and
unassigned Companion cases and asserts zero Companion operation/discovery
calls. Focused normal and Race tests pass; no hardware or network endpoint is
contacted.

Scoped Project media registration now checks the live session and `MediaUpload`
grant inside the same SQLite transaction that inserts Vault catalog rows. A
red-first trigger regression revokes the grant during registration and proves
the transaction and unreferenced Vault object are rolled back. Focused normal
and Race tests plus `go vet ./internal/httpapi ./internal/store` pass. This
closes that specific upload commit race; it does not qualify the whole-server
SC-024 delivery audit or production cutover, and production ACL remains off.

## SC-024 feature-scope configuration guard — 2026-11-16

The production Hub has two environment-gated, fixed-Project integration scopes:
StageAudio Vault media (`STAGECORE_AUDIO_PROJECT_ID`) and Camera Relay viewing
(`STAGECORE_CAMERA_VIEW_PROJECT_ID`). `TestSC024CameraAndStageAudioProjectScopesRemainOptIn`
uses the Go AST to require each scope initialization to stay within its explicit
environment guard and verifies that each uses its dedicated route option. The
existing handler tests cover live grant checks and revocation during delivery.
These feature-specific boundaries do not qualify or enable the general
whole-server Project ACL cutover. Focused normal and Race runs and
`go vet ./internal/httpapi` pass; no production setting was inspected or
changed.

## SC-024 live-source mutation result fencing — 2026-11-16

The project-scoped `PUT /live-video-sources/{source_id}` route now rechecks the
authenticated browser session, global ProjectEdit permission, and live
Project `DeviceConfigure` grant after `UpsertLiveSource` commits and before
returning the updated source. A red-first temporary-SQLite HTTP regression
reproduced HTTP 200 with source details after revoking `DeviceConfigure` at the
response boundary. The fixed route returns a non-retryable committed-effect
denial while preserving the stored update. The regression and neighboring
live-source read / Stage Device show-requirement revocation tests pass normally
and under Race; `go vet ./internal/httpapi` and `git diff --check` pass. No
camera or device transport is called. This closes one result-delivery boundary
only; whole-server qualification and production ACL activation remain open.

## SC-024 Cue result delivery fence — 2026-11-16

Runtime Control now rechecks the live per-action grant after an adapter returns
and before persisting/emitting its result. Red-first local-loopback coverage
reproduced an HTTP 202 result escaping after authority was revoked while the
request was in flight. The result is now withheld with a generic revocation
failure while preserving the actual ACK and attempted-dispatch state; an
already-sent effect is not claimed to be canceled or replay-safe. Focused and
full package normal/Race tests plus `go vet` pass. This closes one delivery
boundary; SC-024 remains partial pending the complete route/policy and
asynchronous-delivery audit, Companion compatibility, and cutover qualification.
Project ACL remains disabled.

## SC-023/SC-024 Production Assembler checkpoint · 2026-11-26

`httpapi.WithProjectACLAssembly` now provides the single atomic qualification
entry point from the Hub Production Assembler. The default mode remains
`legacy`; only `STAGECORE_PROJECT_ACL_MODE=qualification` installs the complete
staged Project route qualifier, Owner grant/preview/import/plugin boundaries,
and scoped Project Files and Capsule routes. The source guard continues to
reject direct partial-option wiring. The unified isolated Router test now uses
this exact assembly and verifies grants, project isolation, managed Vault
bytes, Companion scope and Owner boundaries. Focused Race coverage verifies
GO/STOP/Blackout separation and delayed dispatch revocation; existing
isolated-update regressions cover rollback and legacy Snapshot/data integrity.

This closes the missing Production Assembler integration point, not the
cutover itself. The setting remains off on Pi and the existing no-output tag
is unchanged. Owner impact preview intentionally remains
`ready_for_cutover=false`; deployed Companion compatibility and a full
disposable installed-copy cutover/rollback rehearsal remain before production
activation. See [SC-024 authorization qualification](sc024-authorization-qualification.md).
