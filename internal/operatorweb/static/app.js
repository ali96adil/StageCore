"use strict";

const state = {
  csrf: sessionStorage.getItem("stagecore_csrf") || "",
  user: null,
  hub: null,
  projects: [],
  project: null,
  page: "projects",
  projectOpenGeneration: 0,
  dashboardRenderGeneration: 0,
  cues: [],
  currentRevision: null,
  validation: null,
  cueRenderGeneration: 0,
  runtimeTimer: null,
  runtimeRenderGeneration: 0,
  runtimePollInFlight: false,
  runtimePreflightProjectID: "",
  runtimePreflightUser: null,
  runtimePreflightCSRF: "",
  runtimePreflightRequestNavigation: null,
  runtimePreflightRequestUser: null,
  runtimeExpiryTimer: null,
  runtimePreflight: null,
  runtimePreflightCheckedAt: 0,
  runtimePreflightFreshnessMs: 15000,
  runtimePreflightRetryAfter: 0,
  runtimePreflightRequestGeneration: 0,
  runtimePreflightRefreshing: false,
  runtimePreflightRequestKey: "",
  preflightRenderGeneration: 0,
  runtimeForceExitAvailable: false,
  showSessionActive: false,
};

const el = (id) => document.getElementById(id);
const loginView = el("loginView");
const appView = el("appView");
const content = el("content");
const loginMessage = el("loginMessage");
const globalMessage = el("globalMessage");
const cueDialog = el("cueDialog");
const cueForm = el("cueForm");
const actionsEditor = el("actionsEditor");
const projectPreflightRequests = new Map();

function loadProjectPreflight(projectID) {
  const csrf = state.csrf;
  const user = state.user;
  const key = `${csrf}\u001f${projectID}`;
  const navigation = state.navigation;
  const existing = projectPreflightRequests.get(key);
  if (existing && existing.user === user && existing.navigation === navigation) return existing.promise;
  // Measure from request start. A delayed reply must not buy extra time
  // and the browser clock need not agree with the offline Hub clock.
  const startedAt = Date.now();
  const current = () => state.csrf === csrf && state.user === user &&
    state.navigation === navigation && state.project?.project_id === projectID &&
    projectPreflightRequests.get(key)?.promise === request;
  const signal = globalThis.AbortSignal?.timeout?.(state.runtimePreflightFreshnessMs || 15000);
  const request = api(`/api/v1/projects/${encodeURIComponent(projectID)}/preflight`, {signal})
    .then((report) => {
      const ranks = ["PASS", "WARN", "BLOCK"];
      const rank = ranks.indexOf(report?.status);
      if (report?.project_id !== projectID || rank < 0 || !Array.isArray(report.checks) ||
          !Number.isFinite(Date.parse(report.evaluated_at)) ||
          (!report.runtime_snapshot_id && report.status !== "BLOCK") ||
          report.checks.some(item => !ranks.includes(item?.status) || ranks.indexOf(item.status) > rank)) {
        throw new Error("Preflight report is incomplete or inconsistent. Refresh before SHOW.");
      }
      const age = Date.now() - startedAt;
      if (age < 0 || age > state.runtimePreflightFreshnessMs) {
        throw new Error("Preflight response expired. Check the Hub connection and refresh.");
      }
      if (current()) {
        state.runtimePreflightCSRF = csrf;
        state.runtimePreflightProjectID = projectID;
        state.runtimePreflightUser = user;
        state.runtimePreflight = report;
        state.runtimePreflightCheckedAt = startedAt;
        state.runtimePreflightRetryAfter = 0;
      }
      return report;
    })
    .catch(error => {
      if (current()) {
        state.runtimePreflightCheckedAt = 0;
        if ([401, 403, 404].includes(error.status)) state.runtimePreflight = null;
      }
      if (error.name === "TimeoutError") throw new Error("Preflight response expired. Check the Hub connection and refresh.");
      throw error;
    })
    .finally(() => {
      if (projectPreflightRequests.get(key)?.promise === request) projectPreflightRequests.delete(key);
    });
  projectPreflightRequests.set(key, { user, navigation, promise: request });
  return request;
}

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function jsonText(value) {
  if (value === null || value === undefined || value === "") return "{}";
  if (typeof value === "string") {
    try { return JSON.stringify(JSON.parse(value), null, 2); } catch (_) { return value; }
  }
  return JSON.stringify(value, null, 2);
}

function parseJSONField(text, label) {
  try { return JSON.parse(text || "{}"); }
  catch (_) { throw new Error(`${label} must contain valid JSON.`); }
}

function fmtDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

function requestID() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  globalThis.crypto?.getRandomValues?.(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

function setMessage(target, text, kind = "") {
  if (!text) {
    target.textContent = "";
    target.className = "message hidden";
    return;
  }
  target.textContent = text;
  target.className = `message ${kind}`.trim();
}

function errorMessage(error) {
  if (!error) return "Request failed.";
  if (error.payload?.result?.error?.message) return error.payload.result.error.message;
  if (error.payload?.error?.message) return error.payload.error.message;
  if (error.payload?.error_code) return error.payload.error_code.replaceAll("_", " ");
  return error.message || "Request failed.";
}

async function api(path, options = {}) {
  const requestUser = state.user;
  const requestCSRF = state.csrf;
  const method = (options.method || "GET").toUpperCase();
  const headers = new Headers(options.headers || {});
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    if (!state.csrf) throw new Error("Sign in again to restore state-changing controls.");
    headers.set("X-StageCore-CSRF", state.csrf);
  }
  if (options.json !== undefined) {
    headers.set("Content-Type", "application/json");
    options.body = JSON.stringify(options.json);
  }
  const response = await fetch(path, {
    ...options,
    method,
    headers,
    credentials: "same-origin",
    cache: "no-store",
  });
  let payload = null;
  if (response.status !== 204) {
    const text = await response.text();
    if (text) {
      try { payload = JSON.parse(text); }
      catch (_) { payload = { message: text }; }
    }
  }
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`);
    error.status = response.status;
    error.payload = payload;
    if (response.status === 401 && state.user === requestUser && state.csrf === requestCSRF) showLogin("Your session is no longer valid. Sign in again.");
    throw error;
  }
  return payload;
}

function canEdit() {
  return ["OWNER", "TECHNICIAN"].includes(state.user?.role);
}

function canRuntime() {
  return ["OWNER", "TECHNICIAN", "OPERATOR"].includes(state.user?.role);
}

function clearOperatorProjectState() {
  state.workspaceProjectID = "";
  state.pendingCueCheck = null;
  state.pendingSnapshot = null;
  state.pendingRuntimeStart = null;
  state.cues = [];
  state.currentRevision = null;
  state.validation = null;
  state.showConfigurationLock = null;
  state.runtimeCueReceipt = null;
  state.runtimeEndedRehearsal = null;
  state.runtimeForceExitAvailable = false;
  state.runtimePreflight = null;
  state.runtimePreflightUser = null;
  state.runtimePreflightCSRF = "";
  state.runtimePreflightCheckedAt = 0;
  state.runtimePreflightRequestNavigation = null;
  state.runtimePreflightRequestUser = null;
  state.runtimePreflightRefreshing = false;
  state.runtimePreflightRequestKey = "";
  state.runtimePreflightRetryAfter = 0;
  ++state.runtimePreflightRequestGeneration;
  state.displayedConfiguration = null;
  state.f002Targets = [];
  state.f002Tablets = [];
  state.f002Lighting = {nodes: []};
  state.f002StageLasers = {devices: []};
  state.f002MachineRoles = [];
  state.f002Companions = [];
  state.f002InstalledAddons = new Set();
  projectPreflightRequests.clear();
  setShowSessionPresentation(false);
  if (cueDialog.open) cueDialog.close();
}

function showLogin(message = "") {
  stopRuntimePolling();
  state.navigation = {};
  ++state.projectOpenGeneration;
  state.user = null;
  state.project = null;
  state.projects = [];
  clearOperatorProjectState();
  content.replaceChildren();
  setMessage(globalMessage, "");
  if (typeof scFilesUpdateForProject === "function") scFilesUpdateForProject("");
  loginView.classList.remove("hidden");
  appView.classList.add("hidden");
  el("userArea").classList.add("hidden");
  setMessage(loginMessage, message, message ? "warn" : "");
}

function showApp() {
  loginView.classList.add("hidden");
  appView.classList.remove("hidden");
  el("userArea").classList.remove("hidden");
  el("userLabel").textContent = `${state.user.username} · ${state.user.role}`;
  el("roleBadge").textContent = state.user.role;
}

function updateHubIdentity() {
  if (!state.hub) return;
  const shortFingerprint = state.hub.fingerprint || "fingerprint unavailable";
  el("hubBadge").textContent = `${state.hub.display_name} · ${shortFingerprint}`;
  el("hubName").textContent = state.hub.display_name || "StageCore Hub";
  el("hubFingerprint").textContent = shortFingerprint;
}

async function boot() {
  try {
    state.hub = await api("/api/v1/auth/status");
    updateHubIdentity();
  } catch (error) {
    if (error.status === 426) {
      showLogin("Secure transport is required for this Stage LAN connection.");
      el("hubBadge").textContent = "Secure transport required";
      return;
    }
    el("hubBadge").textContent = "Hub identity unavailable";
  }

  try {
    const me = await api("/api/v1/auth/me");
    if (!state.csrf) {
      showLogin("A browser session exists, but control authorization must be refreshed. Sign in again.");
      return;
    }
    state.user = me.user;
    showApp();
    if (await loadProjects()) renderProjects();
  } catch (_) {
    showLogin();
  }
}

el("loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (state.signingIn) return;
  state.signingIn = true;
  setMessage(loginMessage, "Signing in…");
  try {
    const payload = await apiLogin(el("username").value, el("password").value);
    state.user = payload.user;
    state.csrf = payload.csrf_token;
    sessionStorage.setItem("stagecore_csrf", state.csrf);
    el("password").value = "";
    showApp();
    if (await loadProjects()) renderProjects();
    setMessage(loginMessage, "");
  } catch (error) {
    setMessage(loginMessage, errorMessage(error), "error");
  } finally {
    state.signingIn = false;
  }
});

async function apiLogin(username, password) {
  const response = await fetch("/api/v1/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    cache: "no-store",
    body: JSON.stringify({ username, password }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

el("logoutButton").addEventListener("click", async () => {
  const {user, csrf} = state;
  try { await api("/api/v1/auth/logout", { method: "POST" }); }
  catch (_) { /* local state is cleared even if the server already revoked it */ }
  if (state.csrf !== csrf || (state.user && state.user !== user)) return;
  state.csrf = "";
  sessionStorage.removeItem("stagecore_csrf");
  showLogin("Signed out.");
});

el("projectsNav").addEventListener("click", async () => {
  setPage("projects");
  const current = captureOperatorView();
  content.replaceChildren();
  try {
    if (await loadProjects() && current()) renderProjects();
  } catch (error) {
    if (current()) setMessage(globalMessage, errorMessage(error), "error");
  }
});

document.querySelectorAll("[data-page]").forEach((button) => {
  button.addEventListener("click", () => navigate(button.dataset.page));
});

// Each navigation has its own identity, even on a round trip to the same page.
function captureOperatorView(page = state.page) {
  const { user, csrf, navigation } = state;
  const projectID = state.project?.project_id;
  return () => state.navigation === navigation && state.page === page &&
    state.user === user && state.csrf === csrf && state.project?.project_id === projectID;
}

function setPage(page) {
  state.navigation = {};
  ++state.projectOpenGeneration;
  state.page = page;
  document.querySelectorAll(".nav-button").forEach((button) => button.classList.remove("active"));
  if (page === "projects") el("projectsNav").classList.add("active");
  else document.querySelector(`[data-page="${page}"]`)?.classList.add("active");
  if (page !== "runtime") stopRuntimePolling();
}

function renderPageLoading(page) {
  const copy = {
    dashboard: ["Dashboard", "Loading the selected Project…", "جارٍ تحميل المشروع المحدد…"],
    files: ["Files", "Loading Project files…", "جارٍ تحميل ملفات المشروع…"],
    runtime: ["Runtime", "Loading the selected Project's current runtime state…", "تحميل حالة التشغيل الحالية للمشروع المحدد…"],
    preflight: ["Preflight", "Checking the selected Project against live Hub state…", "جارٍ فحص المشروع المحدد مقابل حالة Hub الحالية…"],
    cues: ["Cues", "Loading Cues for the selected Project…", "جارٍ تحميل كيوهات المشروع المحدد…"],
  }[page];
  if (!copy) return;
  const arabic = localStorage.getItem("stagecore_locale") !== "en";
  content.innerHTML = `<section class="card" role="status" aria-live="polite"><p class="eyebrow">${esc(copy[0])}</p><h1>${esc(copy[0])}</h1><p class="muted">${esc(copy[arabic ? 2 : 1])}</p></section>`;
}

function setShowSessionPresentation(active) {
  state.showSessionActive = !!active;
  if (appView) appView.dataset.showSession = active ? "active" : "inactive";
  const topbar = document.querySelector(".topbar");
  if (topbar) topbar.dataset.showSession = active ? "active" : "inactive";
}

async function navigate(page) {
  if (!state.project) return;
  setPage(page);
  const current = captureOperatorView();
  setMessage(globalMessage, "");
  renderPageLoading(page);
  try {
    if (page === "dashboard") await renderDashboard();
    if (page === "files") await renderScopedProjectFiles();
    if (page === "cues") await renderCues();
    if (page === "runtime") await renderRuntime(true);
  } catch (error) {
    if (current()) setMessage(globalMessage, errorMessage(error), "error");
  }
}

async function loadProjects() {
  const current = captureOperatorView();
  const request = state.projectListRequest = {};
  const latest = () => current() && state.projectListRequest === request;
  let payload;
  try { payload = await api("/api/v1/projects"); }
  catch (error) {
    if (!latest()) return false;
    throw error;
  }
  if (!latest()) return false;
  state.projects = payload.projects || [];
  if (state.project) {
    state.project = state.projects.find((item) => item.project_id === state.project.project_id) || state.project;
  }
  return true;
}

function renderProjects() {
  setPage("projects");
  el("workspaceNav").classList.toggle("hidden", !state.project);
  content.innerHTML = `
    <div class="page-head">
      <div><p class="eyebrow">PROJECTS</p><h1>StageCore Projects</h1><p>Local show-control projects on this Hub.</p></div>
    </div>
    ${canEdit() ? `
      <section class="card" style="margin-bottom:14px">
        <div class="section-title-row"><div><h2>Create Project</h2><p class="muted">Creates an initial editable Draft revision.</p></div></div>
        <form id="createProjectForm" class="form-grid two" style="margin-top:14px">
          <label>Name<input id="newProjectName" required maxlength="160"></label>
          <label>Description<input id="newProjectDescription" maxlength="500"></label>
          <div><button class="button primary" type="submit">Create Project</button></div>
        </form>
      </section>` : ""}
    <div class="grid cards">
      ${state.projects.length ? state.projects.map((project) => `
        <article class="card project-card">
          <div><h2>${esc(project.name)}</h2><p class="muted">${esc(project.description || "No description")}</p></div>
          <div class="meta"><span>${esc(project.lifecycle_state)}</span><span>Updated ${esc(fmtDate(project.updated_at))}</span></div>
          <div class="row-actions">
            <button class="button primary open-project" data-project-id="${esc(project.project_id)}" type="button">Open Project</button>
            ${canEdit() ? `<button class="button duplicate-project" data-project-id="${esc(project.project_id)}" type="button">Duplicate Project</button>` : ""}
            ${canEdit() ? `<button class="button rename-project" data-project-id="${esc(project.project_id)}" type="button">Rename Project</button>` : ""}
          </div>
        </article>`).join("") : `<div class="empty">No Projects yet.</div>`}
    </div>`;

  content.querySelectorAll(".open-project").forEach((button) => {
    button.addEventListener("click", () => openProject(button.dataset.projectId));
  });
  content.querySelectorAll(".duplicate-project").forEach((button) => {
    button.addEventListener("click", () => duplicateProject(button.dataset.projectId, button));
  });
  content.querySelectorAll(".rename-project").forEach((button) => {
    button.addEventListener("click", () => renameProject(button.dataset.projectId, button));
  });
  el("createProjectForm")?.addEventListener("submit", createProject);
}

// SC-022: Project display name is mutable metadata; IDs, linked Cues,
// Snapshots, and Vault assets remain stable. Fine-grained Project ACL is
// tracked separately under SC-024 and must be server-side before rollout.
async function renameProject(projectID, button) {
  const project = state.projects.find(p => p.project_id === projectID) ||
    (state.project?.project_id === projectID ? state.project : null);
  if (!canEdit() || !project || button?.disabled) return;
  const ar = localStorage.getItem("stagecore_locale") !== "en";
  const expectedName = project.name;
  const value = prompt(ar ? "الاسم الجديد للمشروع:" : "New Project name:", project.name);
  if (value === null) return;
  const name = value.trim();
  if (!name || Array.from(name).length > 160 || /[\u0000\r\n]/.test(name)) {
    setMessage(globalMessage, ar ? "اسم المشروع لازم يكون من 1 إلى 160 حرف." :
      "Project name must be 1–160 characters.", "error");
    return;
  }
  if (name === project.name) return;
  if (button) button.disabled = true;
  const current = captureOperatorView();
  try {
    await api(`/api/v1/projects/${encodeURIComponent(projectID)}`, {
      method: "PATCH", json: {name, expected_name: expectedName},
    });
    if (!current()) return;
    if (!await loadProjects() || !current()) return;
    if (state.project?.project_id === projectID) {
      updateWorkspaceProject();
    }
    if (state.page === "projects") renderProjects();
    else if (state.page === "dashboard") {
      await renderDashboard();
      if (!current()) return;
    }
    setMessage(globalMessage, ar ? "تم تغيير اسم المشروع دون تعديل الكيوهات أو السناب شوت." :
      "Project renamed without changing Cues or the Published Snapshot.", "success");
  } catch (error) {
    if (!current()) return;
    if (error.status === 409 && error.payload?.error_code === "PROJECT_NAME_CHANGED") {
      setMessage(globalMessage, ar ? "تغيّر اسم المشروع. حدّث القائمة وراجع الاسم قبل إعادة المحاولة." :
        "Project name changed. Reload and review the current name before renaming.", "warn");
      return;
    }
    setMessage(globalMessage, errorMessage(error), "error");
  } finally {
    if (button) button.disabled = false;
  }
}

async function duplicateProject(sourceID, button) {
  const source = state.projects.find((project) => project.project_id === sourceID);
  if (!source || !canEdit() || button.disabled) return;
  const name = prompt(`Name for the duplicate of “${source.name}”:`, `${source.name} Copy`);
  if (name === null) return;
  const cleanName = name.trim();
  if (!cleanName || cleanName.length > 160) {
    setMessage(globalMessage, "Duplicate Project name must be 1–160 characters.", "error");
    return;
  }
  if (!confirm(`Duplicate “${source.name}” as “${cleanName}”? Cues, notes and authoring settings will be copied. The new Project starts as an unpublished Draft; physical Stage Devices, Machine Role assignments and running Sessions are NOT transferred.`)) return;
  button.disabled = true;
  const current = captureOperatorView();
  const generation = ++state.projectOpenGeneration;
  try {
    const result = await api(`/api/v1/projects/${encodeURIComponent(sourceID)}/duplicate`, {
      method: "POST",
      json: { name: cleanName },
    });
    if (!current() || generation !== state.projectOpenGeneration) return;
    if (!await loadProjects() || !current() || generation !== state.projectOpenGeneration) return;
    state.project = result.project;
    updateWorkspaceProject();
    const {user: owner, csrf: token} = state;
    const selected = state.project.project_id;
    const opening = navigate("dashboard");
    const destination = state.navigation;
    await opening;
    if (destination !== state.navigation || state.project?.project_id !== selected || state.page !== "dashboard" || state.user !== owner || state.csrf !== token) return;
    setMessage(globalMessage, "Project duplicated. Review device bindings and Publish a new Snapshot before starting a Session.", "success");
  } catch (error) {
    if (!current() || generation !== state.projectOpenGeneration) return;
    setMessage(globalMessage, errorMessage(error), "error");
  } finally {
    button.disabled = false;
  }
}

async function createProject(event) {
  event.preventDefault();
  const current = captureOperatorView();
  const form = event.currentTarget;
  if (!canEdit() || form.dataset.saving) return;
  const generation = ++state.projectOpenGeneration;
  form.dataset.saving = "true";
  try {
    const payload = await api("/api/v1/projects", {
      method: "POST",
      json: { name: el("newProjectName").value.trim(), description: el("newProjectDescription").value.trim() },
    });
    if (!current() || generation !== state.projectOpenGeneration) return;
    if (!await loadProjects() || !current() || generation !== state.projectOpenGeneration) return;
    state.project = payload.project;
    updateWorkspaceProject();
    const {user: owner, csrf: token} = state;
    const selected = state.project.project_id;
    const opening = navigate("dashboard");
    const destination = state.navigation;
    await opening;
    if (destination !== state.navigation || state.project?.project_id !== selected || state.page !== "dashboard" || state.user !== owner || state.csrf !== token) return;
    setMessage(globalMessage, "Project created.", "success");
    return true;
  } catch (error) {
    if (!current() || generation !== state.projectOpenGeneration) return;
    setMessage(globalMessage, errorMessage(error), "error");
  } finally {
    delete form.dataset.saving;
  }
}

async function openProject(projectID) {
  const generation = ++state.projectOpenGeneration;
  const user = state.user;
  const csrf = state.csrf;
  try {
    const payload = await api(`/api/v1/projects/${encodeURIComponent(projectID)}`);
    if (generation !== state.projectOpenGeneration || state.user !== user || state.csrf !== csrf) return;
    if (payload.project?.project_id !== projectID) return;
    state.project = payload.project;
    updateWorkspaceProject();
    const opening = navigate("dashboard");
    const destination = state.navigation;
    await opening;
    return state.navigation === destination && state.page === "dashboard" &&
      state.user === user && state.csrf === csrf && state.project?.project_id === projectID;
  } catch (error) {
    if (generation === state.projectOpenGeneration && state.user === user && state.csrf === csrf) {
      setMessage(globalMessage, errorMessage(error), "error");
    }
  }
}

function updateWorkspaceProject() {
  const projectID = state.project?.project_id || "";
  if (projectID !== state.workspaceProjectID) {
    clearOperatorProjectState();
    state.workspaceProjectID = projectID;
  }
  el("workspaceNav").classList.remove("hidden");
  el("workspaceProjectName").textContent = state.project?.name || "Project";
  if (typeof scFilesUpdateForProject === "function") scFilesUpdateForProject(state.project?.project_id || "");
}

function pill(text, kind = "neutral") {
  return `<span class="pill ${kind}">${esc(text)}</span>`;
}

async function renderDashboard() {
  const user = state.user;
  const csrf = state.csrf;
  const selectedProjectID = state.project?.project_id || "";
  const generation = state.dashboardRenderGeneration = (state.dashboardRenderGeneration || 0) + 1;
  const projectID = encodeURIComponent(state.project.project_id);
  const [dashboard, runtime] = await Promise.all([
    api(`/api/v1/projects/${projectID}/dashboard`),
    api(`/api/v1/projects/${projectID}/runtime`).catch(() => null),
  ]);
  if (state.dashboardRenderGeneration !== generation || state.page !== "dashboard" ||
      state.user !== user || state.csrf !== csrf || state.project?.project_id !== selectedProjectID) return;
  if (dashboard.project?.project_id !== selectedProjectID) return;
  state.project = dashboard.project;
  updateWorkspaceProject();
  const showSessionActive = runtime?.session?.type === "SHOW" || runtime?.mode === "SHOW" ||
    dashboard.active_session?.type === "SHOW" || dashboard.mode === "SHOW";
  setShowSessionPresentation(showSessionActive);
  if (showSessionActive) {
    // A reload or remembered workspace must return operators to the live
    // controls before exposing any authoring or project navigation.
    await navigate("runtime");
    return;
  }
  const published = dashboard.published_snapshot;
  const draft = dashboard.draft_revision;
  const publicationKind = dashboard.unpublished_changes ? "warn" : (published ? "good" : "bad");
  const readinessKind = dashboard.readiness?.status === "PASS" ? "good" : "warn";
  const dashboardRuntimeCues = runtime?.cues || [];
  const dashboardCueParents = cueParentMapFor(dashboardRuntimeCues);
  const dashboardCurrentCue = dashboard.current_cue
    ? (cueInList(dashboardRuntimeCues, dashboard.current_cue.cue_id) || dashboard.current_cue)
    : null;
  const dashboardNextCue = dashboard.next_cue
    ? (cueInList(dashboardRuntimeCues, dashboard.next_cue.cue_id) || dashboard.next_cue)
    : null;
  content.innerHTML = `
    <div class="page-head">
      <div><p class="eyebrow">DASHBOARD</p><h1>${esc(dashboard.project.name)}</h1><p>${esc(dashboard.project.description || "No description")}</p></div>
      <div class="toolbar">${pill(dashboard.mode, dashboard.mode === "SHOW" ? "bad" : dashboard.mode === "REHEARSAL" ? "good" : "neutral")}${pill(dashboard.unpublished_changes ? "Unpublished Changes" : dashboard.publication_state, publicationKind)}${canEdit() ? `<button class="button" id="renameOpenProject" type="button">Rename Project</button>` : ""}</div>
    </div>
    <div class="stat-grid">
      <article class="stat"><span class="label">Draft Revision</span><span class="value">r${esc(draft.revision_number)} · ${esc(draft.status)}</span><span class="sub mono">${esc(draft.revision_id)}</span></article>
      <article class="stat"><span class="label">Published Runtime</span><span class="value">${published ? `Snapshot v${esc(published.snapshot_version)}` : "Not Published"}</span><span class="sub mono">${esc(published?.runtime_snapshot_id || "—")}</span></article>
      <article class="stat">
        <span class="label">Current Cue</span>
        <span class="value">${dashboard.current_cue ? `${esc(dashboard.current_cue.display_label)} · ${esc(dashboard.current_cue.name)}` : "—"}</span>
        ${dashboardCurrentCue && renderCueRelationship(dashboardCurrentCue, dashboardRuntimeCues, dashboardCueParents, true)
          ? `<div class="runtime-cue-links dashboard-cue-links">${renderCueRelationship(dashboardCurrentCue, dashboardRuntimeCues, dashboardCueParents, true)}</div>`
          : ""}
        <span class="sub">Mode ${esc(dashboard.mode)}</span>
      </article>
      <article class="stat">
        <span class="label">Next Cue</span>
        <span class="value">${dashboard.next_cue ? `${esc(dashboard.next_cue.display_label)} · ${esc(dashboard.next_cue.name)}` : "—"}</span>
        ${dashboardNextCue && renderCueRelationship(dashboardNextCue, dashboardRuntimeCues, dashboardCueParents, true)
          ? `<div class="runtime-cue-links dashboard-cue-links">${renderCueRelationship(dashboardNextCue, dashboardRuntimeCues, dashboardCueParents, true)}</div>`
          : ""}
        <span class="sub">${dashboard.active_session ? `Session ${esc(dashboard.active_session.type)}` : "No active Session"}</span>
      </article>
      <article class="stat"><span class="label">Readiness</span><span class="value">${pill(dashboard.readiness?.status || "NOT_EVALUATED", readinessKind)}</span><span class="sub">${esc(dashboard.readiness?.note || "")}</span></article>
      <article class="stat"><span class="label">Runtime Results</span><span class="value">${esc(dashboard.runtime_error_count)} errors</span><span class="sub">${esc(dashboard.runtime_warning_count)} warnings</span></article>
    </div>
    <div class="toolbar" style="margin-top:16px">
      <button class="button" id="dashboardCues" type="button">Open Cues</button>
      <button class="button primary" id="dashboardRuntime" type="button">Open Runtime</button>
    </div>`;
  el("renameOpenProject")?.addEventListener("click", () => renameProject(state.project.project_id, el("renameOpenProject")));
  el("dashboardCues").addEventListener("click", () => navigate("cues"));
  el("dashboardRuntime").addEventListener("click", () => navigate("runtime"));
}

async function loadCues(projectID = state.project?.project_id) {
  return api(`/api/v1/projects/${encodeURIComponent(projectID || "")}/cues`);
}

const cueListFilterStoragePrefix = "stagecore.cue-list.filters.v2:";
const cueListActionTypes = ["lighting", "midi", "osc", "tablet", "laser", "visual", "other"];

function cueListFilterKey(projectID) {
  const userID = state.user?.user_id;
  return userID && projectID ? cueListFilterStoragePrefix + JSON.stringify([userID, projectID]) : null;
}

function readCueListFilters(projectID) {
  const defaults = { query: "", type: "all", enabled: "all", linked: "all" };
  try {
    const key = cueListFilterKey(projectID);
    if (!key) return defaults;
    const saved = JSON.parse(localStorage.getItem(key) || "{}");
    return {
      query: typeof saved.query === "string" ? saved.query.slice(0, 200) : defaults.query,
      type: ["all", "mixed", ...cueListActionTypes].includes(saved.type) ? saved.type : defaults.type,
      enabled: ["all", "enabled", "disabled"].includes(saved.enabled) ? saved.enabled : defaults.enabled,
      linked: ["all", "linked", "standalone"].includes(saved.linked) ? saved.linked : defaults.linked,
    };
  } catch (_) {
    return defaults;
  }
}

function saveCueListFilters(projectID, filters) {
  const key = cueListFilterKey(projectID);
  if (!key) return;
  try { localStorage.setItem(key, JSON.stringify(filters)); }
  catch (_) { /* Filtering remains usable if local storage is unavailable. */ }
}

function normalizeCueSearch(value) {
  return String(value || "").normalize("NFKC").toLocaleLowerCase();
}

function cueCapabilityType(capability) {
  const value = String(capability || "").toLowerCase();
  for (const type of ["lighting", "midi", "osc", "tablet", "laser", "visual"]) {
    if (value.startsWith(`${type}.`)) return type;
  }
  return "other";
}

// Cache only each Cue's own terms for the current render. Reachability and
// cycle detection remain local to each root, including shared descendants.
// Validation references may also identify Projects, aliases, Outputs and
// revisions. Only exact, unambiguous Cue and Action IDs identify a row.
function cueValidationIndex(cues, report) {
  const owners = new Map();
  const direct = new Map();
  const byFinding = new Map();
  const available = typeof report?.valid === "boolean" &&
    (Array.isArray(report.findings) || (report.valid && report.findings == null));
  if (!available) return { available, direct, byFinding };
  const register = (id, cue) => {
    if (id) owners.set(id, owners.has(id) ? null : cue);
  };
  for (const cue of cues) {
    register(cue.cue_id, cue);
    for (const action of cue.actions || []) register(action.action_id, cue);
  }
  for (const finding of report.findings || []) {
    const owner = owners.get(finding.ref);
    if (!owner || !["BLOCK", "WARN"].includes(finding.severity)) continue;
    byFinding.set(finding, owner);
    if (!direct.has(owner.cue_id)) direct.set(owner.cue_id, []);
    direct.get(owner.cue_id).push(finding);
  }
  return { available, direct, byFinding };
}

function cueSearchRecord(cue, cuesByID, parents, indexCache = new Map(), direct = new Map()) {
  const visited = new Set();
  const actionTypes = new Set();
  const terms = [];
  const review = new Set();
  const visit = (item) => {
    if (!item || visited.has(item.cue_id)) return;
    visited.add(item.cue_id);
    let entry = indexCache.get(item);
    if (!entry) {
      entry = cueSearchEntry(item);
      indexCache.set(item, entry);
    }
    terms.push(entry.text);
    for (const finding of direct.get(item.cue_id) || []) {
      review.add(finding.severity === "BLOCK" ? "block" : "warn");
      review.add(item === cue ? "direct" : "child");
      terms.push(finding.code, finding.message);
    }
    for (const type of entry.types) actionTypes.add(type);
    entry.links.forEach((childID) => visit(cuesByID.get(childID)));
  };
  visit(cue);
  const sortedTypes = [...actionTypes].sort();
  return {
    review: [...review].join(" "),
    search: normalizeCueSearch(terms.join(" ")),
    actionTypes: sortedTypes.join(","),
    mixed: sortedTypes.length > 1 || String(cue.cue_type || "").toUpperCase() === "MIXED",
    linked: indexCache.get(cue).links.length > 0 || parents.has(cue.cue_id),
  };
}

function cueSearchEntry(item) {
  const types = new Set();
  const terms = [item.order_index, item.cue_id, item.display_label, item.name, item.notes_summary,
    JSON.stringify(item.execution_policy || {})];
  (item.actions || []).forEach((action) => {
    types.add(cueCapabilityType(action.capability_key));
    terms.push(action.action_id, action.target_ref, action.capability_key,
      JSON.stringify(action.parameters || {}), action.execution_mode);
  });
  return {
    text: terms.filter((value) => value !== null && value !== undefined).join(" "),
    types,
    links: cueLinkedIDs(item),
  };
}

function applyCueListFilters() {
  const query = normalizeCueSearch(el("cueListSearch")?.value || "");
  const type = el("cueListTypeFilter")?.value || "all";
  const enabled = el("cueListEnabledFilter")?.value || "all";
  const linked = el("cueListLinkedFilter")?.value || "all";
  // Review evidence expires on reload. Never persist this filter.
  const review = el("cueListReviewFilter")?.value || "all";
  const filters = { query: el("cueListSearch")?.value || "", type, enabled, linked };
  let visible = 0;
  const rows = [...content.querySelectorAll("tr[data-cue-id]")];
  rows.forEach((row) => {
    const actionTypes = row.dataset.actionTypes ? row.dataset.actionTypes.split(",") : [];
    const typeMatches = type === "all" || (type === "mixed"
      ? row.dataset.mixed === "true"
      : actionTypes.includes(type) || (type === "other" && actionTypes.length === 0));
    const enabledMatches = enabled === "all" || row.dataset.enabled === String(enabled === "enabled");
    const linkedMatches = linked === "all" || row.dataset.linked === String(linked === "linked");
    const reviewMatches = review === "all" || (row.dataset.review || "").split(" ").includes(review);
    const matches = reviewMatches && (!query || row.dataset.search.includes(query)) && typeMatches && enabledMatches && linkedMatches;
    row.hidden = !matches;
    if (matches) visible++;
  });
  const empty = el("cueListEmptyResult");
  if (empty) empty.hidden = rows.length === 0 || visible > 0;
  const count = el("cueListCount");
  if (count) count.innerHTML = `<strong>${visible}</strong> / <strong>${rows.length}</strong> Cues shown`;
  saveCueListFilters(state.project.project_id, filters);
  el("cueListReviewFilter")?.dispatchEvent(new Event("cue-visibility"));
}

async function renderCues(message = "", messageKind = "success") {
  const {user, csrf, navigation} = state;
  const projectID = state.project?.project_id || "";
  const encodedProjectID = encodeURIComponent(projectID);
  const renderGeneration = ++state.cueRenderGeneration;
  const isCurrent = () => state.cueRenderGeneration === renderGeneration &&
    state.page === "cues" && state.csrf === csrf && state.navigation === navigation && state.user === user && state.project?.project_id === projectID;
  let payload, runtime, validation = null;
  try {
    [payload, runtime] = await Promise.all([
      loadCues(projectID),
      api(`/api/v1/projects/${encodedProjectID}/runtime`).catch(() => null),
    ]);
    if (!isCurrent()) return;
    if (payload.revision?.status === "DRAFT") {
      validation = await api(`/api/v1/projects/${encodedProjectID}/validation`).catch(error => {
        if (error.status === 403) throw error;
        return null;
      });
    }
  } catch (error) {
    if (!isCurrent()) return;
    if (error.status !== 403) throw error;
    state.cues = [];
    state.currentRevision = state.validation = null;
    content.replaceChildren();
    setMessage(globalMessage, errorMessage(error), "error");
    return;
  }
  if (!isCurrent()) return;
  const hasDraft = payload.revision?.status === "DRAFT";
  state.cues = payload.cues || [];
  state.currentRevision = payload.revision || null;
  state.validation = validation;
  const canModify = canEdit();
  const canControl = canRuntime();
  const runtimeMode = runtime?.mode || "EDIT";
  const runtimeCuesByID = new Map((runtime?.cues || []).map((cue) => [cue.cue_id, cue]));
  const runtimeBlackout = !!runtime?.managed_output_blackout;
  const hasPublishedSnapshot = !!runtime?.runtime_snapshot;
  const cueMessageKind = ["success", "warn", "error"].includes(messageKind) ? messageKind : "success";
  const cueParents = cueParentMap();
  const cuesByID = new Map(state.cues.map((cue) => [cue.cue_id, cue]));
  const searchIndex = new Map();
  const cueFilters = readCueListFilters(state.project.project_id);
  const evidence = cueValidationIndex(state.cues, validation);
  const runtimeKnown = hasPublishedSnapshot && Array.isArray(runtime.cues);

  content.innerHTML = `
    <div class="page-head">
      <div><p class="eyebrow">CUE WORKSPACE</p><h1>Cues</h1><p>Revision r${esc(payload.revision.revision_number)} · ${esc(payload.revision.status)}</p></div>
      <div class="toolbar">
        ${hasDraft ? `<button id="validateButton" class="button" type="button">Validate</button>` : ""}
        ${canModify && hasDraft ? `<button id="createCueButton" class="button" type="button">+ Cue</button><button id="publishButton" class="button primary" type="button">Publish Snapshot</button>` : ""}
        ${canModify && !hasDraft ? `<button id="createDraftButton" class="button primary" type="button">Create Draft</button>` : ""}
        ${canModify && hasPublishedSnapshot ? `<button id="syncDevicesButton" class="button" ${runtimeMode !== "EDIT" ? "disabled" : ""} type="button">Sync Devices</button>` : ""}
      </div>
    </div>
    ${message ? `<div class="message ${cueMessageKind}">${esc(message)}</div>` : ""}
    ${hasDraft ? renderValidation(validation, evidence.byFinding) : renderNoDraftState(canModify)}
    <section class="card" style="margin-top:14px">
      <div class="section-title-row">
        <div>
          <h3>Cue Check</h3>
          <p class="muted">Run one published Cue at a time for rehearsal checks without stepping through the full Cue list.</p>
        </div>
        ${pill(runtimeMode, runtimeMode === "SHOW" ? "bad" : runtimeMode === "REHEARSAL" ? "good" : "neutral")}
      </div>
      <div class="toolbar" style="margin-top:12px">
        <button id="cueCheckStopButton" class="button warn" ${!canControl || !runtime?.session ? "disabled" : ""} type="button">STOP ALL CUES</button>
        <button id="cueCheckBlackoutButton" class="button danger" ${!canControl || !hasPublishedSnapshot ? "disabled" : ""} type="button">BLACKOUT</button>
        <button id="cueCheckClearButton" class="button ghost" ${!canControl || !hasPublishedSnapshot ? "disabled" : ""} type="button">CLEAR BLACKOUT</button>
        <button id="cueCheckOpenRuntime" class="button" type="button">Open Runtime</button>
      </div>
      <p class="muted" style="margin-top:10px">
        Test Cue starts a REHEARSAL automatically from EDIT and is blocked in SHOW. It always executes the matching Cue from the latest Published Runtime Snapshot. Draft-only or unpublished changes must be published before they can be tested here.
      </p>
    </section>
    <section class="card cue-list-filter-panel" style="margin-top:14px">
      <div class="cue-list-filters">
        <label>Search Cues<input id="cueListSearch" type="search" value="${esc(cueFilters.query)}" placeholder="Number, label, name, notes, action or target" maxlength="200" autocomplete="off"></label>
        <label>Action type<select id="cueListTypeFilter">
          <option value="all">All action types</option><option value="mixed">Mixed / compound</option>
          <option value="lighting">Lighting</option><option value="midi">MIDI</option><option value="osc">OSC</option>
          <option value="tablet">Tablet</option><option value="laser">Laser</option><option value="visual">Visual</option><option value="other">Other / no Actions</option>
        </select></label>
        <label>Cue state<select id="cueListEnabledFilter">
          <option value="all">All states</option><option value="enabled">Enabled</option><option value="disabled">Disabled</option>
        </select></label>
        <label>Linked Cues<select id="cueListLinkedFilter">
          <option value="all">All Cues</option><option value="linked">Groups and linked children</option><option value="standalone">Standalone</option>
        </select></label>
        <label>Review<select id="cueListReviewFilter" ${!evidence.available && !runtimeKnown ? "disabled" : ""}>
          <option value="all">All Cues</option>
          <optgroup label="Draft" ${evidence.available ? "" : "disabled"}>
            <option value="block">Publish blockers</option>
            <option value="warn">Draft warnings</option>
            <option value="direct">Direct findings</option>
            <option value="child">Linked findings</option>
          </optgroup>
          <optgroup label="Runtime" ${runtimeKnown ? "" : "disabled"}>
            <option value="listed">In Runtime list</option>
            <option value="absent">Outside Runtime list</option>
          </optgroup>
        </select></label>
        <button id="clearCueListFilters" class="button" type="button">Clear filters</button>
      </div>
      <p class="muted cue-review-help">Review uses Cue and Action IDs, including linked children. Runtime list membership does not verify device readiness or matching edits.</p>
      <p id="cueListCount" class="muted" aria-live="polite" style="margin:10px 0 0">${state.cues.length} / ${state.cues.length} Cues shown</p>
      <p class="muted" style="margin:4px 0 0">Filtering changes this view only; sequence order and the published Snapshot are unchanged.</p>
    </section>
    <div class="table-wrap cue-list-table-wrap" style="margin-top:14px">
      <table class="cue-list-table" role="table">
        <thead role="rowgroup"><tr role="row"><th role="columnheader">Order</th><th role="columnheader">Label</th><th role="columnheader">Name</th><th role="columnheader">Group</th><th role="columnheader">State</th><th role="columnheader">Actions</th><th role="columnheader">Controls</th></tr></thead>
        <tbody role="rowgroup">
          ${state.cues.length ? state.cues.map((cue, index) => {
            const record = cueSearchRecord(cue, cuesByID, cueParents, searchIndex, evidence.direct);
            const membership = runtimeKnown ? (runtimeCuesByID.has(cue.cue_id) ? "listed" : "absent") : "";
            const review = record.review.split(" ");
            return `
            <tr role="row" class="${cueRelationshipClass(cue, cueParents)}" data-cue-id="${esc(cue.cue_id)}" data-search="${esc(record.search)}" data-action-types="${esc(record.actionTypes)}" data-mixed="${record.mixed}" data-enabled="${cue.enabled}" data-linked="${record.linked}" data-review="${record.review} ${membership}">
              <td role="cell" data-label="Order">${esc(cue.order_index)}</td>
              <td role="cell" class="cue-label-cell" data-label="Label" data-cue-color="${cueColor(cue)}">${esc(cue.display_label || "—")}</td>
              <td role="cell" data-label="Name"><strong>${esc(cue.name)}</strong><br><small class="muted">${esc(cue.criticality)}${Number(cuePolicyObject(cue).start_delay_ms || 0) > 0 ? " · Start Delay " + esc(Number(cuePolicyObject(cue).start_delay_ms) / 1000) + " s" : ""}</small></td>
              <td role="cell" class="cue-link-cell" data-label="Group">${renderCueRelationship(cue, state.cues, cueParents) || `<span class="cue-link-none">—</span>`}</td>
              <td role="cell" data-label="State">${pill(cue.enabled ? "ENABLED" : "DISABLED", cue.enabled ? "good" : "neutral")}
                ${review.includes("block") ? pill("Publish blocker", "bad") : ""}
                ${review.includes("warn") ? pill("Draft warning", "warn") : ""}
                ${review.includes("child") ? pill("Linked findings", "neutral") : ""}
              </td>
              <td role="cell" data-label="Actions">${esc(cue.actions?.length || 0)}</td>
              <td role="cell" data-label="Controls"><div class="row-actions">
                ${canControl ? `<button class="button primary cue-test" data-id="${esc(cue.cue_id)}" ${!runtimeCuesByID.has(cue.cue_id) || runtimeMode === "SHOW" || runtimeBlackout ? "disabled" : ""} type="button">Test Cue</button>` : ""}
                ${canModify && hasDraft ? `
                  <button class="button cue-up" data-id="${esc(cue.cue_id)}" ${index === 0 ? "disabled" : ""} type="button">↑</button>
                  <button class="button cue-down" data-id="${esc(cue.cue_id)}" ${index === state.cues.length - 1 ? "disabled" : ""} type="button">↓</button>
                  <button class="button cue-edit" data-id="${esc(cue.cue_id)}" type="button">Edit</button>
                  <button class="button cue-toggle" data-id="${esc(cue.cue_id)}" type="button">${cue.enabled ? "Disable" : "Enable"}</button>
                  <button class="button cue-duplicate" data-id="${esc(cue.cue_id)}" type="button">Duplicate</button>
                  <button class="button danger cue-delete" data-id="${esc(cue.cue_id)}" type="button">Delete</button>` : canModify ? `<span class="muted">Create Draft to edit</span>` : `<span class="muted">Read only</span>`}
              </div></td>
            </tr>`;
          }).join("") : `<tr><td colspan="7"><div class="empty">No Cues in this revision.</div></td></tr>`}
          <tr id="cueListEmptyResult" hidden><td colspan="7"><div class="empty">No Cues match these filters.</div></td></tr>
        </tbody>
      </table>
    </div>`;

  el("validateButton")?.addEventListener("click", validateDraft);
  el("createCueButton")?.addEventListener("click", () => openCueEditor(null));
  el("publishButton")?.addEventListener("click", publishDraft);
  el("createDraftButton")?.addEventListener("click", createCueDraft);
  el("syncDevicesButton")?.addEventListener("click", syncDevicesFromWorkspace);
  el("cueCheckStopButton")?.addEventListener("click", stopCueFromWorkspace);
  el("cueCheckBlackoutButton")?.addEventListener("click", () => setCueWorkspaceBlackout(true));
  el("cueCheckClearButton")?.addEventListener("click", () => setCueWorkspaceBlackout(false));
  el("cueCheckOpenRuntime")?.addEventListener("click", () => navigate("runtime"));
  el("cueListTypeFilter").value = cueFilters.type;
  el("cueListEnabledFilter").value = cueFilters.enabled;
  el("cueListLinkedFilter").value = cueFilters.linked;
  el("cueListSearch").addEventListener("input", applyCueListFilters);
  el("cueListTypeFilter").addEventListener("change", applyCueListFilters);
  el("cueListEnabledFilter").addEventListener("change", applyCueListFilters);
  el("cueListLinkedFilter").addEventListener("change", applyCueListFilters);
  el("cueListReviewFilter").addEventListener("change", applyCueListFilters);
  el("clearCueListFilters").addEventListener("click", () => {
    el("cueListSearch").value = "";
    el("cueListTypeFilter").value = "all";
    el("cueListEnabledFilter").value = "all";
    el("cueListLinkedFilter").value = "all";
    el("cueListReviewFilter").value = "all";
    applyCueListFilters();
    el("cueListSearch").focus();
  });
  applyCueListFilters();
  content.querySelectorAll(".cue-finding-link").forEach(button => button.addEventListener("click", () => {
    if (!isCurrent() || !button.isConnected) return;
    const row = [...content.querySelectorAll("tr[data-cue-id]")].find(item => item.dataset.cueId === button.dataset.id);
    if (!row) return;
    if (row.hidden) el("clearCueListFilters").click();
    const inspector = row.querySelector(".cue-inspector");
    if (inspector) inspector.open = true;
    row.scrollIntoView({block: "center"});
    (inspector?.querySelector("summary") || row.querySelector("button"))?.focus({preventScroll: true});
  }));
  content.querySelectorAll(".cue-test").forEach((button) => button.addEventListener("click", () => testCueFromWorkspace(button.dataset.id)));
  content.querySelectorAll(".cue-edit").forEach((button) => button.addEventListener("click", () => openCueEditor(cueByID(button.dataset.id))));
  content.querySelectorAll(".cue-toggle").forEach((button) => button.addEventListener("click", () => toggleCue(button.dataset.id)));
  content.querySelectorAll(".cue-duplicate").forEach((button) => button.addEventListener("click", () => duplicateCue(button.dataset.id)));
  content.querySelectorAll(".cue-delete").forEach((button) => button.addEventListener("click", () => deleteCue(button.dataset.id)));
  content.querySelectorAll(".cue-up").forEach((button) => button.addEventListener("click", () => moveCue(button.dataset.id, -1)));
  content.querySelectorAll(".cue-down").forEach((button) => button.addEventListener("click", () => moveCue(button.dataset.id, 1)));
}

async function testCueFromWorkspace(cueID) {
  const origin = captureOperatorView("cues");
  if (!origin() || state.pendingCueCheck?.()) return;
  const viewCurrent = () => origin() && state.pendingCueCheck === viewCurrent;
  state.pendingCueCheck = viewCurrent;
  try {
    let runtime = await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/runtime`);
    if (!viewCurrent()) return;
    if (runtime.mode === "SHOW" || runtime.session?.type === "SHOW") {
      setMessage(globalMessage, "Cue Check is blocked in SHOW. Use Runtime controls for live operation.", "warn");
      return;
    }
    if (runtime.managed_output_blackout) {
      setMessage(globalMessage, "Clear managed blackout before testing a Cue.", "warn");
      return;
    }
    const publishedCue = (runtime.cues || []).find((cue) => cue.cue_id === cueID);
    if (!publishedCue) {
      setMessage(globalMessage, "This Cue is not in the latest Published Runtime Snapshot. Publish before testing it.", "warn");
      return;
    }

    const snapshotID = runtime.runtime_snapshot?.runtime_snapshot_id;
    const startRehearsal = !runtime.session;
    let rehearsalSessionID = runtime.session?.session_id;
    let startWarning = "";
    const promptText = startRehearsal
      ? `Start REHEARSAL and test published Cue “${publishedCue.display_label || ""} · ${publishedCue.name}” now?`
      : `Test published Cue “${publishedCue.display_label || ""} · ${publishedCue.name}” now in the active REHEARSAL?`;
    if (!confirm(promptText)) return;

    if (startRehearsal) {
      const started = await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/runtime/start`, {
        method: "POST",
        json: {
          mode: "REHEARSAL",
          name: `Cue Check · ${publishedCue.name} · ${new Date().toLocaleString()}`,
          request_id: requestID(),
        },
      });
      if (!viewCurrent()) return;
      rehearsalSessionID = started.session?.session_id;
      startWarning = String(started.result?.payload?.device_scope_warning || "").trim();
      runtime = await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/runtime`);
      if (!viewCurrent()) return;
    }
    if (startRehearsal && (runtime.managed_output_blackout || runtime.mode === "SHOW" ||
        (snapshotID && runtime.runtime_snapshot?.runtime_snapshot_id !== snapshotID) ||
        !(runtime.cues || []).some(cue => cue.cue_id === cueID))) {
      setMessage(globalMessage, "Runtime changed while starting Rehearsal. Check the published Cue before testing again.", "warn");
      return;
    }
    if (!rehearsalSessionID || runtime.session?.session_id !== rehearsalSessionID || runtime.session.type !== "REHEARSAL") {
      setMessage(globalMessage, "Cue Check requires an active REHEARSAL Session.", "warn");
      return;
    }

    await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/runtime/jump`, {
      method: "POST",
      json: {
        request_id: requestID(),
        cue_id: cueID,
        rehearsal_session_id: rehearsalSessionID,
        expected_current_cue_id: runtime.current_cue?.cue_id || null,
        operator_note: "Cue Workspace individual Cue check",
        confirm: true,
      },
    });
    if (!viewCurrent()) return;
    await renderCues(
      `Testing published Cue: ${publishedCue.display_label || ""} · ${publishedCue.name}${startWarning ? ` · DEGRADED: ${startWarning}` : ""}`,
      startWarning ? "warn" : "",
    );
  } catch (error) {
    if (!viewCurrent()) return;
    setMessage(globalMessage, errorMessage(error), error.status === 409 ? "warn" : "error");
  } finally {
    if (state.pendingCueCheck === viewCurrent) state.pendingCueCheck = null;
  }
}

async function stopCueFromWorkspace() {
  const viewCurrent = captureOperatorView("cues");
  if (!viewCurrent()) return;
  if (!confirm("STOP ALL CUES interrupts every active Cue in this Session, including pending delays and interruptible Actions. It does not guarantee blackout. Continue?")) return;
  state.pendingCueCheck = null;
  try {
    const runtime = await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/runtime`);
    if (!viewCurrent()) return;
    if (!runtime.session) {
      setMessage(globalMessage, "No active Session or Cue to stop.", "warn");
      return;
    }
    await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/runtime/stop`, {
      method: "POST",
      json: { request_id: requestID() },
    });
    if (!viewCurrent()) return;
    await renderCues("STOP ALL CUES requested.");
  } catch (error) {
    if (!viewCurrent()) return;
    setMessage(globalMessage, errorMessage(error), error.status === 409 ? "warn" : "error");
  }
}

async function setCueWorkspaceBlackout(enabled) {
  const viewCurrent = captureOperatorView("cues");
  if (!viewCurrent()) return;
  if (enabled) state.pendingCueCheck = null;
  try {
    const runtime = await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/runtime`);
    if (!viewCurrent()) return;
    const activeSession = !!runtime.session;
    const warning = enabled
      ? `${activeSession ? "Emergency" : "EDIT"} BLACKOUT managed Lighting, StageLaser, Tablet and Native Visual outputs? Audio and external VDMX/OSC remain unchanged.`
      : "Clear managed Tablet / Native Visual blackout? Lighting remains dark and StageLaser remains DISARMED/OFF until explicit recovery actions.";
    if (!confirm(warning)) return;

    const endpoint = activeSession ? "emergency-blackout" : "project-blackout";
    const payload = await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/runtime/${endpoint}`, {
      method: "POST",
      json: {
        request_id: requestID(),
        enabled,
        confirm: enabled ? "BLACKOUT" : "CLEAR",
      },
    });
    if (!viewCurrent()) return;
    const summary = emergencyDomainSummary(payload.result?.payload);
    await renderCues(`${enabled ? "Managed blackout applied." : "Managed blackout clear requested."}${summary ? " " + summary : ""}`);
  } catch (error) {
    if (!viewCurrent()) return;
    setMessage(globalMessage, errorMessage(error), "error");
  }
}

function renderNoDraftState(canModify) {
  return `<section class="card">
    <div class="section-title-row">
      <div><h3>No unpublished Draft</h3><p class="muted">${canModify ? "Create a Draft to make Cue changes. The published Runtime Snapshot stays unchanged." : "This Project currently has no unpublished Cue changes."}</p></div>
      ${pill("PUBLISHED", "neutral")}
    </div>
  </section>`;
}

function renderValidation(report, owners = new Map()) {
  if (!report) return `<section class="card"><strong>Validation unavailable</strong></section>`;
  const kind = report.valid ? "good" : "bad";
  return `<section class="card">
    <div class="section-title-row"><div><h3>Draft validation</h3><p class="muted">Publish blockers are evaluated by the Hub.</p></div>${pill(report.valid ? "PASS" : "BLOCK", kind)}</div>
    ${report.findings?.length ? `<ul class="validation-list">${report.findings.map((finding) => {
      const cue = owners.get(finding);
      return `<li class="validation-item"><strong>${esc(finding.code || finding.severity || "Finding")}</strong>${esc(finding.message || "Validation finding")}
        ${cue ? `<button type="button" class="button ghost cue-finding-link" data-id="${esc(cue.cue_id)}"><span>Inspect Cue</span> · ${esc(cue.display_label || cue.name || cue.cue_id)}</button>` : ""}
      </li>`;
    }).join("")}</ul>` : `<p class="muted">No blocking findings.</p>`}
  </section>`;
}

function cuePolicyObject(cue) {
  const value = cue?.execution_policy;
  return value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
}

function cueColor(cue) {
  const value = cuePolicyObject(cue).operator_cue_color;
  return ["blue", "green", "amber", "purple"].includes(value) ? value : "";
}

function cueLinkedIDs(cue) {
  const policy = cuePolicyObject(cue);
  return Array.isArray(policy.linked_cue_ids)
    ? [...new Set(policy.linked_cue_ids.map((id) => String(id || "").trim()).filter(Boolean))]
    : [];
}

function cueParentMapFor(cues) {
  const parents = new Map();
  (cues || []).forEach((cue) => {
    cueLinkedIDs(cue).forEach((childID) => {
      if (!parents.has(childID)) parents.set(childID, cue.cue_id);
    });
  });
  return parents;
}

function cueParentMap() {
  return cueParentMapFor(state.cues || []);
}

function cueInList(cues, cueID) {
  return (cues || []).find((cue) => cue.cue_id === cueID) || null;
}

function cueDisplayName(cue) {
  if (!cue) return "Unknown Cue";
  return `${cue.display_label || "—"} · ${cue.name || "Unnamed Cue"}`;
}

function cueRelationshipClass(cue, parents) {
  const isParent = cueLinkedIDs(cue).length > 0;
  const isChild = parents.has(cue.cue_id);
  if (isParent && isChild) return "cue-row-linked cue-row-parent cue-row-child";
  if (isParent) return "cue-row-linked cue-row-parent";
  if (isChild) return "cue-row-linked cue-row-child";
  return "";
}

function cueRelationshipLabel(cue, cues, parents) {
  if (!cue) return "";
  const childCount = cueLinkedIDs(cue).length;
  const parentID = parents.get(cue.cue_id);
  if (childCount && parentID) return `GROUP +${childCount} · LINKED CHILD`;
  if (childCount) return `GROUP +${childCount}`;
  if (parentID) return "LINKED CHILD";
  return "";
}

function renderCueRelationship(cue, cues, parents, compact = false) {
  if (!cue) return "";
  const children = cueLinkedIDs(cue)
    .map((cueID) => cueInList(cues, cueID))
    .filter(Boolean);
  const parentID = parents.get(cue.cue_id);
  const parent = parentID ? cueInList(cues, parentID) : null;
  const parts = [];

  if (children.length) {
    parts.push(`
      <div class="cue-link-status cue-link-parent">
        <span class="cue-link-badge cue-link-badge-parent">GROUP · ${esc(children.length)} LINKED</span>
        ${compact ? "" : `<div class="cue-link-chips">${children.map((child) => `<span class="cue-link-chip">↳ ${esc(cueDisplayName(child))}</span>`).join("")}</div>`}
      </div>`);
  }

  if (parent) {
    parts.push(`
      <div class="cue-link-status cue-link-child">
        <span class="cue-link-badge cue-link-badge-child">LINKED CHILD</span>
        <span class="cue-link-parent-name">↳ Runs with ${esc(cueDisplayName(parent))}</span>
      </div>`);
  }

  return parts.join("");
}

function updateLinkedCuesEditorState() {
  const checkboxes = [...document.querySelectorAll("#linkedCuesEditor .linked-cue-checkbox")];
  const selectedCount = checkboxes.filter((input) => input.checked).length;
  const count = el("linkedCuesCount");
  if (count) {
    count.textContent = selectedCount ? `${selectedCount} LINKED` : "NO LINKS";
    count.className = `pill ${selectedCount ? "good" : "neutral"}`;
  }
  checkboxes.forEach((input) => {
    input.closest(".linked-cue-option")?.classList.toggle("selected", input.checked);
  });
}

function renderLinkedCuesEditor(cue) {
  const host = el("linkedCuesEditor");
  if (!host) return;
  const currentID = cue?.cue_id || "";
  const selected = new Set(cueLinkedIDs(cue));
  const parents = cueParentMap();
  const ancestors = new Set();
  let cursor = currentID;
  while (cursor && parents.has(cursor)) {
    cursor = parents.get(cursor);
    if (!cursor || ancestors.has(cursor)) break;
    ancestors.add(cursor);
  }
  const candidates = (state.cues || []).filter((item) => item.cue_id !== currentID);
  if (!candidates.length) {
    host.innerHTML = '<p class="muted">Create another Cue first, then you can link it here.</p>';
    updateLinkedCuesEditorState();
    return;
  }
  host.innerHTML = candidates.map((item) => {
    const existingParent = parents.get(item.cue_id);
    const ownedElsewhere = existingParent && existingParent !== currentID;
    const wouldCycle = ancestors.has(item.cue_id);
    const disabled = ownedElsewhere || wouldCycle || !item.enabled;
    const parentCue = existingParent ? cueByID(existingParent) : null;
    const note = ownedElsewhere
      ? ` · inside ${parentCue?.display_label || parentCue?.name || "another Cue"}`
      : wouldCycle
        ? " · ancestor (would create a cycle)"
        : !item.enabled
          ? " · disabled"
          : "";
    return `<label class="linked-cue-option ${selected.has(item.cue_id) ? "selected" : ""} ${disabled ? "unavailable" : ""}">
      <input class="linked-cue-checkbox" type="checkbox" value="${esc(item.cue_id)}" ${selected.has(item.cue_id) ? "checked" : ""} ${disabled && !selected.has(item.cue_id) ? "disabled" : ""}>
      <span class="linked-cue-main">
        <strong>${esc(item.display_label || "—")} · ${esc(item.name)}</strong>
        ${note ? `<small class="muted">${esc(note)}</small>` : `<small class="muted">Available to run together</small>`}
      </span>
      <span class="linked-cue-checkmark">LINKED</span>
    </label>`;
  }).join("");
  host.querySelectorAll(".linked-cue-checkbox").forEach((input) => {
    input.addEventListener("change", updateLinkedCuesEditorState);
  });
  updateLinkedCuesEditorState();
}

function linkedCuePolicyFromEditor(basePolicy) {
  const policy = basePolicy && typeof basePolicy === "object" && !Array.isArray(basePolicy) ? { ...basePolicy } : {};
  const linked = [...document.querySelectorAll("#linkedCuesEditor .linked-cue-checkbox:checked")]
    .map((input) => String(input.value || "").trim())
    .filter(Boolean);
  if (linked.length) {
    policy.linked_cue_ids = [...new Set(linked)];
    policy.linked_cue_mode = "TOGETHER";
  } else {
    delete policy.linked_cue_ids;
    delete policy.linked_cue_mode;
  }
  return policy;
}

function cueByID(id) {
  return state.cues.find((cue) => cue.cue_id === id);
}

function openCueEditor(cue) {
  el("cueDialogTitle").textContent = cue ? "Edit Cue" : "Create Cue";
  el("cueId").value = cue?.cue_id || "";
  el("cueLabel").value = cue?.display_label || String((state.cues.length || 0) + 1);
  el("cueName").value = cue?.name || "";
  const color = el("cueColor");
  color.value = cueColor(cue);
  color.dataset.original = color.value;
  el("cueCriticality").value = cue?.criticality === "CRITICAL" ? "CRITICAL" : "NORMAL";
  el("cueEnabled").checked = cue?.enabled ?? true;
  el("cueExecutionPolicy").value = jsonText(cue?.execution_policy || {});
  el("cueStartDelaySeconds").value = String(Number(cuePolicyObject(cue).start_delay_ms || 0) / 1000);
  renderLinkedCuesEditor(cue);
  el("cueNotes").value = cue?.notes_summary || "";
  actionsEditor.innerHTML = "";
  (cue?.actions || []).forEach(addActionEditor);
  cueDialog.viewCurrent = captureOperatorView();
  cueDialog.showModal();
}

function addActionEditor(action = null) {
  const fragment = el("actionTemplate").content.cloneNode(true);
  const card = fragment.querySelector(".action-editor");
  card.querySelector(".action-id").value = action?.action_id || "";
  card.querySelector(".action-target").value = action?.target_ref || "";
  card.querySelector(".action-capability").value = action?.capability_key || "osc.send";
  card.querySelector(".action-mode").value = action?.execution_mode || "SEQUENTIAL";
  card.querySelector(".action-priority").value = action?.priority_class || "P1";
  card.querySelector(".action-enabled").checked = action?.enabled ?? true;
  card.querySelector(".action-parameters").value = jsonText(action?.parameters || {});
  card.querySelector(".action-timeout").value = jsonText(action?.timeout_policy || {});
  card.querySelector(".action-error").value = jsonText(action?.error_policy || {});
  card.querySelector(".remove-action").addEventListener("click", () => card.remove());
  actionsEditor.appendChild(fragment);
  renumberActionEditors();
}

function renumberActionEditors() {
  [...actionsEditor.querySelectorAll(".action-editor")].forEach((card, index) => {
    card.querySelector(".action-title").textContent = `Action ${index + 1}`;
  });
}

el("addActionButton").addEventListener("click", () => addActionEditor());
el("closeCueDialog").addEventListener("click", () => cueDialog.close());
el("cancelCueButton").addEventListener("click", () => cueDialog.close());

cueForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const view = cueDialog.viewCurrent;
  const current = () => cueDialog.open && cueDialog.viewCurrent === view && view?.();
  if (!current() || cueDialog.savingView === view) return;
  cueDialog.savingView = view;
  const cueID = el("cueId").value;
  try {
    const actions = [...actionsEditor.querySelectorAll(".action-editor")].map((card, index) => ({
      action_id: card.querySelector(".action-id").value || undefined,
      order_index: index,
      execution_mode: card.querySelector(".action-mode").value,
      target_ref: card.querySelector(".action-target").value.trim(),
      capability_key: card.querySelector(".action-capability").value.trim(),
      parameters: parseJSONField(card.querySelector(".action-parameters").value, `Action ${index + 1} parameters`),
      timeout_policy: parseJSONField(card.querySelector(".action-timeout").value, `Action ${index + 1} timeout policy`),
      error_policy: parseJSONField(card.querySelector(".action-error").value, `Action ${index + 1} error policy`),
      priority_class: card.querySelector(".action-priority").value,
      enabled: card.querySelector(".action-enabled").checked,
    }));
    const existing = cueID ? cueByID(cueID) : null;
    const body = {
      display_label: el("cueLabel").value.trim(),
      name: el("cueName").value.trim(),
      order_index: existing?.order_index || nextCueOrder(),
      cue_type: existing?.cue_type || "STANDARD",
      criticality: el("cueCriticality").value,
      enabled: el("cueEnabled").checked,
      execution_policy: (() => {
        const policy = linkedCuePolicyFromEditor(parseJSONField(el("cueExecutionPolicy").value, "Cue execution policy"));
        const rawDelay = String(el("cueStartDelaySeconds").value || "0").trim();
        const delaySeconds = Number(rawDelay);
        const delayMS = Math.round(delaySeconds * 1000);
        if (!/^[0-9]+(?:\.[0-9]{1,3})?$/.test(rawDelay) ||
            !Number.isSafeInteger(delayMS) || delayMS > 600000) {
          throw new Error("Cue Start Delay must be between 0 and 600 seconds (up to 3 decimal places).");
        }
        if (delayMS) policy.start_delay_ms = delayMS;
        else delete policy.start_delay_ms;
        const color = el("cueColor");
        if (color.value !== color.dataset.original) {
          if (color.value) policy.operator_cue_color = color.value;
          else delete policy.operator_cue_color;
        }
        return policy;
      })(),
      notes_summary: el("cueNotes").value.trim(),
      actions,
    };
    const path = cueID
      ? `/api/v1/projects/${encodeURIComponent(state.project.project_id)}/cues/${encodeURIComponent(cueID)}`
      : `/api/v1/projects/${encodeURIComponent(state.project.project_id)}/cues`;
    await api(path, { method: cueID ? "PUT" : "POST", json: body });
    if (!current()) return;
    cueDialog.dispatchEvent(new Event("stagecore:cue-saved"));
    cueDialog.close();
    if (state.page !== "cues") {
      await navigate("cues");
      return;
    }
    await renderCues(cueID ? "Cue updated in Draft. Publish a new Runtime Snapshot and start a new Rehearsal to apply the delay." : "Cue created in Draft. Publish a Runtime Snapshot and start a new Rehearsal to test it.");
  } catch (error) {
    if (cueDialog.viewCurrent === view && view()) setMessage(globalMessage, errorMessage(error), "error");
  } finally {
    if (cueDialog.savingView === view) cueDialog.savingView = null;
  }
});

function nextCueOrder() {
  return state.cues.reduce((max, cue) => Math.max(max, Number(cue.order_index) || 0), 0) + 1;
}

async function toggleCue(id) {
  const viewCurrent = captureOperatorView("cues");
  if (!viewCurrent()) return;
  const cue = cueByID(id);
  if (!cue) return;
  if (cue.enabled) {
    const parentID = cueParentMap().get(cue.cue_id);
    const children = cueLinkedIDs(cue);
    if (parentID || children.length) {
      const relation = parentID ? `it is a child of ${cueByID(parentID)?.name || parentID}` : `it contains ${children.length} child Cue(s)`;
      setMessage(globalMessage, `Unlink this Cue Group relationship before disabling “${cue.name}”; ${relation}.`, "warn");
      return;
    }
  }
  try {
    await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/cues/${encodeURIComponent(id)}`, {
      method: "PUT",
      json: cueWriteBody(cue, { enabled: !cue.enabled }),
    });
    if (!viewCurrent()) return;
    await renderCues(cue.enabled ? "Cue disabled." : "Cue enabled.");
  } catch (error) {
    if (!viewCurrent()) return;
    setMessage(globalMessage, errorMessage(error), "error");
  }
}

function cueWriteBody(cue, overrides = {}) {
  return {
    display_label: cue.display_label,
    name: cue.name,
    order_index: cue.order_index,
    cue_type: cue.cue_type || "STANDARD",
    criticality: cue.criticality || "NORMAL",
    enabled: cue.enabled,
    execution_policy: cue.execution_policy || {},
    notes_summary: cue.notes_summary || "",
    actions: (cue.actions || []).map((action, index) => ({
      action_id: action.action_id,
      order_index: action.order_index ?? index,
      execution_mode: action.execution_mode,
      target_ref: action.target_ref,
      capability_key: action.capability_key,
      parameters: action.parameters || {},
      timeout_policy: action.timeout_policy || {},
      error_policy: action.error_policy || {},
      priority_class: action.priority_class || "P1",
      enabled: action.enabled,
    })),
    ...overrides,
  };
}

async function duplicateCue(id) {
  const viewCurrent = captureOperatorView("cues");
  if (!viewCurrent()) return;
  const cue = cueByID(id);
  if (!cue) return;
  try {
    await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/cues/${encodeURIComponent(id)}/duplicate`, {
      method: "POST",
      json: { display_label: `${cue.display_label} copy`, name: `${cue.name} Copy`, order_index: nextCueOrder() },
    });
    if (!viewCurrent()) return;
    await renderCues("Cue duplicated.");
  } catch (error) {
    if (!viewCurrent()) return;
    setMessage(globalMessage, errorMessage(error), "error");
  }
}

async function deleteCue(id) {
  const viewCurrent = captureOperatorView("cues");
  if (!viewCurrent()) return;
  const cue = cueByID(id);
  if (!cue) return;
  const parent = cueByID(cueParentMap().get(id));
  if (parent) {
    setMessage(globalMessage, `Remove this Cue from “${parent.name}” in Run together with before deleting it.`, "warn");
    return;
  }
  if (!confirm(`Delete Draft Cue “${cue.name}”?`)) return;
  try {
    await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/cues/${encodeURIComponent(id)}?confirm=true`, { method: "DELETE" });
    if (!viewCurrent()) return;
    await renderCues("Cue deleted from Draft.");
  } catch (error) {
    if (!viewCurrent()) return;
    if (error.payload?.error_code === "CUE_LINKED_CHILD") {
      await renderCues("This Cue is now linked. Remove it from the parent Cue before deleting it.", "warn");
    } else {
      setMessage(globalMessage, errorMessage(error), "error");
    }
  }
}

async function moveCue(id, delta) {
  const viewCurrent = captureOperatorView("cues");
  if (!viewCurrent()) return;
  const currentIndex = state.cues.findIndex((cue) => cue.cue_id === id);
  const targetIndex = currentIndex + delta;
  if (currentIndex < 0 || targetIndex < 0 || targetIndex >= state.cues.length) return;
  const ordered = [...state.cues];
  [ordered[currentIndex], ordered[targetIndex]] = [ordered[targetIndex], ordered[currentIndex]];
  try {
    await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/cues/reorder`, {
      method: "POST",
      json: { cue_ids: ordered.map((cue) => cue.cue_id), expected_cue_ids: state.cues.map(cue => cue.cue_id) },
    });
    if (!viewCurrent()) return;
    await renderCues("Cue order updated.");
  } catch (error) {
    if (!viewCurrent()) return;
    if (error.payload?.error_code === "CUE_ORDER_CHANGED") {
      await renderCues("Cue order changed. Review the refreshed list before moving again.", "warn");
      return;
    }
    setMessage(globalMessage, errorMessage(error), "error");
  }
}

async function createCueDraft() {
  const viewCurrent = captureOperatorView("cues");
  if (!viewCurrent()) return;
  try {
    await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/configuration/draft`, { method: "POST" });
    if (!viewCurrent()) return;
    await renderCues("New Draft created. Published Runtime remains unchanged.");
  } catch (error) {
    if (!viewCurrent()) return;
    setMessage(globalMessage, errorMessage(error), "error");
  }
}

async function validateDraft() {
  const viewCurrent = captureOperatorView("cues");
  if (!viewCurrent()) return;
  const generation = state.cueRenderGeneration;
  try {
    const validation = await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/validation`);
    if (!viewCurrent() || generation !== state.cueRenderGeneration) return;
    await renderCues(validation.valid ? "Draft validation passed." : "Draft contains blocking validation findings.",
      validation.valid ? "success" : "warn");
  } catch (error) {
    if (!viewCurrent()) return;
    if (error.status === 403 && generation === state.cueRenderGeneration) {
      state.cues = [];
      state.currentRevision = state.validation = null;
      content.replaceChildren();
    }
    setMessage(globalMessage, errorMessage(error), "error");
  }
}

async function syncPublishedSnapshotDevices(runtimeSnapshotID) {
  const snapshotID = String(runtimeSnapshotID || "").trim();
  if (!snapshotID) throw new Error("No Published Runtime Snapshot is available for device sync.");
  return api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/stage-devices/sync-runtime-snapshot`, {
    method: "POST",
    json: { runtime_snapshot_id: snapshotID },
  });
}

function deviceSyncMessage(sync) {
  const results = Array.isArray(sync?.results) ? sync.results : [];
  const synced = results.filter((item) => item.status === "SYNCED" || item.status === "ALREADY_SYNCED").length;
  const failed = results.filter((item) => item.status === "FAILED");
  if (!results.length) return "No managed v2 Stage Devices required snapshot synchronization.";
  if (!failed.length && sync?.complete) return `Device sync complete: ${synced}/${results.length} ready on the Published Runtime Snapshot.`;
  const names = failed.slice(0, 3).map((item) => item.display_name || item.device_id).join(", ");
  const extra = failed.length > 3 ? ` +${failed.length - 3} more` : "";
  return `Device sync partial: ${synced}/${results.length} ready. Failed: ${names}${extra}.`;
}

async function syncDevicesFromWorkspace() {
  const origin = captureOperatorView("cues");
  if (!origin() || state.pendingSnapshot?.()) return;
  const viewCurrent = () => origin() && state.pendingSnapshot === viewCurrent;
  state.pendingSnapshot = viewCurrent;
  try {
    const runtime = await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/runtime`);
    if (!viewCurrent()) return;
    const snapshotID = runtime.runtime_snapshot?.runtime_snapshot_id;
    if (!snapshotID) {
      setMessage(globalMessage, "Publish a Runtime Snapshot before syncing Stage Devices.", "warn");
      return;
    }
    if (runtime.session) {
      setMessage(globalMessage, "End the active Session before syncing Stage Devices to the Published Runtime Snapshot.", "warn");
      return;
    }
    if (!confirm("Synchronize all managed v2 Tablets and Lighting to the current Published Runtime Snapshot? Devices may briefly enter safe-media / blackout while authority changes.")) return;
    const sync = await syncPublishedSnapshotDevices(snapshotID);
    if (!viewCurrent()) return;
    await renderCues(deviceSyncMessage(sync), sync.complete ? "success" : "warn");
  } catch (error) {
    if (!viewCurrent()) return;
    setMessage(globalMessage, errorMessage(error), "error");
  } finally {
    if (state.pendingSnapshot === viewCurrent) state.pendingSnapshot = null;
  }
}

async function publishDraft() {
  const origin = captureOperatorView("cues");
  if (!origin() || state.pendingSnapshot?.()) return;
  if (!confirm("Publish this validated Draft and automatically synchronize all managed v2 Tablets and Lighting to the new immutable Runtime Snapshot? Devices may briefly enter safe-media / blackout while authority changes.")) return;
  const viewCurrent = () => origin() && state.pendingSnapshot === viewCurrent;
  state.pendingSnapshot = viewCurrent;
  try {
    const payload = await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/publish`, { method: "POST" });
    if (!viewCurrent()) return;
    const snapshot = payload.runtime_snapshot;
    try {
      const sync = await syncPublishedSnapshotDevices(snapshot.runtime_snapshot_id);
      if (!viewCurrent()) return;
      await renderCues(
        `Published Runtime Snapshot v${snapshot.snapshot_version}. ${deviceSyncMessage(sync)}`,
        sync.complete ? "success" : "warn",
      );
    } catch (syncError) {
      if (!viewCurrent()) return;
      await renderCues(
        `Published Runtime Snapshot v${snapshot.snapshot_version}, but automatic device sync did not complete: ${errorMessage(syncError)}`,
        "warn",
      );
    }
  } catch (error) {
    if (!viewCurrent()) return;
    if (error.payload?.validation?.findings) {
      state.validation = error.payload.validation;
    }
    setMessage(globalMessage, errorMessage(error), "error");
    try { await renderCues(); } catch (_) {}
  } finally {
    if (state.pendingSnapshot === viewCurrent) state.pendingSnapshot = null;
  }
}

function groupRuntimeReadinessIssues(checks) {
  const groups = new Map();
  (checks || []).filter((check) => check.status !== "PASS").forEach((check, index) => {
    const entityID = String(check.entity_id || "").trim();
    const key = entityID || `${check.category || "runtime"}:${check.key || index}`;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        entityID,
        status: check.status || "WARN",
        issues: [],
        categories: new Set(),
      });
    }
    const group = groups.get(key);
    group.issues.push(check);
    group.categories.add(check.category || "runtime");
    if (check.status === "BLOCK") group.status = "BLOCK";
  });
  return [...groups.values()];
}

function runtimeReadinessGroupTitle(group) {
  const preferred = group.issues.find((check) => check.category !== "network") || group.issues[0] || {};
  const summary = String(preferred.summary || preferred.key || "Runtime readiness issue").trim();
  const colon = summary.indexOf(":");
  if (group.entityID && colon >= 0 && colon < summary.length - 1) {
    const suffix = summary.slice(colon + 1).trim();
    if (suffix && suffix !== group.entityID) return suffix;
  }
  return summary;
}

function runtimeActiveExecutionMarkup(runtime, cues) {
  const executions = runtime.active_executions || [];
  if (!executions.length) return "";
  const count = Number(runtime.active_execution_count) || executions.length;
  return `
    <section class="card runtime-active-executions" aria-live="polite">
      <div class="section-title-row">
        <h2>Active Cue executions</h2>
        ${pill(`${count} RUNNING`, "warn")}
      </div>
      <div class="runtime-active-execution-list">
        ${executions.map((execution) => {
          const cue = cueInList(cues, execution.cue_id);
          return `<div class="runtime-active-execution">
            <div><strong>${esc(cue ? cueDisplayName(cue) : execution.cue_id)}</strong><span class="mono">${esc(execution.cue_execution_id)}</span></div>
            <time class="muted" datetime="${esc(execution.started_at)}">${esc(fmtDate(execution.started_at))}</time>
          </div>`;
        }).join("")}
      </div>
    </section>`;
}

function runtimeRenderIsCurrent(generation, user, projectID) {
  return state.runtimeRenderGeneration === generation &&
    state.page === "runtime" && state.user === user &&
    encodeURIComponent(state.project?.project_id || "") === projectID;
}

function runtimePreflightIsFresh(projectID, user, snapshotID, now = Date.now()) {
  const age = now - state.runtimePreflightCheckedAt;
  return state.runtimePreflightProjectID === projectID && state.runtimePreflightUser === user &&
    state.runtimePreflightCSRF === state.csrf && state.runtimePreflight?.project_id === projectID &&
    (state.runtimePreflight.runtime_snapshot_id || "") === (snapshotID || "") &&
    ["PASS", "WARN", "BLOCK"].includes(state.runtimePreflight.status) &&
    state.runtimePreflightCheckedAt > 0 &&
    age >= 0 && age <= state.runtimePreflightFreshnessMs;
}

function refreshRuntimePreflight(projectID, user, snapshotID = "") {
  const {csrf, navigation} = state;
  const requestKey = JSON.stringify([csrf, projectID, snapshotID]);
  const sameScope = state.runtimePreflightRequestKey === requestKey &&
    state.runtimePreflightRequestNavigation === navigation && state.runtimePreflightRequestUser === user;
  if (sameScope && (state.runtimePreflightRefreshing || Date.now() < state.runtimePreflightRetryAfter)) return;
  const requestGeneration = ++state.runtimePreflightRequestGeneration;
  state.runtimePreflightRequestKey = requestKey;
  state.runtimePreflightRequestNavigation = navigation;
  state.runtimePreflightRequestUser = user;
  state.runtimePreflightRefreshing = true;
  const finish = failed => {
    if (state.runtimePreflightRequestGeneration !== requestGeneration) return;
    state.runtimePreflightRefreshing = false;
    if (state.user !== user || state.csrf !== csrf || state.navigation !== navigation ||
        state.project?.project_id !== projectID || state.page !== "runtime") return;
    state.runtimePreflightRetryAfter = failed ? Date.now() + state.runtimePreflightFreshnessMs : 0;
    if (failed) state.runtimePreflightCheckedAt = 0;
    renderRuntime(false, { refreshPreflight: false }).catch(() => {});
  };
  loadProjectPreflight(projectID).then(() => finish(false), () => finish(true));
}

function retireRuntimeReadiness(message) {
  const button = el("startShowButton");
  if (button) button.disabled = true;
  const verdict = el("runtimePreflightVerdict");
  if (verdict) verdict.textContent = "Preflight: NOT CURRENT";
  const details = el("runtimePreflightDetails");
  if (details) details.textContent = message;
  const issues = content.querySelector(".runtime-readiness-issues");
  if (issues) issues.hidden = true;
}

async function renderRuntime(startPolling = false, options = {}) {
  const user = state.user;
  const {csrf, navigation} = state;
  const rawProjectID = state.project?.project_id || "";
  const projectID = encodeURIComponent(rawProjectID);
  const renderGeneration = ++state.runtimeRenderGeneration;
  const refreshPreflight = options.refreshPreflight !== false;
  let runtime;
  try { runtime = await api(`/api/v1/projects/${projectID}/runtime`); }
  catch (error) {
    if (state.csrf !== csrf || state.navigation !== navigation ||
        !runtimeRenderIsCurrent(renderGeneration, user, projectID)) return;
    state.runtimePreflightCheckedAt = 0;
    retireRuntimeReadiness("Runtime unavailable. Reconnect and refresh before SHOW.");
    throw error;
  }
  if (state.csrf !== csrf || state.navigation !== navigation) return;
  if (!runtimeRenderIsCurrent(renderGeneration, user, projectID)) return;
  const snapshotID = runtime.runtime_snapshot?.runtime_snapshot_id || "";
  const preflightFresh = runtimePreflightIsFresh(rawProjectID, user, snapshotID);
  const preflight = preflightFresh ? state.runtimePreflight : null;
  if (refreshPreflight && !preflightFresh) refreshRuntimePreflight(rawProjectID, user, snapshotID);
  const active = runtime.session;
  setShowSessionPresentation(active?.type === "SHOW" || runtime.mode === "SHOW");
  const ended = state.runtimeEndedRehearsal;
  const endedRehearsal = ended?.user === user && ended.projectID === projectID ? ended : null;
  const mayReviewTiming = ["OWNER", "TECHNICIAN"].includes(user?.role) &&
    (active?.type === "REHEARSAL" || (!active && !!endedRehearsal));
  const remembered = state.runtimeCueReceipt;
  const receipt = remembered?.user === user && remembered.projectID === projectID &&
    remembered.sessionID === active?.session_id ? remembered : null;
  const traceID = receipt ? receipt.result?.payload?.cue_execution_id : runtime.latest_execution?.cue_execution_id;
  const failedAction = receipt?.result?.payload?.failed_action;
  const receiptMarkup = receipt || traceID ? `
    <section class="card">
      <div class="section-title-row"><h2>Cue delivery</h2>
        ${traceID ? '<button id="runtimeCueTrace" type="button" class="button ghost">Inspect execution</button>' : ""}
      </div>
      ${receipt ? `<p><strong>${esc(receipt.operation.toUpperCase())} · ${esc(receipt.result?.status || receipt.status)}</strong>
        <span class="mono">${esc(receipt.requestID)}</span></p>
        ${receipt.message ? `<p>${esc(receipt.message)}</p>` : ""}
        ${failedAction ? `<p>${esc(failedAction.error_code)} · ${esc(failedAction.response_summary)}</p>` : ""}` : ""}
    </section>` : "";
  const rehearsalPurpose = el("rehearsalPurpose")?.value || "PREVIEW";
  const timingLocale = document.documentElement.lang.startsWith("ar");
  const rehearsalLabel = timingLocale ? "هدف البروفة" : "Rehearsal purpose";
  const previewLabel = timingLocale ? "استعراض وتجربة" : "Preview";
  const timingLabel = timingLocale ? "بروفة لقياس التوقيت" : "Timing Capture";
  if (!active) state.runtimeForceExitAvailable = false;
  const current = runtime.current_cue;
  const next = runtime.next_cue;
  const runtimeCues = runtime.cues || [];
  const runtimeCueParents = cueParentMapFor(runtimeCues);
  const currentCue = current ? (cueInList(runtimeCues, current.cue_id) || current) : null;
  const nextCue = next ? (cueInList(runtimeCues, next.cue_id) || next) : null;
  // Notes belong to the published Runtime Snapshot, never unpublished Draft cues.
  const runtimeCueNotes = (cue) => String(cue?.notes_summary || "").trim();
  const canControl = canRuntime();
  const snapshot = runtime.runtime_snapshot;
  const emergencyBlackout = !!runtime.managed_output_blackout;
  const cueSchedulingPaused = !!runtime.cue_scheduling_paused;
  const simulationSession = active?.type === "SIMULATION";
  const emergencyBlackoutHeadline = emergencyBlackout
    ? (simulationSession ? "SIMULATED BLACKOUT ACTIVE — GO/JUMP are blocked." : "MANAGED BLACKOUT ACTIVE — GO/JUMP are blocked.")
    : "STOP ALL CUES is not a blackout.";
  const emergencyBlackoutBody = emergencyBlackout
    ? (simulationSession
      ? "The virtual Emergency Blackout latch is active for this Simulation Session. No physical output was dispatched."
      : "Managed Lighting, Tablet and Native Visual outputs have been commanded to their blackout state. Audio and external VDMX/OSC are unchanged by design.")
    : (simulationSession
      ? "STOP ALL CUES interrupts active virtual Cues and pending delays. SIMULATE EMERGENCY BLACKOUT changes only this Session's virtual latch; it cannot dispatch to physical outputs."
      : "STOP ALL CUES interrupts all active Cues and pending delays in this Session. It does not guarantee blackout. EMERGENCY BLACKOUT is a separate P0 operation for managed Lighting, Tablet and Native Visual outputs. Audio and external VDMX/OSC are never silently stopped.");
  const blockers = (preflight?.checks || []).filter((check) => check.status === "BLOCK").length;
  const warnings = (preflight?.checks || []).filter((check) => check.status === "WARN").length;
  const showBlocked = !preflightFresh || !preflight || preflight.status === "BLOCK";
  const runtimeIssues = (preflight?.checks || []).filter((check) => check.status !== "PASS");
  const runtimeIssueGroups = groupRuntimeReadinessIssues(preflight?.checks || []);
  const undisclosed = preflightFresh && preflight.status !== "PASS" &&
    !runtimeIssues.some(check => check.status === preflight.status);
  const runtimeIssueMarkup = runtimeIssueGroups.length
    ? `<section class="card runtime-readiness-issues">
        <div class="section-title-row">
          <div>
            <h3>${preflight.status === "BLOCK" ? "Runtime readiness · SHOW blocked" : "Runtime readiness · degraded operation allowed"}</h3>
            <p class="muted">WARN means degraded live operation is allowed: healthy outputs continue and unavailable Actions are recorded without stopping later Actions unless FAIL_CUE is explicit. Repeated offline / stale Snapshot / stale network observations are grouped by affected resource below.</p>
          </div>
          ${pill(
            `${runtimeIssueGroups.length} RESOURCE${runtimeIssueGroups.length === 1 ? "" : "S"} · ${runtimeIssues.length} DETAIL${runtimeIssues.length === 1 ? "" : "S"}`,
            blockers ? "bad" : "warn",
          )}
        </div>
        <div class="validation-list">
          ${runtimeIssueGroups.map((group) => `<div class="validation-item">
            <div class="section-title-row">
              <strong>${esc(runtimeReadinessGroupTitle(group))}</strong>
              ${pill(group.status, group.status === "BLOCK" ? "bad" : "warn")}
            </div>
            <p class="muted">${esc([...group.categories].join(" · "))}${group.entityID ? ` · ${esc(group.entityID)}` : ""}</p>
            <ul>
              ${group.issues.map((check) => `<li>
                <strong>${esc(check.summary || check.key || "Runtime readiness issue")}</strong>
                ${check.detail ? `<br><span class="muted">${esc(check.detail)}</span>` : ""}
              </li>`).join("")}
            </ul>
          </div>`).join("")}
        </div>
      </section>`
    : undisclosed ? "" : `<section class="card runtime-readiness-issues">
        <div class="section-title-row"><div><h3>Runtime readiness</h3><p class="muted">${preflightFresh ? "No current Preflight issues." : "A fresh live Preflight report is required before SHOW can start."}</p></div>${pill(preflightFresh ? "READY" : (state.runtimePreflightRefreshing ? "CHECKING" : "NOT CURRENT"), preflightFresh ? "good" : "warn")}</div>
      </section>`;
  content.innerHTML = `
    <div class="page-head">
      <div><p class="eyebrow">RUNTIME</p><h1>${esc(runtime.project.name)}</h1><p>${snapshot ? `Snapshot v${esc(snapshot.snapshot_version)}` : "No published Runtime Snapshot"}</p></div>
      <div class="toolbar">${pill(runtime.mode, runtime.mode === "SHOW" ? "bad" : runtime.mode === "REHEARSAL" ? "good" : "neutral")}${active?.rehearsal_purpose ? pill(active.rehearsal_purpose === "TIMING_CAPTURE" ? timingLabel : previewLabel) : ""}</div>
    </div>
    <div class="runtime-hero">
      <section class="cue-focus">
        <div>
          <p class="eyebrow">CURRENT CUE</p>
          <div class="current">${current ? `${esc(current.display_label)} · ${esc(current.name)}` : "—"}</div>
          ${currentCue ? `<div class="runtime-cue-links">${renderCueRelationship(currentCue, runtimeCues, runtimeCueParents, true)}</div>` : ""}
          ${runtimeCueNotes(currentCue) ? `<p class="runtime-cue-operator-notes" aria-label="Current Cue notes"><strong>Notes:</strong> ${esc(runtimeCueNotes(currentCue))}</p>` : ""}
        </div>
        <div class="next">
          <p class="eyebrow">NEXT CUE</p>
          <div class="runtime-next-cue-name">${next ? `${esc(next.display_label)} · ${esc(next.name)}` : "—"}</div>
          ${nextCue ? `<div class="runtime-cue-links compact">${renderCueRelationship(nextCue, runtimeCues, runtimeCueParents, true)}</div>` : ""}
          ${runtimeCueNotes(nextCue) ? `<p class="runtime-cue-operator-notes" aria-label="Next Cue notes"><strong>Notes:</strong> ${esc(runtimeCueNotes(nextCue))}</p>` : ""}
        </div>
      </section>
      <section class="runtime-controls">
        ${!active ? `
          <p class="muted">Runtime is in EDIT mode.</p>
          <div class="message ${preflight?.status === "BLOCK" ? "error" : preflight?.status === "WARN" || !preflightFresh ? "warn" : ""}">
            <strong id="runtimePreflightVerdict">Preflight: ${esc(preflight?.status || (state.runtimePreflightRefreshing ? "CHECKING" : "NOT CURRENT"))}</strong>
            <span id="runtimePreflightDetails"> · ${undisclosed ? "See full Preflight report" : showBlocked && preflightFresh ? "SHOW blocked" : preflightFresh ? `${esc(blockers)} critical issue(s) · ${esc(warnings)} warning(s) · advisory for live start` : "Waiting for the current live Hub report; SHOW stays disabled."}</span>
            <button id="runtimeOpenPreflight" class="button ghost" type="button">Open Preflight</button>
          </div>
          <label>${esc(rehearsalLabel)}
            <select id="rehearsalPurpose" ${!canControl || !snapshot ? "disabled" : ""}>
              <option value="PREVIEW" ${rehearsalPurpose === "PREVIEW" ? "selected" : ""}>${esc(previewLabel)}</option>
              <option value="TIMING_CAPTURE" ${rehearsalPurpose === "TIMING_CAPTURE" ? "selected" : ""}>${esc(timingLabel)}</option>
            </select>
          </label>
          <button id="startRehearsalButton" class="button primary big" ${!canControl || !snapshot ? "disabled" : ""} type="button">Start Rehearsal</button>
          <button id="startShowButton" class="button warn" ${!canControl || !snapshot || showBlocked ? "disabled" : ""} type="button">Enter SHOW</button>
          <button id="editBlackoutButton" class="button danger" ${!canControl || !snapshot ? "disabled" : ""} type="button">BLACKOUT MANAGED OUTPUTS</button>
          <button id="editBlackoutClearButton" class="button ghost" ${!canControl || !snapshot ? "disabled" : ""} type="button">Clear Tablet / Native Visual Blackout</button>
          <small class="muted">EDIT Blackout is sessionless. Lighting stays dark after Clear until an explicit Lighting action restores it.</small>
          <small class="muted">Operational readiness is advisory: missing Mac/Companion, Stage Devices, live sources or stale snapshots stay visible below and do not disable SHOW. Structural Snapshot/security/storage/timecode configuration BLOCK conditions still prevent SHOW entry.</small>` : `
          <button id="goButton" class="button primary big" ${!canControl || !next || emergencyBlackout || cueSchedulingPaused ? "disabled" : ""} type="button">GO</button>
          <button id="cueSchedulingToggle" class="button ${cueSchedulingPaused ? "primary" : "ghost"}" ${!canControl ? "disabled" : ""} type="button">${cueSchedulingPaused ? "Resume Cue Scheduling" : "Pause Cue Scheduling"}</button>
          <button id="stopCueButton" class="button danger big" ${!canControl ? "disabled" : ""} type="button">STOP ALL CUES</button>
          <button id="emergencyBlackoutButton" class="button ${emergencyBlackout ? "warn" : "danger"} big" ${!canControl ? "disabled" : ""} type="button">${simulationSession ? (emergencyBlackout ? "CLEAR SIMULATED BLACKOUT" : "SIMULATE EMERGENCY BLACKOUT") : (emergencyBlackout ? "CLEAR MANAGED BLACKOUT" : "EMERGENCY BLACKOUT")}</button>
          <label>Jump to Cue
            <select id="jumpCueSelect">
              <option value="">Select published Cue…</option>
              ${runtimeCues.map((cue) => {
                const relation = cueRelationshipLabel(cue, runtimeCues, runtimeCueParents);
                return `<option value="${esc(cue.cue_id)}">${relation ? `[${esc(relation)}] · ` : ""}${esc(cue.display_label)} · ${esc(cue.name)}</option>`;
              }).join("")}
            </select>
          </label>
          <button id="jumpButton" class="button warn" ${!canControl || emergencyBlackout || cueSchedulingPaused ? "disabled" : ""} type="button">Confirmed Jump</button>
          ${canControl && active.type === "REHEARSAL" ? `<label class="check-row"><input id="rehearsalStopTablets" type="checkbox" value="${esc(active.session_id)}"> Stop tablet playback when ending this rehearsal</label>` : ""}
          ${canControl && active.type === "REHEARSAL" ? `<label class="check-row"><input id="rehearsalStopExternal" type="checkbox" value="${esc(active.session_id)}"> Run external STOP actions configured in this Snapshot</label>` : ""}
          <button id="stopSessionButton" class="button ghost" ${!canControl ? "disabled" : ""} type="button">Stop ${esc(active.type)} Session</button>\n          ${state.runtimeForceExitAvailable ? `<button id="forceStopSessionButton" class="button danger" ${!canControl ? "disabled" : ""} type="button">FORCE EXIT · bypass blackout confirmation</button>` : ""}\n          <div class="message ${emergencyBlackout ? "error" : "warn"}"><strong>${emergencyBlackoutHeadline}</strong> ${emergencyBlackoutBody}</div>`}
        <div class="runtime-meta">
          <span>Session: ${esc(active?.session_id || "—")}</span>
          <span>Snapshot: ${esc(snapshot?.runtime_snapshot_id || "—")}</span>
        </div>
        ${cueSchedulingPaused ? '<div class="message warn"><strong>CUE SCHEDULING PAUSED</strong> Pause blocks new GO and JUMP commands. Accepted Cues and actions already sent to external systems continue. Use STOP to interrupt pending delays and currently interruptible Actions.</div>' : ""}
      </section>
    </div>
    <div class="stat-grid">
      <article class="stat"><span class="label">Latest Result</span><span class="value">${runtime.latest_execution ? pill(runtime.latest_execution.result, runtime.latest_execution.result === "COMPLETED" ? "good" : runtime.latest_execution.result === "RUNNING" ? "warn" : "bad") : "—"}</span><span class="sub">${esc(runtime.latest_execution?.cue_execution_id || "No Cue execution yet")}</span></article>
      <article class="stat"><span class="label">Session Started</span><span class="value">${esc(fmtDate(active?.started_at))}</span><span class="sub">${esc(active?.status || "No active Session")}</span></article>
    </div>
    ${runtimeActiveExecutionMarkup(runtime, runtimeCues)}
    ${endedRehearsal && !active ? '<button id="runtimeRehearsalSummary" class="button" type="button">Review ended rehearsal</button>' : ""}
    ${mayReviewTiming ? '<button id="runtimeRehearsalApproval" class="button ghost" type="button">Review timing approval</button>' : ""}
    ${receiptMarkup}
    ${undisclosed ? `<div class="message ${showBlocked ? "error" : "warn"}">${pill(preflight.status, showBlocked ? "bad" : "warn")} <span>Some Preflight details are unavailable. Ask an Owner to review the full report.</span></div>` : ""}
    ${runtimeIssueMarkup}`;

  el("runtimeOpenPreflight")?.addEventListener("click", () => navigate("preflight"));
  el("startRehearsalButton")?.addEventListener("click", () => startRuntime("REHEARSAL"));
  const showButton = el("startShowButton");
  if (state.runtimeExpiryTimer) clearTimeout(state.runtimeExpiryTimer);
  if (showButton && preflightFresh && typeof setTimeout === "function") {
    state.runtimeExpiryTimer = setTimeout(() => {
      if (!showButton.isConnected || state.navigation !== navigation || state.page !== "runtime") return;
      retireRuntimeReadiness("Report expired. Refresh before making a SHOW decision.");
    }, Math.max(0, state.runtimePreflightFreshnessMs - (Date.now() - state.runtimePreflightCheckedAt) + 1));
  }
  showButton?.addEventListener("click", event => {
    const button = event.currentTarget;
    if (!button.isConnected || state.navigation !== navigation || state.user !== user || state.csrf !== csrf) return;
    const reviewed = () => button.isConnected && !button.disabled && canRuntime() && !!snapshotID &&
      state.page === "runtime" && state.navigation === navigation && state.csrf === csrf &&
      state.project?.project_id === rawProjectID && state.user === user &&
      preflight && preflight === state.runtimePreflight && preflight.status !== "BLOCK" &&
      runtimePreflightIsFresh(rawProjectID, user, snapshotID);
    return startRuntime("SHOW", reviewed);
  });
  el("editBlackoutButton")?.addEventListener("click", () => setProjectBlackoutRuntime(true));
  el("editBlackoutClearButton")?.addEventListener("click", () => setProjectBlackoutRuntime(false));
  el("goButton")?.addEventListener("click", () => goRuntime(projectID, runtime));
  el("cueSchedulingToggle")?.addEventListener("click", () => setCueSchedulingPaused(projectID, runtime, !cueSchedulingPaused));
  el("stopCueButton")?.addEventListener("click", stopCueRuntime);
  el("emergencyBlackoutButton")?.addEventListener("click", () => setEmergencyBlackoutRuntime(!emergencyBlackout, simulationSession));
  el("jumpButton")?.addEventListener("click", () => jumpRuntime(projectID, runtime));
  el("stopSessionButton")?.addEventListener("click", () => stopSessionRuntime(active));
  el("forceStopSessionButton")?.addEventListener("click", forceStopSessionRuntime);
  // Opening Timing never approves a rehearsal: the existing reviewed,
  // reversible INCLUDE/EXCLUDE API remains the sole confirmation path.
  const currentReviewLink = event => event.currentTarget.isConnected && state.page === "runtime" &&
    state.navigation === navigation && state.csrf === csrf && state.user === user && state.project?.project_id === rawProjectID;
  el("runtimeRehearsalApproval")?.addEventListener("click", event => {
    if (!currentReviewLink(event)) return;
    renderTimingIntelligenceWorkspace().catch((error) => setMessage(globalMessage, errorMessage(error), "error"));
  });
  el("runtimeRehearsalSummary")?.addEventListener("click", async event => {
    if (!currentReviewLink(event)) return;
    setPage("sessions");
    try { await renderSessionDetail(endedRehearsal.sessionID); }
    catch (error) { setMessage(globalMessage, errorMessage(error), "error"); }
  });
  el("runtimeCueTrace")?.addEventListener("click", async event => {
    if (!currentReviewLink(event)) return;
    setPage("sessions");
    try { await renderSessionDetail(active.session_id, traceID); }
    catch (error) { setMessage(globalMessage, errorMessage(error), "error"); }
  });
  if (startPolling) startRuntimePolling();
}

async function startRuntime(mode, reviewed) {
  const origin = captureOperatorView("runtime");
  if (!origin() || state.pendingRuntimeStart?.()) return;
  const expired = () => {
    if (mode !== "SHOW" || reviewed?.()) return false;
    if (origin()) renderRuntime(false).catch(() => {});
    return true;
  };
  if (expired()) return;
  if (mode === "SHOW" && !confirm("Enter SHOW mode? Operational readiness warnings are advisory: healthy outputs continue, unavailable outputs stay visible as degraded, and their Actions do not stop later Actions unless FAIL_CUE is explicit. Structural Preflight BLOCK conditions still prevent SHOW entry.")) return;
  if (!origin() || expired()) return;
  const viewCurrent = () => origin() && state.pendingRuntimeStart === viewCurrent;
  state.pendingRuntimeStart = viewCurrent;
  try {
    state.runtimeForceExitAvailable = false;
    const started = await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/runtime/start`, {
      method: "POST",
      json: {
        mode, name: `${mode} ${new Date().toLocaleString()}`, request_id: requestID(),
        ...(mode === "REHEARSAL" ? { rehearsal_purpose: el("rehearsalPurpose")?.value || "PREVIEW" } : {}),
      },
    });
    if (!viewCurrent()) return;
    const payload = started.result?.payload || {};
    const degradedReasons = Array.isArray(payload.degraded_reasons)
      ? payload.degraded_reasons.map((value) => String(value || "").trim()).filter(Boolean)
      : [payload.device_scope_warning, payload.preflight_warning].map((value) => String(value || "").trim()).filter(Boolean);
    const degraded = degradedReasons.length > 0;
    setMessage(
      globalMessage,
      degraded ? `${mode} Session started in DEGRADED mode. ${degradedReasons.join(" ")}` : `${mode} Session started.`,
      degraded ? "warn" : "success",
    );
    await renderRuntime(true);
  } catch (error) {
    if (!viewCurrent()) return;
    setMessage(globalMessage, errorMessage(error), error.status === 409 ? "warn" : "error");
  } finally {
    if (state.pendingRuntimeStart === viewCurrent) state.pendingRuntimeStart = null;
  }
}

async function goRuntime(projectID, runtime) {
  await dispatchRuntimeCue(projectID, runtime, "go");
}

async function setCueSchedulingPaused(projectID, runtime, paused) {
  const viewCurrent = captureOperatorView("runtime");
  if (!viewCurrent()) return;
  const sessionID = runtime.session?.session_id;
  if (!sessionID || projectID !== encodeURIComponent(state.project?.project_id || "")) return;
  try {
    await api(`/api/v1/projects/${projectID}/runtime/${paused ? "pause-cue-scheduling" : "resume-cue-scheduling"}`, {
      method: "POST",
      json: { request_id: requestID(), expected_session_id: sessionID },
    });
    if (!viewCurrent()) return;
    await renderRuntime(true);
  } catch (error) {
    if (!viewCurrent()) return;
    setMessage(globalMessage, errorMessage(error), error.status === 409 ? "warn" : "error");
  }
}

async function dispatchRuntimeCue(projectID, runtime, operation, extra = {}) {
  const user = state.user;
  const sessionID = runtime.session?.session_id;
  const {csrf, navigation} = state;
  const matches = () => state.user === user && state.csrf === csrf && state.navigation === navigation && state.page === "runtime" && encodeURIComponent(state.project?.project_id || "") === projectID;
  if (!matches() || !sessionID) return;
  const receipt = { user, projectID, sessionID, operation, requestID: requestID(), status: "PENDING" };
  state.runtimeCueReceipt = receipt;
  try {
    const endpoint = operation === "go" ? "/runtime/go" : "/runtime/jump";
    const response = await api(`/api/v1/projects/${projectID}${endpoint}`, {
      method: "POST",
      json: {
        ...extra,
        request_id: receipt.requestID,
        expected_session_id: sessionID,
        expected_current_cue_id: runtime.current_cue?.cue_id || null,
      },
    });
    receipt.result = response?.result;
    receipt.status = "UNCONFIRMED";
  } catch (error) {
    receipt.result = error.payload?.result;
    receipt.status = error.status ? `HTTP ${error.status}` : "UNCONFIRMED";
    receipt.message = error.status ? errorMessage(error) :
      "Delivery unconfirmed. Check Session History before sending another command.";
  }
  if (!matches() || state.runtimeCueReceipt !== receipt || state.page !== "runtime") return;
  try { await renderRuntime(true, { refreshPreflight: false }); }
  catch (error) { if (matches()) setMessage(globalMessage, errorMessage(error), "error"); }
}

async function stopCueRuntime() {
  const viewCurrent = captureOperatorView("runtime");
  if (!viewCurrent()) return;
  if (!confirm("STOP ALL CUES interrupts every active Cue in this Session, including pending delays and interruptible Actions. It does not guarantee blackout. Continue?")) return;
  try {
    await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/runtime/stop`, {
      method: "POST", json: { request_id: requestID() },
    });
    if (!viewCurrent()) return;
    await renderRuntime(true);
  } catch (error) {
    if (!viewCurrent()) return;
    setMessage(globalMessage, errorMessage(error), error.status === 409 ? "warn" : "error");
  }
}

function emergencyDomainSummary(payload) {
  if (!payload || typeof payload !== "object") return "";
  const domains = [
    ["Lighting", payload.lighting],
    ["StageLaser", payload.stagelaser],
    ["Tablets", payload.tablets],
    ["Native Visual", payload.native_visual],
    ["Audio", payload.audio],
    ["External", payload.external_adapters],
  ];
  return domains
    .filter(([, value]) => value && typeof value === "object")
    .map(([name, value]) => `${name}: ${value.status || "UNKNOWN"}${Number.isFinite(value.completed) && Number.isFinite(value.attempted) ? ` ${value.completed}/${value.attempted}` : ""}`)
    .join(" · ");
}

async function setEmergencyBlackoutRuntime(enabled, simulationOnly = false) {
  const viewCurrent = captureOperatorView("runtime");
  if (!viewCurrent()) return;
  const warning = simulationOnly
    ? (enabled
      ? "Simulate Emergency Blackout for this Simulation Session? This changes only the virtual latch and cannot dispatch to physical outputs."
      : "Clear the virtual Emergency Blackout latch? No physical outputs are contacted.")
    : (enabled
      ? "Activate EMERGENCY BLACKOUT? StageCore will first latch blackout and block GO, then interrupt all active Cues and command managed Lighting, StageLaser, Tablet and Native Visual outputs to safe state. Audio and external VDMX/OSC will NOT be stopped."
      : "Clear managed blackout? Tablet and Native Visual blackout will be cleared, but Lighting stays dark and StageLaser stays DISARMED/OFF until explicit Lighting / ARM / Laser Cue actions. GO will only unlock after the managed clear succeeds.");
  if (!confirm(warning)) return;
  try {
    const payload = await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/runtime/emergency-blackout`, {
      method: "POST",
      json: {
        request_id: requestID(),
        enabled,
        confirm: enabled ? "BLACKOUT" : "CLEAR",
      },
    });
    if (!viewCurrent()) return;
    const summary = emergencyDomainSummary(payload.result?.payload);
    const resultMessage = simulationOnly
      ? `${enabled ? "Virtual Emergency Blackout applied." : "Virtual Emergency Blackout cleared."} No physical outputs were contacted.`
      : `${enabled ? "Emergency Blackout applied." : "Managed blackout cleared."}${summary ? " " + summary : ""}`;
    setMessage(globalMessage, resultMessage, enabled ? "warn" : "success");
    await renderRuntime(true);
  } catch (error) {
    if (!viewCurrent()) return;
    try { await renderRuntime(true); } catch (_) {}
    if (!viewCurrent()) return;
    setMessage(globalMessage, errorMessage(error), "error");
  }
}

async function jumpRuntime(projectID, runtime) {
  if (encodeURIComponent(state.project?.project_id || "") !== projectID || !runtime.session?.session_id) return;
  const cueID = el("jumpCueSelect")?.value;
  if (!cueID) {
    setMessage(globalMessage, "Choose a published Cue before Jump.", "warn");
    return;
  }
  const label = (runtime.cues || []).find((cue) => cue.cue_id === cueID);
  if (!confirm(`Jump runtime to “${label?.name || cueID}”? This is an explicit operator override.`)) return;
  await dispatchRuntimeCue(projectID, runtime, "jump", { cue_id: cueID, confirm: true });
}

async function stopSessionRuntime(active) {
  const user = state.user;
  const projectID = encodeURIComponent(state.project.project_id);
  const current = captureOperatorView("runtime");
  if (!current()) return;
  const stopTablets = el("rehearsalStopTablets");
  const tabletSessionID = stopTablets?.checked ? stopTablets.value : "";
  const stopExternal = el("rehearsalStopExternal");
  const externalSessionID = stopExternal?.checked ? stopExternal.value : "";
  const selected = [tabletSessionID && "stop tablet playback", externalSessionID && "run configured external STOP actions"].filter(Boolean);
  const prompt = selected.length
    ? `End this rehearsal, complete lighting blackout, and ${selected.join(" and ")}?`
    : "End the active runtime Session? StageCore will first require its managed blackout safety to complete.";
  if (!confirm(prompt)) return;
  try {
    const stopped = await api(`/api/v1/projects/${projectID}/runtime/stop-session`, {
      method: "POST", json: {
        request_id: requestID(),
        ...(tabletSessionID ? { rehearsal_tablet_stop_session_id: tabletSessionID } : {}),
        ...(externalSessionID ? { rehearsal_external_stop_session_id: externalSessionID } : {}),
      },
    });
    if (!current()) return;
    const sessionID = stopped.result?.payload?.session_id;
    if (sessionID && active?.type === "REHEARSAL" && active.session_id === sessionID) {
      state.runtimeEndedRehearsal = { user, projectID, sessionID, purpose: active.rehearsal_purpose };
    }
    state.runtimeForceExitAvailable = false;
    await renderRuntime(true);
  } catch (error) {
    if (!current()) return;
    const code = error.payload?.result?.error?.error_code || "";
    state.runtimeForceExitAvailable = code === "SESSION_STOP_SAFETY_FAILED" || code === "SESSION_STOP_CUE_UNCONFIRMED";
    const suffix = state.runtimeForceExitAvailable
      ? " You can retry normal Stop, or use FORCE EXIT if you intentionally accept an unconfirmed safe state."
      : "";
    if (state.runtimeForceExitAvailable) {
      try { await renderRuntime(true); } catch (_) {}
    }
    if (current()) setMessage(globalMessage, errorMessage(error) + suffix, "error");
  }
}

async function forceStopSessionRuntime() {
  const viewCurrent = captureOperatorView("runtime");
  if (!viewCurrent()) return;
  const entered = prompt("FORCE EXIT will end the Session even if managed blackout was not confirmed. Outputs may remain active or unknown. Type FORCE to continue.");
  if (String(entered || "").trim().toUpperCase() !== "FORCE") return;
  try {
    await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/runtime/stop-session`, {
      method: "POST",
      json: { request_id: requestID(), force: true, confirm: "FORCE_EXIT_WITHOUT_BLACKOUT" },
    });
    if (!viewCurrent()) return;
    state.runtimeForceExitAvailable = false;
    setMessage(globalMessage, "Session force-exited. Safe-state confirmation was intentionally bypassed and recorded.", "warn");
    await renderRuntime(true);
  } catch (error) {
    if (!viewCurrent()) return;
    setMessage(globalMessage, errorMessage(error), "error");
  }
}

async function setProjectBlackoutRuntime(enabled) {
  const viewCurrent = captureOperatorView("runtime");
  if (!viewCurrent()) return;
  const warning = enabled
    ? "BLACKOUT managed Lighting, StageLaser, Tablet and Native Visual outputs while in EDIT? Audio and external VDMX/OSC remain unchanged."
    : "Clear sessionless Tablet / Native Visual blackout? Lighting stays dark and StageLaser stays DISARMED/OFF until explicit recovery actions.";
  if (!confirm(warning)) return;
  try {
    const payload = await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/runtime/project-blackout`, {
      method: "POST",
      json: { request_id: requestID(), enabled, confirm: enabled ? "BLACKOUT" : "CLEAR" },
    });
    if (!viewCurrent()) return;
    const summary = emergencyDomainSummary(payload.result?.payload);
    setMessage(globalMessage, `${enabled ? "EDIT Blackout applied." : "EDIT managed blackout clear requested."}${summary ? " " + summary : ""}`, enabled ? "warn" : "success");
    await renderRuntime(true);
  } catch (error) {
    if (!viewCurrent()) return;
    setMessage(globalMessage, errorMessage(error), "error");
  }
}

function startRuntimePolling() {
  stopRuntimePolling();
  state.runtimeTimer = setInterval(async () => {
    if (state.page !== "runtime" || document.hidden) return;
    if (state.runtimePollInFlight) return;
    state.runtimePollInFlight = true;
    try { await renderRuntime(false); } catch (_) {}
    finally { state.runtimePollInFlight = false; }
  }, 1500);
}

function stopRuntimePolling() {
  if (state.runtimeTimer) clearInterval(state.runtimeTimer);
  state.runtimeTimer = null;
}

window.addEventListener("beforeunload", stopRuntimePolling);
boot();
