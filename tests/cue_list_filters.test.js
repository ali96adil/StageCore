"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");

const app = fs.readFileSync("internal/operatorweb/static/app.js", "utf8");
const filterSource = app.slice(app.indexOf("const cueListFilterStoragePrefix"), app.indexOf("async function renderCues("));
const cueHelpers = app.slice(app.indexOf("function cuePolicyObject("), app.indexOf("function cueParentMapFor("));

function makeView(cues, projectID = "show-a", report = null) {
  const values = new Map();
  const rows = [];
  const cueMap = new Map(cues.map((cue) => [cue.cue_id, cue]));
  const parents = new Map();
  for (const cue of cues) {
    for (const childID of cue.execution_policy?.linked_cue_ids || []) {
      if (!parents.has(childID)) parents.set(childID, cue.cue_id);
    }
  }
  for (const cue of cues) {
    rows.push({
      dataset: {
        cueId: cue.cue_id,
        search: "",
        actionTypes: "",
        mixed: "false",
        enabled: String(cue.enabled),
        linked: String(cue.execution_policy?.linked_cue_ids?.length > 0 || parents.has(cue.cue_id)),
      },
      hidden: false,
    });
  }

  const controls = {
    cueListSearch: { value: "" },
    cueListTypeFilter: { value: "all" },
    cueListEnabledFilter: { value: "all" },
    cueListLinkedFilter: { value: "all" },
    cueListReviewFilter: { value: "all", dispatchEvent() {} },
    cueListEmptyResult: { hidden: true },
    cueListCount: { innerHTML: "" },
  };
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const context = {
    state: { user: {user_id: "alice"}, project: { project_id: projectID } },
    localStorage: storage, Event,
    content: { querySelectorAll: () => rows },
    el: (id) => controls[id] || null,
  };
  const runtime = vm.createContext(context);
  vm.runInContext(cueHelpers + filterSource, runtime);
  const evidence = runtime.cueValidationIndex(cues, report);
  const indexCache = new Map();
  rows.forEach((row, index) => {
    Object.assign(row.dataset, runtime.cueSearchRecord(cues[index], cueMap, parents, indexCache, evidence.direct));
    row.dataset.mixed = String(row.dataset.mixed);
    row.dataset.linked = String(row.dataset.linked);
  });
  return { context: runtime, evidence, controls, rows, values, cues };
}

const cues = [
  {
    cue_id: "parent", order_index: 1, display_label: "Q1", name: "Opening",
    notes_summary: "House opens", enabled: true, cue_type: "STANDARD",
    execution_policy: { linked_cue_ids: ["child"] },
    actions: [{ action_id: "light", capability_key: "lighting.front", target_ref: "HOUSE" }],
  },
  {
    cue_id: "child", order_index: 2, display_label: "Q1a", name: "Ableton entrance",
    notes_summary: "beat", enabled: false, cue_type: "STANDARD", execution_policy: { linked_cue_ids: ["grandchild"] },
    actions: [{ action_id: "midi", capability_key: "midi.send", target_ref: "ABLETON-IAC", parameters: { note: 60 } }],
  },
  {
    cue_id: "grandchild", order_index: 3, display_label: "Q1b", name: "Video fade",
    notes_summary: "slow fade", enabled: true, cue_type: "STANDARD", execution_policy: {},
    actions: [{ action_id: "osc-nested", capability_key: "osc.send", target_ref: "VDMX-MAIN" }],
  },
  {
    cue_id: "standalone", order_index: 4, display_label: "Q2", name: "Video",
    notes_summary: "screen", enabled: true, cue_type: "STANDARD", execution_policy: {},
    actions: [{ action_id: "osc", capability_key: "osc.send", target_ref: "VIDEO-MAIN" }],
  },
];

test("search includes labels, notes, targets and nested linked Actions", () => {
  const view = makeView(cues);
  view.controls.cueListSearch.value = "ableton-iac";
  view.context.applyCueListFilters();
  assert.deepEqual(view.rows.map((row) => !row.hidden), [true, true, false, false]);
});

test("Mixed filter sees compound action types through linked Cue chains", () => {
  const view = makeView(cues);
  view.controls.cueListTypeFilter.value = "mixed";
  view.context.applyCueListFilters();
  assert.deepEqual(view.rows.map((row) => !row.hidden), [true, true, false, false]);
});

test("state and linked filters combine without changing sequence row order", () => {
  const view = makeView(cues);
  const orderBefore = view.rows.map((row) => row.dataset.cueId);
  view.controls.cueListTypeFilter.value = "midi";
  view.controls.cueListEnabledFilter.value = "disabled";
  view.controls.cueListLinkedFilter.value = "linked";
  view.context.applyCueListFilters();
  assert.deepEqual(view.rows.map((row) => !row.hidden), [false, true, false, false]);
  assert.deepEqual(view.rows.map((row) => row.dataset.cueId), orderBefore);
});

test("saved filters are isolated by Project and malformed storage fails open", () => {
  const view = makeView(cues);
  view.controls.cueListSearch.value = "opening";
  view.context.applyCueListFilters();
  assert.equal(view.context.readCueListFilters("show-a").query, "opening");
  view.context.state.user = {user_id: "bob"};
  assert.equal(view.context.readCueListFilters("show-a").query, "");
  view.context.state.user = {user_id: "alice"};
  view.context.state.project.project_id = "show-b";
  assert.equal(view.context.readCueListFilters("show-b").query, "");
  view.values.set(view.context.cueListFilterKey("broken"), "{");
  assert.equal(view.context.readCueListFilters("broken").type, "all");
});

test("large linked Mixed-Cue lists remain searchable without changing sequence order", () => {
  const large = Array.from({length: 120}, (_, index) => ({
    cue_id: `scale-${index + 1}`,
    order_index: index + 1,
    display_label: `Q${index + 1}`,
    name: `Scale Cue ${index + 1}`,
    notes_summary: "",
    enabled: true,
    cue_type: "STANDARD",
    execution_policy: index < 119 ? {linked_cue_ids: [`scale-${index + 2}`]} : {},
    actions: [
      {action_id: `midi-${index}`, capability_key: "midi.send", target_ref: `MIDI-${index}`},
      {action_id: `osc-${index}`, capability_key: "osc.send", target_ref: index === 119 ? "ENDPOINT-120" : `OSC-${index}`},
    ],
  }));
  const view = makeView(large, "large-show");
  const sequence = view.rows.map((row) => row.dataset.cueId);
  view.controls.cueListSearch.value = "endpoint-120";
  view.context.applyCueListFilters();
  assert.equal(view.rows.filter((row) => !row.hidden).length, 120);
  view.controls.cueListSearch.value = "";
  view.controls.cueListTypeFilter.value = "mixed";
  view.context.applyCueListFilters();
  assert.equal(view.rows.filter((row) => !row.hidden).length, 120);
  assert.deepEqual(view.rows.map((row) => row.dataset.cueId), sequence);
  assert.equal(large.reduce((count, cue) => count + cue.actions.length, 0), 240);
});

test("Unattributed and pre-upgrade shared searches are never restored", () => {
  const view = makeView(cues);
  view.values.set("stagecore.cue-list.filters.v1:show-a", JSON.stringify({query: "private"}));
  assert.equal(view.context.readCueListFilters("show-a").query, "");
  view.context.state.user = null;
  const before = view.values.size;
  view.context.saveCueListFilters("show-a", {query: "unbound"});
  assert.equal(view.values.size, before);
  assert.equal(view.context.readCueListFilters("show-a").query, "");
});

test("Shared children are indexed once per view and cycles stay bounded", () => {
  let reads = 0;
  const child = {...cues[1], execution_policy: {linked_cue_ids: ["parent"]},
    get notes_summary() { reads++; return "shared-token"; }};
  const view = makeView([cues[0], child, {...cues[0], cue_id: "another"}]);
  assert.equal(reads, 1);
  assert.ok(view.rows.every(row => row.dataset.search.includes("shared-token")));
  const refreshed = makeView([cues[0], {...child, notes_summary: "corrected"}]);
  assert.match(refreshed.rows[0].dataset.search, /corrected/);
  assert.doesNotMatch(refreshed.rows[0].dataset.search, /shared-token/);
});

const issues = {valid: false, findings: [
  {ref: "osc-nested", severity: "BLOCK", code: "TARGET_NOT_FOUND", message: "Missing logical alias"},
  {ref: "standalone", severity: "WARN", code: "WARNING", message: "تحقق من الوجهة"},
  {ref: "revision", severity: "BLOCK", code: "CUE_GROUP_INVALID", message: "Opening"},
  {ref: "HOUSE", severity: "BLOCK", code: "TARGET_CONFIG_INVALID"},
]};

function reviewRows(view, mode) {
  view.controls.cueListReviewFilter.value = mode;
  view.context.applyCueListFilters();
  return view.rows.filter(row => !row.hidden).map(row => row.dataset.cueId);
}

for (const [mode, expected] of Object.entries({
  block: ["parent", "child", "grandchild"],
  direct: ["grandchild", "standalone"],
  child: ["parent", "child"],
  warn: ["standalone"],
  all: ["parent", "child", "grandchild", "standalone"],
})) {
  test("review by " + mode + " includes exactly the matching rows in execution order", () => {
    const view = makeView(cues, "A", issues);
    assert.deepEqual(reviewRows(view, mode), expected);
    assert.equal(view.evidence.byFinding.size, 2);
  });
}

test("review search combines finding code, localized text, state and nested type", () => {
  const v = makeView(cues, "A", issues);
  v.controls.cueListSearch.value = "target_not_found";
  v.controls.cueListTypeFilter.value = "osc";
  v.controls.cueListEnabledFilter.value = "enabled";
  assert.deepEqual(reviewRows(v, "block"), ["parent", "grandchild"]);
  v.controls.cueListSearch.value = "الوجهة";
  assert.deepEqual(reviewRows(v, "warn"), ["standalone"]);
  assert.deepEqual(reviewRows(v, "block"), []);
  assert.equal(v.controls.cueListEmptyResult.hidden, false);
});

test("review never assigns revision or target names to matching free text", () => {
  const view = makeView(cues, "A", {valid: false, findings: issues.findings.slice(2)});
  assert.deepEqual(reviewRows(view, "block"), []);
  assert.equal(view.evidence.byFinding.size, 0);
});

test("ambiguous Action IDs never turn into misleading jump links", () => {
  const duplicate = structuredClone(cues);
  duplicate[0].actions[0].action_id = "osc-nested";
  const view = makeView(duplicate, "A", issues);
  assert.deepEqual(reviewRows(view, "block"), []);
  assert.equal(view.evidence.byFinding.size, 1);
});

test("loaded validation findings do not persist or modify the authored Cue model", () => {
  const original = structuredClone(cues);
  const view = makeView(cues, "A", issues);
  reviewRows(view, "direct");
  const saved = JSON.parse(view.values.get(view.context.cueListFilterKey("A")));
  assert.equal("review" in saved, false);
  assert.deepEqual(cues, original);
  assert.equal(makeView(cues).evidence.available, false);
  assert.equal(makeView(cues, "A", {valid: true, findings: null}).evidence.available, true);
});

test("cycles do not make direct findings appear as inherited by their own Cue", () => {
  const cycle = structuredClone(cues);
  cycle[2].execution_policy.linked_cue_ids = ["parent"];
  const view = makeView(cycle, "A", issues);
  assert.deepEqual(reviewRows(view, "child"), ["parent", "child"]);
});

test("Runtime review distinguishes missing inventory from absent Cue IDs", () => {
  const v = makeView(cues);
  v.rows[0].dataset.review = "listed";
  v.rows[2].dataset.review = "absent";
  assert.deepEqual(reviewRows(v, "listed"), ["parent"]);
  assert.deepEqual(reviewRows(v, "absent"), ["grandchild"]);
});

test("a shared child can flag two roots, with no unrelated sibling matches", () => {
  const shared = structuredClone(cues);
  shared[3].execution_policy.linked_cue_ids = ["grandchild"];
  const v = makeView(shared, "A", issues);
  assert.deepEqual(reviewRows(v, "block"), ["parent", "child", "grandchild", "standalone"]);
  assert.deepEqual(reviewRows(v, "warn"), ["standalone"]);
});
