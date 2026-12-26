"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");

const app = fs.readFileSync("internal/operatorweb/static/app.js", "utf8");
const preflightSource = fs.readFileSync("internal/operatorweb/static/preflight.js", "utf8");
const preflightLoader = app.slice(app.indexOf("function loadProjectPreflight("), app.indexOf("function esc("));
const cueRenderer = app.slice(app.indexOf("async function renderCues("), app.indexOf("async function testCueFromWorkspace("));
const runtimeRenderer = app.slice(app.indexOf("function runtimeRenderIsCurrent("), app.indexOf("async function startRuntime("));
const preflightRenderer = preflightSource.slice(preflightSource.indexOf("async function renderPreflight()"), preflightSource.indexOf("navigate = async function"));
const openProject = app.slice(app.indexOf("async function openProject("), app.indexOf("function updateWorkspaceProject("));
const dashboardRenderer = app.slice(app.indexOf("async function renderDashboard("), app.indexOf("async function loadCues("));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
}

function reportFor(project_id, status = "PASS") {
  return {project_id, status, runtime_snapshot_id: "snapshot", evaluated_at: "2026-12-20T12:00:00Z", checks: []};
}

test("coalesces concurrent live Preflight reads for one project and session", async () => {
  const pending = deferred();
  let reads = 0;
  const user = {};
  const ctx = {
    state: {csrf: "token", user, project: {project_id: "project-a"}},
    projectPreflightRequests: new Map(),
    api() { reads++; return pending.promise; },
    encodeURIComponent,
    Date,
  };
  vm.runInNewContext(preflightLoader, ctx);
  const first = ctx.loadProjectPreflight("project-a");
  const second = ctx.loadProjectPreflight("project-a");
  assert.equal(reads, 1);
  const report = reportFor("project-a");
  pending.resolve(report);
  assert.equal(await first, report);
  assert.equal(await second, report);
  assert.equal(ctx.state.runtimePreflight, report);
  assert.ok(ctx.state.runtimePreflightCheckedAt > 0);
});

test("late Cue and Runtime replies cannot replace the selected project's Cues", async () => {
  const cues = deferred();
  const runtime = deferred();
  const user = {};
  const content = {innerHTML: "new project page"};
  const ctx = {
    state: {
      page: "cues", user, project: {project_id: "project-a"}, cueRenderGeneration: 0,
      cues: [{cue_id: "existing"}], currentRevision: {revision_id: "existing-revision"},
    },
    loadCues: () => cues.promise,
    api: () => runtime.promise,
    content,
    encodeURIComponent,
  };
  vm.runInNewContext(cueRenderer, ctx);
  const render = ctx.renderCues();
  ctx.state.project = {project_id: "project-b"};
  cues.resolve({cues: [{cue_id: "stale"}], revision: {revision_id: "stale-revision"}});
  runtime.resolve({cues: []});
  await render;
  assert.equal(ctx.state.cues[0].cue_id, "existing");
  assert.equal(ctx.state.currentRevision.revision_id, "existing-revision");
  assert.equal(content.innerHTML, "new project page");
});

test("late Cue reply cannot replace the page opened during the request", async () => {
  const cues = deferred();
  const runtime = deferred();
  const user = {};
  const content = {innerHTML: "Runtime page"};
  const ctx = {
    state: {page: "cues", user, project: {project_id: "project-a"}, cueRenderGeneration: 0, cues: [], currentRevision: null},
    loadCues: () => cues.promise,
    api: () => runtime.promise,
    content,
    encodeURIComponent,
  };
  vm.runInNewContext(cueRenderer, ctx);
  const render = ctx.renderCues();
  ctx.state.page = "runtime";
  cues.resolve({cues: [{cue_id: "late"}], revision: {revision_id: "late"}});
  runtime.resolve({cues: []});
  await render;
  assert.deepEqual(ctx.state.cues, []);
  assert.equal(ctx.state.currentRevision, null);
  assert.equal(content.innerHTML, "Runtime page");
});

test("late Preflight reply is ignored after navigating away", async () => {
  const reportRequest = deferred();
  const content = {innerHTML: "Cues page"};
  const user = {};
  const ctx = {
    state: {page: "preflight", user, project: {project_id: "project-a", name: "A"}, preflightRenderGeneration: 0},
    loadPreflight: () => reportRequest.promise,
    content,
  };
  vm.runInNewContext(preflightRenderer, ctx);
  const render = ctx.renderPreflight();
  ctx.state.page = "cues";
  reportRequest.resolve(reportFor("project-a"));
  await render;
  assert.equal(content.innerHTML, "Cues page");
});

test("the most recently selected project wins when project detail requests finish out of order", async () => {
  const replies = new Map();
  let navigations = 0;
  const ctx = {
    state: {projectOpenGeneration: 0, project: null},
    api(path) { return new Promise((resolve) => replies.set(path, resolve)); },
    encodeURIComponent,
    updateWorkspaceProject() {},
    navigate: async () => { navigations++; },
    setMessage() {},
    errorMessage: String,
  };
  vm.runInNewContext(openProject, ctx);
  const first = ctx.openProject("project-a");
  const second = ctx.openProject("project-b");
  replies.get("/api/v1/projects/project-b")({project: {project_id: "project-b"}});
  await second;
  replies.get("/api/v1/projects/project-a")({project: {project_id: "project-a"}});
  await first;
  assert.equal(ctx.state.project.project_id, "project-b");
  assert.equal(navigations, 1);
});

test("a project response arriving after sign-out cannot restore the prior workspace", async () => {
  let resolveProject;
  let navigations = 0;
  const user = {};
  const ctx = {
    state: {projectOpenGeneration: 0, project: null, user, csrf: "session"},
    api: () => new Promise((resolve) => { resolveProject = resolve; }),
    encodeURIComponent,
    updateWorkspaceProject() {},
    navigate: async () => { navigations++; },
    setMessage() {},
    errorMessage: String,
  };
  vm.runInNewContext(openProject, ctx);
  const pending = ctx.openProject("project-a");
  ctx.state.user = null;
  ctx.state.csrf = "";
  resolveProject({project: {project_id: "project-a"}});
  await pending;
  assert.equal(ctx.state.project, null);
  assert.equal(navigations, 0);
});

test("late Dashboard reply cannot replace a page opened during project navigation", async () => {
  const replies = new Map();
  const content = {innerHTML: "Preflight page"};
  const ctx = {
    state: {page: "dashboard", user: {}, project: {project_id: "project-a"}, dashboardRenderGeneration: 0},
    api(path) { return new Promise((resolve) => replies.set(path, resolve)); },
    encodeURIComponent,
    content,
  };
  vm.runInNewContext(dashboardRenderer, ctx);
  const render = ctx.renderDashboard();
  ctx.state.page = "preflight";
  replies.get("/api/v1/projects/project-a/dashboard")({project: {project_id: "wrong-project"}});
  replies.get("/api/v1/projects/project-a/runtime")(null);
  await render;
  assert.equal(ctx.state.project.project_id, "project-a");
  assert.equal(content.innerHTML, "Preflight page");
});

test("Preflight shows a clearly stale last report while the live check is pending", async () => {
  const liveReport = deferred();
  const cachedReport = {status: "PASS", evaluated_at: "earlier"};
  const user = {};
  const renders = [];
  const ctx = {
    state: {
      page: "preflight", user, project: {project_id: "project-a"}, preflightRenderGeneration: 0,
      runtimePreflightProjectID: "project-a", runtimePreflightUser: user, runtimePreflight: cachedReport,
    },
    loadPreflight: () => liveReport.promise,
    renderPreflightReport: (report, isCurrent) => renders.push({report, isCurrent}),
  };
  vm.runInNewContext(preflightRenderer, ctx);
  const render = ctx.renderPreflight();
  assert.deepEqual(renders, [{report: cachedReport, isCurrent: false}]);
  liveReport.resolve({status: "BLOCK", evaluated_at: "now"});
  await render;
  assert.equal(renders.length, 2);
  assert.equal(renders[1].isCurrent, true);
  assert.equal(renders[1].report.status, "BLOCK");
});

test("a failed live Preflight refresh labels the cached report stale rather than in progress", async () => {
  const user = {};
  const status = {textContent: ""};
  const ctx = {
    state: {
      page: "preflight", user, project: {project_id: "project-a"}, preflightRenderGeneration: 0,
      runtimePreflightProjectID: "project-a", runtimePreflightUser: user,
      runtimePreflight: {status: "PASS"},
    },
    loadPreflight: async () => { throw new Error("fixture unavailable"); },
    renderPreflightReport() {},
    el: (id) => id === "preflightRefreshStatus" ? status : null,
  };
  vm.runInNewContext(preflightRenderer, ctx);
  await assert.rejects(ctx.renderPreflight(), /fixture unavailable/);
  assert.match(status.textContent, /failed/);
  assert.match(status.textContent, /remains stale/);
});

test("Runtime renders usable controls before slow Preflight and keeps SHOW disabled until a fresh report arrives", async () => {
  const reportRequest = deferred();
  let preflightReads = 0;
  let runtimeReads = 0;
  const user = {role: "OPERATOR"};
  const content = {innerHTML: ""};
  const runtime = {
    project: {name: "Safe Test Project"}, mode: "EDIT", session: null,
    runtime_snapshot: {snapshot_version: 2, runtime_snapshot_id: "snapshot"},
    cues: [], current_cue: null, next_cue: null,
  };
  const ctx = {
    state: {
      csrf: "token", page: "runtime", user, project: {project_id: "project-a"},
      runtimeRenderGeneration: 0, runtimePreflightProjectID: "", runtimePreflightUser: null,
      runtimePreflight: null, runtimePreflightCheckedAt: 0, runtimePreflightFreshnessMs: 15000,
      runtimePreflightRetryAfter: 0,
      runtimePreflightRequestGeneration: 0, runtimePreflightRefreshing: false,
      runtimePreflightRequestKey: "", runtimeForceExitAvailable: false,
      runtimeEndedRehearsal: null, runtimeCueReceipt: null,
    },
    content,
    api(path) {
      if (path.endsWith("/runtime")) { runtimeReads++; return Promise.resolve(runtime); }
      throw new Error(`Unexpected API request: ${path}`);
    },
    loadProjectPreflight() { preflightReads++; return reportRequest.promise.then((report) => {
      Object.assign(ctx.state, {
        runtimePreflightProjectID: "project-a", runtimePreflightUser: user, runtimePreflightCSRF: "token",
        runtimePreflight: report, runtimePreflightCheckedAt: Date.now(),
      });
      return report;
    }); },
    document: {documentElement: {lang: "en"}},
    Date,
    encodeURIComponent,
    setShowSessionPresentation() {},
    esc: (value) => String(value ?? ""),
    fmtDate: () => "—",
    pill: (value) => `<span>${value}</span>`,
    cueParentMapFor: () => new Map(),
    cueInList: () => null,
    canRuntime: () => true,
    groupRuntimeReadinessIssues: () => [],
    runtimeReadinessGroupTitle: () => "",
    runtimeActiveExecutionMarkup: () => "",
    el: () => ({value: "PREVIEW", addEventListener() {}}),
    renderCueRelationship: () => "",
    stopCueRuntime() {},
    forceStopSessionRuntime() {},
    setInterval,
    clearInterval,
  };
  vm.runInNewContext(runtimeRenderer, ctx);
  await ctx.renderRuntime(false);
  assert.equal(runtimeReads, 1);
  assert.equal(preflightReads, 1);
  assert.match(content.innerHTML, /Safe Test Project/);
  assert.match(content.innerHTML, /CHECKING/);
  assert.match(content.innerHTML, /id="startShowButton"[^>]*disabled/);

  reportRequest.resolve(reportFor("project-a"));
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(runtimeReads >= 2);
  assert.match(content.innerHTML, /Preflight: PASS/);
  assert.doesNotMatch(content.innerHTML, /id="startShowButton"[^>]*disabled/);

  await ctx.renderRuntime(false);
  assert.equal(preflightReads, 1, "fresh Preflight is not fetched again on Runtime refresh");
  ctx.state.runtimePreflightCheckedAt = Date.now() - 16000;
  await ctx.renderRuntime(false);
  assert.equal(preflightReads, 2, "an expired Preflight cache triggers one live refresh");
});

test("HTTP 401 terminates only the session which started the request", async () => {
  const apiSource = app.slice(app.indexOf("async function api("), app.indexOf("function canEdit("));
  for (const change of ["user", "csrf", "none"]) {
    const state = {user: {}, csrf: "first"};
    let logins = 0;
    const context = {state, Headers, showLogin() { logins++; }, fetch: async () => {
      if (change === "user") state.user = {};
      if (change === "csrf") state.csrf = "next";
      return {ok: false, status: 401, text: async () => ""};
    }};
    await assert.rejects(vm.runInNewContext(apiSource + "; api('/test')", context), /HTTP 401/);
    assert.equal(logins, change === "none" ? 1 : 0);
  }
});

// Exercise real Operator handlers with a paused Hub response. No real device endpoints.
function section(source, start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, start);
  return source.slice(from, to);
}

const viewGuard = section(app, "function captureOperatorView(", "function setPage(");
const workspaceHandlers = [
  section(app, "async function testCueFromWorkspace(", "function renderNoDraftState("),
  section(app, "async function duplicateCue(", "function groupRuntimeReadinessIssues("),
  section(app, "async function startRuntime(", "function startRuntimePolling("),
  section(app, "async function loadProjects(", "function renderProjects("),
  section(app, "async function renameProject(", "function updateWorkspaceProject("),
].join("\n");

function operatorFixture(page = "cues", source = workspaceHandlers) {
  const calls = [], messages = [], renders = [];
  const pending = deferred();
  const state = {
    user: {role: "OWNER"}, csrf: "session", navigation: {}, page,
    project: {project_id: "A"}, projects: [{project_id: "A", name: "Alpha"}],
    cues: [{cue_id: "Q"}, {cue_id: "R"}], projectOpenGeneration: 0,
  };
  const ctx = {
    state, URLSearchParams, content: {innerHTML: "unchanged", querySelectorAll: () => []},
    api(path, options) { calls.push({path, options}); return pending.promise; },
    setMessage(_, text) { messages.push(text); }, globalMessage: {},
    confirm: () => true, prompt: () => "Beta", requestID: () => "request",
    localStorage: {getItem: () => "en"}, errorMessage: String, canEdit: () => true,
    cueByID: id => state.cues.find(cue => cue.cue_id === id), nextCueOrder: () => 3,
    cueParentMap: () => new Map(), updateWorkspaceProject() {},
    el: () => ({value: "Alpha", addEventListener() {}}),
    renderCues: (...args) => renders.push(args), renderRuntime: async () => renders.push("runtime"),
    renderProjects: () => renders.push("projects"), navigate: p => { state.page = p; renders.push(p); },
  };
  vm.runInNewContext(viewGuard + source, ctx);
  return {ctx, state, pending, calls, messages, renders};
}

const readyRuntime = {
  session: {type: "REHEARSAL", session_id: "session-1"},
  cues: [{cue_id: "Q", name: "Opening"}], runtime_snapshot: {runtime_snapshot_id: "s1"},
};

for (const [name, invoke, response] of [
  ["Cue Check", c => c.testCueFromWorkspace("Q"), readyRuntime],
  ["Cue STOP", c => c.stopCueFromWorkspace(), readyRuntime],
  ["Cue blackout", c => c.setCueWorkspaceBlackout(true), readyRuntime],
  ["Cue clear", c => c.setCueWorkspaceBlackout(false), {}],
  ["device sync", c => c.syncDevicesFromWorkspace(), {...readyRuntime, session: null}],
  ["automatic sync after publish", c => c.publishDraft(), readyRuntime],
  ["validation", c => c.validateDraft(), {valid: true}],
  ["new Draft", c => c.createCueDraft(), {}],
  ["duplicate Cue", c => c.duplicateCue("Q"), {}],
  ["delete Cue", c => c.deleteCue("Q"), {}],
  ["move Cue", c => c.moveCue("Q", 1), {}],
]) {
  test(name + " cannot continue after project, account, credential or navigation changes", async () => {
    for (const change of [
      s => { s.project = {project_id: "B"}; }, s => { s.user = {}; },
      s => { s.csrf = "renewed"; }, s => { s.navigation = {}; },
      s => { s.page = "runtime"; },
    ]) {
      for (const failed of [true, false]) {
        const {ctx, calls, state, pending, renders, messages} = operatorFixture();
        const operation = invoke(ctx);
        assert.equal(calls.length, 1);
        assert.match(calls[0].path, /^\/api\/v1\/projects\/A\//);
        change(state);
        if (failed) pending.reject({payload: {validation: {findings: ["private"]}}});
        else pending.resolve(response);
        await operation;
        assert.equal(calls.length, 1);
        assert.equal(state.validation, undefined);
        assert.deepEqual(renders, []);
        assert.deepEqual(messages, []);
      }
    }
  });
}

test("Cue Check only jumps after verifying the same published Cue, snapshot and rehearsal", async () => {
  for (const change of [{}, {managed_output_blackout: true}, {mode: "SHOW"}, {cues: []},
    {runtime_snapshot: {runtime_snapshot_id: "other"}}, {session: {session_id: "other", type: "REHEARSAL"}}]) {
    const {ctx, calls} = operatorFixture();
    ctx.api = async (path, options) => {
      calls.push({path, options});
      return [{...readyRuntime, session: null}, readyRuntime, {...readyRuntime, ...change}, {}][calls.length - 1];
    };
    await ctx.testCueFromWorkspace("Q");
    assert.equal(calls.length, Object.keys(change).length ? 3 : 4);
    if (calls.length === 4) {
      assert.match(calls[3].path, /\/runtime\/jump$/);
      assert.equal(calls[3].options.json.rehearsal_session_id, "session-1");
    }
  }
});

test("Changing Projects during rehearsal startup stops Cue Check before another read or Jump", async () => {
  const {ctx, state, pending, calls} = operatorFixture();
  const original = ctx.api;
  ctx.api = path => path.endsWith("/start") ? original(path) : Promise.resolve({...readyRuntime, session: null});
  const check = ctx.testCueFromWorkspace("Q");
  await new Promise(resolve => setImmediate(resolve));
  state.project = {project_id: "B"};
  pending.resolve(readyRuntime);
  await check;
  assert.deepEqual(calls.map(c => c.path), ["/api/v1/projects/A/runtime/start"]);
});

test("Publishing still synchronizes exactly the newly returned snapshot in the original workspace", async () => {
  const {ctx, calls, renders} = operatorFixture();
  ctx.api = async (path, options) => {
    calls.push({path, options});
    return calls.length === 1 ? readyRuntime : {complete: true, results: []};
  };
  await ctx.publishDraft();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].path, "/api/v1/projects/A/stage-devices/sync-runtime-snapshot");
  assert.equal(calls[1].options.json.runtime_snapshot_id, "s1");
  assert.equal(renders.length, 1);
});

for (const [name, invoke] of [
  ["start", c => c.startRuntime("REHEARSAL")],
  ["pause", c => c.setCueSchedulingPaused("A", readyRuntime, true)],
  ["stop", c => c.stopCueRuntime()],
  ["session stop", c => c.stopSessionRuntime(readyRuntime.session)],
  ["emergency blackout", c => c.setEmergencyBlackoutRuntime(true)],
  ["project blackout", c => c.setProjectBlackoutRuntime(true)],
  ["GO", c => c.goRuntime("A", readyRuntime)],
]) {
  test("Runtime " + name + " response cannot restart polling or write into a new session", async () => {
    for (const failed of [true, false]) {
      const {ctx, calls, state, pending, renders, messages} = operatorFixture("runtime");
      const operation = invoke(ctx);
      assert.equal(calls.length, 1);
      state.csrf = "renewed";
      if (failed) pending.reject(new Error("old session"));
      else pending.resolve({});
      await operation;
      assert.deepEqual(messages, []);
      assert.deepEqual(renders, []);
    }
  });
}

test("Runtime rejects scheduling actions issued from an obsolete Project control", async () => {
  const {ctx, calls} = operatorFixture("runtime");
  await ctx.setCueSchedulingPaused("B", readyRuntime, false);
  assert.equal(calls.length, 0);
});

test("Only the newest project list may replace the displayed selection", async () => {
  const {ctx, pending, state} = operatorFixture("projects");
  const old = ctx.loadProjects();
  ctx.api = async () => ({projects: [{project_id: "A", name: "latest"}]});
  assert.equal(await ctx.loadProjects(), true);
  pending.resolve({projects: []});
  assert.equal(await old, false);
  assert.equal(state.project.name, "latest");
  assert.equal(state.projects.length, 1);
});

test("A second create submit cannot duplicate or invalidate the first accepted project", async () => {
  const {ctx, pending, state, calls, renders} = operatorFixture("projects");
  const event = {currentTarget: {dataset: {}}, preventDefault() {}};
  const first = ctx.createProject(event);
  await ctx.createProject(event);
  assert.equal(calls.length, 1);
  ctx.api = async () => ({projects: []});
  pending.resolve({project: {project_id: "new"}});
  await first;
  assert.equal(state.project.project_id, "new");
  assert.deepEqual(renders, ["dashboard"]);
  assert.equal(event.currentTarget.dataset.saving, undefined);
});

test("Project edits do not reopen dashboards or list private names after sign-out", async () => {
  for (const invoke of [c => c.duplicateProject("A", {}), c => c.renameProject("A", {}),
    c => c.createProject({currentTarget: {dataset: {}}, preventDefault() {}})]) {
    const {ctx, calls, pending, state, renders, messages} = operatorFixture("projects");
    const operation = invoke(ctx);
    assert.equal(calls.length, 1);
    state.user = null;
    state.project = null;
    pending.resolve({project: {project_id: "old"}});
    await operation;
    assert.equal(calls.length, 1);
    assert.equal(state.project, null);
    assert.deepEqual(renders, []);
    assert.deepEqual(messages, []);
  }
});

const operatorScript = name => fs.readFileSync("internal/operatorweb/static/" + name + ".js", "utf8");
const configSource = operatorScript("configuration");
const configReads = section(configSource, "function configurationEditable(", "function missingRoleCapabilities(") +
  section(configSource, "async function refreshProjectAndConfiguration(", "function configurationError(");
const memorySource = operatorScript("memory");
const notesHandlers = section(memorySource, "async function loadNoteChoices(", "navigate = async function");

test("Draft route, input and output history load independently alongside machine roles", async () => {
  const {ctx, calls, pending} = operatorFixture("configuration", configReads);
  ctx.api = async path => {
    calls.push(path.split("/").at(-1));
    if (path.endsWith("/configuration")) return {revision: {status: "DRAFT"}};
    if (path.endsWith("/machine-roles")) return pending.promise;
    if (path.endsWith("/input-draft-history")) throw new Error("not available");
    return {can_undo: true};
  };
  const loading = ctx.loadConfiguration();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["configuration", "machine-roles", "route-draft-history", "input-draft-history", "output-draft-history"]);
  pending.resolve({roles: ["audio"]});
  const result = await loading;
  assert.equal(result.machine_roles[0], "audio");
  assert.equal(result.route_history.can_undo, true);
  assert.equal(result.input_history.can_undo, false);
  assert.equal(result.output_history.can_undo, true);
});

test("Published revisions and read-only accounts do not request Draft history", async () => {
  for (const role of ["VIEWER", "OWNER"]) {
    const {ctx, state, calls} = operatorFixture("configuration", configReads);
    state.user.role = role;
    ctx.api = async path => {
      calls.push(path);
      return {revision: {status: role === "VIEWER" ? "DRAFT" : "PUBLISHED"}};
    };
    const model = await ctx.loadConfiguration();
    assert.equal(calls.length, role === "VIEWER" ? 1 : 2);
    assert.equal(model.route_history.can_redo, false);
  }
});

test("A configuration reply after switching cannot fetch histories or restore the former Project", async () => {
  for (const method of ["loadConfiguration", "refreshProjectAndConfiguration"]) {
    const {ctx, pending, calls, state} = operatorFixture("configuration", configReads);
    const loading = ctx[method]();
    state.project = {project_id: "B"};
    pending.resolve({revision: {status: "DRAFT"}, project: {project_id: "A"}});
    await loading;
    assert.equal(calls.length, 1);
    assert.equal(state.project.project_id, "B");
  }
});

test("A delayed SHOW lock cannot disable a newer Cue workspace or swallow a warning", async () => {
  const {ctx, state, pending, renders} = operatorFixture("cues", "");
  Object.assign(ctx, {loadConfiguration() {}, configurationEditable() {}, renderConfiguration() {}});
  vm.runInNewContext(operatorScript("show-lock"), ctx);
  const old = ctx.renderCues("old");
  ctx.api = async () => ({show_configuration_lock: {locked: false}});
  await ctx.renderCues("current", "warn");
  pending.resolve({show_configuration_lock: {locked: true}});
  await old;
  assert.deepEqual(renders, [["current", "warn"]]);
  assert.equal(state.showConfigurationLock.locked, false);
});

test("A late target catalog cannot replace the target choices of another Project", async () => {
  const {ctx, pending, state} = operatorFixture("cues", "");
  ctx.f002BaseRenderCues = async () => {};
  ctx.f002Optional = () => pending.promise;
  vm.runInNewContext(section(operatorScript("guided-ux"), "renderCues = async function f002RenderCues", "function f002EnhanceCueDialog"), ctx);
  const loading = ctx.renderCues();
  await new Promise(resolve => setImmediate(resolve));
  state.project = {project_id: "B"};
  state.f002Targets = ["current"];
  pending.resolve({targets: ["old"]});
  await loading;
  assert.deepEqual(state.f002Targets, ["current"]);
});

test("Profile catalog success or failure after replacing the target form leaves the new form untouched", async () => {
  const profile = section(operatorScript("device-profiles"), "async function f021EnhanceConfiguration(", "renderConfiguration = async function");
  for (const failed of [false, true]) {
    const {ctx, pending, calls} = operatorFixture("configuration", profile);
    let form = {};
    ctx.el = id => id === "targetForm" ? form : null;
    const loading = ctx.f021EnhanceConfiguration();
    form = {};
    if (failed) pending.reject(new Error("old"));
    else pending.resolve({profiles: [{target: {}, connection_fields: [{}]}]});
    await loading;
    assert.equal(calls.length, 1);
  }
});

test("Notes stops before the list request when the project changes while loading choices", async () => {
  const {ctx, pending, state, calls} = operatorFixture("notes", notesHandlers);
  ctx.loadSessions = async () => [];
  const loading = ctx.renderNotes();
  state.project = {project_id: "B"};
  pending.resolve({cues: []});
  await loading;
  assert.equal(calls.length, 1);
  assert.equal(ctx.content.innerHTML, "unchanged");
});

function noteFixture() {
  const fixture = operatorFixture("notes", notesHandlers);
  const {ctx, calls} = fixture;
  const elements = new Map();
  Object.assign(ctx, {
    el(id) {
      if (!elements.has(id)) elements.set(id, {value: "", addEventListener(type, fn) { this[type] = fn; }});
      return elements.get(id);
    },
    loadNoteChoices: async () => ({sessions: [], cues: []}),
    canWriteNotes: () => true, esc: String, fmtDate: String, pill: String, memoryKind: String,
    document: {documentElement: {lang: "en"}},
    api: async (path, options) => { calls.push({path, options}); return {notes: []}; },
  });
  return fixture;
}

test("Only the latest note filter can render matching results or report an error", async () => {
  for (const failed of [false, true]) {
    const {ctx, pending, messages} = noteFixture();
    ctx.api = path => path.includes("old") ? pending.promise : Promise.resolve({notes: [{body: "current note"}]});
    const old = ctx.renderNotes({category: "old"});
    await new Promise(resolve => setImmediate(resolve));
    await ctx.renderNotes({category: "new"});
    if (failed) pending.reject(new Error("obsolete"));
    else pending.resolve({notes: [{body: "private note"}]});
    await old;
    assert.match(ctx.content.innerHTML, /current note/);
    assert.doesNotMatch(ctx.content.innerHTML, /private note/);
    assert.deepEqual(messages, []);
  }
});

test("A failed notes reload removes private content and offers a retry for the same filters", async () => {
  const {ctx, calls} = noteFixture();
  const api = ctx.api;
  ctx.content.innerHTML = "private";
  ctx.api = async () => { throw new Error("unavailable"); };
  await ctx.renderNotes({category: "audio"});
  assert.doesNotMatch(ctx.content.innerHTML, /private/);
  ctx.api = api;
  await ctx.el("retryNotes").click();
  assert.match(calls[0].path, /category=audio/);
});

test("Note create and edit submit once and ignore completion after switching sessions", async () => {
  for (const id of ["", "existing"]) {
    const {ctx, state, calls, pending, messages} = noteFixture();
    await ctx.renderNotes();
    ctx.el("editNoteID").value = id;
    ctx.api = (path, options) => { calls.push({path, options}); return pending.promise; };
    const event = {preventDefault() {}};
    const first = ctx.el("noteForm").submit(event);
    await ctx.el("noteForm").submit(event);
    state.csrf = "other";
    pending.resolve({});
    await first;
    assert.equal(calls.length, 2);
    assert.equal(calls[1].options.method, id ? "PATCH" : "POST");
    assert.deepEqual(messages, []);
  }
});

test("Clearing a session comparison invalidates a pending comparison", async () => {
  const code = section(memorySource, "async function prepareSessionComparison(", "async function loadNoteChoices(");
  const {ctx, pending} = operatorFixture("sessions", code);
  const choice = {value: "B", addEventListener(type, fn) { this[type] = fn; }};
  const result = {innerHTML: ""};
  const panel = {};
  Object.assign(ctx, {
    el: id => ({sessionComparisonChoice: choice, sessionComparisonPanel: panel, sessionComparisonResult: result})[id],
    loadSessions: async () => [{session_id: "B", status: "COMPLETED", ended_at: 1}],
    esc: String, fmtDate: String, sessionComparisonMarkup: () => "stale comparison",
  });
  await ctx.prepareSessionComparison({session_id: "A"}, [], [], "A", () => true);
  const loading = choice.change();
  choice.value = "";
  await choice.change();
  pending.resolve({session: {}});
  await loading;
  assert.equal(result.innerHTML, "");
  assert.equal(result.textContent, "");
});

test("Preflight reads with a reused credential cannot coalesce across different accounts", async () => {
  const {ctx, state, calls, pending} = operatorFixture("runtime", preflightLoader);
  ctx.projectPreflightRequests = new Map();
  const first = ctx.loadProjectPreflight("A");
  state.user = {role: "OPERATOR"};
  const second = deferred();
  ctx.api = () => { calls.push("new"); return second.promise; };
  const latest = ctx.loadProjectPreflight("A");
  pending.resolve(reportFor("A"));
  await first;
  const shared = ctx.loadProjectPreflight("A");
  assert.equal(calls.length, 2);
  assert.equal(state.runtimePreflight, undefined);
  second.resolve(reportFor("A", "WARN"));
  await Promise.all([latest, shared]);
  assert.equal(state.runtimePreflight.status, "WARN");
});

test("STOP or blackout supersedes a delayed Cue Check without delaying the safety request", async () => {
  for (const action of ["stop", "emergency-blackout"]) {
    const {ctx, calls, pending} = operatorFixture();
    ctx.emergencyDomainSummary = () => "";
    const check = ctx.testCueFromWorkspace("Q");
    ctx.api = async (path, options) => {
      calls.push({path, options});
      return readyRuntime;
    };
    if (action === "stop") await ctx.stopCueFromWorkspace();
    else await ctx.setCueWorkspaceBlackout(true);
    assert.equal(calls.at(-1).path, "/api/v1/projects/A/runtime/" + action);
    pending.resolve(readyRuntime);
    await check;
    assert.equal(calls.filter(c => c.options?.method === "POST").length, 1);
  }
});

test("Repeated starts, Cue Checks and overlapping publish/sync clicks are single-flight per view", async () => {
  for (const [page, invoke, duplicate] of [
    ["runtime", c => c.startRuntime("REHEARSAL"), c => c.startRuntime("REHEARSAL")],
    ["cues", c => c.testCueFromWorkspace("Q"), c => c.testCueFromWorkspace("Q")],
    ["cues", c => c.publishDraft(), c => c.syncDevicesFromWorkspace()],
    ["cues", c => c.syncDevicesFromWorkspace(), c => c.publishDraft()],
  ]) {
    const {ctx, calls, pending} = operatorFixture(page);
    const first = invoke(ctx);
    const second = duplicate(ctx);
    assert.equal(calls.length, 1);
    pending.reject(new Error("rejected"));
    await Promise.all([first, second]);
    await invoke(ctx);
    assert.equal(calls.length, 2);
  }
});

test("A previous workspace cannot unlock a newer pending publish", async () => {
  const {ctx, state, pending, calls} = operatorFixture();
  const previous = ctx.publishDraft();
  state.navigation = {};
  const next = deferred();
  ctx.api = path => { calls.push({path}); return next.promise; };
  const active = ctx.publishDraft();
  pending.resolve(readyRuntime);
  await previous;
  const duplicate = ctx.publishDraft();
  assert.equal(calls.length, 2);
  next.reject(new Error("rejected"));
  await Promise.all([active, duplicate]);
});

test("Cue rows, validation and revision are committed together after validation", async () => {
  const {ctx, state, pending} = operatorFixture("cues", cueRenderer);
  state.cueRenderGeneration = 0;
  state.currentRevision = {revision_id: "old"};
  ctx.loadCues = async () => ({cues: [{cue_id: "new"}], revision: {revision_id: "new", status: "DRAFT"}});
  ctx.api = path => path.endsWith("/validation") ? pending.promise : Promise.resolve({});
  const rendering = ctx.renderCues();
  await new Promise(resolve => setImmediate(resolve));
  state.navigation = {};
  pending.resolve({valid: true});
  await rendering;
  assert.equal(state.cues[0].cue_id, "Q");
  assert.equal(state.currentRevision.revision_id, "old");
  assert.equal(state.validation, undefined);
});

test("A preflight retry delay for one Project never blocks checking another", async () => {
  const code = section(app, "function refreshRuntimePreflight(", "async function renderRuntime(");
  const {ctx, state, calls} = operatorFixture("runtime", code);
  state.runtimePreflightRequestGeneration = 0;
  state.runtimePreflightFreshnessMs = 15000;
  ctx.loadProjectPreflight = async id => { calls.push(id); throw new Error("offline"); };
  ctx.refreshRuntimePreflight("A", state.user);
  await new Promise(resolve => setImmediate(resolve));
  ctx.refreshRuntimePreflight("A", state.user);
  state.project.project_id = "B";
  ctx.refreshRuntimePreflight("B", state.user);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["A", "B"]);
});

test("Session history and approval requests expire on a same-page credential renewal", async () => {
  const code = section(memorySource, "async function renderRehearsalApproval(", "async function renderSessionDetail(");
  const {ctx, state, pending} = operatorFixture("sessions", code);
  const current = ctx.beginSessionMemoryRead();
  const panel = {isConnected: true, textContent: "new account"};
  const rendering = ctx.renderRehearsalApproval(panel, "A", {session_id: "S", runtime_snapshot_id: "R"});
  state.csrf = "other";
  pending.resolve({report: {sessions: []}});
  await rendering;
  assert.equal(current(), false);
  assert.equal(panel.textContent, "new account");
});

const guidedHome = section(operatorScript("guided-ux"), "async function f002Optional(", "function f002CreateDetails(");
const profileHooks = section(operatorScript("workspace-profile"), "const f017BaseNavigate =", "function f017Init(");

function homeFixture() {
  const fixture = operatorFixture("dashboard", "");
  const {ctx, state} = fixture;
  state.dashboardRenderGeneration = 0;
  Object.assign(ctx, {
    esc: String, f002Step: String, f002StatusPill: String, f002Task: String,
    setShowSessionPresentation(active) { state.showSessionActive = active; },
    renderDashboard() {},
  });
  vm.runInNewContext(guidedHome, ctx);
  return fixture;
}

test("Guided Home pins a live SHOW detected by either Runtime or Dashboard", async () => {
  for (const source of ["runtime", "dashboard"]) {
    const {ctx, state, renders} = homeFixture();
    ctx.api = async path => {
      if (path.endsWith("/dashboard")) return {project: state.project, mode: source === "dashboard" ? "SHOW" : "EDIT"};
      if (path.endsWith("/runtime") && source === "runtime") return {session: {type: "SHOW"}};
      throw new Error("optional data unavailable");
    };
    await ctx.renderDashboard();
    assert.equal(state.showSessionActive, true);
    assert.deepEqual(renders, ["runtime"]);
    assert.equal(ctx.content.innerHTML, "unchanged");
  }
});

test("A late guided dashboard cannot switch back to an old Project or enter its SHOW", async () => {
  const {ctx, pending, renders, state} = homeFixture();
  const old = ctx.renderDashboard();
  state.project = {project_id: "B"};
  ctx.api = async path => path.endsWith("/dashboard") ? {project: {project_id: "B", name: "Beta"}} : {};
  await ctx.renderDashboard();
  pending.resolve({mode: "SHOW", project: {project_id: "A", name: "Alpha"}});
  await old;
  assert.equal(state.project.project_id, "B");
  assert.equal(state.showSessionActive, false);
  assert.match(ctx.content.innerHTML, /Beta/);
  assert.deepEqual(renders, []);
});

test("The profile wrapper remembers only the page that actually finished opening", async () => {
  const {ctx, state, pending} = operatorFixture("dashboard");
  const saved = [];
  Object.assign(ctx, {
    F017_PAGES: ["runtime", "dashboard"],
    f017RememberPage: (id, page) => saved.push([id, page]),
    navigate: async page => {
      state.page = page;
      state.navigation = {};
      if (page === "dashboard") await pending.promise;
    },
  });
  vm.runInNewContext(profileHooks, ctx);
  const old = ctx.navigate("dashboard");
  state.project = {project_id: "B"};
  await ctx.navigate("runtime");
  pending.resolve();
  await old;
  assert.deepEqual(saved, [["B", "runtime"]]);
});

test("Failed Open and Create cannot redirect a workspace through remembered preferences", async () => {
  const {ctx, renders} = operatorFixture("dashboard");
  Object.assign(ctx, {
    openProject: async () => false, createProject: async () => false,
    f017PreferredPage: () => "cues", f017ApplyProfile() {},
  });
  vm.runInNewContext(profileHooks, ctx);
  await ctx.openProject("A");
  await ctx.createProject({});
  assert.deepEqual(renders, []);
});

test("A successful open still restores the preferred workspace when no SHOW is active", async () => {
  const {ctx, renders, state} = operatorFixture("projects");
  Object.assign(ctx, {
    api: async () => ({project: {project_id: "A"}}),
    F017_PAGES: [], f017PreferredPage: () => "cues", f017ApplyProfile() {},
  });
  vm.runInNewContext(profileHooks, ctx);
  await ctx.openProject("A");
  assert.deepEqual(renders, ["dashboard", "cues"]);
  assert.equal(state.page, "cues");
});

test("Moving a Cue to a position cannot refresh another Draft after switching projects", async () => {
  const code = section(operatorScript("cue-studio"), "async function moveCueToPosition(", "function cueActionExecutionModeText(");
  const {ctx, state, calls, pending, renders} = operatorFixture("cues", code);
  ctx.window = {prompt: () => "1"};
  ctx.tr = String;
  const move = ctx.moveCueToPosition(state.cues[1]);
  assert.equal(calls[0].options.json.cue_ids.join(","), "R,Q");
  state.project = {project_id: "B"};
  pending.resolve({});
  await move;
  assert.deepEqual(renders, []);
});

test("A Project switch clears old runtime and editor state, while renaming preserves it", () => {
  const source = section(app, "function clearOperatorProjectState(", "function showLogin(") +
    section(app, "function updateWorkspaceProject(", "function pill(");
  const {ctx, state} = operatorFixture("dashboard", source);
  Object.assign(ctx, {
    projectPreflightRequests: new Map(), cueDialog: {open: false},
    setShowSessionPresentation: active => { state.showSessionActive = active; },
    el: () => ({classList: {remove() {}}}),
  });
  Object.assign(state, {
    workspaceProjectID: "A", currentRevision: {revision_id: "A-draft"},
    showSessionActive: true, runtimeForceExitAvailable: true, runtimeCueReceipt: {status: "old"},
    f002Targets: ["old"], runtimePreflight: {status: "PASS"},
  });
  state.project.name = "renamed";
  ctx.updateWorkspaceProject();
  assert.equal(state.currentRevision.revision_id, "A-draft");
  assert.equal(state.showSessionActive, true);
  state.project = {project_id: "B"};
  ctx.updateWorkspaceProject();
  assert.equal(state.workspaceProjectID, "B");
  assert.equal(state.currentRevision, null);
  assert.equal(state.cues.length, 0);
  assert.equal(state.runtimeForceExitAvailable, false);
  assert.equal(state.runtimeCueReceipt, null);
  assert.equal(state.f002Targets.length, 0);
  assert.equal(state.runtimePreflight, null);
  assert.equal(state.showSessionActive, false);
});

function sessionFixture() {
  const code = section(memorySource, "function beginSessionMemoryRead(", "async function loadNoteChoices(");
  const fixture = operatorFixture("sessions", code);
  const {ctx} = fixture;
  const controls = {};
  const exports = [];
  Object.assign(ctx, {
    el: id => id === "rehearsalApproval" ? null : (controls[id] ??= {addEventListener(type, fn) { this[type] = fn; }}),
    document: {documentElement: {lang: "en"}}, esc: String, fmtDate: String,
    memoryKind: String, pill: String, sessionEventTimelineMarkup: () => "", cueTraceCard: String,
    sessionComparisonMarkup: (...args) => args[3].name, downloadSessionTrace: session => exports.push(session.session_id),
  });
  return {...fixture, controls, exports};
}

const completedSession = {session_id: "B", project_id: "A", session_type: "SHOW", ended_at: 1, status: "COMPLETED"};

test("a retired trace cannot export, compare or reopen history while another trace loads", async () => {
  const {ctx, calls, controls, exports, pending} = sessionFixture();
  const first = ctx.renderSessionDetail("B");
  pending.resolve({session: completedSession});
  await first;
  controls.exportSessionTrace.click();
  const next = deferred();
  ctx.api = path => { calls.push({path}); return next.promise; };
  const second = ctx.renderSessionDetail("C");
  controls.exportSessionTrace.click();
  controls.prepareSessionCompare.click();
  controls.backSessions.click();
  controls.sessionEventCategory.change({target: {value: "safety"}});
  assert.deepEqual(exports, ["B"]);
  assert.equal(calls.length, 2);
  next.resolve({session: {...completedSession, session_id: "C"}});
  await second;
  assert.match(ctx.content.innerHTML, /Session C/);
});

test("a denied session detail removes the trace and offers a scoped retry", async () => {
  const {ctx, pending, controls, messages, state} = sessionFixture();
  const opening = ctx.renderSessionDetail("B");
  pending.reject(new Error("denied"));
  await opening;
  assert.match(ctx.content.innerHTML, /retrySessions/);
  assert.match(messages[0], /denied/);
  state.navigation = {};
  assert.equal(controls.retrySessions.click(), false);
});

test("an expired session detail error cannot clear the next project", async () => {
  const {ctx, pending, messages, state} = sessionFixture();
  const opening = ctx.renderSessionDetail("B");
  state.project.project_id = "C";
  ctx.content.innerHTML = "other project";
  pending.reject(new Error("late denial"));
  await opening;
  assert.equal(ctx.content.innerHTML, "other project");
  assert.deepEqual(messages, []);
});

test("a trace response must match both the requested session and project", async () => {
  for (const changed of [{session_id: "C"}, {project_id: "C"}]) {
    const {ctx, pending} = sessionFixture();
    const opening = ctx.renderSessionDetail("B");
    pending.resolve({session: {...completedSession, name: "wrong trace", ...changed}});
    await opening;
    assert.doesNotMatch(ctx.content.innerHTML, /wrong trace/);
    assert.match(ctx.content.innerHTML, /retrySessions/);
  }
});

test("preparing a new comparison retires both the old list and outstanding detail", async () => {
  const {ctx, controls, pending} = sessionFixture();
  const first = deferred();
  const prepare = () => ctx.prepareSessionComparison({session_id: "primary", session_type: "SHOW"}, [], [], "A", () => true);
  ctx.loadSessions = () => first.promise;
  const stale = prepare();
  ctx.loadSessions = async () => [completedSession];
  await prepare();
  first.resolve([{...completedSession, name: "stale list"}]);
  await stale;
  assert.doesNotMatch(controls.sessionComparisonPanel.innerHTML, /stale list/);
  controls.sessionComparisonChoice.value = "B";
  const detail = controls.sessionComparisonChoice.change();
  await prepare();
  pending.resolve({session: {...completedSession, name: "stale detail"}});
  await detail;
  assert.equal(controls.sessionComparisonResult.innerHTML, undefined);
});

test("comparison accepts the chosen completed session only", async () => {
  for (const changed of [{}, {status: "ACTIVE"}, {project_id: "other"}, {session_type: "REHEARSAL"}, {session_id: "C"}]) {
    const {ctx, controls, pending} = sessionFixture();
    ctx.loadSessions = async () => [completedSession];
    await ctx.prepareSessionComparison({session_id: "primary", session_type: "SHOW"}, [], [], "A", () => true);
    controls.sessionComparisonChoice.value = "B";
    const detail = controls.sessionComparisonChoice.change();
    pending.resolve({session: {...completedSession, name: "chosen", ...changed}});
    await detail;
    assert.equal(controls.sessionComparisonResult.innerHTML, Object.keys(changed).length ? undefined : "chosen");
  }
});

for (const stage of ["cues", "validation"]) {
  test("a denied " + stage + " read retires the previous Cue list and review", async () => {
    const {ctx, state, messages} = operatorFixture("cues", cueRenderer);
    state.cueRenderGeneration = 0;
    state.currentRevision = {status: "DRAFT"};
    state.validation = {valid: true};
    ctx.content.replaceChildren = () => { ctx.content.innerHTML = ""; };
    ctx.loadCues = async () => {
      if (stage === "cues") throw {status: 403};
      return {cues: [{cue_id: "private"}], revision: {status: "DRAFT"}};
    };
    ctx.api = async path => {
      if (path.endsWith("/validation")) throw {status: 403};
      return readyRuntime;
    };
    await ctx.renderCues();
    assert.equal(ctx.content.innerHTML, "");
    assert.equal(state.cues.length, 0);
    assert.equal(state.validation, null);
    assert.equal(state.currentRevision, null);
    assert.equal(messages.length, 1);
  });
}

function preflightFixture() {
  const fixture = operatorFixture("runtime", preflightLoader + runtimeRenderer);
  const {ctx, state} = fixture;
  let now = 100000;
  Object.assign(ctx, {projectPreflightRequests: new Map(), Date: {now: () => now, parse: Date.parse}});
  Object.assign(state, {runtimePreflightFreshnessMs: 15000, runtimePreflightRequestGeneration: 0});
  return {...fixture, advance: delta => { now += delta; }};
}

for (const [reason, patch] of Object.entries({
  project: {project_id: "other"}, status: {status: "UNKNOWN"}, timestamp: {evaluated_at: "bad"},
  snapshot: {runtime_snapshot_id: ""}, checks: {checks: null}, contradiction: {checks: [{status: "BLOCK"}]},
  unrecognized: {checks: [{status: "SKIPPED"}]},
})) {
  test("Preflight rejects invalid " + reason + " evidence before caching", async () => {
    const {ctx, state, pending} = preflightFixture();
    const request = ctx.loadProjectPreflight("A");
    pending.resolve({...reportFor("A"), ...patch});
    await assert.rejects(request, /incomplete or inconsistent/);
    assert.equal(state.runtimePreflightCheckedAt, 0);
    assert.equal(ctx.projectPreflightRequests.size, 0);
  });
}

test("an unpublished Project can still explain its blocking report", async () => {
  const {ctx, state, pending} = preflightFixture();
  const request = ctx.loadProjectPreflight("A");
  pending.resolve({...reportFor("A", "BLOCK"), runtime_snapshot_id: undefined});
  await request;
  assert.equal(ctx.runtimePreflightIsFresh("A", state.user, ""), true);
  assert.equal(ctx.runtimePreflightIsFresh("A", state.user, "new"), false);
});

test("the freshness window includes time spent waiting for the Hub", async () => {
  const {ctx, state, pending, advance} = preflightFixture();
  const request = ctx.loadProjectPreflight("A");
  advance(14000);
  pending.resolve(reportFor("A"));
  await request;
  const fresh = () => ctx.runtimePreflightIsFresh("A", state.user, "snapshot");
  assert.equal(fresh(), true);
  assert.equal(ctx.runtimePreflightIsFresh("A", state.user, "replacement"), false);
  state.csrf = "rotated";
  assert.equal(fresh(), false);
  state.csrf = "session";
  advance(1001);
  assert.equal(fresh(), false);
});

for (const delta of [-1, 15001]) {
  test("a reply outside the local time window is discarded at " + delta + " ms", async () => {
    const {ctx, pending, advance} = preflightFixture();
    const request = ctx.loadProjectPreflight("A");
    advance(delta);
    pending.resolve(reportFor("A"));
    await assert.rejects(request, /expired/);
  });
}

test("a newer review survives a late failure after leaving and returning to Runtime", async () => {
  const {ctx, state, pending} = preflightFixture();
  const older = ctx.loadProjectPreflight("A");
  state.navigation = {};
  ctx.api = async () => reportFor("A", "WARN");
  await ctx.loadProjectPreflight("A");
  pending.reject(Object.assign(new Error("denied"), {status: 403}));
  await assert.rejects(older, /denied/);
  assert.equal(state.runtimePreflight.status, "WARN");
  assert.equal(ctx.runtimePreflightIsFresh("A", state.user, "snapshot"), true);
});

test("rejected access invalidates both the report and its timestamp", async () => {
  const {ctx, state, pending} = preflightFixture();
  state.runtimePreflight = reportFor("A");
  state.runtimePreflightCheckedAt = 99999;
  const request = ctx.loadProjectPreflight("A");
  pending.reject(Object.assign(new Error("denied"), {status: 403}));
  await assert.rejects(request, /denied/);
  assert.equal(state.runtimePreflight, null);
  assert.equal(state.runtimePreflightCheckedAt, 0);
});

test("SHOW is checked both before and after operator confirmation, without replay", async () => {
  const {ctx, calls, state} = operatorFixture("runtime");
  let confirmed = 0, fresh = true;
  ctx.confirm = () => { confirmed++; fresh = false; return true; };
  await ctx.startRuntime("SHOW", () => fresh);
  await ctx.startRuntime("SHOW", () => fresh);
  await ctx.startRuntime("SHOW");
  assert.equal(calls.length, 0);
  assert.equal(confirmed, 1);
  assert.equal(state.pendingRuntimeStart, undefined);
});

test("Runtime connection loss disables SHOW and withdraws the earlier verdict", async () => {
  const {ctx, state, pending} = preflightFixture();
  state.runtimeRenderGeneration = 0;
  const nodes = {startShowButton: {}, runtimePreflightVerdict: {}, runtimePreflightDetails: {}};
  const issues = {};
  ctx.content.querySelector = () => issues;
  ctx.el = id => nodes[id];
  const loading = ctx.renderRuntime();
  pending.reject(new Error("connection lost"));
  await assert.rejects(loading, /connection lost/);
  assert.equal(nodes.startShowButton.disabled, true);
  assert.match(nodes.runtimePreflightVerdict.textContent, /NOT CURRENT/);
  assert.equal(issues.hidden, true);
  assert.equal(state.runtimePreflightCheckedAt, 0);
});

test("rename reviews the displayed title and never replays a conflicting PATCH", async () => {
  const {ctx, pending, calls, messages, state} = operatorFixture("projects");
  const button = {};
  const rename = ctx.renameProject("A", button);
  await ctx.renameProject("A", button);
  assert.equal(calls[0].options.json.expected_name, "Alpha");
  pending.reject({status: 409, payload: {error_code: "PROJECT_NAME_CHANGED"}});
  await rename;
  assert.equal(calls.length, 1);
  assert.match(messages[0], /Reload/);
  assert.equal(button.disabled, false);
  assert.equal(state.projects[0].name, "Alpha");
});

test("rename readback does not replace a newer title with the earlier PATCH response", async () => {
  const {ctx, pending, state} = operatorFixture("projects");
  const rename = ctx.renameProject("A", {});
  ctx.api = async () => ({projects: [{project_id: "A", name: "Gamma"}]});
  pending.resolve({project: {project_id: "A", name: "Beta"}});
  await rename;
  assert.equal(state.project.name, "Gamma");
});

for (const mode of ["arrow", "position"]) {
  test(mode + " reorder sends the reviewed IDs and refreshes once on conflict", async () => {
    const {ctx, pending, calls, renders, state} = operatorFixture();
    const studio = operatorScript("cue-studio");
    ctx.window = {prompt: () => "2"};
    ctx.tr = (_, en) => en;
    vm.runInNewContext(section(studio, "async function moveCueToPosition(", "function cueActionExecutionModeText("), ctx);
    const move = mode === "arrow" ? ctx.moveCue("Q", 1) : ctx.moveCueToPosition(state.cues[0]);
    assert.deepEqual(Array.from(calls[0].options.json.expected_cue_ids), ["Q", "R"]);
    assert.deepEqual(Array.from(calls[0].options.json.cue_ids), ["R", "Q"]);
    pending.reject({status: 409, payload: {error_code: "CUE_ORDER_CHANGED"}});
    await move;
    assert.equal(calls.length, 1);
    assert.equal(renders.length, 1);
    assert.equal(renders[0][1], "warn");
  });
}

const lightingSource = operatorScript("lighting-authoring");
test("lighting reorder keeps non-lighting positions and the reviewed global order", async () => {
  const {ctx, pending, calls, renders} = operatorFixture("lighting-cues", section(lightingSource,
    "async function moveCue(", "function showGlobalError("));
  const first = {cue_id: "L1", order_index: 1}, last = {cue_id: "L2", order_index: 3};
  Object.assign(ctx, {cueModel: {cues: [first, last]}, allCueModel: {cues: [first, {cue_id: "OSC"}, last]},
    pid: () => "A", tx: String, renderLightingCues: ctx.renderCues});
  const move = ctx.moveCue(last, "up");
  assert.deepEqual(Array.from(calls[0].options.json.expected_cue_ids), ["L1", "OSC", "L2"]);
  assert.deepEqual(Array.from(calls[0].options.json.cue_ids), ["L2", "OSC", "L1"]);
  ctx.state.navigation = {};
  pending.resolve({});
  await move;
  assert.deepEqual(renders, []);
});

for (const field of ["user", "csrf", "navigation"]) {
  test("lighting translation cannot save after changing " + field, async () => {
    const {ctx, pending, calls, state} = operatorFixture("lighting-cues", section(lightingSource,
      "async function saveCue(", "async function duplicateCue("));
    const button = {isConnected: true, disabled: false};
    Object.assign(ctx, {pid: () => "A", readOperation: () => ({}), allCueModel: {cues: []},
      document: {querySelector: () => ({isConnected: true, dataset: {}}),
        getElementById: id => id === "lightingCueSave" ? button : {value: "Name"}}});
    const save = ctx.saveCue();
    await ctx.saveCue();
    state[field] = {};
    pending.resolve({actions: [{target_ref: "test"}]});
    await save;
    assert.equal(calls.length, 1);
    assert.match(calls[0].path, /cue-actions$/);
  });
}

for (const fail of [false, true]) {
  test("retired lighting model " + (fail ? "error" : "response") + " cannot replace another view", async () => {
    const {ctx, pending, state} = operatorFixture("lighting-cues", section(lightingSource,
      "async function renderLightingCues(", "function bindCueList("));
    Object.assign(ctx, {setPage() {}, pid: () => "A", loadModels: () => pending.promise,
      controllerModel: "original", cueModel: "original", allCueModel: "original"});
    const render = ctx.renderLightingCues();
    state.navigation = {};
    if (fail) pending.reject(new Error("old project"));
    else pending.resolve([{}, {}, {}]);
    await render;
    assert.equal(ctx.controllerModel, "original");
    assert.equal(ctx.cueModel, "original");
    assert.equal(ctx.content.innerHTML, "unchanged");
  });
}
