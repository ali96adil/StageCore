"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");

const source = fs.readFileSync("internal/operatorweb/static/project-files.js", "utf8");

async function renderProjectFiles(language, search = "") {
  const nav = {
    dataset: {},
    classList: {hidden: true, add() { this.hidden = true; }, remove() { this.hidden = false; }, contains() { return this.hidden; }},
    addEventListener() {},
  };
  const languageSelect = {value: language, addEventListener() {}};
  const content = {innerHTML: ""};
  const state = {
    page: "files",
    project: {project_id: "show-a"},
    user: {id: "operator-a"},
  };
  const payload = {
    scoped: true,
    upload_available: false,
    download_available: false,
    workspace: {
      project_id: "show-a",
      project_name: "Evening Show",
      entry_count: 12,
      match_count: 12,
      logical_bytes: 3 * 1024 * 1024 * 1024,
      files: [{
        media_asset_id: "asset-1",
        media_asset_name: "Opening audio",
        asset_policy: "MANAGED",
        content_version_id: "version-1",
        original_filename: "opening.wav",
        size_bytes: 1024,
        category: "AUDIO",
      }],
    },
  };
  const requests = [];
  const context = {
    document: {
      createElement: () => nav,
      querySelector: () => ({insertAdjacentElement() {}}),
    },
    URLSearchParams,
    state,
    content,
    globalMessage: {},
    el: (id) => id === "languageSelect" ? languageSelect : undefined,
    api: async (url) => {
      requests.push(url);
      const query = new URLSearchParams(String(url).split("?")[1] || "");
      payload.workspace.match_count = query.has("q") ? 2 : 12;
      return payload;
    },
    esc: (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[character]),
    pill: (label) => `<span>${label}</span>`,
    navigate() {},
    setMessage() {},
    errorMessage: () => "error",
  };
  await vm.runInNewContext(`${source}\nrenderScopedProjectFiles("", ${JSON.stringify(search)});`, context);
  return {html: content.innerHTML, requests, context, payload, nav};
}

test("Project Files usage summary distinguishes total entries and logical Vault bytes in English", async () => {
  const {html} = await renderProjectFiles("en");
  assert.match(html, /Showing 1 \/ 12 entries/);
  assert.match(html, /File-version size total: 3\.00 GiB/);
  assert.match(html, /Types on this page:/);
  assert.match(html, /shared Vault content may be physically stored once/);
  assert.match(html, /Name or original filename/);
});

test("Project Files usage summary is localized in Arabic", async () => {
  const {html} = await renderProjectFiles("ar-IQ");
  assert.match(html, /المعروض 1 \/ 12 عنصر/);
  assert.match(html, /إجمالي أحجام نسخ الملفات: 3\.00 GiB/);
  assert.match(html, /الأنواع بهذه الصفحة:/);
  assert.match(html, /قد يُخزّن محتوى Vault المشترك فعلياً مرة واحدة/);
  assert.match(html, /اسم الملف أو الاسم الأصلي/);
});

test("Project Files preserves server search and reports matching result count", async () => {
  const {html, requests} = await renderProjectFiles("en", "Opening");
  assert.match(requests[0], /[?&]q=Opening(?:&|$)/);
  assert.match(html, /Showing 1 \/ 2 entries/);
  assert.match(html, /value="Opening"/);
  assert.match(html, /maxlength="128"/);
});

test("Files drops searches when the project, user or session changes", async () => {
  for (const change of [
    s => { s.project.project_id = "show-b"; },
    s => { s.user = {id: "operator-b"}; },
    s => { s.csrf = "renewed"; },
  ]) {
    const {context, requests} = await renderProjectFiles("en", "private");
    change(context.state);
    await context.renderScopedProjectFiles();
    assert.doesNotMatch(requests.at(-1), /q=private/);
  }
});

test("Files ignores late results and errors from a previous session on the same project", async () => {
  for (const failed of [false, true]) {
    const {context, payload} = await renderProjectFiles("en");
    const pending = Promise.withResolvers();
    context.api = () => pending.promise;
    const render = context.renderScopedProjectFiles();
    context.state.user = {id: "other"};
    context.content.innerHTML = "new session";
    if (failed) pending.reject({status: 403});
    else pending.resolve(payload);
    await render;
    assert.equal(context.content.innerHTML, "new session");
  }
});

async function uploadFixture() {
  const {context, payload} = await renderProjectFiles("en");
  const pending = Promise.withResolvers();
  const calls = [];
  const messages = [];
  let submit;
  const button = {};
  const controls = {
    projectFileUploadForm: {addEventListener(type, fn) { submit = fn; }},
    projectFileUploadInput: {files: [{name: "clip.mp4", type: "video/mp4"}]},
    projectFileUploadButton: button,
  };
  context.el = id => controls[id];
  context.setMessage = (_, message) => messages.push(message);
  payload.upload_available = true;
  context.api = (url, options) => {
    calls.push(url);
    return options?.method === "POST" ? pending.promise : payload;
  };
  await context.renderScopedProjectFiles("", "private");
  calls.length = 0;
  return {context, pending, calls, messages, button, controls, payload, submit: () => submit({preventDefault() {}})};
}

test("Upload completion never refreshes a different project or overrides a newer search", async () => {
  for (const switchProject of [true, false]) {
    const {context, pending, calls, submit} = await uploadFixture();
    const upload = submit();
    if (switchProject) context.state.project.project_id = "show-b";
    else await context.renderScopedProjectFiles("", "updated");
    const before = calls.slice();
    pending.resolve({});
    await upload;
    assert.deepEqual(calls, before);
  }
});

test("Upload suppresses duplicate submissions and ignores errors after sign-out", async () => {
  const {context, pending, calls, messages, submit} = await uploadFixture();
  const first = submit();
  const second = submit();
  context.state.user = null;
  pending.reject(new Error("late failure"));
  await Promise.all([first, second]);
  assert.equal(calls.length, 1);
  assert.deepEqual(messages, []);
});

test("Upload with uncertain committed effect does not invite a duplicate retry", async () => {
  const {pending, button, messages, submit} = await uploadFixture();
  const upload = submit();
  pending.reject({payload: {effect_may_have_been_committed: true, retryable: false}});
  await upload;
  assert.equal(button.disabled, true);
  assert.match(messages[0], /تحقق/);
});

test("Current successful upload refreshes the original filtered list once", async () => {
  const {pending, calls, submit} = await uploadFixture();
  const upload = submit();
  pending.resolve({});
  await upload;
  assert.equal(calls.length, 2);
  assert.match(calls[1], /q=private/);
});

test("A late availability success cannot reveal Files after a denied listing", async () => {
  for (const status of [403, 404]) {
    const {context, nav} = await renderProjectFiles("en");
    const pending = Promise.withResolvers();
    context.api = () => pending.promise;
    const probe = context.scFilesUpdateForProject("show-a");
    context.api = async () => { throw {status}; };
    await context.renderScopedProjectFiles();
    pending.resolve();
    await probe;
    assert.equal(nav.classList.contains("hidden"), true);
    context.api = async () => {};
    await context.scFilesUpdateForProject("show-a");
    assert.equal(nav.classList.contains("hidden"), false);
  }
});

test("Files clears the previous listing immediately on scope changes, even without a new response", async () => {
  for (const change of [
    s => { s.project.project_id = "show-b"; },
    s => { s.user = null; },
    s => { s.csrf = "next"; },
  ]) {
    const {context} = await renderProjectFiles("en", "private");
    change(context.state);
    const pending = Promise.withResolvers();
    context.api = () => pending.promise;
    const render = context.renderScopedProjectFiles();
    assert.doesNotMatch(context.content.innerHTML, /Opening audio|private/);
    pending.resolve(null);
    await render;
  }
});

test("Denied availability clears displayed files and invalidates a pending listing", async () => {
  for (const status of [403, 404]) {
    const {context, payload} = await renderProjectFiles("en", "private");
    const pending = Promise.withResolvers();
    context.api = () => pending.promise;
    const listing = context.renderScopedProjectFiles();
    context.api = async () => { throw {status}; };
    await context.scFilesUpdateForProject("show-a");
    assert.doesNotMatch(context.content.innerHTML, /Opening audio|private/);
    pending.resolve(payload);
    await listing;
    assert.doesNotMatch(context.content.innerHTML, /Opening audio|private/);
  }
});

test("A stale availability denial leaves a different project's Files intact", async () => {
  const {context, payload} = await renderProjectFiles("en");
  const pending = Promise.withResolvers();
  context.api = () => pending.promise;
  const probe = context.scFilesUpdateForProject("show-a");
  context.state.project.project_id = payload.workspace.project_id = "show-b";
  payload.workspace.project_name = "New project";
  context.api = async () => payload;
  await context.renderScopedProjectFiles();
  pending.reject({status: 403});
  await probe;
  assert.match(context.content.innerHTML, /New project/);
});

test("Searching during an upload cannot start a second POST from the replacement form", async () => {
  const {context, controls, submit, calls, pending} = await uploadFixture();
  const upload = submit();
  const replacement = controls.projectFileUploadButton = {disabled: false};
  await context.renderScopedProjectFiles("", "updated");
  const duplicate = submit();
  assert.equal(replacement.disabled, true);
  assert.equal(calls.length, 2);
  pending.resolve({});
  await Promise.all([upload, duplicate]);
  assert.equal(replacement.disabled, false);
  assert.match(context.content.innerHTML, /value="updated"/);
});

test("A lost upload response requires checking files before another submission", async () => {
  const {pending, button, messages, submit, calls} = await uploadFixture();
  const upload = submit();
  pending.reject(new TypeError("Failed to fetch"));
  await upload;
  await submit();
  assert.equal(calls.length, 1);
  assert.equal(button.disabled, true);
  assert.match(messages[0], /تحقق/);
});

test("Denied uploads clear old content and recheck read access without resending the file", async () => {
  for (const status of [403, 404]) {
    const {context, pending, submit, payload, calls} = await uploadFixture();
    const upload = submit();
    const listing = Promise.withResolvers();
    context.api = (url, options) => {
      calls.push([url, options?.method]);
      return listing.promise;
    };
    pending.reject({status});
    await new Promise(resolve => setImmediate(resolve));
    assert.doesNotMatch(context.content.innerHTML, /Opening audio|projectFileUploadForm/);
    assert.equal(calls.length, 2);
    assert.match(calls[1][0], /files\?.*q=private/);
    assert.equal(calls[1][1], undefined);
    payload.upload_available = false;
    if (status === 403) listing.resolve(payload);
    else listing.reject({status: 404});
    await upload;
    assert.equal(context.content.innerHTML.includes("Opening audio"), status === 403);
    assert.doesNotMatch(context.content.innerHTML, /projectFileUploadForm/);
  }
});

test("An invalid file can be corrected without refreshing the listing", async () => {
  const {pending, button, submit, calls} = await uploadFixture();
  const upload = submit();
  pending.reject({status: 415});
  await upload;
  assert.equal(button.disabled, false);
  assert.equal(calls.length, 1);
});

test("Revocation after registration warns and rechecks the latest search only", async () => {
  const {context, pending, submit, payload, calls, messages} = await uploadFixture();
  const upload = submit();
  await context.renderScopedProjectFiles("", "updated");
  payload.upload_available = false;
  pending.reject({status: 403, payload: {effect_may_have_been_committed: true, retryable: false}});
  await upload;
  assert.match(messages[0], /تحقق/);
  assert.equal(calls.length, 3);
  assert.match(calls.at(-1), /q=updated/);
  assert.doesNotMatch(context.content.innerHTML, /projectFileUploadForm/);
});

test("An upload denial in the old session cannot refresh or message the new session", async () => {
  const {context, pending, submit, calls, messages} = await uploadFixture();
  const upload = submit();
  context.state.csrf = "another-session";
  context.content.innerHTML = "new session";
  pending.reject({status: 403});
  await upload;
  assert.equal(calls.length, 1);
  assert.deepEqual(messages, []);
  assert.equal(context.content.innerHTML, "new session");
});

async function pagedFiles() {
  const {context, payload} = await renderProjectFiles("en");
  const calls = [];
  const listeners = new Map();
  context.el = id => id === "languageSelect" ? {value: "en"} :
    {addEventListener(type, handler) { listeners.set(id, handler); }};
  context.api = async (path, options) => {
    assert.equal(options, undefined);
    const params = new URLSearchParams(path.split("?")[1]);
    const cursor = params.get("cursor");
    calls.push([cursor, params.get("q")]);
    return {...payload, workspace: {...payload.workspace, next_cursor: ({"": "p+2", "p+2": "p/3"})[cursor]}};
  };
  await context.renderScopedProjectFiles("", "opening & title");
  return {context, calls, listeners, click: id => listeners.get(id)({currentTarget: {}})};
}

test("Next, refresh, previous and first page refetch exact scoped cursors with the same search", async () => {
  const h = await pagedFiles();
  for (const id of ["nextScopedFiles", "refreshScopedFiles", "nextScopedFiles", "previousScopedFiles", "firstScopedFiles"]) {
    await h.click(id);
  }
  assert.deepEqual(h.calls, ["", "p+2", "p+2", "p/3", "p+2", ""].map(key => [key, "opening & title"]));
  assert.doesNotMatch(h.context.content.innerHTML, /previousScopedFiles/);
});

test("stale pagination events cannot cross a navigation or a new search", async () => {
  const h = await pagedFiles();
  const stale = h.listeners.get("nextScopedFiles");
  await h.context.renderScopedProjectFiles("", "new");
  stale({currentTarget: {}});
  h.context.state.navigation = {};
  await h.click("nextScopedFiles");
  assert.equal(h.calls.length, 2);
});

test("a cursor cycle fails closed and supports restarting from the first page", async () => {
  const h = await pagedFiles();
  const api = h.context.api;
  h.context.api = async path => {
    const payload = await api(path);
    payload.workspace.next_cursor = "p+2";
    return payload;
  };
  await h.click("nextScopedFiles");
  assert.doesNotMatch(h.context.content.innerHTML, /Opening audio/);
  assert.match(h.context.content.innerHTML, /retryScopedFiles/);
  await h.click("firstScopedFiles");
  assert.match(h.context.content.innerHTML, /Opening audio/);
});

test("an expired cursor can restart the same search without any upload", async () => {
  const h = await pagedFiles();
  const api = h.context.api;
  h.context.api = async () => { throw {status: 400, payload: {error_code: "PROJECT_FILES_CURSOR_INVALID"}}; };
  await h.click("nextScopedFiles");
  assert.match(h.context.content.innerHTML, /firstScopedFiles/);
  h.context.api = api;
  await h.click("firstScopedFiles");
  assert.deepEqual(h.calls.at(-1), ["", "opening & title"]);
});

for (const size of [0, 1024 ** 3 + 1]) {
  test("invalid upload size is rejected locally: " + size, async () => {
    const h = await uploadFixture();
    h.controls.projectFileUploadInput.files[0].size = size;
    await h.submit();
    assert.equal(h.calls.length, 0);
    assert.equal(h.messages.length, 1);
    assert.equal(h.button.disabled, false);
  });
}

test("a 1 GiB upload at the boundary is accepted once", async () => {
  const h = await uploadFixture();
  h.controls.projectFileUploadInput.files[0].size = 1024 ** 3;
  h.pending.resolve({});
  await h.submit();
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[0], "/api/v1/projects/show-a/files");
});

for (const failure of [{status: 503}, {status: 408}, {status: 409, payload: {effect_may_be_committed: true}}]) {
  test("an earlier search cannot clear uncertain upload state after HTTP " + failure.status, async () => {
    const h = await uploadFixture();
    const upload = h.submit();
    const listing = Promise.withResolvers();
    h.context.api = () => listing.promise;
    const search = h.context.renderScopedProjectFiles("", "next search");
    h.pending.reject(failure);
    await upload;
    listing.resolve(h.payload);
    await search;
    assert.equal(h.button.disabled, true);
    await h.submit();
    assert.equal(h.calls.length, 1);
    await h.context.renderScopedProjectFiles();
    assert.equal(h.button.disabled, false);
  });
}

test("read revocation wins over a late upload denial without another automatic listing", async () => {
  const h = await uploadFixture();
  const uploading = h.submit();
  h.context.api = async path => { h.calls.push(path); throw {status: 403}; };
  await h.context.scFilesUpdateForProject("show-a");
  h.pending.reject({status: 403});
  await uploading;
  assert.equal(h.calls.length, 2);
  assert.doesNotMatch(h.context.content.innerHTML, /Opening audio|projectFileUploadForm/);
});

test("a delayed upload does not replace content after leaving and reentering Files", async () => {
  const h = await uploadFixture();
  const uploading = h.submit();
  h.context.state.navigation = {};
  await h.context.renderScopedProjectFiles("", "different");
  h.pending.reject({status: 403});
  await uploading;
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.messages, []);
  assert.match(h.context.content.innerHTML, /different/);
  assert.equal(h.button.disabled, false);
});

test("a rejected listing removes file details and hides the navigation on session expiry", async () => {
  const {context, nav} = await renderProjectFiles("en");
  context.api = async () => { throw {status: 401}; };
  await context.renderScopedProjectFiles();
  assert.equal(nav.classList.contains("hidden"), true);
  assert.doesNotMatch(context.content.innerHTML, /Opening audio|retryScopedFiles/);
});
