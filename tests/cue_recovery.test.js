"use strict";

const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");

const source = fs.readFileSync("internal/operatorweb/static/cue-studio.js", "utf8");
const binder = source.slice(source.indexOf("  function bindEditorRecovery("), source.indexOf("  function bindActionPresets("));
const draft = (value) => ({ fields: [value], links: [], actions: [] });
const settle = () => new Promise(setImmediate);

function openEditor({ storage, legacy = new Map(), base = "original", user = "owner", project = "project", cue = "cue", api, checkpointsAPI }) {
  const nodes = new Map();
  const events = {};
  const timers = new Map();
  let current = draft(base);
  let serial = 0;
  function element() {
    return {
      open: true, isConnected: true, children: [],
      cloneNode() { return { ...element(), hidden: this.hidden }; },
      setAttribute() {},
      append(...children) { this.children.push(...children); },
      prepend(child) { nodes.set(child.id, child); },
      remove() { this.isConnected = false; },
      addEventListener(event, fn) { this["on" + event] = fn; },
      close() { this.open = false; this.onclose?.(); },
      contains(target) { return this.children.includes(target); },
    };
  }
  const form = element();
  const dialog = element();
  nodes.set("cueDialog", dialog);
  nodes.set("actionsEditor", element());
  function webStorage(values) {
    return {
      get length() { return values.size; },
      key: (index) => [...values.keys()][index],
      getItem: (key) => values.get(key),
      setItem: (key, value) => values.set(key, value),
      removeItem: (key) => values.delete(key),
    };
  }
  const ctx = {
    AbortController, TextEncoder, timecodeFields: ["mode", "id", "at", "expiry"],
    MutationObserver: class { observe() {} disconnect() {} },
    state: { user: { user_id: user }, project: { project_id: project } },
    historyFields: ["name"],
    restoringDraft: false,
    readDraftHistory: () => JSON.stringify(current),
    applyEditorDraft: (value) => { current = value; },
    recordDraftHistory() {},
    pick: (id) => nodes.get(id),
    tr: (_, english) => english,
    document: { createElement: element },
    window: {
      addEventListener(type, fn) { events[type] = fn; }, confirm: () => true, navigator: {onLine: true},
      crypto: webcrypto,
      sessionStorage: webStorage(legacy),
      localStorage: webStorage(storage),
    },
    api: async (path, options) => {
      if (path.endsWith("/editor-checkpoints")) {
        if (checkpointsAPI) return checkpointsAPI(path, options);
        if (!options) return { checkpoints: [] };
      }
      if (api) return api(path, options);
      throw new TypeError("offline");
    },
    setTimeout(fn) { timers.set(++serial, fn); return serial; },
    clearTimeout(id) { timers.delete(id); },
    form, workspace: element(), cue: { cue_id: cue },
  };
  vm.runInNewContext(binder + "\nbindEditorRecovery(form, cue, workspace);", ctx);
  const panel = nodes.get("sc009EditorRecovery");
  return {
    panel, ctx, dialog,
    keep: panel.children.find(child => child.id === "sc009KeepLocal"),
    retry: panel.children.find(child => child.id === "sc009Retry"),
    hubPreview: panel.children.find(child => child.id === "sc009ServerReview"),
    checkpoints: panel.children.find(child => child.id === "sc009NamedCheckpoints").children,
    offline() { ctx.window.navigator.onLine = false; events.offline(); },
    online() { ctx.window.navigator.onLine = true; events.online(); },
    pagehide() { events.pagehide(); },
    storageEvent(key) {
      events.storage({key, storageArea: ctx.window.localStorage, newValue: storage.get(key) ?? null});
    },
    local: panel.children.find((child) => child.id === "sc009LocalRestore"),
    discard: panel.children.find((child) => child.id === "sc009LocalDiscard"),
    restore: panel.children[1],
    review: panel.children.find((child) => child.id === "sc009LocalReview"),
    choices: panel.children[4],
    close() { dialog.open = false; dialog.close(); },
    value: () => current.fields[0],
    edit(value) { current = draft(value); form.oninput(); },
    flush() { for (const fn of timers.values()) fn(); timers.clear(); },
    saved() { dialog["onstagecore:cue-saved"](); },
    switchProject(projectID) { ctx.state.project = { project_id: projectID }; },
    switchUser(userID) { ctx.state.user = { user_id: userID }; },
  };
}

test("offline edit survives a closed tab, is private to the account/project/Cue, and clears after save", async () => {
  const storage = new Map();
  const first = openEditor({ storage });
  first.edit("offline notes");
  first.close();
  assert.equal(storage.size, 1);
  for (const options of [{ user: "other" }, { project: "other" }, { cue: "other" }]) {
    assert.equal(openEditor({ storage, ...options }).local.hidden, true);
  }
  const restored = openEditor({ storage });
  assert.equal(restored.local.hidden, false);
  restored.local.onclick();
  assert.equal(restored.value(), "offline notes");
  restored.saved();
  assert.equal(storage.size, 0);
  await settle();
});

test("a changed baseline preserves the offline draft for review without applying it", async () => {
  const storage = new Map();
  openEditor({ storage }).edit("unsynced edit");
  const stale = openEditor({ storage, base: "other tab already saved" });
  stale.local.onclick();
  assert.equal(stale.value(), "other tab already saved");
  assert.equal(stale.review.hidden, false);
  assert.match(stale.review.value, /unsynced edit/);
  stale.edit("new attempt before resolving");
  assert.match([...storage.values()].join("\n"), /unsynced edit/);
  assert.match([...storage.values()].join("\n"), /new attempt before resolving/);
  await settle();
});

test("server generation conflict retains the local draft and never retries with a replacement generation", async () => {
  const storage = new Map();
  openEditor({ storage }).edit("local branch");
  const puts = [];
  const restored = openEditor({ storage, async api(_, options) {
    if (!options) return { generation: "" };
    puts.push(options.json);
    throw Object.assign(new Error("conflict"), { status: 409 });
  } });
  await settle();
  assert.equal(puts.length, 0);
  restored.local.onclick();
  restored.flush();
  await settle();
  restored.edit("local branch revised");
  restored.flush();
  await settle();
  assert.equal(puts.length, 1);
  assert.equal(puts[0].generation, "");
  assert.match([...storage.values()][0], /local branch revised/);
});

test("overlapping editors keep independent drafts and discard only the selected revision", () => {
  const storage = new Map();
  const first = openEditor({ storage });
  const second = openEditor({ storage });
  first.edit("first revision");
  second.edit("other tab");
  const review = openEditor({ storage });
  assert.equal(review.choices.hidden, false);
  first.edit("first tab new revision");
  review.discard.onclick();
  assert.deepEqual([...storage.values()].map((raw) => JSON.parse(raw).draft.fields[0]).sort(),
    ["first tab new revision", "other tab"]);
  const reopened = openEditor({ storage });
  reopened.choices.value = "1";
  reopened.choices.onchange();
  reopened.local.onclick();
  assert.equal(reopened.value(), "first tab new revision");
  reopened.saved();
  assert.equal(JSON.parse([...storage.values()][0]).draft.fields[0], "other tab");
});

test("existing tab recovery migrates to durable storage when restored", () => {
  const storage = new Map();
  const legacy = new Map([['stagecore.cue-recovery.v1:["owner","project","cue"]',
    JSON.stringify({ version: 1, cue_id: "cue", base: JSON.stringify(draft("original")), draft: draft("old local") })]]);
  const editor = openEditor({ storage, legacy });
  editor.local.onclick();
  assert.equal(editor.value(), "old local");
  assert.equal(legacy.size, 0);
  assert.equal(storage.size, 1);
});

test("a late recovery save cannot delete another Project's recovery on editor close", async () => {
  const storage = new Map();
  const requests = [];
  let resolveSave;
  const editor = openEditor({ storage, async api(path, options) {
    requests.push({ path, method: options?.method || "GET" });
    if (!options) return { generation: "" };
    if (options.method === "PUT") return new Promise(resolve => { resolveSave = resolve; });
    if (options.method === "DELETE") return { generation: "" };
    throw new Error("unexpected call");
  } });
  await settle();
  editor.edit("project one unsynced changes");
  editor.flush();
  await settle();
  assert.equal(typeof resolveSave, "function");
  editor.switchProject("project two");
  resolveSave({ generation: "old-project-generation" });
  await settle();
  editor.saved();
  await settle();
  assert.equal(requests.filter(r => r.method === "DELETE").length, 0,
    "an editor from another Project deleted the original Project recovery");
  assert.match([...storage.values()].join("\\n"), /project one unsynced changes/);
  const original = openEditor({ storage });
  assert.equal(original.local.hidden, false);
  original.local.onclick();
  assert.equal(original.value(), "project one unsynced changes");
});

test("offline drafts survive account switching and damaged unrelated recovery records", async () => {
  const storage = new Map();
  const original = openEditor({ storage });
  original.edit("unsynced recording notes");
  original.switchUser("different account");
  // A draft saved before the account switch remains isolated from the new account.
  const wrongAccount = openEditor({ storage, user: "different account" });
  assert.equal(wrongAccount.local.hidden, true);
  storage.set('stagecore.cue-recovery.v2:["owner","other project","cue"]:damaged', "{");
  const reopened = openEditor({ storage });
  assert.equal(reopened.local.hidden, false);
  reopened.local.onclick();
  assert.equal(reopened.value(), "unsynced recording notes");
  await settle();
});

test("account switch during a pending recovery write retains only the original account's draft", async () => {
  const storage = new Map();
  let deliver;
  const requests = [];
  const editor = openEditor({ storage, async api(_, options) {
    requests.push(options?.method || "GET");
    if (options?.method === "PUT") return new Promise(resolve => { deliver = resolve; });
    return { generation: "" };
  } });
  await settle();
  editor.edit("owner's unsent Cue");
  editor.flush();
  await settle();
  assert.equal(typeof deliver, "function");
  editor.switchUser("another account");
  deliver({ generation: "older-session-generation" });
  await settle();
  editor.saved();
  await settle();
  assert.deepEqual(requests, ["GET", "PUT"]);
  assert.equal(openEditor({ storage, user: "another account" }).local.hidden, true);
  const reopened = openEditor({ storage });
  reopened.local.onclick();
  assert.equal(reopened.value(), "owner's unsent Cue");
});

test("named checkpoint previews and restores to the editor without saving the Cue", async () => {
  const storage = new Map();
  const calls = [];
  const editor = openEditor({ storage, async api(path, options) {
    calls.push({ path, method: options?.method || "GET" });
    if (!options) return { generation: "" };
    return { generation: "" };
  }, async checkpointsAPI(path, options) {
    calls.push({ path, method: options?.method || "GET", json: options?.json });
    if (!options) return { checkpoints: [] };
    if (options.method === "POST") return {
      checkpoint_id: "checkpoint-1", cue_id: "cue", name: options.json.name,
      created_at: "2026-11-14T00:00:00Z", document: options.json.document,
    };
    if (options.method === "DELETE") return {};
    throw new Error("unexpected checkpoint request");
  } });
  await settle();
  const section = editor.panel.children.find((child) => child.id === "sc009NamedCheckpoints");
  assert.ok(section);
  const [name, save, list, preview, restore, remove] = section.children.slice(2);
  editor.edit("checkpoint rehearsal notes");
  name.value = "Rehearsal pass 1";
  await save.onclick();
  assert.equal(list.value, "checkpoint-1");
  assert.match(preview.value, /checkpoint rehearsal notes/);
  assert.equal(restore.hidden, false);
  editor.edit("later unsaved edit");
  restore.onclick();
  assert.equal(editor.value(), "checkpoint rehearsal notes");
  assert.equal(calls.some((call) => call.method === "PUT" || call.path.endsWith("/cues/cue") && call.method === "POST"), false,
    "restoring a checkpoint must not save the authored Cue");
  await remove.onclick();
  assert.equal(calls.some((call) => call.method === "DELETE" && call.path.endsWith("checkpoint-1")), true);
  await settle();
});

test("late checkpoint list cannot populate a different Project editor", async () => {
  const storage = new Map();
  let resolveList;
  const editor = openEditor({ storage, checkpointsAPI(_path, options) {
    if (!options) return new Promise((resolve) => { resolveList = resolve; });
    throw new Error("unexpected checkpoint write");
  } });
  await settle();
  editor.switchProject("different-project");
  resolveList({ checkpoints: [{ checkpoint_id: "stale", cue_id: "cue", name: "Stale", created_at: "now", document: { version: 1, cue_id: "cue", draft: draft("stale") } }] });
  await settle();
  const section = editor.panel.children.find((child) => child.id === "sc009NamedCheckpoints");
  assert.equal(section.children[4].children.length, 0);
});

test("an unsaved new Cue recovers by Project/User scope before it has a Cue ID", async () => {
  const storage = new Map();
  const local = openEditor({ storage, cue: "" });
  local.edit("new Cue saved in browser");
  local.close();
  const reopenedLocal = openEditor({ storage, cue: "" });
  assert.equal(reopenedLocal.local.hidden, false);
  reopenedLocal.local.onclick();
  assert.equal(reopenedLocal.value(), "new Cue saved in browser");
  assert.equal(openEditor({ storage, cue: "persisted-cue" }).local.hidden, true);

  const serverDraft = draft("new Cue saved on Hub");
  const reopenedServer = openEditor({ cue: "", async api(path) {
    assert.match(path, /cue-editor-recovery$/);
    return { generation: "new-cue-generation", document: {
      version: 1, cue_id: "", base: JSON.stringify(draft("original")), draft: serverDraft,
    } };
  } });
  await settle();
  assert.equal(reopenedServer.restore.hidden, false);
  reopenedServer.restore.onclick();
  assert.equal(reopenedServer.value(), "new Cue saved on Hub");
  assert.equal(reopenedServer.panel.children.find((child) => child.id === "sc009NamedCheckpoints").hidden, true,
    "named per-Cue checkpoints remain unavailable until the new Cue is persisted");
});

test("Keep locally and close preserves a full draft without a remote mutation", async () => {
  const storage = new Map(), calls = [];
  const editor = openEditor({storage, api: async (_, options) => {
    calls.push(options?.method || "GET");
    return {generation: ""};
  }});
  await settle();
  editor.edit("أضواء المشهد الأخير");
  editor.keep.onclick();
  editor.flush();
  await settle();
  assert.equal(editor.dialog.open, false);
  assert.deepEqual(calls, ["GET"]);
  const reopened = openEditor({storage});
  reopened.local.onclick();
  assert.equal(reopened.value(), "أضواء المشهد الأخير");
});

test("Storage failure does not close the editor or erase the previous local draft", () => {
  const storage = new Map();
  const editor = openEditor({storage});
  editor.edit("last good");
  editor.ctx.window.localStorage.setItem = () => { throw new Error("quota"); };
  editor.edit("new");
  editor.keep.onclick();
  assert.equal(editor.dialog.open, true);
  assert.match(editor.panel.children[3].textContent, /could not store/);
  assert.equal(editor.value(), "new");
  assert.equal(JSON.parse([...storage.values()][0]).draft.fields[0], "last good");
});

test("An unidentified account cannot claim local storage succeeded", () => {
  const storage = new Map();
  const editor = openEditor({storage, user: ""});
  editor.edit("private");
  editor.keep.onclick();
  assert.equal(storage.size, 0);
  assert.equal(editor.dialog.open, true);
});

test("A damaged local draft is available for review but cannot replace the form", () => {
  for (const invalid of [{fields: "x"}, {fields: [false]}, {actions: [null]}, {links: [5]}, {timecode: ["bad"]}]) {
    const storage = new Map();
    openEditor({storage}).edit("unsaved");
    const [key, raw] = [...storage][0];
    const saved = JSON.parse(raw);
    Object.assign(saved.draft, invalid);
    storage.set(key, JSON.stringify(saved));
    const reopened = openEditor({storage});
    reopened.local.onclick();
    assert.equal(reopened.value(), "original");
    assert.equal(reopened.review.hidden, false);
    assert.equal(storage.size, 1);
  }
});

test("A storage event from another tab adds only matching copies and preserves local input", () => {
  const storage = new Map();
  const editor = openEditor({storage});
  editor.edit("mine");
  openEditor({storage, cue: "unrelated"}).edit("private");
  editor.storageEvent([...storage.keys()].at(-1));
  assert.equal(editor.local.hidden, true);
  openEditor({storage}).edit("theirs");
  const key = [...storage.keys()].at(-1);
  editor.storageEvent(key);
  assert.equal(editor.local.hidden, false);
  assert.equal(editor.value(), "mine");
  storage.delete(key);
  editor.storageEvent(key);
  assert.equal(editor.local.hidden, true);
  assert.equal(editor.value(), "mine");
});

test("An obsolete candidate cannot be restored or delete a replacement under the same key", () => {
  for (const method of ["local", "discard"]) {
    const storage = new Map();
    openEditor({storage}).edit("earlier");
    const editor = openEditor({storage});
    const [key, raw] = [...storage][0];
    storage.set(key, raw.replace("earlier", "replacement"));
    editor[method].onclick();
    assert.equal(editor.value(), "original");
    assert.match(storage.get(key), /replacement/);
  }
});

test("An editor can keep its draft after another tab removed its last local copy", () => {
  const storage = new Map();
  const editor = openEditor({storage});
  editor.edit("retain");
  const key = [...storage.keys()][0];
  storage.delete(key);
  editor.storageEvent(key);
  editor.keep.onclick();
  assert.equal(editor.dialog.open, false);
  assert.match([...storage.values()][0], /retain/);
});

test("Losing connectivity pauses remote saves and reconnect sends only the latest local state", async () => {
  const storage = new Map(), calls = [];
  const editor = openEditor({storage, api: async (_, options) => {
    if (!options) return {generation: ""};
    calls.push(options.json.document.draft.fields[0]);
    return {generation: "1"};
  }});
  await settle();
  editor.offline();
  editor.edit("one");
  editor.flush();
  editor.edit("two");
  editor.pagehide();
  await settle();
  assert.deepEqual(calls, []);
  assert.match([...storage.values()][0], /two/);
  editor.online();
  await settle();
  assert.deepEqual(calls, ["two"]);
});

test("Slow Hub writes coalesce revisions and use the acknowledged generation", async () => {
  const writes = [], pending = Promise.withResolvers();
  const editor = openEditor({storage: new Map(), api: async (_, options) => {
    if (!options) return {generation: ""};
    writes.push([options.json.generation, options.json.document.draft.fields[0]]);
    return writes.length === 1 ? pending.promise : {generation: "2"};
  }});
  await settle();
  for (const edit of ["one", "two", "three", "four"]) {
    editor.edit(edit);
    editor.flush();
    await settle();
  }
  assert.equal(writes.length, 1);
  pending.resolve({generation: "1"});
  await settle();
  assert.deepEqual(writes, [["", "one"], ["1", "four"]]);
});

test("Undo to baseline during an in-flight save cleans only the acknowledged generation", async () => {
  const storage = new Map(), calls = [], pending = Promise.withResolvers();
  const editor = openEditor({storage, api: async (_, options) => {
    if (!options) return {generation: ""};
    calls.push(options);
    if (options.method === "PUT") return pending.promise;
    return {};
  }});
  await settle();
  editor.edit("new");
  editor.flush();
  await settle();
  editor.edit("original");
  editor.flush();
  pending.resolve({generation: "current"});
  await settle();
  assert.equal(storage.size, 0);
  assert.deepEqual(calls.map(c => c.method), ["PUT", "DELETE"]);
  assert.equal(calls[1].headers["If-Match"], "current");
});

test("A lost response requires a fresh read and explicit review of a changed Hub draft", async () => {
  const storage = new Map(), calls = [];
  const editor = openEditor({storage, api: async (_, options) => {
    calls.push(options?.method || "GET");
    if (calls.length === 1) return {generation: ""};
    if (options) throw new TypeError("lost response");
    return {generation: "another", document: {version: 1, cue_id: "cue",
      base: JSON.stringify(draft("original")), draft: draft("other operator")}};
  }});
  await settle();
  editor.edit("mine");
  editor.flush();
  await settle();
  assert.equal(editor.retry.hidden, false);
  editor.edit("newer");
  editor.flush();
  editor.retry.onclick();
  editor.online();
  await settle();
  assert.deepEqual(calls, ["GET", "PUT", "GET"]);
  assert.equal(editor.value(), "newer");
  assert.equal(editor.hubPreview.hidden, false);
  assert.match(editor.hubPreview.value, /other operator/);
  editor.ctx.window.confirm = () => false;
  editor.restore.onclick();
  assert.equal(editor.value(), "newer");
  assert.match([...storage.values()][0], /newer/);
});

test("A Hub draft from another Cue cannot be discarded from the wrong editor", async () => {
  const calls = [];
  const editor = openEditor({storage: new Map(), api: async (_, options) => {
    calls.push(options?.method || "GET");
    return {generation: "foreign", document: {version: 1, cue_id: "other", draft: draft("foreign")}};
  }});
  await settle();
  assert.equal(editor.restore.hidden, true);
  assert.equal(editor.panel.children[2].hidden, true);
  await editor.panel.children[2].onclick();
  editor.edit("mine");
  editor.flush();
  await settle();
  assert.deepEqual(calls, ["GET"]);
});

test("A session renewal fences timers, Hub cleanup, checkpoint actions and reconnect", async () => {
  const storage = new Map(), calls = [];
  const editor = openEditor({storage, api: async (_, options) => {
    calls.push(options?.method || "GET");
    return {generation: options ? "old" : ""};
  }});
  await settle();
  editor.edit("retained");
  editor.flush();
  await settle();
  editor.ctx.state.csrf = "renewed";
  editor.edit("wrong session");
  editor.flush();
  editor.saved();
  editor.online();
  await settle();
  assert.deepEqual(calls, ["GET", "PUT"]);
  assert.match([...storage.values()][0], /retained/);
});

test("UTF-8 size limits apply to Hub recovery and named checkpoints, never the local copy", async () => {
  const storage = new Map(), mutations = [];
  const api = async (path, options) => {
    if (options) mutations.push(path);
    return {generation: "", checkpoints: []};
  };
  const editor = openEditor({storage, api, checkpointsAPI: api});
  await settle();
  const value = "ع".repeat(8300);
  editor.edit(value);
  editor.flush();
  editor.checkpoints[2].value = "big";
  await editor.checkpoints[3].onclick();
  await settle();
  assert.equal(mutations.length, 0);
  assert.match(editor.panel.children[0].textContent, /16 KiB/);
  assert.match(editor.checkpoints[1].textContent, /16 KiB/);
  assert.equal(JSON.parse([...storage.values()][0]).draft.fields[0], value);
});

test("Late checkpoint list cannot erase a newly saved checkpoint and double clicks post once", async () => {
  const loading = Promise.withResolvers(), saving = Promise.withResolvers();
  let posts = 0;
  const editor = openEditor({storage: new Map(), checkpointsAPI: async (_, request) => {
    if (!request) return loading.promise;
    posts++;
    await saving.promise;
    return {name: request.json.name, checkpoint_id: "one", cue_id: "cue", document: request.json.document};
  }});
  const [, , name, save, list, preview] = editor.checkpoints;
  name.value = "opening";
  const first = save.onclick();
  const duplicate = save.onclick();
  name.value = "second";
  saving.resolve();
  await Promise.all([first, duplicate]);
  loading.resolve({checkpoints: []});
  await settle();
  assert.equal(posts, 1);
  assert.equal(name.value, "second");
  assert.equal(list.value, "one");
  assert.match(preview.value, /original/);
});

test("Restoring a checkpoint immediately protects edits locally, without relying on form events", async () => {
  const storage = new Map();
  const record = {cue_id: "cue", name: "snapshot", checkpoint_id: "1", document: {
    version: 1, cue_id: "cue", base: JSON.stringify(draft("original")), draft: draft("restored"),
  }};
  const editor = openEditor({storage, checkpointsAPI: async () => ({checkpoints: [record]})});
  await settle();
  editor.checkpoints[6].onclick();
  assert.equal(editor.value(), "restored");
  editor.close();
  const next = openEditor({storage});
  next.local.onclick();
  assert.equal(next.value(), "restored");
});

test("Checkpoint inputs and preset filters do not trigger Cue autosave reads", () => {
  const editor = openEditor({storage: new Map()});
  let reads = 0;
  editor.ctx.readDraftHistory = () => { reads++; return JSON.stringify(draft("original")); };
  editor.ctx.form.oninput({target: editor.panel.children[4]});
  editor.ctx.form.oninput({target: {closest: () => true}});
  assert.equal(reads, 0);
});

test("A failed initial Hub read can be checked again without an online event", async () => {
  const calls = [];
  const editor = openEditor({storage: new Map(), api: async (_, options) => {
    calls.push(options?.method || "GET");
    if (calls.length === 1) throw new Error("unreachable");
    return {generation: options ? "saved" : ""};
  }});
  await settle();
  editor.edit("pending");
  editor.retry.onclick();
  editor.retry.onclick();
  await settle();
  assert.deepEqual(calls, ["GET", "GET", "PUT"]);
  assert.equal(editor.retry.hidden, true);
});

test("Stale checkpoint and recovery replies cannot repopulate a replaced editor", async () => {
  const pending = Promise.withResolvers();
  const editor = openEditor({storage: new Map(), api: () => pending.promise, checkpointsAPI: () => pending.promise});
  editor.dialog.viewCurrent = () => true;
  pending.resolve({generation: "old", document: {version: 1, cue_id: "cue",
    base: JSON.stringify(draft("original")), draft: draft("private")},
    checkpoints: [{cue_id: "cue", checkpoint_id: "1", name: "private"}]});
  await settle();
  assert.equal(editor.restore.hidden, true);
  assert.equal(editor.checkpoints[4].children.length, 0);
});

test("Discard a reviewed Hub generation once and only then allow the local branch to sync", async () => {
  const calls = [], pending = Promise.withResolvers();
  const editor = openEditor({storage: new Map(), api: async (_, options) => {
    if (!options) return {generation: "reviewed", document: {version: 1, cue_id: "cue",
      base: JSON.stringify(draft("original")), draft: draft("other")}};
    calls.push(options);
    if (options.method === "DELETE") return pending.promise;
    return {generation: "mine"};
  }});
  await settle();
  editor.edit("mine");
  const discard = editor.panel.children[2];
  const first = discard.onclick();
  const second = discard.onclick();
  editor.restore.onclick();
  assert.equal(editor.value(), "mine");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers["If-Match"], "reviewed");
  pending.resolve({});
  await Promise.all([first, second]);
  await settle();
  assert.deepEqual(calls.map(x => x.method), ["DELETE", "PUT"]);
  assert.equal(calls[1].json.generation, "");
  assert.equal(calls[1].json.document.draft.fields[0], "mine");
});

test("Absence of an acknowledgement generation stops further writes until the next Hub read", async () => {
  const calls = [];
  const editor = openEditor({storage: new Map(), api: async (_, options) => {
    calls.push(options?.method || "GET");
    return options ? {} : {generation: ""};
  }});
  await settle();
  editor.edit("one");
  editor.flush();
  await settle();
  editor.edit("two");
  editor.flush();
  await settle();
  assert.deepEqual(calls, ["GET", "PUT"]);
  assert.equal(editor.retry.hidden, false);
});

test("Successful Cue save never removes a replaced local revision it did not write", () => {
  const storage = new Map();
  const editor = openEditor({storage});
  editor.edit("original edit");
  const [key, raw] = [...storage][0];
  storage.set(key, raw.replace("original edit", "replacement"));
  editor.saved();
  assert.match(storage.get(key), /replacement/);
});

test("Explicit local close while a recovery write is pending never deletes the Hub copy", async () => {
  const storage = new Map(), pending = Promise.withResolvers(), methods = [];
  const editor = openEditor({storage, api: async (_, options) => {
    methods.push(options?.method || "GET");
    return options ? pending.promise : {generation: ""};
  }});
  await settle();
  editor.edit("keep this");
  editor.flush();
  await settle();
  editor.keep.onclick();
  pending.resolve({generation: "mine"});
  await settle();
  assert.deepEqual(methods, ["GET", "PUT"]);
  assert.equal(storage.size, 1);
  assert.equal(editor.dialog.open, false);
});

test("A new unsaved Cue does not load or mutate named checkpoints after reconnect", async () => {
  let calls = 0;
  const editor = openEditor({storage: new Map(), cue: "", checkpointsAPI: () => { calls++; }});
  await settle();
  editor.online();
  await settle();
  assert.equal(calls, 0);
});

test("The operator can retry a reachable LAN Hub while the browser still reports offline", async () => {
  const calls = [];
  const editor = openEditor({storage: new Map(), api: async (_, options) => {
    calls.push(options?.method || "GET");
    return {generation: options ? "local-hub" : ""};
  }});
  await settle();
  editor.offline();
  editor.edit("local stage network");
  editor.flush();
  await settle();
  assert.deepEqual(calls, ["GET"]);
  editor.retry.onclick();
  await settle();
  assert.equal(editor.ctx.window.navigator.onLine, false);
  assert.deepEqual(calls, ["GET", "PUT"]);
});
