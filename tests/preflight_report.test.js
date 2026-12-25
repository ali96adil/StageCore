"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");

const source = fs.readFileSync("internal/operatorweb/static/preflight.js", "utf8");
const localization = fs.readFileSync("internal/operatorweb/static/localization.js", "utf8");

async function renderPreflightHarness(report) {
  const elements = new Map();
  const listeners = new Map();
  const downloaded = {clicked: false, blob: null, revoked: []};
  let apiReads = 0;
  const anchor = {
    style: {},
    click() { downloaded.clicked = true; },
    remove() {},
  };
  const content = {innerHTML: ""};
  const context = {
    navigate() {},
    renderDashboard() {},
    state: {page: "preflight", user: {}, project: {project_id: "show-a", name: "Qariyat Show"}, preflightRenderGeneration: 0},
    loadProjectPreflight: async () => { apiReads++; return report; },
    content,
    el(id) {
      if (!elements.has(id)) {
        elements.set(id, {addEventListener(event, handler) { listeners.set(`${id}:${event}`, handler); }});
      }
      return elements.get(id);
    },
    setPage() {},
    setMessage() {},
    errorMessage: (error) => String(error),
    esc: (value) => String(value ?? ""),
    fmtDate: (value) => String(value ?? ""),
    pill: (label) => `<span>${label}</span>`,
    document: {
      querySelectorAll: () => [],
      createElement: () => anchor,
      body: {appendChild() {}},
    },
    window: {setTimeout(callback) { callback(); return 1; }},
    URL: {
      createObjectURL(blob) { downloaded.blob = blob; return "blob:preflight-report"; },
      revokeObjectURL(url) { downloaded.revoked.push(url); },
    },
    Blob: class {
      constructor(parts, options) {
        this.parts = parts;
        this.type = options.type;
      }
    },
  };
  await vm.runInNewContext(`${source}\nrenderPreflight()`, context);
  return {context, content, downloaded, elements, listeners, anchor, get apiReads() { return apiReads; }};
}

test("Preflight downloads the exact evaluated report with a sanitized timestamped filename", async () => {
  const report = {
    status: "WARN",
    project_id: "show-a",
    runtime_snapshot_id: "snapshot-9",
    snapshot_version: 9,
    evaluated_at: "2026-11-14T02:00:00.000Z",
    checks: [{key: "midi.destination.action-a", category: "companion", status: "WARN", summary: "MIDI destination is present; application execution is unverified"}],
    roles: [],
    media: [],
    storage: {state: "HEALTHY", status: "PASS", free_bytes: 1024, reserve_bytes: 128, free_percent: 100, writable: true},
  };
  const ui = await renderPreflightHarness(report);

  assert.match(ui.content.innerHTML, /Download report/);
  assert.match(ui.content.innerHTML, /2026-11-14T02:00:00\.000Z/);
  const download = ui.listeners.get("exportPreflight:click");
  assert.equal(typeof download, "function");
  download();

  assert.equal(ui.downloaded.clicked, true);
  assert.equal(ui.anchor.href, "blob:preflight-report");
  assert.equal(ui.anchor.download, "StageCore-Preflight-qariyat-show-2026-11-14T02-00-00Z.json");
  assert.equal(ui.downloaded.blob.type, "application/json");
  assert.deepEqual(JSON.parse(ui.downloaded.blob.parts[0]), report);
  assert.deepEqual(ui.downloaded.revoked, ["blob:preflight-report"]);
});

test("Preflight report export uses the already loaded result without a second API read", async () => {
  const report = {
    status: "PASS", project_id: "show-a", evaluated_at: "2026-11-14T02:00:00Z",
    checks: [], roles: [], media: [], storage: {state: "HEALTHY", status: "PASS"},
  };
  const ui = await renderPreflightHarness(report);
  assert.equal(ui.apiReads, 1);
  ui.listeners.get("exportPreflight:click")();
  assert.equal(ui.apiReads, 1);
  assert.equal(JSON.parse(ui.downloaded.blob.parts[0]).evaluated_at, report.evaluated_at);
});

test("lighting drift warning links to configuration without blocking the report", async () => {
  const report = {
    status: "WARN", project_id: "show-a", evaluated_at: "2026-11-14T02:00:00Z",
    checks: [{key: "lighting.draft_snapshot_sync", category: "lighting", status: "WARN", summary: "Draft lighting configuration differs from published Snapshot"}],
    roles: [], media: [], storage: {state: "HEALTHY", status: "PASS"},
  };
  const ui = await renderPreflightHarness(report);
  assert.match(ui.content.innerHTML, /data-page="lighting-setup"/);
  assert.match(ui.content.innerHTML, /Open Lighting Configuration/);
  assert.match(ui.content.innerHTML, /Draft lighting configuration differs from published Snapshot/);
});

test("the report download control has an Arabic label", () => {
  assert.match(localization, /"Download report": "تنزيل التقرير"/);
  assert.ok(localization.includes("Run stagecore clock, then compare the Hub and RTC against a trusted local (LAN) time reference before rehearsal. If the Hub clock is outside the token validity window, local sign-in and session checks can fail."));
  assert.match(localization, /"MIDI destination is listed on the assigned Companion": "وجهة MIDI مدرجة في الجهاز المرافق المعيّن"/);
  assert.ok(localization.includes("Companion inventory lists this exact name. This does not verify Ableton receipt or external execution; use an attended non-show test for end-to-end evidence."));
  assert.match(localization, /"Draft lighting configuration differs from published Snapshot":/);
  assert.ok(localization.includes("Runtime execution remains bound to the immutable published Snapshot"));
});

const restricted = {status: "BLOCK", project_id: "show-a", evaluated_at: "2026-11-14T02:00:00Z",
  checks: [], roles: [], media: [], storage: {state: "HEALTHY", status: "PASS"}};

test("a restricted BLOCK never implies zero blockers or no media dependencies", async () => {
  const ui = await renderPreflightHarness(restricted);
  assert.match(ui.content.innerHTML, /Some Preflight details are unavailable/);
  assert.doesNotMatch(ui.content.innerHTML, /Blocking checks<\/span><span class="value">0/);
  assert.doesNotMatch(ui.content.innerHTML, /No required media in this Runtime Snapshot/);
});

test("review sorts blockers first without changing downloaded evidence", async () => {
  const report = {...restricted, checks: [
    {status: "PASS", summary: "first pass"},
    {status: "WARN", summary: "second warning", category: "clock"},
    {status: "BLOCK", summary: "third blocker", category: "storage"},
    {status: "BLOCK", summary: "fourth blocker", key: "midi.destination.1", category: "companion"},
  ]};
  const before = structuredClone(report);
  const ui = await renderPreflightHarness(report);
  const html = ui.content.innerHTML;
  assert.ok(html.indexOf("third blocker") < html.indexOf("fourth blocker"));
  assert.ok(html.indexOf("fourth blocker") < html.indexOf("second warning"));
  assert.ok(html.indexOf("second warning") < html.indexOf("first pass"));
  assert.match(html, /Check writable storage/);
  assert.match(html, /Check the exact MIDI destination/);
  ui.listeners.get("exportPreflight:click")();
  assert.deepEqual(JSON.parse(ui.downloaded.blob.parts[0]), before);
});

test("severity filtering is local, counts visible findings and keeps report order", async () => {
  const ui = await renderPreflightHarness(restricted);
  const rows = ["BLOCK", "WARN", "PASS"].map(preflightStatus => ({dataset: {preflightStatus}}));
  ui.context.document.querySelectorAll = () => rows;
  for (const [choice, count] of [["ISSUES", 2], ["BLOCK", 1], ["WARN", 1], ["PASS", 1], ["ALL", 3]]) {
    ui.elements.get("preflightSeverity").value = choice;
    ui.listeners.get("preflightSeverity:change")();
    assert.equal(rows.filter(row => !row.hidden).length, count);
    assert.equal(ui.elements.get("preflightVisible").textContent, count + " / 3");
  }
  assert.equal(ui.apiReads, 1);
});

for (const change of ["user", "navigation", "csrf", "project", "preflightRenderGeneration"]) {
  test("retired report cannot export after a change of " + change, async () => {
    const ui = await renderPreflightHarness(restricted);
    ui.context.state[change] = {};
    ui.listeners.get("exportPreflight:click")();
    assert.equal(ui.downloaded.clicked, false);
  });
}

test("an expired report retires its verdict and download even before the timer fires", async () => {
  const ui = await renderPreflightHarness(restricted);
  Object.assign(ui.context.state, {runtimePreflightCheckedAt: Date.now() - 16000, runtimePreflightFreshnessMs: 15000});
  ui.listeners.get("exportPreflight:click")();
  assert.equal(ui.downloaded.clicked, false);
  assert.equal(ui.elements.get("exportPreflight").disabled, true);
  assert.match(ui.elements.get("preflightLiveStatus").textContent, /expired/);
});

test("a denied refresh clears earlier detail and prevents download from the prior report", async () => {
  const ui = await renderPreflightHarness(restricted);
  const old = ui.listeners.get("exportPreflight:click");
  const state = ui.context.state;
  Object.assign(state, {runtimePreflight: restricted, runtimePreflightProjectID: "show-a", runtimePreflightUser: state.user});
  ui.context.loadProjectPreflight = async () => { throw Object.assign(new Error("denied"), {status: 403}); };
  await assert.rejects(ui.context.renderPreflight(), /denied/);
  assert.match(ui.content.innerHTML, /retryPreflight/);
  assert.doesNotMatch(ui.content.innerHTML, /exportPreflight/);
  old();
  assert.equal(ui.downloaded.clicked, false);
});
