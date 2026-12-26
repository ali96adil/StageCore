"use strict";

const f002BaseRenderConfiguration = renderConfiguration;
const f002BaseRenderCues = renderCues;
const f002BaseAddActionEditor = addActionEditor;
const f002BaseOpenCueEditor = openCueEditor;

function f002SetText(element, key, text) {
  if (!element) return;
  element.dataset.i18n = key;
  element.textContent = text;
}

function f002ApplyNavigationLabels() {
  f002SetText(el("projectsNav"), "nav.projects", "Projects");
  const labels = {
    dashboard: ["nav.home", "Home"],
    configuration: ["nav.setup", "Setup"],
    cues: ["nav.cues", "Cues"],
    runtime: ["nav.run", "Run"],
    preflight: ["nav.check", "Check"],
    sessions: ["nav.history", "History"],
    notes: ["nav.notes", "Notes"],
  };
  for (const [page, value] of Object.entries(labels)) {
    f002SetText(document.querySelector(`[data-page="${page}"]`), value[0], value[1]);
  }
  f002SetText(el("securityNav"), "nav.security", "Security");
}

function f002StatusPill(text, kind = "neutral") {
  return pill(text, kind);
}

function f002Step(label, detail, stateName, kind, page) {
  const action = page ? ` data-f002-page="${esc(page)}" tabindex="0" role="button"` : "";
  return `<article class="f002-step ${esc(kind)}"${action}>
    <span class="f002-step-state">${f002StatusPill(stateName, kind === "done" ? "good" : kind === "attention" ? "warn" : "neutral")}</span>
    <strong>${esc(label)}</strong>
    <small>${esc(detail)}</small>
  </article>`;
}

function f002Task(title, detail, page, primary = false) {
  return `<button class="f002-task ${primary ? "primary" : ""}" type="button" data-f002-page="${esc(page)}">
    <strong>${esc(title)}</strong><span>${esc(detail)}</span>
  </button>`;
}

async function f002Optional(path, fallback) {
  try { return await api(path); }
  catch (_) { return fallback; }
}

renderDashboard = async function f002RenderProjectHome() {
  const projectID = encodeURIComponent(state.project.project_id);
  const current = captureOperatorView("dashboard");
  const generation = ++state.dashboardRenderGeneration;
  const [dashboard, configuration, lockPayload, runtime] = await Promise.all([
    api(`/api/v1/projects/${projectID}/dashboard`),
    f002Optional(`/api/v1/projects/${projectID}/configuration`, { targets: [], cues: [] }),
    f002Optional(`/api/v1/projects/${projectID}/configuration/lock`, { show_configuration_lock: { locked: false } }),
    f002Optional(`/api/v1/projects/${projectID}/runtime`, null),
  ]);
  if (!current() || state.dashboardRenderGeneration !== generation ||
      dashboard.project?.project_id !== state.project?.project_id) return;
  state.project = dashboard.project;
  updateWorkspaceProject();
  state.showConfigurationLock = lockPayload.show_configuration_lock || { locked: false };

  const liveShow = runtime?.session?.type === "SHOW" || runtime?.mode === "SHOW" ||
    dashboard.active_session?.type === "SHOW" || dashboard.mode === "SHOW";
  setShowSessionPresentation(liveShow);
  if (liveShow) {
    await navigate("runtime");
    return;
  }

  const targets = configuration.targets || [];
  const cues = configuration.cues || [];
  const published = dashboard.published_snapshot;
  const draft = dashboard.draft_revision;
  const readiness = dashboard.readiness?.status || "NOT_EVALUATED";
  const active = dashboard.active_session;
  const mode = dashboard.mode || active?.type || "IDLE";

  let recommendation = { title: "Open Setup", detail: "Add the first device or target used by this Project.", page: "configuration" };
  if (targets.length > 0 && cues.length === 0) {
    recommendation = { title: "Create the first Cue", detail: "Build what should happen on stage without touching runtime code.", page: "cues" };
  } else if (cues.length > 0 && (!published || dashboard.unpublished_changes)) {
    recommendation = { title: "Validate and publish", detail: "Check the Draft and create the immutable Runtime Snapshot.", page: "cues" };
  } else if (published && readiness !== "PASS") {
    recommendation = { title: "Run Preflight", detail: "Check readiness before rehearsal or SHOW.", page: "preflight" };
  } else if (active) {
    recommendation = { title: "Continue the active Session", detail: `Return to ${active.type || mode} controls.`, page: "runtime" };
  } else if (published && readiness === "PASS") {
    recommendation = { title: "Rehearse or enter SHOW", detail: "The published Project is ready for the runtime workflow.", page: "runtime" };
  }

  const setupKind = targets.length ? "done" : "attention";
  const cueKind = cues.length ? "done" : "attention";
  const publishKind = published && !dashboard.unpublished_changes ? "done" : "attention";
  const checkKind = readiness === "PASS" ? "done" : "attention";
  const runKind = active ? "done" : "next";

  content.innerHTML = `
    <div class="page-head">
      <div>
        <p class="eyebrow" data-i18n="home.eyebrow">PROJECT HOME</p>
        <h1>${esc(dashboard.project.name)}</h1>
        <p data-i18n="home.summary">Prepare, check, rehearse and run this Project from one guided workspace.</p>
      </div>
      <div class="toolbar">
        ${f002StatusPill(mode, mode === "SHOW" ? "bad" : mode === "REHEARSAL" ? "good" : "neutral")}
        ${state.showConfigurationLock.locked ? f002StatusPill("CONFIGURATION LOCKED", "bad") : ""}
        ${f002StatusPill(readiness, readiness === "PASS" ? "good" : "warn")}
      </div>
    </div>

    <section class="f002-recommendation">
      <div><p class="eyebrow" data-i18n="home.next">RECOMMENDED NEXT STEP</p><h2>${esc(recommendation.title)}</h2><p>${esc(recommendation.detail)}</p></div>
      <button class="button primary big" type="button" data-f002-page="${esc(recommendation.page)}">Continue</button>
    </section>

    <section class="card">
      <div class="section-title-row"><div><p class="eyebrow" data-i18n="home.journey">PROJECT JOURNEY</p><h2>From setup to review</h2></div></div>
      <div class="f002-journey">
        ${f002Step("Setup", targets.length ? `${targets.length} target${targets.length === 1 ? "" : "s"} configured` : "Add devices and targets", targets.length ? "Ready" : "Next", setupKind, "configuration")}
        ${f002Step("Cues", cues.length ? `${cues.length} Cue${cues.length === 1 ? "" : "s"} in the current revision` : "Create the show sequence", cues.length ? "Ready" : "Next", cueKind, "cues")}
        ${f002Step("Publish", published && !dashboard.unpublished_changes ? `Snapshot v${published.snapshot_version}` : "Validate the Draft and publish", published && !dashboard.unpublished_changes ? "Ready" : "Needed", publishKind, "cues")}
        ${f002Step("Check", readiness === "PASS" ? "Preflight is ready" : "Resolve blockers and warnings", readiness === "PASS" ? "Ready" : "Check", checkKind, "preflight")}
        ${f002Step("Run", active ? `${active.type} Session active` : "Rehearse or run SHOW", active ? "Active" : "Available", runKind, "runtime")}
        ${f002Step("Review", "Sessions, notes and timing history", "Available", "next", "sessions")}
      </div>
    </section>

    <section class="f002-task-grid">
      ${f002Task("Setup", "Devices, targets, triggers and routing", "configuration")}
      ${f002Task("Build Cues", "Create and arrange show actions", "cues")}
      ${f002Task("Check readiness", "Preflight before rehearsal or SHOW", "preflight")}
      ${f002Task("Run", "Current Cue, next Cue and GO controls", "runtime", true)}
      ${f002Task("History", "Review previous Sessions and execution results", "sessions")}
      ${f002Task("Notes", "Keep operator and rehearsal notes", "notes")}
    </section>

    <details class="f002-advanced card">
      <summary>Advanced Project details</summary>
      <div class="f002-detail-grid">
        <div><span>Draft revision</span><strong>r${esc(draft?.revision_number || "—")} · ${esc(draft?.status || "—")}</strong><code>${esc(draft?.revision_id || "—")}</code></div>
        <div><span>Published Snapshot</span><strong>${published ? `v${esc(published.snapshot_version)}` : "Not published"}</strong><code>${esc(published?.runtime_snapshot_id || "—")}</code></div>
        <div><span>Active Session</span><strong>${esc(active?.type || "None")}</strong><code>${esc(active?.session_id || "—")}</code></div>
      </div>
    </details>`;

  content.querySelectorAll("[data-f002-page]").forEach((node) => {
    const open = () => navigate(node.dataset.f002Page);
    node.addEventListener("click", open);
    if (node.getAttribute("role") === "button") {
      node.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); }
      });
    }
  });
  if (state.showConfigurationLock.locked && typeof stagecoreShowConfigurationLockBanner === "function") {
    stagecoreShowConfigurationLockBanner(state.showConfigurationLock);
  }
};

function f002CreateDetails(summary, className = "") {
  const details = document.createElement("details");
  details.className = `f002-advanced ${className}`.trim();
  const summaryNode = document.createElement("summary");
  summaryNode.textContent = summary;
  details.appendChild(summaryNode);
  return details;
}

function f002EnhanceConfiguration() {
  const heading = content.querySelector(".page-head h1");
  if (heading) heading.textContent = "Setup";
  const description = content.querySelector(".page-head p:not(.eyebrow)");
  if (description) description.textContent = "Connect the Project to stage devices and define how inputs trigger Cues or outputs. Common setup stays visual; raw JSON is optional.";

  const targetForm = el("targetForm");
  if (targetForm && !targetForm.dataset.f002Enhanced) {
    targetForm.dataset.f002Enhanced = "true";
    const typeInput = el("targetType");
    const configInput = el("targetConfig");
    const typeLabel = typeInput?.closest("label");
    const configLabel = configInput?.closest("label");
    const builder = document.createElement("section");
    builder.className = "f002-builder";
    builder.innerHTML = `
      <div class="f002-builder-head"><div><strong>Quick target setup</strong><span>Use the common OSC path without writing JSON.</span></div>
        <label>Setup type<select id="f002TargetSetupType"><option value="osc">OSC device</option><option value="advanced">Advanced / other</option></select></label>
      </div>
      <div id="f002OscTargetFields" class="form-grid two">
        <label>Device address or hostname<input id="f002OscHost" placeholder="192.168.1.50" autocomplete="off"></label>
        <label>OSC port<input id="f002OscPort" type="number" min="1" max="65535" value="9000"></label>
      </div>`;
    configLabel?.parentNode?.insertBefore(builder, configLabel);

    const advanced = f002CreateDetails("Advanced target settings");
    if (typeLabel) advanced.appendChild(typeLabel);
    if (configLabel) advanced.appendChild(configLabel);
    targetForm.appendChild(advanced);

    const mode = el("f002TargetSetupType");
    const fields = el("f002OscTargetFields");
    const host = el("f002OscHost");
    const port = el("f002OscPort");
    const disabled = el("targetName")?.disabled || false;
    host.disabled = disabled;
    port.disabled = disabled;
    mode.disabled = disabled;

    try {
      const parsed = JSON.parse(configInput.value || "{}");
      if (parsed?.osc?.host) host.value = parsed.osc.host;
      if (parsed?.osc?.port) port.value = parsed.osc.port;
    } catch (_) { mode.value = "advanced"; }

    const applyMode = () => {
      const basic = mode.value === "osc";
      fields.classList.toggle("hidden", !basic);
      advanced.open = !basic;
      host.required = basic && !disabled;
      port.required = basic && !disabled;
      if (basic && typeInput) typeInput.value = "GENERIC";
    };
    mode.addEventListener("change", applyMode);
    applyMode();

    targetForm.addEventListener("submit", () => {
      if (mode.value !== "osc") return;
      const parsedPort = Number(port.value);
      configInput.value = JSON.stringify({ osc: { host: host.value.trim(), port: parsedPort } }, null, 2);
      if (typeInput) typeInput.value = "GENERIC";
    }, true);
  }

  f002HideConfigurationJSON("inputSchema", "Advanced input schema");
  f002HideConfigurationJSON("outputSchema", "Advanced output schema");

  const routeForm = el("routeForm");
  if (routeForm && !routeForm.dataset.f002Advanced) {
    routeForm.dataset.f002Advanced = "true";

    const builder = document.createElement("section");
    builder.id = "f002RouteBuilder";
    builder.className = "f002-builder";
    builder.innerHTML = `
      <div class="f002-builder-head">
        <div><strong>Route behavior</strong><span>Common conditions and transforms without JSON.</span></div>
      </div>
      <div class="form-grid two">
        <label>When input
          <select id="f002RouteConditionKind">
            <option value="always">Always</option>
            <option value="equals">Equals</option>
            <option value="not_equals">Does not equal</option>
            <option value="greater_than">Greater than</option>
            <option value="less_than">Less than</option>
            <option value="range">Inside numeric range</option>
            <option value="boolean_is">Boolean is</option>
            <option value="advanced">Advanced JSON</option>
          </select>
        </label>
        <label>Transform input
          <select id="f002RouteTransformKind">
            <option value="identity">Pass through unchanged</option>
            <option value="constant">Replace with fixed value</option>
            <option value="number">Scale / offset number</option>
            <option value="advanced">Advanced JSON</option>
          </select>
        </label>
      </div>
      <div id="f002RouteConditionFields"></div>
      <div id="f002RouteTransformFields"></div>
      <label>Route action data
        <select id="f002RouteActionData">
          <option value="transformed">Use transformed input</option>
          <option value="advanced">Advanced fixed parameters JSON</option>
        </select>
      </label>
      <p class="muted">Delay and debounce use the Route fields above. Advanced values remain available below and are never rewritten unless their guided control is selected.</p>`;

    const details = f002CreateDetails("Advanced routing conditions and parameters");
    for (const id of ["routeCondition", "routeTransform", "routeParameters"]) {
      const label = el(id)?.closest("label");
      if (label) details.appendChild(label);
    }
    routeForm.insertBefore(builder, routeForm.querySelector('button[type="submit"]'));
    routeForm.insertBefore(details, routeForm.querySelector('button[type="submit"]'));

    const conditionKind = el("f002RouteConditionKind");
    const transformKind = el("f002RouteTransformKind");
    const actionData = el("f002RouteActionData");
    const conditionFields = el("f002RouteConditionFields");
    const transformFields = el("f002RouteTransformFields");
    const disabled = el("routeName")?.disabled || false;
    [conditionKind, transformKind, actionData].forEach((control) => { if (control) control.disabled = disabled; });

    const scalarFields = (prefix, numericOnly = false) => `
      <div class="form-grid two">
        ${numericOnly ? "" : `<label>Value type<select id="${prefix}Type"><option value="string">Text</option><option value="number">Number</option><option value="boolean">Boolean</option></select></label>`}
        <label>Value<input id="${prefix}Value" ${numericOnly ? 'type="number" step="any"' : 'placeholder="text, number, true or false"'} required></label>
      </div>`;

    const renderCondition = () => {
      const kind = conditionKind.value;
      if (kind === "always" || kind === "advanced") {
        conditionFields.innerHTML = "";
      } else if (kind === "range") {
        conditionFields.innerHTML = '<div class="form-grid two"><label>Minimum<input id="f002RouteRangeMin" type="number" step="any" required></label><label>Maximum<input id="f002RouteRangeMax" type="number" step="any" required></label></div>';
      } else if (kind === "boolean_is") {
        conditionFields.innerHTML = '<label>Boolean value<select id="f002RouteBoolean"><option value="true">True</option><option value="false">False</option></select></label>';
      } else {
        conditionFields.innerHTML = scalarFields("f002RouteCondition", ["greater_than", "less_than"].includes(kind));
      }
      details.open = conditionKind.value === "advanced" || transformKind.value === "advanced" || actionData.value === "advanced";
    };

    const renderTransform = () => {
      const kind = transformKind.value;
      if (kind === "identity" || kind === "advanced") {
        transformFields.innerHTML = "";
      } else if (kind === "constant") {
        transformFields.innerHTML = scalarFields("f002RouteConstant");
      } else {
        transformFields.innerHTML = '<div class="form-grid two"><label>Factor<input id="f002RouteFactor" type="number" step="any" value="1" required></label><label>Offset<input id="f002RouteOffset" type="number" step="any" value="0" required></label></div>';
      }
      details.open = conditionKind.value === "advanced" || transformKind.value === "advanced" || actionData.value === "advanced";
    };

    const readScalar = (prefix, numericOnly = false) => {
      const raw = el(`${prefix}Value`)?.value ?? "";
      if (numericOnly) {
        const value = Number(raw);
        if (!Number.isFinite(value)) throw new Error("Route comparison value must be a number.");
        return value;
      }
      const type = el(`${prefix}Type`)?.value || "string";
      if (type === "number") {
        const value = Number(raw);
        if (!Number.isFinite(value)) throw new Error("Route value must be a number.");
        return value;
      }
      if (type === "boolean") {
        const normalized = String(raw).trim().toLowerCase();
        if (!["true", "false"].includes(normalized)) throw new Error("Route Boolean value must be true or false.");
        return normalized === "true";
      }
      return String(raw);
    };

    conditionKind.addEventListener("change", renderCondition);
    transformKind.addEventListener("change", renderTransform);
    actionData.addEventListener("change", () => {
      details.open = conditionKind.value === "advanced" || transformKind.value === "advanced" || actionData.value === "advanced";
    });
    renderCondition();
    renderTransform();

    routeForm.addEventListener("submit", (event) => {
      try {
      if (conditionKind.value !== "advanced") {
        let condition = null;
        if (conditionKind.value === "range") {
          const min = Number(el("f002RouteRangeMin")?.value);
          const max = Number(el("f002RouteRangeMax")?.value);
          if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) {
            throw new Error("Route range requires numeric minimum ≤ maximum.");
          }
          condition = { operator: "range", min, max };
        } else if (conditionKind.value === "boolean_is") {
          condition = { operator: "boolean_is", value: el("f002RouteBoolean")?.value === "true" };
        } else if (conditionKind.value !== "always") {
          condition = {
            operator: conditionKind.value,
            value: readScalar("f002RouteCondition", ["greater_than", "less_than"].includes(conditionKind.value)),
          };
        }
        el("routeCondition").value = JSON.stringify(condition, null, 2);
      }

      if (transformKind.value !== "advanced") {
        let transform = null;
        if (transformKind.value === "constant") {
          transform = { type: "constant", value: readScalar("f002RouteConstant") };
        } else if (transformKind.value === "number") {
          const factor = Number(el("f002RouteFactor")?.value);
          const offset = Number(el("f002RouteOffset")?.value);
          if (!Number.isFinite(factor) || !Number.isFinite(offset)) {
            throw new Error("Route numeric transform requires finite factor and offset.");
          }
          transform = { type: "number", factor, offset };
        }
        el("routeTransform").value = JSON.stringify(transform, null, 2);
      }

      if (actionData.value === "transformed") el("routeParameters").value = "null";
      } catch (error) {
        event.preventDefault();
        event.stopImmediatePropagation();
        configurationError(error);
      }
    }, true);
  }

  const capability = el("outputCapability");
  if (capability && !capability.getAttribute("list")) {
    capability.setAttribute("list", "f002CapabilityList");
    f002EnsureCapabilityDatalist();
  }
}

function f002HideConfigurationJSON(id, summary) {
  const field = el(id);
  const label = field?.closest("label");
  if (!field || !label || label.parentElement?.classList.contains("f002-advanced")) return;
  const details = f002CreateDetails(summary);
  label.parentNode.insertBefore(details, label);
  details.appendChild(label);
}

function f002EnsureCapabilityDatalist() {
  if (el("f002CapabilityList")) return;
  const list = document.createElement("datalist");
  list.id = "f002CapabilityList";
  list.innerHTML = '<option value="osc.send">OSC message</option><option value="midi.send">MIDI message</option><option value="local.echo">Local test / echo</option>';
  document.body.appendChild(list);
}

function f002InstallTargetDatalist(targets) {
  let list = el("f002TargetList");
  if (!list) {
    list = document.createElement("datalist");
    list.id = "f002TargetList";
    document.body.appendChild(list);
  }
  list.innerHTML = (targets || []).map((target) => `<option value="${esc(target.logical_name)}"></option>`).join("");
  document.querySelectorAll(".action-target").forEach((input) => input.setAttribute("list", "f002TargetList"));
}

renderConfiguration = async function f002RenderConfiguration(...args) {
  const current = captureOperatorView("configuration");
  await f002BaseRenderConfiguration(...args);
  if (!current()) return;
  f002EnhanceConfiguration();
};

renderCues = async function f002RenderCues(...args) {
  const view = captureOperatorView("cues");
  if (!view()) return;
  const request = state.cueGuideRequest = {};
  const current = () => view() && state.cueGuideRequest === request;
  await f002BaseRenderCues(...args);
  if (!current()) return;
  const projectID = encodeURIComponent(state.project.project_id);
  const [configuration, tabletController, lightingController, stageLaserController, machineRoles, extensionInstallations] = await Promise.all([
    f002Optional(`/api/v1/projects/${projectID}/configuration`, { targets: [] }),
    f002Optional(`/api/v1/projects/${projectID}/tablet-controller`, { devices: [] }),
    f002Optional(`/api/v1/projects/${projectID}/lighting-controller`, { nodes: [] }),
    f002Optional(`/api/v1/projects/${projectID}/stagelaser-controller`, { devices: [] }),
    f002Optional(`/api/v1/projects/${projectID}/machine-roles`, { roles: [], companions: [] }),
    f002Optional("/api/v1/extensions/installations", { installations: [] }),
  ]);
  if (!current()) return;
  state.f002Targets = configuration.targets || [];
  state.f002Tablets = tabletController.devices || [];
  state.f002Lighting = lightingController || { nodes: [] };
  state.f002StageLasers = stageLaserController.devices || [];
  state.f002MachineRoles = machineRoles.roles || [];
  state.f002Companions = machineRoles.companions || [];
  // The Add-on library is not an installation. Gate new Action composers on
  // the Hub's verified installations, not on bundled UI code or device APIs.
  state.f002InstalledAddons = new Set(
    (extensionInstallations.installations || [])
      .filter((item) => item.kind === "ADDON" && item.lifecycle_state === "INSTALLED")
      .map((item) => item.extension_id)
  );
  f002InstallTargetDatalist(state.f002Targets);
};

function f002EnhanceCueDialog() {
  const policy = el("cueExecutionPolicy");
  const policyLabel = policy?.closest("label");
  if (policyLabel && !policyLabel.parentElement?.classList.contains("f002-advanced")) {
    const details = f002CreateDetails("Advanced Cue policy");
    policyLabel.parentNode.insertBefore(details, policyLabel);
    details.appendChild(policyLabel);
    if (!el("f002CuePolicyHint")) {
      const hint = document.createElement("p");
      hint.id = "f002CuePolicyHint";
      hint.className = "muted";
      hint.textContent = "Execution order is configured per Action with SEQUENTIAL, PARALLEL, or PARALLEL_BARRIER. Cue policy JSON remains available for advanced/compatibility values.";
      details.insertBefore(hint, policyLabel);
    }
  }
  f002InstallCueComposer();
}

function f002TabletCommandOptions() {
  return [
    ["TABLET_PREPARE", "Prepare media"],
    ["TABLET_PLAY", "Play"],
    ["TABLET_PAUSE", "Pause"],
    ["TABLET_STOP", "Stop"],
    ["TABLET_OVERLAY_PLAY", "Play overlay"],
    ["TABLET_OVERLAY_CLEAR", "Clear overlay"],
    ["TABLET_LIVE_SHOW", "Show live"],
    ["TABLET_LIVE_HIDE", "Hide live"],
    ["TABLET_BRIGHTNESS_SET", "Set brightness"],
    ["TABLET_ORIENTATION_SET", "Set orientation"],
    ["TABLET_VIDEO_SCALE_SET", "Set video scale"],
    ["TABLET_LIVE_ROTATION_SET", "Set Live rotation"],
    ["TABLET_BLACKOUT", "Blackout"],
    ["TABLET_BLACKOUT_CLEAR", "Clear blackout"],
  ];
}

function f002TabletPayload(command, raw) {
  const text = String(raw || "").trim();
  if (!text) return {};
  const payload = JSON.parse(text);
  if (!payload || Array.isArray(payload) || typeof payload !== "object") {
    throw new Error("Tablet parameters must be a JSON object.");
  }
  if (command === "TABLET_LIVE_SHOW" && typeof payload.url === "string") {
    const value = payload.url.trim();
    const markdown = value.match(/^\[(https?:\/\/[^\]]+)\]\((https?:\/\/[^)]+)\)$/i);
    if (markdown && markdown[1] === markdown[2]) payload.url = markdown[1];
  }
  return payload;
}

function f002NormalizeLiveURL(value) {
  let text = String(value || "").trim();
  const markdown = text.match(/^\[(https?:\/\/[^\]]+)\]\((https?:\/\/[^)]+)\)$/i);
  if (markdown && markdown[1] === markdown[2]) text = markdown[1];
  let parsed;
  try { parsed = new URL(text); }
  catch (_) { throw new Error("Enter an absolute HTTP(S) Live URL."); }
  if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) {
    throw new Error("Enter an absolute HTTP(S) Live URL without credentials.");
  }
  return text;
}

function f002RenderTabletParameterFields(composer) {
  const host = composer.querySelector("#f002TabletVisualParameters");
  const command = composer.querySelector("#f002TabletCommand")?.value || "";
  if (!host) return;
  if (["TABLET_PREPARE", "TABLET_PLAY"].includes(command)) {
    host.innerHTML = `
      <div class="form-grid two">
        <label>Content
          <select id="f002TabletContentMode">
            <option value="media">Media number</option>
            <option value="cue">Tablet Cue ID</option>
          </select>
        </label>
        <label id="f002TabletMediaWrap">Media number<input id="f002TabletMediaNumber" type="number" min="1" step="1" value="1"></label>
        <label id="f002TabletCueWrap" class="hidden">Tablet Cue ID<input id="f002TabletCueID" dir="ltr" placeholder="tablet-cue-id"></label>
      </div>`;
    const mode = host.querySelector("#f002TabletContentMode");
    mode?.addEventListener("change", () => {
      const cue = mode.value === "cue";
      host.querySelector("#f002TabletMediaWrap")?.classList.toggle("hidden", cue);
      host.querySelector("#f002TabletCueWrap")?.classList.toggle("hidden", !cue);
    });
    return;
  }
  if (command === "TABLET_OVERLAY_PLAY") {
    host.innerHTML = `<div class="form-grid two"><label>Overlay media number<input id="f002TabletOverlayMedia" type="number" min="1" step="1" value="1"></label></div>`;
    return;
  }
  if (command === "TABLET_OVERLAY_CLEAR") {
    host.innerHTML = `<div class="form-grid two"><label>Dissolve (ms)<input id="f002TabletDissolve" type="number" min="0" max="10000" step="1" value="0"></label></div>`;
    return;
  }
  if (command === "TABLET_LIVE_SHOW") {
    host.innerHTML = `
      <div class="form-grid two">
        <label>Live source type
          <select id="f002TabletLiveMode">
            <option value="key">Media key</option>
            <option value="url">Direct URL</option>
          </select>
        </label>
        <label id="f002TabletLiveKeyWrap">Media key<input id="f002TabletLiveKey" dir="ltr" placeholder="camera-main"></label>
        <label id="f002TabletLiveURLWrap" class="hidden">Live URL<input id="f002TabletLiveURL" dir="ltr" placeholder="Paste an absolute Live URL"></label>
        <label id="f002TabletLiveFlashWrap" class="hidden"><input id="f002TabletLiveFlash" type="checkbox"> Use camera flash for this Live</label>
      </div>`;
    const mode = host.querySelector("#f002TabletLiveMode");
    mode?.addEventListener("change", () => {
      const direct = mode.value === "url";
      host.querySelector("#f002TabletLiveKeyWrap")?.classList.toggle("hidden", direct);
      host.querySelector("#f002TabletLiveURLWrap")?.classList.toggle("hidden", !direct);
      host.querySelector("#f002TabletLiveFlashWrap")?.classList.toggle("hidden", !direct);
    });
    return;
  }
  if (command === "TABLET_BRIGHTNESS_SET") {
    host.innerHTML = `<div class="form-grid two"><label>Brightness %<input id="f002TabletBrightness" type="number" min="5" max="100" step="1" value="100"></label></div>`;
    return;
  }
  if (command === "TABLET_ORIENTATION_SET") {
    host.innerHTML = `<div class="form-grid two"><label>Orientation<select id="f002TabletOrientation"><option value="AUTO">AUTO</option><option value="PORTRAIT">PORTRAIT</option><option value="LANDSCAPE">LANDSCAPE</option></select></label></div>`;
    return;
  }
  if (command === "TABLET_VIDEO_SCALE_SET") {
    host.innerHTML = `<div class="form-grid two"><label>Video scale<select id="f002TabletVideoScale"><option value="FIT">FIT</option><option value="CROP">CROP</option><option value="FULL">FULL</option></select></label></div>`;
    return;
  }
  if (command === "TABLET_LIVE_ROTATION_SET") {
    host.innerHTML = `<div class="form-grid two"><label>Live rotation<select id="f002TabletLiveRotation"><option value="0">0°</option><option value="90">90°</option><option value="180">180°</option><option value="270">270°</option></select></label></div>`;
    return;
  }
  host.innerHTML = `<p class="muted">This Tablet command does not require parameters.</p>`;
}

function f002TabletVisualPayload(composer, command) {
  if (["TABLET_PREPARE", "TABLET_PLAY"].includes(command)) {
    const mode = composer.querySelector("#f002TabletContentMode")?.value || "media";
    if (mode === "cue") {
      const cueID = composer.querySelector("#f002TabletCueID")?.value.trim() || "";
      if (!cueID) throw new Error("Enter a Tablet Cue ID.");
      return { tablet_cue_id: cueID };
    }
    const mediaNumber = Number(composer.querySelector("#f002TabletMediaNumber")?.value || 0);
    if (!Number.isInteger(mediaNumber) || mediaNumber < 1) throw new Error("Media number must be a positive whole number.");
    return { media_number: mediaNumber };
  }
  if (command === "TABLET_OVERLAY_PLAY") {
    const mediaNumber = Number(composer.querySelector("#f002TabletOverlayMedia")?.value || 0);
    if (!Number.isInteger(mediaNumber) || mediaNumber < 1) throw new Error("Overlay media number must be a positive whole number.");
    return { media_number: mediaNumber };
  }
  if (command === "TABLET_OVERLAY_CLEAR") {
    const dissolve = Number(composer.querySelector("#f002TabletDissolve")?.value || 0);
    if (!Number.isInteger(dissolve) || dissolve < 0 || dissolve > 10000) throw new Error("Dissolve must be 0–10000 ms.");
    return { dissolve_ms: dissolve };
  }
  if (command === "TABLET_LIVE_SHOW") {
    const mode = composer.querySelector("#f002TabletLiveMode")?.value || "key";
    if (mode === "url") {
      const rawURL = f002NormalizeLiveURL(composer.querySelector("#f002TabletLiveURL")?.value);
      const parsed = new URL(rawURL);
      if (composer.querySelector("#f002TabletLiveFlash")?.checked) parsed.searchParams.set("flash", "1");
      else parsed.searchParams.delete("flash");
      return { url: parsed.toString() };
    }
    const mediaKey = composer.querySelector("#f002TabletLiveKey")?.value.trim() || "";
    if (!mediaKey) throw new Error("Enter a Live media key.");
    return { media_key: mediaKey };
  }
  if (command === "TABLET_BRIGHTNESS_SET") {
    const value = Number(composer.querySelector("#f002TabletBrightness")?.value || 0);
    if (!Number.isInteger(value) || value < 5 || value > 100) throw new Error("Brightness must be 5–100%.");
    return { brightness_percent: value };
  }
  if (command === "TABLET_ORIENTATION_SET") {
    return { orientation_mode: composer.querySelector("#f002TabletOrientation")?.value || "AUTO" };
  }
  if (command === "TABLET_VIDEO_SCALE_SET") {
    return { video_scale_mode: composer.querySelector("#f002TabletVideoScale")?.value || "FIT" };
  }
  if (command === "TABLET_LIVE_ROTATION_SET") {
    return { live_rotation_degrees: Number(composer.querySelector("#f002TabletLiveRotation")?.value || 0) };
  }
  return {};
}

function f002TabletComposerPayload(composer, command) {
  if (composer.querySelector("#f002TabletUseAdvanced")?.checked) {
    return f002TabletPayload(command, composer.querySelector("#f002TabletParameters")?.value);
  }
  return f002TabletVisualPayload(composer, command);
}

async function f002AddTabletAction(composer) {
  const message = composer.querySelector("#f002TabletComposerMessage");
  try {
    const deviceID = composer.querySelector("#f002TabletDevice")?.value || "";
    const commandType = composer.querySelector("#f002TabletCommand")?.value || "";
    if (!deviceID || !commandType) throw new Error("Choose a Tablet Player and command.");
    const payload = f002TabletComposerPayload(composer, commandType);
    const projectID = encodeURIComponent(state.project.project_id);
    const result = await api(`/api/v1/projects/${projectID}/tablet-controller/cue-actions`, {
      method: "POST",
      json: {
        device_ids: [deviceID],
        command_type: commandType,
        execution_mode: "PARALLEL_BARRIER",
        priority: "P1",
        payload,
      },
    });
    for (const action of result.actions || []) {
      addActionEditor({
        action_id: "",
        target_ref: action.target_ref,
        capability_key: action.capability_key,
        execution_mode: action.execution_mode,
        priority_class: action.priority,
        parameters: action.parameters || {},
        timeout_policy: {},
        error_policy: {},
        enabled: true,
      });
    }
    if (message) {
      message.textContent = (result.actions || []).length
        ? `Added ${result.actions.length} Tablet Action(s). Save the Cue to persist them.`
        : "No Tablet Action was returned.";
      message.className = (result.actions || []).length ? "message success" : "message warn";
    }
  } catch (error) {
    if (message) {
      message.textContent = errorMessage(error);
      message.className = "message error";
    }
  }
}

function f002LightingNodes() {
  return (state.f002Lighting?.nodes || []).filter((node) => node.enabled !== false);
}

function f002LightingChannels() {
  return f002LightingNodes().flatMap((node) => (node.channels || [])
    .filter((channel) => channel.alias)
    .map((channel) => ({ ...channel, node_id: node.device_id, node_name: node.display_name || node.device_id })));
}

function f002LightingCommandOptions() {
  return [
    ["LIGHTING_CHANNELS_FADE", "Fade channel"],
    ["LIGHTING_CHANNELS_SET", "Set channel immediately"],
    ["LIGHTING_BLACKOUT", "Blackout lighting node(s)"],
  ];
}

function f002RenderLightingFields(composer) {
  const host = composer.querySelector("#f002LightingParameters");
  const command = composer.querySelector("#f002LightingCommand")?.value || "LIGHTING_CHANNELS_FADE";
  if (!host) return;
  if (command === "LIGHTING_BLACKOUT") {
    host.innerHTML = `
      <div class="form-grid two">
        <label>Lighting node
          <select id="f002LightingNode">
            <option value="__all__">All configured lighting nodes</option>
            ${f002LightingNodes().map((node) => `<option value="${esc(node.device_id)}">${esc(node.display_name || node.device_id)}</option>`).join("")}
          </select>
        </label>
        <label>Fade to blackout (ms)<input id="f002LightingFade" type="number" min="0" max="600000" step="1" value="0"></label>
      </div>`;
    return;
  }
  host.innerHTML = `
    <div class="form-grid three">
      <label>Logical channel
        <select id="f002LightingChannel">
          <option value="">Choose a channel…</option>
          ${f002LightingChannels().map((channel) => `<option value="${esc(channel.alias)}">${esc(channel.alias)} · ${esc(channel.display_name || channel.channel_key)} · ${esc(channel.node_name)}</option>`).join("")}
        </select>
      </label>
      <label>Level %<input id="f002LightingLevel" type="number" min="0" max="100" step="1" value="0"></label>
      ${command === "LIGHTING_CHANNELS_FADE" ? `<label>Fade (ms)<input id="f002LightingFade" type="number" min="1" max="600000" step="1" value="1200"></label>` : ""}
    </div>`;
}

function f002LightingRequest(composer) {
  const command = composer.querySelector("#f002LightingCommand")?.value || "";
  if (command === "LIGHTING_BLACKOUT") {
    const selected = composer.querySelector("#f002LightingNode")?.value || "";
    const deviceIDs = selected === "__all__" ? f002LightingNodes().map((node) => node.device_id) : [selected].filter(Boolean);
    if (!deviceIDs.length) throw new Error("Choose at least one Lighting node.");
    const fadeMS = Number(composer.querySelector("#f002LightingFade")?.value || 0);
    if (!Number.isInteger(fadeMS) || fadeMS < 0 || fadeMS > 600000) throw new Error("Lighting blackout fade must be 0–600000 ms.");
    return { command_type: command, device_ids: deviceIDs, fade_ms: fadeMS };
  }
  const alias = composer.querySelector("#f002LightingChannel")?.value || "";
  if (!alias) throw new Error("Choose a logical Lighting channel.");
  const level = Number(composer.querySelector("#f002LightingLevel")?.value);
  if (!Number.isFinite(level) || level < 0 || level > 100) throw new Error("Lighting level must be 0–100%.");
  const request = { command_type: command, levels: { [alias]: level }, fade_ms: 0 };
  if (command === "LIGHTING_CHANNELS_FADE") {
    const fadeMS = Number(composer.querySelector("#f002LightingFade")?.value || 0);
    if (!Number.isInteger(fadeMS) || fadeMS < 1 || fadeMS > 600000) throw new Error("Lighting fade must be 1–600000 ms.");
    request.fade_ms = fadeMS;
  }
  return request;
}

async function f002AddLightingAction(composer) {
  const message = composer.querySelector("#f002LightingComposerMessage");
  try {
    const request = f002LightingRequest(composer);
    const projectID = encodeURIComponent(state.project.project_id);
    const result = await api(`/api/v1/projects/${projectID}/lighting-controller/cue-actions`, {
      method: "POST",
      json: { ...request, execution_mode: "PARALLEL_BARRIER" },
    });
    const actions = result.actions || [];
    if (!actions.length) throw new Error("No Lighting Action was returned.");
    for (const action of actions) {
      addActionEditor({
        action_id: "",
        target_ref: action.target_ref,
        capability_key: action.capability_key,
        execution_mode: action.execution_mode,
        priority_class: action.priority,
        parameters: action.parameters || {},
        timeout_policy: action.timeout_policy || {},
        error_policy: {},
        enabled: true,
      });
    }
    if (message) {
      message.textContent = `Added ${actions.length} Lighting Action(s). Save the Cue to persist them.`;
      message.className = "message success";
    }
  } catch (error) {
    if (message) {
      message.textContent = errorMessage(error);
      message.className = "message error";
    }
  }
}


function f002StageLaserDevices() {
  return (state.f002StageLasers || []).filter((device) =>
    device.enabled !== false &&
    device.protocol_version === "stagecore.device/2" &&
    device.profile_id === "stagecore.esp32-stagelaser"
  );
}

function f002StageLaserCommandOptions() {
  return [
    ["LASER_ARM", "Arm"],
    ["LASER_DISARM", "Disarm"],
    ["LASER_SET_ON", "Laser ON"],
    ["LASER_SET_OFF", "Laser OFF"],
    ["LASER_FLASH_START", "Flash Start"],
    ["LASER_FLASH_STOP", "Flash Stop"],
    ["LASER_SAFE_OFF", "Safe Off / Blackout"],
  ];
}

function f002RenderStageLaserFields(composer) {
  const host = composer.querySelector("#f002StageLaserParameters");
  const command = composer.querySelector("#f002StageLaserCommand")?.value || "LASER_SET_ON";
  if (!host) return;
  if (command === "LASER_FLASH_START") {
    host.innerHTML = `
      <div class="form-grid two">
        <label>Flash frequency (Hz)
          <input id="f002StageLaserFrequency" type="number" min="0.1" max="1" step="0.1" value="1">
        </label>
        <label>Flash duration (seconds)
          <input id="f002StageLaserDuration" type="number" min="0.1" max="60" step="0.1" value="8">
        </label>
      </div>
      <p class="muted">Mechanical relay V1 is limited to 0.1–1 Hz and 60 seconds. Flash timing runs locally on StageLaser.</p>`;
    return;
  }
  if (command === "LASER_SET_ON" || command === "LASER_SET_OFF") {
    host.innerHTML = `<p class="muted">Desired state is idempotent. StageCore sends SET ON / SET OFF — never a raw toggle.</p>`;
    return;
  }
  host.innerHTML = `<p class="muted">This StageLaser action has no parameters.</p>`;
}

function f002StageLaserRequest(composer) {
  const deviceID = composer.querySelector("#f002StageLaserDevice")?.value || "";
  const commandType = composer.querySelector("#f002StageLaserCommand")?.value || "";
  if (!deviceID || !commandType) throw new Error("Choose a StageLaser and action.");
  const request = {
    device_id: deviceID,
    command_type: commandType,
    execution_mode: "PARALLEL_BARRIER",
  };
  if (commandType === "LASER_FLASH_START") {
    const frequency = Number(composer.querySelector("#f002StageLaserFrequency")?.value);
    const seconds = Number(composer.querySelector("#f002StageLaserDuration")?.value);
    const duration = Math.round(seconds * 1000);
    if (!Number.isFinite(frequency) || frequency < 0.1 || frequency > 1) {
      throw new Error("StageLaser mechanical relay flash must be 0.1–1 Hz.");
    }
    if (!Number.isFinite(seconds) || seconds < 0.1 || seconds > 60 ||
        !Number.isSafeInteger(duration) || duration < 1 || duration > 60000) {
      throw new Error("StageLaser flash duration must be between 0.1 and 60 seconds.");
    }
    request.frequency_hz = frequency;
    request.duration_ms = duration;
  }
  return request;
}

async function f002AddStageLaserAction(composer) {
  const message = composer.querySelector("#f002StageLaserComposerMessage");
  try {
    const projectID = encodeURIComponent(state.project.project_id);
    const result = await api(`/api/v1/projects/${projectID}/stagelaser-controller/cue-actions`, {
      method: "POST",
      json: f002StageLaserRequest(composer),
    });
    const actions = result.actions || [];
    if (!actions.length) throw new Error("No StageLaser Action was returned.");
    for (const action of actions) {
      addActionEditor({
        action_id: "",
        target_ref: action.target_ref,
        capability_key: action.capability_key,
        execution_mode: action.execution_mode,
        priority_class: action.priority,
        parameters: action.parameters || {},
        timeout_policy: action.timeout_policy || {},
        error_policy: {},
        enabled: true,
      });
    }
    if (message) {
      message.textContent = `Added ${actions.length} StageLaser Action(s). Save the Cue to persist them.`;
      message.className = "message success";
    }
  } catch (error) {
    if (message) {
      message.textContent = errorMessage(error);
      message.className = "message error";
    }
  }
}

function f002InstallCueComposer() {
  if (!actionsEditor) return;
  document.getElementById("f002CueComposer")?.remove();

  const currentCueID = el("cueId")?.value || "";
  const sources = (state.cues || []).filter((cue) =>
    cue.cue_id !== currentCueID && Array.isArray(cue.actions) && cue.actions.length > 0
  );
  const installedAddons = state.f002InstalledAddons || new Set();
  const supportedAddons = [
    "stagecore.tablet-controller",
    "stagecore.lighting-controller",
    "stagecore.stagelaser-controller",
  ];
  // A fresh Hub has neither imported Cues nor installed Add-ons. Keep the
  // Cue editor focused on its core OSC/MIDI Action builder in that case.
  if (!sources.length && !supportedAddons.some((id) => installedAddons.has(id))) return;

  const composer = document.createElement("section");
  composer.id = "f002CueComposer";
  composer.className = "f002-builder f002-cue-composer";
  composer.innerHTML = `
    <section data-f002-import>
    <div class="f002-builder-head">
      <div>
        <strong>Compose from existing Cues</strong>
        <span>Copy already-authored Tablet, Lighting, OSC, MIDI, or other Actions into this mixed Cue. The source Cue stays unchanged.</span>
      </div>
    </div>
    <div class="f002-cue-import-row">
      <label>Source Cue
        <select id="f002ImportCue">
          <option value="">Choose a Cue…</option>
          ${sources.map((cue) => `<option value="${esc(cue.cue_id)}">${esc(cue.display_label || "—")} · ${esc(cue.name)} · ${Number(cue.actions?.length || 0)} action(s)</option>`).join("")}
        </select>
      </label>
      <button id="f002ImportCueActions" class="button" type="button" ${sources.length ? "" : "disabled"}>Import actions</button>
    </div>
    <div id="f002CueComposerMessage" class="message hidden"></div>
    <p class="muted">Imported Actions are independent copies. Action IDs are regenerated when this Cue is saved, so later edits to the source Cue do not silently alter this mixed Cue.</p>
    </section>

    <section data-f002-extension="stagecore.tablet-controller">
    <hr>
    <div class="f002-builder-head">
      <div>
        <strong>Tablet Player Action</strong>
        <span>Add a canonical Tablet Action without typing target refs or capability keys.</span>
      </div>
    </div>
    <div class="form-grid two">
      <label>Tablet
        <select id="f002TabletDevice">
          <option value="">Choose a Tablet…</option>
          ${(state.f002Tablets || []).map((device) => `<option value="${esc(device.device_id)}">${esc(device.display_name || device.device_id)}</option>`).join("")}
        </select>
      </label>
      <label>Tablet command
        <select id="f002TabletCommand">
          ${f002TabletCommandOptions().map(([value, label]) => `<option value="${value}">${esc(label)}</option>`).join("")}
        </select>
      </label>
    </div>
    <div id="f002TabletVisualParameters"></div>
    <details>
      <summary>Advanced Tablet parameters</summary>
      <label class="check-row"><input id="f002TabletUseAdvanced" type="checkbox"> Use JSON override</label>
      <label>Parameters JSON
        <textarea id="f002TabletParameters" class="mono" rows="3">{}</textarea>
      </label>
    </details>
    <div class="toolbar">
      <button id="f002AddTabletAction" class="button" type="button" ${(state.f002Tablets || []).length ? "" : "disabled"}>+ Tablet Action</button>
    </div>
    <div id="f002TabletComposerMessage" class="message hidden"></div>
    <p class="muted">Common Tablet actions are visual. Advanced JSON is optional and only used when explicitly enabled.</p>
    </section>

    <section data-f002-extension="stagecore.lighting-controller">
    <hr>
    <div class="f002-builder-head">
      <div>
        <strong>Lighting Action</strong>
        <span>Add a canonical Lighting Action directly to this mixed Cue without creating a separate Lighting Cue first.</span>
      </div>
    </div>
    <div class="form-grid two">
      <label>Lighting command
        <select id="f002LightingCommand">
          ${f002LightingCommandOptions().map(([value, label]) => `<option value="${value}">${esc(label)}</option>`).join("")}
        </select>
      </label>
    </div>
    <div id="f002LightingParameters"></div>
    <div class="toolbar">
      <button id="f002AddLightingAction" class="button" type="button" ${f002LightingNodes().length ? "" : "disabled"}>+ Lighting Action</button>
    </div>
    <div id="f002LightingComposerMessage" class="message hidden"></div>
    <p class="muted">${f002LightingNodes().length ? "Uses the configured logical channel aliases and Lighting Node mapping." : "Configure a Lighting Node and logical channel aliases first."}</p>
    </section>

    <section data-f002-extension="stagecore.stagelaser-controller">
    <hr>
    <div class="f002-builder-head">
      <div>
        <strong>StageLaser Action</strong>
        <span>Add ARM, DISARM, desired ON/OFF, local Flash, or Safe Off without typing target refs, capability keys, IPs, URLs, or JSON.</span>
      </div>
    </div>
    <div class="form-grid two">
      <label>StageLaser
        <select id="f002StageLaserDevice">
          <option value="">Choose a StageLaser…</option>
          ${f002StageLaserDevices().map((device) => `<option value="${esc(device.device_id)}">${esc(device.display_name || device.device_id)}</option>`).join("")}
        </select>
      </label>
      <label>Action
        <select id="f002StageLaserCommand">
          ${f002StageLaserCommandOptions().map(([value, label]) => `<option value="${value}">${esc(label)}</option>`).join("")}
        </select>
      </label>
    </div>
    <div id="f002StageLaserParameters"></div>
    <div class="toolbar">
      <button id="f002AddStageLaserAction" class="button" type="button" ${f002StageLaserDevices().length ? "" : "disabled"}>+ StageLaser Action</button>
    </div>
    <div id="f002StageLaserComposerMessage" class="message hidden"></div>
    <p class="muted">${f002StageLaserDevices().length ? "Uses the authenticated Stage Device target and canonical laser.* capabilities." : "Assign an ACTIVE StageLaser to this Project first."}</p>
    </section>
  `;
  if (!sources.length) composer.querySelector("[data-f002-import]")?.remove();
  composer.querySelectorAll("[data-f002-extension]").forEach((section) => {
    if (!installedAddons.has(section.dataset.f002Extension)) section.remove();
  });
  // The first visible section should not start with a divider.
  composer.querySelector("section:first-child > hr")?.remove();
  actionsEditor.parentNode.insertBefore(composer, actionsEditor);

  composer.querySelector("#f002ImportCueActions")?.addEventListener("click", () => {
    const select = composer.querySelector("#f002ImportCue");
    const source = (state.cues || []).find((cue) => cue.cue_id === select?.value);
    const message = composer.querySelector("#f002CueComposerMessage");
    if (!source || !Array.isArray(source.actions) || source.actions.length === 0) {
      if (message) {
        message.textContent = "Choose a Cue that contains at least one Action.";
        message.className = "message warn";
      }
      return;
    }
    for (const action of source.actions) {
      addActionEditor({
        ...action,
        action_id: "",
        parameters: action.parameters ? JSON.parse(JSON.stringify(action.parameters)) : {},
        timeout_policy: action.timeout_policy ? JSON.parse(JSON.stringify(action.timeout_policy)) : {},
        error_policy: action.error_policy ? JSON.parse(JSON.stringify(action.error_policy)) : {},
      });
    }
    if (message) {
      message.textContent = `Imported ${source.actions.length} Action(s) from ${source.display_label || ""} ${source.name}. Save this Cue to create independent Action IDs.`;
      message.className = "message success";
    }
    if (select) select.value = "";
  });

  composer.querySelector("#f002TabletCommand")?.addEventListener("change", () => f002RenderTabletParameterFields(composer));
  f002RenderTabletParameterFields(composer);
  composer.querySelector("#f002AddTabletAction")?.addEventListener("click", () => f002AddTabletAction(composer));
  composer.querySelector("#f002LightingCommand")?.addEventListener("change", () => f002RenderLightingFields(composer));
  f002RenderLightingFields(composer);
  composer.querySelector("#f002AddLightingAction")?.addEventListener("click", () => f002AddLightingAction(composer));
  composer.querySelector("#f002StageLaserCommand")?.addEventListener("change", () => f002RenderStageLaserFields(composer));
  f002RenderStageLaserFields(composer);
  composer.querySelector("#f002AddStageLaserAction")?.addEventListener("click", () => f002AddStageLaserAction(composer));
}

openCueEditor = function f002OpenCueEditor(cue) {
  f002BaseOpenCueEditor(cue);
  f002EnhanceCueDialog();
  f002InstallTargetDatalist(state.f002Targets || []);
};

function f002ParseOSCParameters(raw) {
  let parsed;
  try { parsed = JSON.parse(raw || "{}"); }
  catch (_) { return null; }
  if (!parsed || typeof parsed.address !== "string" || !Array.isArray(parsed.arguments || [])) return null;
  const args = parsed.arguments || [];
  for (const arg of args) {
    if (!arg || !["string", "int32", "float32", "bool"].includes(arg.type)) return null;
  }
  return { address: parsed.address, arguments: args };
}

function f002ParseMIDIParameters(raw) {
  let parsed;
  try { parsed = JSON.parse(raw || "{}"); }
  catch (_) { return null; }
  const hasName = typeof parsed?.destination_name === "string" && parsed.destination_name.trim() !== "";
  const hasIndex = Number.isInteger(parsed?.destination_index) && parsed.destination_index >= 0;
  if (hasName === hasIndex || !Array.isArray(parsed?.bytes)) return null;
  const bytes = parsed.bytes;
  if (![2, 3].includes(bytes.length) || bytes.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return null;
  const status = bytes[0];
  if (status < 0x80 || status > 0xEF || bytes.slice(1).some((value) => value > 0x7F)) return null;
  const family = status & 0xF0;
  let message;
  if (family === 0x80 && bytes.length === 3) message = "note_off";
  else if (family === 0x90 && bytes.length === 3) message = "note_on";
  else if (family === 0xB0 && bytes.length === 3) message = "control_change";
  else if (family === 0xC0 && bytes.length === 2) message = "program_change";
  else return null;
  return {
    destinationMode: hasName ? "name" : "index",
    destinationName: hasName ? parsed.destination_name.trim() : "",
    destinationIndex: hasIndex ? parsed.destination_index : 0,
    message,
    channel: (status & 0x0F) + 1,
    data1: bytes[1],
    data2: bytes.length === 3 ? bytes[2] : 0,
  };
}

function f002MIDIDestinationsForTarget(targetRef) {
  const target = (state.f002Targets || []).find((item) => item.logical_name === targetRef);
  if (!target || String(target.logical_type || "").toUpperCase() !== "MACHINE_ROLE") return [];
  let roleID = "";
  try {
    const cfg = typeof target.configuration === "string"
      ? JSON.parse(target.configuration || "{}")
      : (target.configuration || {});
    roleID = String(cfg.machine_role_id || "").trim();
  } catch (_) {
    return [];
  }
  const role = (state.f002MachineRoles || []).find((item) => item.machine_role_id === roleID);
  const companionID = role?.assignment?.companion_id || "";
  const companion = (state.f002Companions || []).find((item) => item.companion_id === companionID);
  return Array.isArray(companion?.midi_destinations) ? companion.midi_destinations : [];
}

function f002MIDIStatus(message, channel) {
  const offset = Math.max(0, Math.min(15, Number(channel) - 1));
  switch (message) {
    case "note_off": return 0x80 + offset;
    case "note_on": return 0x90 + offset;
    case "control_change": return 0xB0 + offset;
    case "program_change": return 0xC0 + offset;
    default: return 0x90 + offset;
  }
}

function f002ParsePolicyObject(raw) {
  try {
    const value = JSON.parse(String(raw || "{}"));
    if (!value || Array.isArray(value) || typeof value !== "object") return null;
    return value;
  } catch (_) {
    return null;
  }
}

function f002ParseTimeoutPolicy(raw) {
  const policy = f002ParsePolicyObject(raw);
  if (!policy || Object.keys(policy).some((key) => !["timeout_ms", "start_delay_ms"].includes(key))) return null;
  const timeoutMS = Object.hasOwn(policy, "timeout_ms") ? policy.timeout_ms : 0;
  const startDelayMS = Object.hasOwn(policy, "start_delay_ms") ? policy.start_delay_ms : 0;
  if (!Number.isInteger(timeoutMS) || timeoutMS < 0 || !Number.isInteger(startDelayMS) || startDelayMS < 0 || startDelayMS > 600000) return null;
  return { timeoutMS, startDelayMS };
}

function f002ParseErrorPolicy(raw) {
  const policy = f002ParsePolicyObject(raw);
  if (!policy || Object.keys(policy).some((key) => !["on_error", "retry_before_dispatch", "require_application_ack"].includes(key))) return null;
  if (Object.keys(policy).length === 0) return { onError: "FAIL_CUE" };
  const onError = Object.hasOwn(policy, "on_error") ? policy.on_error : "CONTINUE";
  if (typeof onError !== "string" || !["FAIL_CUE", "CONTINUE"].includes(onError.trim().toUpperCase())) return null;
  if (["retry_before_dispatch", "require_application_ack"].some((key) => Object.hasOwn(policy, key) && typeof policy[key] !== "boolean")) return null;
  return { onError: onError.trim().toUpperCase(), retry: policy.retry_before_dispatch, requireACK: policy.require_application_ack };
}

function f002QLCArgument(value) {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error("Enter a mapped float from 0 to 1.");
  return {type: "float32", value};
}

function f002ArgumentRow(argument = { type: "string", value: "" }) {
  const row = document.createElement("div");
  row.className = "f002-argument-row";
  const extensions = Object.fromEntries(Object.entries(argument)
    .filter(([key]) => key !== "type" && key !== "value"));
  if (Object.keys(extensions).length) row.dataset.f002Metadata = JSON.stringify(extensions);
  row.innerHTML = `
    <select class="f002-argument-type" aria-label="OSC value type">
      <option value="string">Text</option>
      <option value="int32">Whole number</option>
      <option value="float32">Decimal number</option>
      <option value="bool">On / Off</option>
    </select>
    <span class="f002-argument-value"></span>
    <button class="button ghost f002-remove-argument" type="button">Remove</button>`;
  const type = row.querySelector(".f002-argument-type");
  type.value = argument.type || "string";

  const renderValue = (value) => {
    const holder = row.querySelector(".f002-argument-value");
    holder.innerHTML = "";
    let input;
    if (type.value === "bool") {
      input = document.createElement("select");
      input.innerHTML = '<option value="true">On / true</option><option value="false">Off / false</option>';
      input.value = value === false ? "false" : "true";
    } else {
      input = document.createElement("input");
      if (type.value === "int32") { input.type = "number"; input.step = "1"; input.min = "-2147483648"; input.max = "2147483647"; }
      else if (type.value === "float32") { input.type = "number"; input.step = "any"; }
      else { input.type = "text"; }
      input.value = value ?? "";
    }
    input.className = "f002-argument-input";
    input.required = true;
    holder.appendChild(input);
  };

  renderValue(argument.value);
  type.addEventListener("change", () => renderValue(type.value === "bool" ? true : ""));
  row.querySelector(".f002-remove-argument").addEventListener("click", () => row.remove());
  return row;
}

function f002ReadArgument(row) {
  const type = row.querySelector(".f002-argument-type").value;
  const raw = row.querySelector(".f002-argument-input").value;
  let extensions = {};
  try {
    const parsed = JSON.parse(row.dataset?.f002Metadata || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) extensions = parsed;
  } catch (_) { /* Ignore invalid UI-only metadata; authored value stays editable. */ }
  const value = type === "bool" ? raw === "true"
    : type === "int32" ? Number.parseInt(raw, 10)
      : type === "float32" ? Number(raw) : raw;
  return { ...extensions, type, value };
}

function f002EnhanceActionCard(card) {
  if (!card || card.dataset.f002Enhanced) return;
  card.dataset.f002Enhanced = "true";
  const capability = card.querySelector(".action-capability");
  const params = card.querySelector(".action-parameters");
  const target = card.querySelector(".action-target");
  const timeout = card.querySelector(".action-timeout");
  const errorPolicy = card.querySelector(".action-error");
  if (!capability || !params || !target || !timeout || !errorPolicy) return;

  target.setAttribute("list", "f002TargetList");
  f002EnsureCapabilityDatalist();
  capability.setAttribute("list", "f002CapabilityList");

  const rawParameters = params.value.trim();
  const parsedOSC = capability.value === "osc.send"
    ? (f002ParseOSCParameters(params.value) || (["", "{}"].includes(rawParameters) ? { address: "", arguments: [] } : null))
    : null;
  const parsedMIDI = capability.value === "midi.send"
    ? (f002ParseMIDIParameters(params.value) || (["", "{}"].includes(rawParameters)
      ? { destinationMode: "name", destinationName: "", destinationIndex: 0, message: "note_on", channel: 1, data1: 60, data2: 127 }
      : null))
    : null;
  const parsedTimeout = f002ParseTimeoutPolicy(timeout.value);
  const parsedErrorPolicy = f002ParseErrorPolicy(errorPolicy.value);
  const builder = document.createElement("section");
  builder.className = "f002-builder f002-action-builder";
  builder.innerHTML = `
    <div class="f002-builder-head"><div><strong>Action builder</strong><span>Choose the common visual path or keep the expert capability unchanged.</span></div>
      <label>Action type<select class="f002-action-kind"><option value="osc">Send OSC message</option><option value="midi">Send MIDI message</option><option value="advanced">Advanced capability</option></select></label>
    </div>
    <div class="f002-osc-action">
      <label>OSC address<input class="f002-osc-address" placeholder="/stagecore/go" pattern="/.*" title="OSC address must start with /"></label>
      <div class="f002-oscquery-browser">
        <button class="button ghost f002-oscquery-discover" type="button">Discover VDMX Controls</button>
        <select class="f002-oscquery-control hidden" aria-label="Published VDMX OSC Control"></select>
        <small class="muted f002-oscquery-message" role="status">Read-only discovery; keeps the existing OSC target and port unchanged.</small>
      </div>
      <div class="section-title-row"><div><strong>Values</strong><p class="muted">Optional OSC arguments in send order.</p></div><button class="button ghost f002-add-argument" type="button">+ Value</button></div>
      <div class="f002-arguments"></div>
      <details>
        <summary>QLC+ mapped fader (optional)</summary>
        <p class="muted">Use the OSC address and target port mapped in QLC+. This preset adds one normalized Float32 value to the draft.</p>
        <label>Mapped level (0–1)<input class="f002-qlc-level" type="number" min="0" max="1" step="any" value="0"></label>
        <button class="button ghost f002-qlc-apply" type="button">Set mapped fader value</button>
        <small class="muted f002-qlc-status" role="status"></small>
      </details>
    </div>
    <div class="f002-midi-action hidden">
      <div class="form-grid two">
        <label>Destination addressing<select class="f002-midi-destination-mode">
          <option value="name">Stable destination name</option>
          <option value="index">Legacy numeric index</option>
        </select></label>
        <label class="f002-midi-destination-name-field">MIDI destination name<input class="f002-midi-destination-name" placeholder="IAC Driver Bus 1" autocomplete="off"><datalist class="f002-midi-destination-list"></datalist><small class="muted f002-midi-destination-hint"></small></label>
        <label class="f002-midi-destination-index-field hidden">MIDI destination index<input class="f002-midi-destination" type="number" min="0" step="1" value="0"></label>
        <label>Message type<select class="f002-midi-message">
          <option value="note_on">Note On</option>
          <option value="note_off">Note Off</option>
          <option value="control_change">Control Change</option>
          <option value="program_change">Program Change</option>
        </select></label>
        <label>MIDI channel<input class="f002-midi-channel" type="number" min="1" max="16" step="1" value="1"></label>
        <label><span class="f002-midi-data1-label">Note (0–127)</span><input class="f002-midi-data1" type="number" min="0" max="127" step="1" value="60"></label>
        <label class="f002-midi-data2-field"><span class="f002-midi-data2-label">Velocity (0–127)</span><input class="f002-midi-data2" type="number" min="0" max="127" step="1" value="127"></label>
      </div>
      <p class="muted">Ableton Live: use MIDI Map mode and target the exact CoreMIDI/IAC destination name. Name addressing stays stable if CoreMIDI device ordering changes; legacy numeric index remains available for old Cues.</p>
    </div>
    <hr>
    <div class="f002-builder-head">
      <div><strong>Reliability</strong><span>Common Cue-engine timeout and failure behavior without JSON.</span></div>
    </div>
    <div class="form-grid two f002-reliability">
      <label>Timeout
        <select class="f002-timeout-kind">
          <option value="none">No timeout</option>
          <option value="1000">1 second</option>
          <option value="2000">2 seconds</option>
          <option value="5000">5 seconds</option>
          <option value="10000">10 seconds</option>
          <option value="custom">Custom milliseconds</option>
          <option value="advanced">Advanced JSON</option>
        </select>
      </label>
      <label class="f002-timeout-custom hidden">Custom timeout (ms)
        <input class="f002-timeout-ms" type="number" min="0" step="1" value="1000">
      </label>
      <label class="f002-delay-field">Action start delay (ms)
        <input class="f002-action-delay" type="number" min="0" max="600000" step="1" value="0">
      </label>
      <label class="check-row f002-retry-field"><input class="f002-retry-before-dispatch" type="checkbox"> Retry once if no dispatch occurred</label>
      <label class="check-row f002-ack-field"><input class="f002-require-app-ack" type="checkbox"> Require receiving application ACK</label>
      <label>On action failure
        <select class="f002-error-kind">
          <option value="FAIL_CUE">Fail Cue / stop following sequential work</option>
          <option value="CONTINUE">Continue Cue</option>
          <option value="advanced">Advanced JSON</option>
        </select>
      </label>
    </div>
    <p class="muted">Continue Cue is the Cue engine default. Explicit FAIL_CUE stops following sequential work. Advanced JSON is preserved unchanged when the policy contains fields this guided editor does not understand.</p>`;
  params.closest("label").parentNode.insertBefore(builder, params.closest("label"));

  const advanced = f002CreateDetails("Advanced action settings");
  const labels = [
    capability.closest("label"),
    card.querySelector(".action-mode")?.closest("label"),
    card.querySelector(".action-priority")?.closest("label"),
    params.closest("label"),
    card.querySelector(".action-timeout")?.closest("label"),
    card.querySelector(".action-error")?.closest("label"),
  ].filter(Boolean);
  card.appendChild(advanced);
  labels.forEach((label) => advanced.appendChild(label));

  const kind = builder.querySelector(".f002-action-kind");
  const oscPanel = builder.querySelector(".f002-osc-action");
  const midiPanel = builder.querySelector(".f002-midi-action");
  const address = builder.querySelector(".f002-osc-address");
  const argumentsNode = builder.querySelector(".f002-arguments");
  const discoverButton = builder.querySelector(".f002-oscquery-discover");
  const controlSelect = builder.querySelector(".f002-oscquery-control");
  const discoveryMessage = builder.querySelector(".f002-oscquery-message");
  let discoveredControls = [];
  discoverButton.addEventListener("click", async () => {
    discoverButton.disabled = true;
    discoveryMessage.textContent = "Discovering VDMX published controls…";
    controlSelect.classList.add("hidden");
    try {
      const projectID = encodeURIComponent(state.project.project_id);
      const dashboard = await api(`/api/v1/projects/${projectID}/dashboard`);
      const revisionID = dashboard.draft_revision?.revision_id;
      if (!revisionID) throw new Error("Create a Draft revision before discovering OSC controls.");
      const revision = encodeURIComponent(revisionID);
      const environments = await api(`/api/v1/projects/${projectID}/revisions/${revision}/execution-environments`);
      const vdmx = (environments.execution_environments || []).filter((item) =>
        item.adapter_key === "stagecore.adapter.vdmx" && item.machine_role_id);
      if (!vdmx.length) throw new Error("Bind a VDMX execution environment to a Machine Role first.");
      const environment = vdmx.length === 1 ? vdmx[0] : vdmx.find((item) =>
        window.confirm(`Discover controls from VDMX environment “${item.name}”?`));
      if (!environment) { discoveryMessage.textContent = "Discovery cancelled."; return; }
      const result = await api(
        `/api/v1/projects/${projectID}/revisions/${revision}/execution-environments/${encodeURIComponent(environment.execution_environment_id)}/oscquery/discover`,
        { method: "POST", json: {} }
      );
      if (result.status !== "COMPLETED") throw new Error(result.error_code || "Discovery unavailable");
      discoveredControls = (result.controls || []).filter((item) => item.path?.startsWith("/") && item.type);
      controlSelect.replaceChildren();
      const hint = document.createElement("option");
      hint.value = "";
      hint.textContent = "Select a published OSC control…";
      controlSelect.appendChild(hint);
      for (const item of discoveredControls) {
        const option = document.createElement("option");
        option.value = item.path;
        option.textContent = `${item.path} (${item.type})`;
        controlSelect.appendChild(option);
      }
      controlSelect.classList.toggle("hidden", !discoveredControls.length);
      discoveryMessage.textContent = `${discoveredControls.length} published control(s). Advertised UDP ${result.osc_port}; existing OSC target is not changed.`;
    } catch (error) {
      discoveryMessage.textContent = `VDMX discovery unavailable: ${error.message || error}`;
    } finally {
      discoverButton.disabled = false;
    }
  });
  controlSelect.addEventListener("change", () => {
    const control = discoveredControls.find((item) => item.path === controlSelect.value);
    if (!control) return;
    address.value = control.path;
    const type = ({ f: "float32", i: "int32", s: "string", T: "bool", F: "bool" })[control.type];
    if (type) {
      const existing = argumentsNode.querySelectorAll(".f002-argument-row");
      if (!existing.length) {
        const initial = type === "bool" ? (control.type === "T") : type === "string" ? "" :
          Number.isFinite(control.minimum) ? control.minimum : 0;
        argumentsNode.appendChild(f002ArgumentRow({ type, value: initial }));
      }
    }
    discoveryMessage.textContent = "OSC address selected. Review arguments and target before saving the Cue.";
  });

  const midiDestinationMode = builder.querySelector(".f002-midi-destination-mode");
  const midiDestinationNameField = builder.querySelector(".f002-midi-destination-name-field");
  const midiDestinationIndexField = builder.querySelector(".f002-midi-destination-index-field");
  const midiDestinationName = builder.querySelector(".f002-midi-destination-name");
  const midiDestinationList = builder.querySelector(".f002-midi-destination-list");
  const midiDestinationHint = builder.querySelector(".f002-midi-destination-hint");
  const midiDestination = builder.querySelector(".f002-midi-destination");
  const midiMessage = builder.querySelector(".f002-midi-message");
  const midiChannel = builder.querySelector(".f002-midi-channel");
  const midiData1 = builder.querySelector(".f002-midi-data1");
  const midiData2 = builder.querySelector(".f002-midi-data2");
  const midiData1Label = builder.querySelector(".f002-midi-data1-label");
  const midiData2Label = builder.querySelector(".f002-midi-data2-label");
  const midiData2Field = builder.querySelector(".f002-midi-data2-field");
  const timeoutKind = builder.querySelector(".f002-timeout-kind");
  const timeoutCustom = builder.querySelector(".f002-timeout-custom");
  const timeoutMS = builder.querySelector(".f002-timeout-ms");
  const errorKind = builder.querySelector(".f002-error-kind");

  kind.value = parsedOSC ? "osc" : parsedMIDI ? "midi" : "advanced";
  if (parsedOSC) {
    address.value = parsedOSC.address;
    parsedOSC.arguments.forEach((argument) => argumentsNode.appendChild(f002ArgumentRow(argument)));
  }
  if (parsedMIDI) {
    midiDestinationMode.value = parsedMIDI.destinationMode || "name";
    midiDestinationName.value = parsedMIDI.destinationName || "";
    midiDestination.value = String(parsedMIDI.destinationIndex || 0);
    midiMessage.value = parsedMIDI.message;
    midiChannel.value = String(parsedMIDI.channel);
    midiData1.value = String(parsedMIDI.data1);
    midiData2.value = String(parsedMIDI.data2);
  }

  if (!parsedTimeout) {
    timeoutKind.value = "advanced";
  } else if (parsedTimeout.timeoutMS === 0) {
    timeoutKind.value = "none";
  } else if ([1000, 2000, 5000, 10000].includes(parsedTimeout.timeoutMS)) {
    timeoutKind.value = String(parsedTimeout.timeoutMS);
    timeoutMS.value = String(parsedTimeout.timeoutMS);
  } else {
    timeoutKind.value = "custom";
    timeoutMS.value = String(parsedTimeout.timeoutMS);
  }
  errorKind.value = parsedErrorPolicy?.onError || "advanced";
  const delay = builder.querySelector(".f002-action-delay");
  const retry = builder.querySelector(".f002-retry-before-dispatch");
  const appACK = builder.querySelector(".f002-require-app-ack");
  delay.value = String(parsedTimeout?.startDelayMS ?? 0);
  retry.checked = parsedErrorPolicy?.retry === true;
  appACK.checked = parsedErrorPolicy?.requireACK === true;

  const refreshMIDIDestinations = () => {
    const names = f002MIDIDestinationsForTarget(target.value);
    const listID = midiDestinationList.id || `f002-midi-dest-${Math.random().toString(36).slice(2)}`;
    midiDestinationList.id = listID;
    midiDestinationName.setAttribute("list", listID);
    midiDestinationList.innerHTML = names.map((name) => `<option value="${esc(name)}"></option>`).join("");
    if (midiDestinationHint) {
      midiDestinationHint.textContent = names.length
        ? `${names.length} destination(s) reported by the assigned Companion.`
        : "No MIDI destination inventory is currently reported for this target; you may type the exact CoreMIDI/IAC name.";
    }
  };

  const renderMIDIFields = () => {
    refreshMIDIDestinations();
    const message = midiMessage.value;
    const program = message === "program_change";
    const control = message === "control_change";
    const nameMode = midiDestinationMode.value === "name";
    midiDestinationNameField.classList.toggle("hidden", !nameMode);
    midiDestinationIndexField.classList.toggle("hidden", nameMode);
    midiDestinationName.required = nameMode && kind.value === "midi";
    midiDestination.required = !nameMode && kind.value === "midi";
    midiData1Label.textContent = program ? "Program (0–127)" : control ? "Controller (0–127)" : "Note (0–127)";
    midiData2Label.textContent = control ? "Value (0–127)" : "Velocity (0–127)";
    midiData2Field.classList.toggle("hidden", program);
    midiData2.required = !program && kind.value === "midi";
  };

  const renderReliabilityFields = () => {
    const custom = timeoutKind.value === "custom";
    timeoutCustom.classList.toggle("hidden", !custom);
    timeoutMS.required = custom;
    delay.disabled = timeoutKind.value === "advanced";
    retry.disabled = appACK.disabled = errorKind.value === "advanced";
    if (timeoutKind.value === "advanced" || errorKind.value === "advanced") advanced.open = true;
  };

  const applyKind = () => {
    const osc = kind.value === "osc";
    const midi = kind.value === "midi";
    oscPanel.classList.toggle("hidden", !osc);
    midiPanel.classList.toggle("hidden", !midi);
    advanced.open = !(osc || midi) || timeoutKind.value === "advanced" || errorKind.value === "advanced";
    address.required = osc;
    midiMessage.required = midi;
    midiChannel.required = midi;
    midiData1.required = midi;
    if (osc) capability.value = "osc.send";
    if (midi) capability.value = "midi.send";
    renderMIDIFields();
    renderReliabilityFields();
  };
  kind.addEventListener("change", applyKind);
  target.addEventListener("change", renderMIDIFields);
  target.addEventListener("input", renderMIDIFields);
  midiDestinationMode.addEventListener("change", renderMIDIFields);
  midiMessage.addEventListener("change", renderMIDIFields);
  timeoutKind.addEventListener("change", applyKind);
  errorKind.addEventListener("change", applyKind);
  builder.querySelector(".f002-qlc-apply").addEventListener("click", () => {
    const status = builder.querySelector(".f002-qlc-status");
    try {
      if (!address.value.trim().startsWith("/")) throw new Error("Enter the mapped QLC+ OSC address first.");
      const level = builder.querySelector(".f002-qlc-level").valueAsNumber;
      const argument = f002QLCArgument(level);
      if (argumentsNode.children.length && !window.confirm("Replace the existing OSC arguments with the mapped QLC+ float?")) return;
      argumentsNode.replaceChildren(f002ArgumentRow(argument));
      status.textContent = "Mapped value set. Review the target before saving.";
    } catch (error) {
      status.textContent = error.message;
    }
  });
  builder.querySelector(".f002-add-argument").addEventListener("click", () => argumentsNode.appendChild(f002ArgumentRow()));
  applyKind();
}

function f002MergeUnknownActionFields(raw, knownFields, replacement) {
  let parsed;
  try { parsed = JSON.parse(String(raw || "{}")); }
  catch (_) { return replacement; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return replacement;
  const known = new Set(knownFields);
  const extensions = Object.fromEntries(Object.entries(parsed).filter(([key]) => !known.has(key)));
  return { ...extensions, ...replacement };
}

function f002SyncActionCard(card) {
  if (!card?.dataset.f002Enhanced) return;
  const timeout = card.querySelector(".action-timeout");
  const errorPolicy = card.querySelector(".action-error");
  const timeoutKind = card.querySelector(".f002-timeout-kind");
  const errorKind = card.querySelector(".f002-error-kind");
  if (timeout && timeoutKind && timeoutKind.value !== "advanced") {
    const policy = {};
    if (timeoutKind.value !== "none") {
      policy.timeout_ms = timeoutKind.value === "custom"
        ? Number.parseInt(card.querySelector(".f002-timeout-ms")?.value || "", 10)
        : Number.parseInt(timeoutKind.value, 10);
    }
    const delayMS = Number(card.querySelector(".f002-action-delay")?.value || 0);
    if (delayMS) policy.start_delay_ms = delayMS;
    timeout.value = JSON.stringify(policy, null, 2);
  }
  if (errorPolicy && errorKind && errorKind.value !== "advanced") {
    const policy = {on_error: errorKind.value};
    if (card.querySelector(".f002-retry-before-dispatch")?.checked) policy.retry_before_dispatch = true;
    if (card.querySelector(".f002-require-app-ack")?.checked) policy.require_application_ack = true;
    errorPolicy.value = JSON.stringify(policy, null, 2);
  }

  const kind = card.querySelector(".f002-action-kind");
  if (!kind || kind.value === "advanced") return;
  const capability = card.querySelector(".action-capability");
  const params = card.querySelector(".action-parameters");
  if (kind.value === "osc") {
    const address = card.querySelector(".f002-osc-address").value.trim();
    const args = [...card.querySelectorAll(".f002-argument-row")].map(f002ReadArgument);
    capability.value = "osc.send";
    params.value = JSON.stringify(f002MergeUnknownActionFields(params.value,
      ["address", "arguments"], { address, arguments: args }), null, 2);
    return;
  }
  if (kind.value === "midi") {
    const destinationMode = card.querySelector(".f002-midi-destination-mode").value;
    const destinationName = card.querySelector(".f002-midi-destination-name").value.trim();
    const destinationIndex = Number.parseInt(card.querySelector(".f002-midi-destination").value, 10);
    const message = card.querySelector(".f002-midi-message").value;
    const channel = Number.parseInt(card.querySelector(".f002-midi-channel").value, 10);
    const data1 = Number.parseInt(card.querySelector(".f002-midi-data1").value, 10);
    const data2 = Number.parseInt(card.querySelector(".f002-midi-data2").value, 10);
    const bytes = [f002MIDIStatus(message, channel), data1];
    if (message !== "program_change") bytes.push(data2);
    capability.value = "midi.send";
    const replacement = destinationMode === "name"
      ? { destination_name: destinationName, bytes }
      : { destination_index: destinationIndex, bytes };
    params.value = JSON.stringify(f002MergeUnknownActionFields(params.value,
      ["destination_name", "destination_index", "bytes"], replacement), null, 2);
  }
}

addActionEditor = function f002AddActionEditor(action = null) {
  f002BaseAddActionEditor(action);
  const cards = actionsEditor.querySelectorAll(".action-editor");
  f002EnhanceActionCard(cards[cards.length - 1]);
  f002InstallTargetDatalist(state.f002Targets || []);
};

cueForm.addEventListener("submit", () => {
  actionsEditor.querySelectorAll(".action-editor").forEach(f002SyncActionCard);
}, true);

f002ApplyNavigationLabels();
f002EnhanceCueDialog();
