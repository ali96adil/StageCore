"use strict";

const stagecoreNavigateBase = navigate;
const stagecoreDashboardBase = renderDashboard;

function preflightKind(status) {
  if (status === "PASS") return "good";
  if (status === "WARN") return "warn";
  if (status === "BLOCK") return "bad";
  return "neutral";
}

function bytesLabel(value) {
  const bytes = Number(value || 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let amount = bytes;
  let index = 0;
  while (amount >= 1024 && index < units.length - 1) {
    amount /= 1024;
    index += 1;
  }
  return `${amount >= 10 || index === 0 ? amount.toFixed(0) : amount.toFixed(1)} ${units[index]}`;
}

async function loadPreflight(projectID = state.project?.project_id) {
  if (!projectID) throw new Error("Open a Project before running Preflight.");
  return loadProjectPreflight(projectID);
}

function preflightDestination(category) {
  switch (String(category || "").toLowerCase()) {
    case "stage_device": return { page: "devices", label: "Open Stage Devices" };
    case "network": return { page: "network", label: "Open Network Cockpit" };
    case "live_video": return { page: "video", label: "Open Live Video" };
    case "companion": return { page: "configuration", anchor: "machineRolesCard", label: "Open Machine Roles" };
    case "media": return { page: "environments", label: "Open Environments" };
    case "snapshot": return { page: "cues", label: "Open Cues / Publish" };
    case "lighting": return { page: "lighting-setup", label: "Open Lighting Configuration" };
    case "adapter":
    case "capability": return { page: "configuration", label: "Open Configuration" };
    default: return null;
  }
}

function preflightFixButton(category) {
  const destination = preflightDestination(category);
  if (!destination) return "";
  return `<button class="button ghost preflight-fix" type="button" data-page="${esc(destination.page)}" data-anchor="${esc(destination.anchor || "")}">${esc(destination.label)}</button>`;
}

function openPreflightDestination(page, anchor = "") {
  const button = document.querySelector(`#workspaceNav [data-page="${CSS.escape(page)}"]`);
  if (button) button.click();
  else navigate(page);
  if (anchor) {
    window.setTimeout(() => document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth", block: "start" }), 100);
  }
}

function bindPreflightFixButtons() {
  document.querySelectorAll(".preflight-fix").forEach((button) => {
    button.addEventListener("click", () => openPreflightDestination(button.dataset.page || "", button.dataset.anchor || ""));
  });
}

function preflightCheckRows(report) {
  if (!report.checks?.length) return `<div class="empty">No Preflight checks were returned.</div>`;
  return report.checks.map((check) => `
    <article class="card">
      <div class="section-title-row">
        <div>
          <p class="eyebrow">${esc(check.category || "CHECK")}</p>
          <h3>${esc(check.summary)}</h3>
        </div>
        ${pill(check.status, preflightKind(check.status))}
      </div>
      ${check.detail ? `<p class="muted" style="margin-top:10px">${esc(check.detail)}</p>` : ""}
      ${check.entity_id ? `<p class="mono muted" style="margin-top:8px">${esc(check.entity_id)}</p>` : ""}
      ${check.status === "PASS" ? "" : `<div class="row-actions" style="margin-top:10px">${preflightFixButton(check.category)}</div>`}
    </article>`).join("");
}

function preflightRoleRows(report) {
  if (!report.roles?.length) return `<div class="empty">No required Machine Roles in this Runtime Snapshot.</div>`;
  return report.roles.map((role) => `
    <article class="card">
      <div class="section-title-row">
        <div><p class="eyebrow">MACHINE ROLE</p><h3>${esc(role.role_key || role.machine_role_id)}</h3></div>
        ${pill(role.status, preflightKind(role.status))}
      </div>
      <div class="meta" style="margin-top:10px">
        <span>State ${esc(role.role_state || "UNASSIGNED")}</span>
        <span>Agent ${esc(role.readiness || "UNKNOWN")}</span>
        <span>${role.connected ? "Connected" : "Offline"}</span>
      </div>
      <p class="muted" style="margin-top:10px">${esc(role.summary || "")}</p>
      ${role.companion_name ? `<p style="margin-top:8px">Companion: <strong>${esc(role.companion_name)}</strong></p>` : ""}
      ${role.applied_runtime_snapshot_id ? `<p class="mono muted">Applied ${esc(role.applied_runtime_snapshot_id)}</p>` : ""}
      ${role.status === "PASS" ? "" : `<div class="row-actions" style="margin-top:10px">${preflightFixButton("companion")}</div>`}
    </article>`).join("");
}

function preflightMediaRows(report) {
  if (!report.media?.length) return `<div class="empty">No required media in this Runtime Snapshot.</div>`;
  return report.media.map((media) => `
    <article class="card">
      <div class="section-title-row">
        <div><p class="eyebrow">MEDIA · ${esc(media.role_key || "ROLE")}</p><h3>${esc(media.media_asset_id)}</h3></div>
        ${pill(media.status, preflightKind(media.status))}
      </div>
      <p class="muted" style="margin-top:10px">${esc(media.summary || "")}</p>
      <div class="meta" style="margin-top:8px"><span>${esc(bytesLabel(media.size_bytes))}</span><span>${media.required ? "Required" : "Optional"}</span></div>
      <p class="mono muted" style="margin-top:8px">SHA-256 ${esc(media.content_hash || "—")}</p>
      ${media.status === "PASS" ? "" : `<div class="row-actions" style="margin-top:10px">${preflightFixButton("media")}</div>`}
    </article>`).join("");
}

function storageCard(report) {
  const storage = report.storage || {};
  return `
    <article class="card">
      <div class="section-title-row">
        <div><p class="eyebrow">AUTHORITATIVE STORAGE</p><h3>${esc(storage.state || "UNKNOWN")}</h3></div>
        ${pill(storage.status || "BLOCK", preflightKind(storage.status || "BLOCK"))}
      </div>
      <div class="stat-grid" style="margin-top:12px">
        <div class="stat"><span class="label">Free</span><span class="value">${esc(bytesLabel(storage.free_bytes))}</span><span class="sub">${Number(storage.free_percent || 0).toFixed(1)}%</span></div>
        <div class="stat"><span class="label">Runtime reserve</span><span class="value">${esc(bytesLabel(storage.reserve_bytes))}</span><span class="sub">${storage.writable ? "Writable" : "Not writable"}</span></div>
      </div>
      ${storage.reason ? `<p class="muted" style="margin-top:10px">${esc(storage.reason)}</p>` : ""}
    </article>`;
}

function preflightReportFilename(report) {
  const projectName = String(state.project?.name || "project");
  const projectSlug = projectName.normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase() || "project";
  const evaluatedAt = new Date(report?.evaluated_at || "");
  const timestamp = (Number.isFinite(evaluatedAt.getTime()) ? evaluatedAt : new Date())
    .toISOString()
    .replace(/\.000Z$/u, "Z")
    .replace(/:/gu, "-");
  return `StageCore-Preflight-${projectSlug}-${timestamp}.json`;
}

function downloadPreflightReport(report) {
  const payload = `${JSON.stringify(report, null, 2)}\n`;
  const blob = new Blob([payload], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = preflightReportFilename(report);
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderPreflightReport(report, isCurrent) {
  const blockers = (report.checks || []).filter((check) => check.status === "BLOCK").length;
  const warnings = (report.checks || []).filter((check) => check.status === "WARN").length;
  content.innerHTML = `
    <div class="page-head">
      <div>
        <p class="eyebrow">PREFLIGHT</p>
        <h1>${esc(state.project.name)} readiness</h1>
        <p>Authoritative Snapshot, Companion, media and storage checks used by SHOW entry.</p>
      </div>
      <div class="toolbar">${pill(isCurrent ? report.status : "CHECKING", isCurrent ? preflightKind(report.status) : "warn")}<button id="exportPreflight" class="button ghost" type="button">Download report</button><button id="refreshPreflight" class="button" type="button">Refresh</button></div>
    </div>
    ${isCurrent ? "" : `<div id="preflightRefreshStatus" class="message warn" role="status"><strong>Live check in progress.</strong> Showing the last completed report from ${esc(fmtDate(report.evaluated_at))}. Its findings may be stale; do not use this copy to decide whether SHOW can start.</div>`}
    <div class="stat-grid">
      <article class="stat"><span class="label">Runtime Snapshot</span><span class="value">${report.runtime_snapshot_id ? `v${esc(report.snapshot_version)}` : "Not Published"}</span><span class="sub mono">${esc(report.runtime_snapshot_id || "—")}</span></article>
      <article class="stat"><span class="label">Blocking checks</span><span class="value">${esc(blockers)}</span><span class="sub">SHOW requires zero blockers</span></article>
      <article class="stat"><span class="label">Warnings</span><span class="value">${esc(warnings)}</span><span class="sub">Warnings remain visible but do not block SHOW</span></article>
      <article class="stat"><span class="label">Evaluated</span><span class="value">${esc(fmtDate(report.evaluated_at))}</span><span class="sub">Live Hub state</span></article>
    </div>
    <div class="section-title-row" style="margin-top:20px"><div><p class="eyebrow">CHECKS</p><h2>${isCurrent ? "PASS / WARN / BLOCK" : "Previously evaluated checks"}</h2></div></div>
    <div class="grid cards">${preflightCheckRows(report)}</div>
    <div class="section-title-row" style="margin-top:20px"><div><p class="eyebrow">COMPANIONS</p><h2>Machine Role readiness</h2></div></div>
    <div class="grid cards">${preflightRoleRows(report)}</div>
    <div class="section-title-row" style="margin-top:20px"><div><p class="eyebrow">MEDIA</p><h2>Required media readiness</h2></div></div>
    <div class="grid cards">${preflightMediaRows(report)}</div>
    <div class="section-title-row" style="margin-top:20px"><div><p class="eyebrow">STORAGE</p><h2>Runtime reserve</h2></div></div>
    ${storageCard(report)}`;
  bindPreflightFixButtons();
  el("exportPreflight").addEventListener("click", () => downloadPreflightReport(report));
  el("refreshPreflight").addEventListener("click", async () => {
    const user = state.user;
    const projectID = state.project?.project_id || "";
    try { await renderPreflight(); }
    catch (error) {
      if (state.page === "preflight" && state.user === user && state.project?.project_id === projectID) {
        setMessage(globalMessage, errorMessage(error), "error");
      }
    }
  });
}

async function renderPreflight() {
  const {user, csrf, navigation} = state;
  const projectID = state.project?.project_id || "";
  const generation = state.preflightRenderGeneration = (state.preflightRenderGeneration || 0) + 1;
  const cached = state.runtimePreflightProjectID === projectID && state.runtimePreflightUser === user
    ? state.runtimePreflight : null;
  if (cached && state.page === "preflight" && state.project?.project_id === projectID) {
    renderPreflightReport(cached, false);
  }
  let report;
  try { report = await loadPreflight(projectID); }
  catch (error) {
    if (state.preflightRenderGeneration === generation && state.page === "preflight" &&
        state.user === user && state.csrf === csrf && state.navigation === navigation && state.project?.project_id === projectID) {
      const status = el("preflightRefreshStatus");
      if (status) status.textContent = "Live check failed. The last completed report remains stale; do not use it to decide whether SHOW can start.";
    }
    throw error;
  }
  if (state.preflightRenderGeneration !== generation || state.page !== "preflight" ||
      state.user !== user || state.csrf !== csrf || state.navigation !== navigation || state.project?.project_id !== projectID) return;
  renderPreflightReport(report, true);
}

navigate = async function stagecoreNavigate(page) {
  if (page !== "preflight") return stagecoreNavigateBase(page);
  if (!state.project) return;
  setPage(page);
  setMessage(globalMessage, "");
  renderPageLoading(page);
  const {user, csrf, navigation} = state;
  const projectID = state.project.project_id;
  try { await renderPreflight(); }
  catch (error) {
    if (state.page === "preflight" && state.user === user && state.csrf === csrf && state.navigation === navigation && state.project?.project_id === projectID) {
      setMessage(globalMessage, errorMessage(error), "error");
    }
  }
};

renderDashboard = async function stagecoreDashboard() {
  const {user, csrf, navigation} = state;
  const projectID = state.project?.project_id || "";
  const generation = (state.dashboardRenderGeneration || 0) + 1;
  await stagecoreDashboardBase();
  if (!projectID || state.dashboardRenderGeneration !== generation || state.page !== "dashboard" ||
      state.user !== user || state.csrf !== csrf || state.navigation !== navigation || state.project?.project_id !== projectID) return;
  try {
    const report = await loadPreflight(projectID);
    if (state.dashboardRenderGeneration !== generation || state.page !== "dashboard" ||
        state.user !== user || state.csrf !== csrf || state.navigation !== navigation || state.project?.project_id !== projectID) return;
    const summary = document.createElement("section");
    summary.className = "card";
    summary.style.marginTop = "16px";
    const blockers = (report.checks || []).filter((check) => check.status === "BLOCK").length;
    const warnings = (report.checks || []).filter((check) => check.status === "WARN").length;
    summary.innerHTML = `
      <div class="section-title-row">
        <div><p class="eyebrow">LIVE PREFLIGHT</p><h2>Readiness ${esc(report.status)}</h2><p class="muted">${esc(blockers)} blockers · ${esc(warnings)} warnings</p></div>
        <div class="toolbar">${pill(report.status, preflightKind(report.status))}<button id="dashboardPreflight" class="button" type="button">Open Preflight</button></div>
      </div>`;
    content.appendChild(summary);
    el("dashboardPreflight").addEventListener("click", () => navigate("preflight"));
  } catch (error) {
    if (state.dashboardRenderGeneration !== generation || state.page !== "dashboard" ||
        state.user !== user || state.csrf !== csrf || state.navigation !== navigation || state.project?.project_id !== projectID) return;
    const summary = document.createElement("section");
    summary.className = "card";
    summary.style.marginTop = "16px";
    summary.innerHTML = `<p class="eyebrow">LIVE PREFLIGHT</p><h2>Readiness unavailable</h2><p class="muted">${esc(errorMessage(error))}</p>`;
    content.appendChild(summary);
  }
};
