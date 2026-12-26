"use strict";

const stagecoreSecurityShowAppBase = showApp;
const stagecoreSecurityShowLoginBase = showLogin;

showApp = function stagecoreSecurityShowApp() {
  stagecoreSecurityShowAppBase();
  const button = el("securityNav");
  if (button) button.classList.toggle("hidden", state.user?.role !== "OWNER");
};

showLogin = function stagecoreSecurityShowLogin(message = "") {
  const button = el("securityNav");
  if (button) button.classList.add("hidden");
  stagecoreSecurityShowLoginBase(message);
};

function securityResultKind(result) {
  if (result === "SUCCESS") return "good";
  if (result === "REJECTED") return "warn";
  if (result === "FAILED") return "bad";
  return "neutral";
}

async function securityLoad() {
  const {user, csrf, page, navigation, securityGeneration} = state;
  const current = () => state.user === user && state.csrf === csrf && state.page === page &&
    state.navigation === navigation && state.securityGeneration === securityGeneration;
  const [secrets, users, permissions, audit, pairing, companions] = await Promise.all([
    api("/api/v1/security/secrets"),
    api("/api/v1/security/users"),
    api("/api/v1/security/plugins/permissions?plugin_id=stagecore.osc"),
    api("/api/v1/security/audit?limit=100"),
    api("/api/v1/security/companions/pairing/pending"),
    api("/api/v1/security/companions"),
  ]);
  if (!current()) return null;
  let projectAccess = null;
  try {
    const preview = await api("/api/v1/project-access/cutover-preview");
    if (current() && preview?.enforced === false) {
      const projectList = await api("/api/v1/projects");
      projectAccess = { projects: projectList.projects || [], enforced: false };
    }
  } catch (_) {
    // The grant routes stay absent from production until the complete Project
    // ACL cutover is approved. Keep Security usable when opt-in routes are off.
  }
  return {
    secrets: secrets.secrets || [],
    users: users.users || [],
    permissions: permissions.permissions || [],
    audit: audit.records || [],
    pendingPairing: pairing.requests || [],
    companions: companions.companions || [],
    projectAccess,
  };
}

function securityRoleOptions(selected) {
  return ["OWNER", "TECHNICIAN", "OPERATOR", "VIEWER"]
    .map((role) => `<option value="${role}" ${role === selected ? "selected" : ""}>${role}</option>`)
    .join("");
}

function securityProjectAccessLevelOptions(role, enabled, currentLevel = "") {
  const labels = {
    VIEW: "View",
    EDIT: "Edit",
    OPERATE: "Operate",
    MANAGE: "Manage",
    NONE: "No Project access",
    CUSTOM: "Custom fine-grained permissions",
  };
  const allowed = securityAllowedLevels(role, enabled);
  const knownCurrent = Object.prototype.hasOwnProperty.call(labels, currentLevel) ? currentLevel : "";
  const currentUnavailable = knownCurrent && !allowed.includes(knownCurrent);
  const placeholder = currentUnavailable
    ? `<option value="${knownCurrent}" selected disabled>${labels[knownCurrent]} (current)</option>`
    : knownCurrent ? "" : `<option value="" selected disabled>Choose a level</option>`;
  return placeholder + allowed.map((level) =>
    `<option value="${level}" ${level === knownCurrent ? "selected" : ""}>${labels[level]}</option>`
  ).join("");
}

function securityAllowedLevels(role, enabled) {
  const scopedOperator = role === "OPERATOR" || role === "TECHNICIAN";
  return !enabled || (!scopedOperator && role !== "VIEWER") ? ["NONE"]
    : role === "VIEWER" ? ["VIEW", "NONE"]
      : ["VIEW", "EDIT", "OPERATE", "MANAGE", "NONE"];
}

function securityProjectAccessLevelDescription(level) {
  const descriptions = {
    VIEW: "View Project information and read assigned media.",
    EDIT: "View, edit Project/Cues, and upload media.",
    OPERATE: "Run Rehearsal/SHOW, STOP and Emergency Blackout, and control assigned lighting/audio.",
    MANAGE: "Edit and operate; publish Snapshots, configure devices, manage media, rename Projects, and export Capsules. Only the Owner can grant access or manage memberships.",
    NONE: "Remove this account's Project membership and grants.",
    CUSTOM: "This account has fine-grained custom permissions. Use the qualified grant API to inspect or change individual capabilities.",
  };
  return descriptions[level] || "Load the current access level before making a change.";
}

async function renderSecurity() {
  if (state.page !== "security") return;
  const {user, csrf, navigation} = state;
  const generation = state.securityGeneration = (state.securityGeneration || 0) + 1;
  const sameSession = () => state.user === user && state.csrf === csrf && state.user?.role === "OWNER";
  const current = () => sameSession() && state.navigation === navigation && state.page === "security" && generation === state.securityGeneration;
  if (state.user?.role !== "OWNER") {
    content.innerHTML = `<div class="empty">OWNER authorization is required for Security administration.</div>`;
    return;
  }
  let model;
  try {
    model = await securityLoad();
  } catch (error) {
    if (current()) {
      content.innerHTML = "";
      throw error;
    }
    return;
  }
  if (!current() || !model) return;
  const trustedCompanions = model.companions.filter((companion) => companion.trust_state === "TRUSTED");
  const historicalCompanions = model.companions.filter((companion) => companion.trust_state !== "TRUSTED");
  const projectAccessAvailable = model.projectAccess?.enforced === false;
  const projectAccessUsers = model.users.filter((user) => user.role !== "OWNER");
  content.innerHTML = `
    <div class="page-head">
      <div><p class="eyebrow">HUB SECURITY</p><h1>Security operations</h1><p>Secrets, users, first-party Plugin permissions and append-oriented audit records stay local to this Hub.</p></div>
      <div class="toolbar"><button id="renewSession" class="button" type="button">Renew local session</button><button id="refreshSecurity" class="button" type="button">Refresh</button></div>
    </div>

    <div class="grid cards">
      <article class="card">
        <p class="eyebrow">SECRET STORE</p><h2>Credential references</h2>
        <p class="muted">Values are encrypted at rest and never displayed after entry.</p>
        <form id="createSecretForm" class="form-grid two" style="margin-top:14px">
          <label>Logical name<input id="newSecretName" placeholder="pjlink-main-password" required></label>
          <label>Secret value<input id="newSecretValue" type="password" autocomplete="new-password" required></label>
          <button class="button primary" type="submit">Create secret</button>
        </form>
        <div class="actions-editor" style="margin-top:14px">
          ${model.secrets.length ? model.secrets.map((secret) => `
            <div class="action-editor secret-row" data-name="${esc(secret.logical_name)}">
              <div class="section-title-row"><div><strong>${esc(secret.reference)}</strong><p class="muted">Updated ${esc(fmtDate(secret.updated_at))}</p></div><div class="toolbar"><button class="button rotate-secret" type="button">Rotate</button><button class="button ghost delete-secret" type="button">Delete</button></div></div>
            </div>`).join("") : `<div class="empty">No secrets stored.</div>`}
        </div>
      </article>

      <article class="card">
        <p class="eyebrow">FIRST-PARTY PLUGIN</p><h2>OSC permissions</h2>
        <p class="muted">Revoking a required permission blocks new executions and SHOW Preflight without changing the published Snapshot.</p>
        <div class="actions-editor" style="margin-top:14px">
          ${model.permissions.length ? model.permissions.map((grant) => `
            <label class="action-editor check-row permission-row" data-plugin="${esc(grant.plugin_id)}" data-permission="${esc(grant.permission)}">
              <input class="permission-toggle" type="checkbox" ${grant.granted ? "checked" : ""}> <span><strong>${esc(grant.permission)}</strong><br><span class="muted">${grant.granted ? "Granted" : "Revoked"} · ${esc(grant.updated_by || "system")}</span></span>
            </label>`).join("") : `<div class="empty">No first-party permission records.</div>`}
        </div>
      </article>
    </div>

    <article class="card" style="margin-top:16px">
      <div class="section-title-row"><div><p class="eyebrow">LOCAL USERS</p><h2>Accounts and emergency session revocation</h2></div></div>
      <form id="createUserForm" class="form-grid three" style="margin-top:14px">
        <label>Username<input id="newUsername" required></label>
        <label>Password<input id="newUserPassword" type="password" autocomplete="new-password" minlength="12" required></label>
        <label>Role<select id="newUserRole">${securityRoleOptions("VIEWER")}</select></label>
        <button class="button primary" type="submit">Create user</button>
      </form>
      <div class="actions-editor" style="margin-top:14px">
        ${model.users.map((user) => `
          <div class="action-editor user-row" data-user-id="${esc(user.user_id)}">
            <div class="section-title-row"><div><strong>${esc(user.username)}</strong><p class="muted mono">${esc(user.user_id)}</p></div>${pill(user.enabled ? "ENABLED" : "DISABLED", user.enabled ? "good" : "bad")}</div>
            <div class="form-grid three" style="margin-top:10px">
              <label>Role<select class="user-role">${securityRoleOptions(user.role)}</select></label>
              <label class="check-row"><input class="user-enabled" type="checkbox" ${user.enabled ? "checked" : ""}> Enabled</label>
              <button class="button ghost revoke-user-sessions" type="button">Emergency revoke sessions</button>
            </div>
          </div>`).join("")}
      </div>
      ${projectAccessAvailable ? `
        <section class="action-editor" style="margin-top:16px">
          <div class="section-title-row"><div><p class="eyebrow">PROJECT ACCESS · QUALIFICATION ONLY</p><h3>Project permissions</h3></div>${pill("PREPARED · NOT ENFORCED", "warn")}</div>
          <p class="muted">These grants are stored by the opt-in qualification API but are not enforced by this Hub. Do not rely on them to restrict Project, Cue, Vault, device, or Show access. A separate reviewed cutover is required.</p>
          ${model.projectAccess.projects.length && projectAccessUsers.length ? `
            <form id="projectAccessGrantForm" class="form-grid three" style="margin-top:12px">
              <label>Project<select id="projectAccessProject" required><option value="" selected disabled>Choose a Project</option>${model.projectAccess.projects.map((project) => `<option value="${esc(project.project_id)}">${esc(project.name)}</option>`).join("")}</select></label>
              <label>Account<select id="projectAccessUser" required><option value="" selected disabled>Choose an account</option>${projectAccessUsers.map((user) => `<option value="${esc(user.user_id)}" data-role="${esc(user.role)}" data-enabled="${String(!!user.enabled)}">${esc(user.username)} · ${esc(user.role)}${user.enabled ? "" : " · disabled"}</option>`).join("")}</select></label>
              <label>Access level<select id="projectAccessLevel" disabled required><option value="" selected disabled>Load current access first</option></select></label>
              <div class="toolbar"><button id="loadProjectAccess" class="button ghost" type="button">Load current access</button><button id="saveProjectAccess" class="button primary" type="submit" disabled>Save prepared access</button></div>
            </form>
            <p id="projectAccessLevelDescription" class="muted" aria-live="polite" style="margin-top:8px">Load the current access level before making a change.</p>
            <p id="projectAccessCurrent" class="muted" role="status" aria-live="polite" style="margin-top:10px">Select a Project and account, then load current access.</p>
          ` : `<div class="empty" style="margin-top:12px">An account and Project are required to review prepared grants.</div>`}
        </section>` : ""}
    </article>

    <article class="card" style="margin-top:16px">
      <div class="section-title-row">
        <div><p class="eyebrow">COMPANION TRUST</p><h2>Trusted Companions</h2></div>
        <div class="toolbar">${pill(`TRUSTED ${trustedCompanions.length}`, trustedCompanions.length ? "good" : "neutral")}</div>
      </div>
      <p class="muted">Only currently trusted Companion identities count here. Revoked and untrusted identities remain preserved in Security history.</p>
      <h3 style="margin-top:16px">Pending pairing</h3>
      <p class="muted">Pairing request IDs stay internal. Match the code shown on the physical device before approving trust.</p>
      <div class="actions-editor" style="margin-top:14px">
        ${model.pendingPairing.length ? model.pendingPairing.map((request) => `
          <div class="action-editor pairing-request-row" data-pairing-request="${esc(request.request_id)}">
            <div class="section-title-row">
              <div>
                <strong>${esc(request.display_name || request.companion_id)}</strong>
                <p class="muted">${esc(request.platform || "unknown")} ${esc(request.version || "")} · expires ${esc(fmtDate(request.expires_at))}</p>
                <p class="muted mono">${esc(request.companion_id)}</p>
              </div>
              ${pill("PENDING", "warn")}
            </div>
            <div class="form-grid two" style="margin-top:10px">
              <label>Pairing code<input class="pairing-code" autocomplete="off" spellcheck="false" required></label>
              <button class="button approve-pairing-request" type="button">Approve pairing</button>
            </div>
          </div>`).join("") : `<div class="empty">No pending Companion pairing requests.</div>`}
      </div>
      <div class="actions-editor" style="margin-top:14px">
        ${trustedCompanions.length ? trustedCompanions.map((companion) => `
          <div class="action-editor companion-inventory-row" data-companion-id="${esc(companion.companion_id)}">
            <div class="section-title-row">
              <div>
                <strong>${esc(companion.display_name || companion.hostname || companion.companion_id)}</strong>
                <p class="muted">${esc(companion.hostname || "—")} · ${esc(companion.platform || "unknown")} ${esc(companion.version || "")} · last seen ${esc(fmtDate(companion.last_seen_at))}</p>
                <p class="muted mono">${esc(companion.companion_id)}</p>
              </div>
              <div class="toolbar">${pill(companion.trust_state || "UNKNOWN", companion.trust_state === "TRUSTED" ? "good" : companion.trust_state === "REVOKED" ? "bad" : "warn")}${pill(companion.readiness || "UNKNOWN", companion.readiness === "READY" ? "good" : companion.readiness === "OFFLINE" ? "bad" : "warn")}</div>
            </div>
            <p class="muted">Capabilities: ${esc((companion.capabilities || []).join(", ") || "—")}</p>
            ${companion.machine_role ? `<p class="muted">Machine Role: <strong>${esc(companion.machine_role.display_name || companion.machine_role.role_key)}</strong> · ${esc(companion.machine_role.role_key)} · ${esc(companion.assignment?.state || "")}</p>` : '<p class="muted">Machine Role: unassigned</p>'}
          </div>`).join("") : '<div class="empty">No trusted Companion identities.</div>'}
      </div>

      <details class="action-editor" style="margin-top:14px">
        <summary><strong>History / removed devices</strong> · ${historicalCompanions.length}</summary>
        <p class="muted" style="margin-top:10px">Revoked and untrusted identities are excluded from the trusted count but retained for pairing, key and security audit history.</p>
        <div class="actions-editor" style="margin-top:10px">
          ${historicalCompanions.length ? historicalCompanions.map((companion) => `
            <div class="action-editor companion-history-row" data-companion-id="${esc(companion.companion_id)}">
              <div class="section-title-row">
                <div>
                  <strong>${esc(companion.display_name || companion.hostname || companion.companion_id)}</strong>
                  <p class="muted">${esc(companion.hostname || "—")} · ${esc(companion.platform || "unknown")} ${esc(companion.version || "")} · last seen ${esc(fmtDate(companion.last_seen_at))}</p>
                  <p class="muted mono">${esc(companion.companion_id)}</p>
                </div>
                <div class="toolbar">${pill(companion.trust_state || "UNKNOWN", companion.trust_state === "REVOKED" ? "bad" : "warn")}</div>
              </div>
            </div>`).join("") : '<div class="empty">No revoked or untrusted Companion history.</div>'}
        </div>
      </details>

      <form id="companionRevokeForm" class="form-grid two" style="margin-top:14px">
        <label>Companion
          <select id="revokeCompanionID" required>
            <option value="">Choose a Companion…</option>
            ${trustedCompanions.map((companion) => `<option value="${esc(companion.companion_id)}">${esc(companion.display_name || companion.hostname || companion.companion_id)} · ${esc(companion.hostname || companion.companion_id)}</option>`).join("")}
          </select>
        </label>
        <label>Emergency reason<input id="revokeCompanionReason" required></label>
        <button class="button ghost" type="submit" ${trustedCompanions.length ? "" : "disabled"}>Emergency revoke Companion</button>
      </form>
    </article>

    <article class="card" style="margin-top:16px">
      <div class="section-title-row"><div><p class="eyebrow">SECURITY AUDIT</p><h2>Latest security records</h2></div><span class="muted">${model.audit.length} shown</span></div>
      <div class="actions-editor" style="margin-top:14px">
        ${model.audit.length ? model.audit.map((record) => `
          <div class="action-editor">
            <div class="section-title-row"><div><strong>${esc(record.event_type)}</strong><p class="muted">${esc(fmtDate(record.occurred_at))} · ${esc(record.actor_username || "system")}</p></div>${pill(record.result, securityResultKind(record.result))}</div>
            <p class="muted" style="margin-top:8px">${esc(record.resource_type || "")}${record.resource_id ? ` · ${esc(record.resource_id)}` : ""}${record.reason ? ` · ${esc(record.reason)}` : ""}</p>
          </div>`).join("") : `<div class="empty">No security audit records yet.</div>`}
      </div>
    </article>`;

  el("refreshSecurity").addEventListener("click", () => current() && renderSecurity().catch(securityError));
  el("renewSession").addEventListener("click", async event => {
    if (!current() || event.currentTarget.disabled) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const renewed = await api("/api/v1/auth/renew", { method: "POST" });
      if (!sameSession()) return;
      state.csrf = renewed.csrf_token;
      sessionStorage.setItem("stagecore_csrf", state.csrf);
      state.user = renewed.user;
      if (state.page !== "security" || state.navigation !== navigation) return;
      await renderSecurity();
      setMessage(globalMessage, "Local session renewed; the previous session credential is revoked.", "good");
    } catch (error) {
      if (current()) {
        button.disabled = false;
        securityError(error);
      }
    }
  });
  const projectAccessForm = el("projectAccessGrantForm");
  if (projectAccessForm) {
    const projectSelect = el("projectAccessProject");
    const userSelect = el("projectAccessUser");
    const levelSelect = el("projectAccessLevel");
    const loadButton = el("loadProjectAccess");
    const saveButton = el("saveProjectAccess");
    const levelDescription = el("projectAccessLevelDescription");
    const currentStatus = el("projectAccessCurrent");
    let version = 0;
    let loaded = null;
    let saving = false;
    const selectedUser = () => projectAccessUsers.find(item => item.user_id === userSelect.value);
    const matches = request => current() && request.version === version &&
      request.project === projectSelect.value && request.account === userSelect.value;
    const allowed = level => {
      const account = selectedUser();
      return account && securityAllowedLevels(account.role, account.enabled).includes(level);
    };
    const canSave = () => !!loaded && !saving && matches(loaded) && allowed(levelSelect.value);
    const fingerprint = (result, request) => {
      if (result.project_id !== request.project || result.user_id !== request.account ||
          result.enforced !== false || result.phase !== "PREPARED_NOT_ENFORCED" ||
          !["NONE", "VIEW", "EDIT", "OPERATE", "MANAGE", "CUSTOM"].includes(result.access_level) ||
          (result.permissions != null && (!Array.isArray(result.permissions) ||
            result.permissions.some(permission => typeof permission !== "string")))) {
        throw new Error("Unexpected access response. Reload the selected Project and account.");
      }
      return JSON.stringify([result.access_level, [...(result.permissions || [])].sort()]);
    };
    const reset = message => {
      ++version;
      loaded = null;
      levelSelect.disabled = saveButton.disabled = true;
      levelSelect.innerHTML = `<option value="" selected disabled>Load current access first</option>`;
      levelDescription.textContent = securityProjectAccessLevelDescription("");
      currentStatus.textContent = message;
      loadButton.disabled = saving;
    };
    const changed = () => reset("Selection changed. Load access again.");
    projectSelect.addEventListener("change", changed);
    userSelect.addEventListener("change", changed);
    levelSelect.addEventListener("change", () => {
      if (!current() || saving) return;
      levelDescription.textContent = securityProjectAccessLevelDescription(levelSelect.value);
      saveButton.disabled = !canSave();
    });
    loadButton.addEventListener("click", async () => {
      if (!current() || loadButton.disabled || saving) return;
      const project = projectSelect.value;
      const account = userSelect.value;
      const user = selectedUser();
      if (!user || !model.projectAccess.projects.some(item => item.project_id === project)) {
        reset("Choose both a Project and account first.");
        return;
      }
      const focus = loadButton.ownerDocument?.activeElement === loadButton;
      reset("Loading current access…");
      const request = {project, account, version,
        path: `/api/v1/projects/${encodeURIComponent(project)}/access/users/${encodeURIComponent(account)}`};
      loadButton.disabled = true;
      try {
        const access = await api(request.path);
        if (!matches(request)) return;
        request.baseline = fingerprint(access, request);
        levelSelect.innerHTML = securityProjectAccessLevelOptions(user.role, user.enabled, access.access_level);
        levelSelect.disabled = false;
        loaded = request;
        levelDescription.textContent = securityProjectAccessLevelDescription(levelSelect.value);
        currentStatus.textContent = `Current: ${access.access_level}. Fine-grained permissions: ${(access.permissions || []).join(", ") || "none"}. Stored grants are not enforced.`;
        saveButton.disabled = !canSave();
        if (focus) levelSelect.focus();
      } catch (error) {
        if (matches(request)) reset(errorMessage(error));
      } finally {
        if (matches(request)) loadButton.disabled = false;
      }
    });
    projectAccessForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (!canSave()) return;
      const request = loaded;
      const level = levelSelect.value;
      const projectName = model.projectAccess.projects.find(item => item.project_id === request.project).name;
      if (!confirm(`Store ${level} access for this account? ${projectName} / ${selectedUser().username}. These grants remain PREPARED_NOT_ENFORCED and do not restrict this Hub.`)) return;
      if (!canSave() || request !== loaded || levelSelect.value !== level) return;
      const focus = saveButton.ownerDocument?.activeElement === saveButton;
      saving = loadButton.disabled = saveButton.disabled = levelSelect.disabled = true;
      let submitted = false;
      try {
        // Catch a stale review early. The Hub checks this set again inside
        // the write transaction, including when the reviewed set is empty.
        const latest = await api(request.path);
        if (!matches(request)) return;
        if (fingerprint(latest, request) !== request.baseline || levelSelect.value !== level || !allowed(level)) {
          reset("Access changed. Reload and review before saving.");
          return;
        }
        submitted = true;
        const result = await api(request.path, {
          method: "PUT", json: { access_level: level, expected_permissions: latest.permissions || [] },
        });
        if (!matches(request)) return;
        const stored = fingerprint(result, request);
        if (result.access_level !== level) {
          reset("Stored access differs from the request. Reload and review.");
          return;
        }
        request.baseline = stored;
        levelSelect.value = level;
        currentStatus.textContent = `Saved ${level}. PREPARED_NOT_ENFORCED. Fine-grained permissions: ${(result.permissions || []).join(", ") || "none"}.`;
      } catch (error) {
        if (!matches(request)) return;
        if (submitted && error.status === 409 && error.payload?.error_code === "PROJECT_ACCESS_CHANGED") {
          reset("Access changed. Reload and review before saving.");
          return;
        }
        const uncertain = submitted && (!error.status || error.status >= 500 ||
          error.payload?.effect_may_have_been_committed || error.payload?.effect_may_be_committed);
        reset(uncertain ? "Access may have been saved. Reload current access before trying again." : errorMessage(error));
      } finally {
        saving = false;
        if (current()) loadButton.disabled = false;
        if (matches(request)) {
          levelSelect.disabled = false;
          saveButton.disabled = !canSave();
          if (focus && !saveButton.disabled) saveButton.focus();
        }
      }
    });
  }
  // A response may only refresh the view that started the operation.
  // Keep emergency controls independent from unrelated pending edits.
  const submitChange = async (control, path, options, onSuccess) => {
    if (!current() || control.disabled) return;
    control.disabled = true;
    try {
      await api(path, options);
      if (!current()) return;
      onSuccess?.();
    } catch (error) {
      if (!current()) return;
      securityError(error);
      control.disabled = false;
      if (!control.matches?.(".user-role, .user-enabled, .permission-toggle")) return;
      // For switches, reconcile with the saved value instead of guessing
      // whether an interrupted request was committed.
    }
    await renderSecurity().catch(securityError);
  };
  el("createSecretForm").addEventListener("submit", event => {
    event.preventDefault();
    if (!current()) return;
    const input = el("newSecretValue");
    return submitChange(event.currentTarget.querySelector("button"), "/api/v1/security/secrets", {
      method: "POST", json: { logical_name: el("newSecretName").value.trim(), value: input.value },
    }, () => { input.value = ""; });
  });
  content.querySelectorAll(".rotate-secret").forEach(button => button.addEventListener("click", () => {
    if (!current() || button.disabled) return;
    const name = button.closest(".secret-row").dataset.name;
    const value = prompt(`New value for secret:${name}`);
    if (value) return submitChange(button, `/api/v1/security/secrets/${encodeURIComponent(name)}`, { method: "PUT", json: { value } });
  }));
  content.querySelectorAll(".delete-secret").forEach(button => button.addEventListener("click", () => {
    if (!current() || button.disabled) return;
    const name = button.closest(".secret-row").dataset.name;
    if (!confirm(`Delete secret:${name}? Published configuration will keep the reference and Preflight will BLOCK until it is restored.`)) return;
    return submitChange(button, `/api/v1/security/secrets/${encodeURIComponent(name)}`, { method: "DELETE" });
  }));
  content.querySelectorAll(".permission-toggle").forEach(toggle => toggle.addEventListener("change", () => {
    const row = toggle.closest(".permission-row");
    return submitChange(toggle, `/api/v1/security/plugins/${encodeURIComponent(row.dataset.plugin)}/permissions/${encodeURIComponent(row.dataset.permission)}`, { method: "PUT", json: { granted: toggle.checked } });
  }));
  el("createUserForm").addEventListener("submit", event => {
    event.preventDefault();
    if (!current()) return;
    const input = el("newUserPassword");
    return submitChange(event.currentTarget.querySelector("button"), "/api/v1/security/users", {
      method: "POST", json: { username: el("newUsername").value.trim(), password: input.value, role: el("newUserRole").value },
    }, () => { input.value = ""; });
  });
  content.querySelectorAll(".user-role").forEach(select => select.addEventListener("change", () => {
    const userID = select.closest(".user-row").dataset.userId;
    return submitChange(select, `/api/v1/security/users/${encodeURIComponent(userID)}/role`, { method: "PUT", json: { role: select.value } });
  }));
  content.querySelectorAll(".user-enabled").forEach(toggle => toggle.addEventListener("change", () => {
    const userID = toggle.closest(".user-row").dataset.userId;
    return submitChange(toggle, `/api/v1/security/users/${encodeURIComponent(userID)}/enabled`, { method: "PUT", json: { enabled: toggle.checked } });
  }));
  content.querySelectorAll(".revoke-user-sessions").forEach(button => button.addEventListener("click", () => {
    if (!current() || button.disabled) return;
    const row = button.closest(".user-row");
    const reason = prompt("Emergency revocation reason");
    if (!reason || !confirm("Revoke all active sessions for this user now? This remains available during SHOW.")) return;
    return submitChange(button, `/api/v1/security/users/${encodeURIComponent(row.dataset.userId)}/revoke-sessions`, { method: "POST", json: { reason, confirm: "REVOKE" } });
  }));
  content.querySelectorAll(".approve-pairing-request").forEach(button => button.addEventListener("click", () => {
    if (!current() || button.disabled) return;
    const row = button.closest(".pairing-request-row");
    const requestID = row?.dataset.pairingRequest || "";
    const code = row?.querySelector(".pairing-code")?.value.trim() || "";
    if (!requestID || !code) {
      setMessage(globalMessage, "Enter the pairing code shown on the physical device.", "warn");
      return;
    }
    return submitChange(button, "/api/v1/security/companions/pairing/approve", { method: "POST", json: { request_id: requestID, pairing_code: code } });
  }));
  el("companionRevokeForm").addEventListener("submit", event => {
    event.preventDefault();
    if (!current()) return;
    const companionID = el("revokeCompanionID").value.trim();
    const reason = el("revokeCompanionReason").value.trim();
    if (!companionID || !reason || !confirm("Emergency revoke this Companion identity? Affected Machine Roles will lose READY state.")) return;
    return submitChange(event.currentTarget.querySelector("button"), `/api/v1/security/companions/${encodeURIComponent(companionID)}/revoke`, { method: "POST", json: { reason, confirm: "REVOKE" } });
  });
}

function securityError(error) {
  setMessage(globalMessage, errorMessage(error), "error");
}

const securityNav = el("securityNav");
if (securityNav) {
  securityNav.addEventListener("click", async () => {
    setPage("security");
    document.querySelectorAll(".nav-button").forEach((button) => button.classList.remove("active"));
    securityNav.classList.add("active");
    setMessage(globalMessage, "");
    try { await renderSecurity(); }
    catch (error) { securityError(error); }
  });
}
