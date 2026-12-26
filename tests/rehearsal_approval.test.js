"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");

const memory = fs.readFileSync("internal/operatorweb/static/memory.js", "utf8");
const approval = memory.slice(memory.indexOf("async function renderRehearsalApproval("), memory.indexOf("async function renderSessionDetail("));
const session = { session_id: "rehearsal A", runtime_snapshot_id: "historic snapshot" };

function harness(eligible) {
  const calls = [];
  let change;
  const select = { addEventListener: (_, handler) => { change = handler; } };
  const container = { isConnected: true, querySelector: () => eligible ? select : null };
  const ctx = {
    state: { user: {}, project: { project_id: "project A" }, page: "sessions" },
    esc: String, f028CanEditSelection: () => true,
    api: async (url, options) => {
      calls.push([url, options]);
      return { report: { sessions: [
        { session_id: "other", selection_mode: "EXCLUDE", eligible: true },
        { session_id: session.session_id, runtime_snapshot_id: session.runtime_snapshot_id, observation_count: 4, selection_mode: "AUTO", eligible },
      ] } };
    },
  };
  vm.runInNewContext(approval, ctx);
  return { calls, ctx, container, select, open: () => ctx.renderRehearsalApproval(container, "project A", session), change: () => change() };
}

test("approval reads the historical snapshot and writes only the reviewed rehearsal", async () => {
  const h = harness(true);
  await h.open();
  assert.match(h.calls[0][0], /runtime_snapshot_id=historic%20snapshot&session_id=rehearsal%20A$/);
  assert.equal(h.select.value, "AUTO");
  h.select.value = "INCLUDE";
  await h.change();
  assert.match(h.calls[1][0], /projects\/project%20A\/timing-intelligence\/sessions\/rehearsal%20A$/);
  assert.equal(h.calls[1][1].json.mode, "INCLUDE");
  assert.equal(h.calls[1][1].json.review.mode, "AUTO");
  assert.equal(h.calls[1][1].json.review.runtime_snapshot_id, session.runtime_snapshot_id);
});

test("a detached review cannot submit and an ineligible rehearsal is read-only", async () => {
  const h = harness(true);
  await h.open();
  h.container.isConnected = false;
  await h.change();
  assert.equal(h.calls.length, 1);
  const readOnly = harness(false);
  await readOnly.open();
  assert.doesNotMatch(readOnly.container.innerHTML, /<select>/);
});

test("an older approval report cannot overwrite the latest rehearsal review", async () => {
  const pending = [];
  const container = { isConnected: true, innerHTML: "", querySelector: () => null };
  const ctx = {
    state: { user: {}, project: { project_id: "project A" }, page: "sessions" },
    esc: String,
    f028CanEditSelection: () => false,
    api: () => new Promise(resolve => pending.push(resolve)),
  };
  vm.runInNewContext(approval, ctx);
  const first = ctx.renderRehearsalApproval(container, "project A", session);
  const second = ctx.renderRehearsalApproval(container, "project A", session);
  assert.equal(pending.length, 2);
  const response = (mode) => ({ report: { sessions: [{
    session_id: session.session_id, runtime_snapshot_id: session.runtime_snapshot_id,
    observation_count: 4, selection_mode: mode, eligible: true, effective: mode === "INCLUDE"
  }] } });
  pending[1](response("INCLUDE"));
  await second;
  assert.match(container.innerHTML, /Selection: INCLUDE/);
  const latestHTML = container.innerHTML;
  pending[0](response("AUTO"));
  await first;
  assert.equal(container.innerHTML, latestHTML, "stale approval replaced latest review");
});

test("session-history approval ignores a late report after switching projects", async () => {
  const h = harness(true);
  h.container.innerHTML = "";
  let deliver;
  h.ctx.api = () => new Promise(resolve => { deliver = resolve; });
  const pending = h.open();
  assert.equal(typeof deliver, "function");
  h.ctx.state.project = { project_id: "project B" };
  deliver({ report: { sessions: [{
    session_id: session.session_id, runtime_snapshot_id: session.runtime_snapshot_id,
    observation_count: 3, selection_mode: "INCLUDE", eligible: true,
  }] } });
  await pending;
  assert.equal(h.container.innerHTML, "", "old Project timing evidence appeared after switch");
});

test("session-history approval ignores a late report after switching users", async () => {
  const h = harness(true);
  h.container.innerHTML = "";
  let deliver;
  h.ctx.api = () => new Promise(resolve => { deliver = resolve; });
  const pending = h.open();
  h.ctx.state.user = { user_id: "another-user" };
  deliver({ report: { sessions: [{
    session_id: session.session_id, runtime_snapshot_id: session.runtime_snapshot_id,
    observation_count: 3, selection_mode: "INCLUDE", eligible: true,
  }] } });
  await pending;
  assert.equal(h.container.innerHTML, "", "old user's approval evidence appeared after switch");
});

test("switching user or Project disables stale approval controls before mutation", async () => {
  for (const switchScope of [
    h => { h.ctx.state.project = { project_id: "project B" }; },
    h => { h.ctx.state.user = { user_id: "another-user" }; },
  ]) {
    const h = harness(true);
    await h.open();
    h.select.value = "INCLUDE";
    switchScope(h);
    await h.change();
    assert.equal(h.calls.length, 1, "old review sent a write after scope switch");
  }
});

test("a conflicting approval reloads the reviewed snapshot without replaying the write", async () => {
  const h = harness(true);
  const calls = [];
  let mode = "AUTO";
  h.ctx.globalMessage = {};
  h.ctx.errorMessage = error => error.message;
  h.ctx.setMessage = () => {};
  h.ctx.api = async (url, options) => {
    calls.push([url, options]);
    if (options?.method === "PUT") {
      mode = "EXCLUDE";
      throw Object.assign(new Error("selection changed"), { status: 409 });
    }
    return { report: { sessions: [{
      session_id: session.session_id, runtime_snapshot_id: session.runtime_snapshot_id,
      observation_count: 4, selection_mode: mode, eligible: true,
    }] } };
  };
  await h.open();
  h.select.value = "INCLUDE";
  await h.change();
  assert.equal(h.select.value, "EXCLUDE");
  assert.deepEqual(calls.map(([, options]) => options?.method || "GET"), ["GET", "PUT", "GET"]);
  assert.equal(calls[2][0], calls[0][0], "conflict refresh must use the original snapshot and rehearsal");
});

const timing = fs.readFileSync("internal/operatorweb/static/timing-intelligence.js", "utf8");

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
}

function control(value = "") {
  return {value, isConnected: true, dataset: {sessionId: "S A"},
    addEventListener(type, listener) { this[type] = listener; }};
}

function timingFixture() {
  const calls = [], messages = [];
  const state = {user: {role: "OWNER"}, project: {project_id: "P"}, csrf: "one"};
  const candidate = {session_id: "S A", runtime_snapshot_id: "old", eligible: true, selection_mode: "AUTO",
    lifecycle_state: "ACTIVE", rehearsal_purpose: "PREVIEW", observation_count: 2};
  const report = {project_id: "P", runtime_snapshot_id: "new", sessions: [candidate]};
  const segment = {report: {...report, runtime_snapshot_id: "old", segment_review: {
    points: [{sequence: 2, cue_name: "A"}, {sequence: 5, cue_name: "B"}], excluded: [{first: 2, last: 5}]}}};
  const fields = {first: control("2"), last: control("5"), exclude: control(), restore: control()};
  fields.restore.dataset = {first: "2", last: "5"};
  const editor = {isConnected: true, replaceChildren() { this.innerHTML = ""; },
    querySelector: selector => fields[selector.slice(14, -1)], querySelectorAll: () => [fields.restore]};
  const capture = control(), review = control(), selection = control("INCLUDE");
  review.parentElement = {querySelector: () => editor};
  const buttons = {".timing-segment-review": [review], ".timing-capture-toggle": [capture],
    ".timing-selection": [selection], "button, select, input": [review, capture, selection, ...Object.values(fields)]};
  const content = {replaceChildren() { this.innerHTML = ""; }, querySelectorAll: key => buttons[key]};
  const ctx = {state, content, URLSearchParams, globalMessage: {}, setMessage: (_, text) => messages.push(text),
    errorMessage: e => e.message, esc: String, pill: String, window: {confirm: () => true},
    el: () => null, document: {querySelector: () => null}, localStorage: {getItem: () => "en"},
    setPage(page) { state.navigation = {}; state.page = page; },
    async api(url, options) {
      calls.push({url, options});
      if (options) return ctx.write?.promise;
      if (url.endsWith("/cues")) return {cues: []};
      if (url.includes("review_session_id")) return ctx.read?.promise || segment;
      return ctx.load?.promise || {report};
    }};
  vm.runInNewContext(timing, ctx);
  return {state, report, candidate, calls, messages, segment, editor, fields, capture, review, selection, ctx,
    writes: () => calls.filter(c => c.options), open: () => ctx.renderTimingIntelligenceWorkspace("a", "b")};
}

for (const [name, switchView] of Object.entries({
  navigation: h => { h.state.navigation = {}; },
  credentials: h => { h.state.csrf = "renewed"; },
  project: h => { h.state.project.project_id = "other"; },
  account: h => { h.state.user = {role: "OWNER"}; },
})) {
  test("pending timing reports expire on " + name + " change", async () => {
    const h = timingFixture();
    h.ctx.load = deferred();
    const opening = h.open();
    switchView(h);
    h.ctx.content.innerHTML = "next view";
    h.ctx.load.resolve({report: h.report});
    await opening;
    assert.equal(h.ctx.content.innerHTML, "next view");
  });

  test("timing changes never reopen a workspace after " + name + " change", async () => {
    const h = timingFixture();
    await h.open();
    h.ctx.write = deferred();
    const saving = h.capture.click();
    switchView(h);
    h.ctx.write.reject(new Error("late denial"));
    await saving;
    assert.equal(h.calls.length, 3);
    assert.deepEqual(h.messages, [""]);
  });

  test("stale approval, capture and segment buttons expire on " + name + " change", async () => {
    const h = timingFixture();
    await h.open();
    await h.review.onclick();
    switchView(h);
    await h.selection.change();
    await h.capture.click();
    await h.fields.exclude.onclick();
    await h.fields.restore.onclick();
    await h.review.onclick();
    assert.equal(h.calls.length, 3);
    assert.equal(h.writes().length, 0);
  });
}

test("capture locks the report against competing edits and rereads after a lost reply", async () => {
  const h = timingFixture();
  await h.open();
  await h.review.onclick();
  h.ctx.write = deferred();
  const pause = h.capture.click();
  await h.capture.click();
  await h.fields.restore.onclick();
  await h.selection.change();
  h.ctx.write.reject(new TypeError("lost response"));
  await pause;
  assert.equal(h.writes().length, 1);
  assert.equal(h.writes()[0].options.json.paused, true);
  assert.equal(h.calls.length, 6);
  assert.match(h.calls[4].url, /section_from_cue_id=a&section_to_cue_id=b/);
  assert.equal(h.messages.at(-1), "lost response");
});

test("revoke requires confirmation and submits the reviewed rehearsal snapshot once", async () => {
  const h = timingFixture();
  h.candidate.selection_mode = "INCLUDE";
  await h.open();
  h.ctx.window.confirm = () => false;
  h.selection.value = "AUTO";
  await h.selection.change();
  assert.equal(h.selection.value, "INCLUDE");
  assert.equal(h.writes().length, 0);
  h.ctx.window.confirm = () => true;
  h.selection.value = "EXCLUDE";
  await h.selection.change();
  const write = h.writes()[0];
  assert.match(write.url, /sessions\/S%20A$/);
  assert.deepEqual(JSON.parse(JSON.stringify(write.options.json)), {mode: "EXCLUDE", review: {mode: "INCLUDE", runtime_snapshot_id: "old"}});
});

for (const excluded of [true, false]) {
  test("historical segment review sends the exact range, excluded=" + excluded, async () => {
    const h = timingFixture();
    await h.open();
    await h.review.onclick();
    assert.match(h.calls[2].url, /review_session_id=S%20A&session_id=S%20A/);
    h.fields.first.value = "6";
    await h.fields.exclude.onclick();
    assert.equal(h.writes().length, 0);
    h.fields.first.value = "2";
    await (excluded ? h.fields.exclude : h.fields.restore).onclick();
    assert.deepEqual(JSON.parse(JSON.stringify(h.writes()[0].options.json)), {segment: {first: 2, last: 5, excluded}});
  });
}

test("a mismatched historical snapshot cannot provide segment controls", async () => {
  const h = timingFixture();
  await h.open();
  h.segment.report.runtime_snapshot_id = "different";
  await h.review.onclick();
  assert.equal(h.fields.exclude.onclick, undefined);
  assert.match(h.messages.at(-1), /Refresh/);
});

test("an expired segment request cannot display observations after navigation", async () => {
  const h = timingFixture();
  await h.open();
  h.ctx.read = deferred();
  const pending = h.review.onclick();
  h.state.navigation = {};
  h.ctx.read.resolve(h.segment);
  await pending;
  assert.equal(h.editor.innerHTML, "");
});

test("a denied segment read rechecks access without resending the review", async () => {
  const h = timingFixture();
  await h.open();
  h.ctx.read = deferred();
  const pending = h.review.onclick();
  h.ctx.read.reject(Object.assign(new Error("denied"), {status: 403}));
  await pending;
  assert.equal(h.calls.length, 5);
  assert.equal(h.writes().length, 0);
  assert.equal(h.editor.innerHTML, "");
});

test("session approval expires immediately when another trace begins loading", async () => {
  const h = harness(true);
  await h.open();
  h.ctx.state.sessionMemoryRequest = {};
  h.select.value = "INCLUDE";
  await h.change();
  assert.equal(h.calls.length, 1);
});

test("an uncertain session approval reads back once without repeating a change", async () => {
  const h = harness(true);
  await h.open();
  const write = deferred(), read = h.ctx.api;
  let writes = 0;
  Object.assign(h.ctx, {globalMessage: {}, setMessage() {}, errorMessage: String,
    api: (url, options) => options ? (++writes, write.promise) : read(url)});
  h.select.value = "INCLUDE";
  const pending = h.change();
  await h.change();
  write.reject(new Error("lost"));
  await pending;
  assert.equal(writes, 1);
  assert.equal(h.calls.length, 2);
  assert.equal(h.select.value, "AUTO");
});
