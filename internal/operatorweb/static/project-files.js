"use strict";

// The Project Files UI is progressive enhancement. Its navigation is hidden
// unless the separately opted-in, browser-authenticated, Project-scoped
// availability endpoint succeeds. No old global /projects or raw-hash Vault
// API is used as a fallback.
const scFileCopy = {
  nav: { en: "Files", "ar-IQ": "الملفات" },
  title: { en: "Project Files", "ar-IQ": "ملفات المشروع" },
  eyebrow: { en: "PROJECT MEDIA", "ar-IQ": "وسائط المشروع" },
  description: { en: "Files stay inside this Project's Vault-backed workspace.", "ar-IQ": "الملفات تبقى ضمن مساحة هذا المشروع المرتبطة بالـVault." },
  refresh: { en: "Refresh", "ar-IQ": "تحديث" },
  search: { en: "Search files", "ar-IQ": "ابحث بالملفات" },
  searchPlaceholder: { en: "Name or original filename", "ar-IQ": "اسم الملف أو الاسم الأصلي" },
  searchButton: { en: "Search", "ar-IQ": "بحث" },
  clearSearch: { en: "Clear", "ar-IQ": "مسح" },
  first: { en: "First page", "ar-IQ": "الصفحة الأولى" },
  previous: { en: "Previous page", "ar-IQ": "الصفحة السابقة" },
  page: { en: "Page", "ar-IQ": "الصفحة" },
  retry: { en: "Retry listing", "ar-IQ": "إعادة تحميل الملفات" },
  loading: { en: "Loading files…", "ar-IQ": "جاري تحميل الملفات…" },
  uploading: { en: "Uploading…", "ar-IQ": "جاري الرفع…" },
  invalidSize: { en: "Choose a nonempty file up to 1 GiB.", "ar-IQ": "اختار ملف غير فارغ حجمه لحد 1 غيغابايت." },
  next: { en: "Next page", "ar-IQ": "الصفحة التالية" },
  download: { en: "Download", "ar-IQ": "تنزيل" },
  name: { en: "Name", "ar-IQ": "الاسم" },
  type: { en: "Type", "ar-IQ": "النوع" },
  size: { en: "Size", "ar-IQ": "الحجم" },
  policy: { en: "Storage policy", "ar-IQ": "سياسة التخزين" },
  usage: { en: "File-version size total", "ar-IQ": "إجمالي أحجام نسخ الملفات" },
  usageHint: {
    en: "Logical bytes across file versions; shared Vault content may be physically stored once.",
    "ar-IQ": "الحجم المنطقي لنسخ الملفات؛ قد يُخزّن محتوى Vault المشترك فعلياً مرة واحدة.",
  },
  showing: { en: "Showing", "ar-IQ": "المعروض" },
  entries: { en: "entries", "ar-IQ": "عنصر" },
  pageCategories: { en: "Types on this page:", "ar-IQ": "الأنواع بهذه الصفحة:" },
  empty: { en: "No media is registered for this Project yet.", "ar-IQ": "ماكو ملفات وسائط مسجّلة لهذا المشروع لحد الآن." },
  emptySearch: { en: "No files match this search.", "ar-IQ": "ماكو ملفات تطابق البحث." },
  unavailable: { en: "This Project Files preview is unavailable or access was revoked. No cross-Project fallback is allowed.", "ar-IQ": "عرض ملفات المشروع غير متاح أو تم سحب الصلاحية. ماكو وصول بديل إلى ملفات المشاريع الأخرى." },
  pagination: { en: "This Project has more than 500 files. Cursor pagination must be enabled before listing them.", "ar-IQ": "هذا المشروع بيه أكثر من 500 ملف. لازم تفعيل عرض الصفحات حتى تنعرض القائمة بأمان." },
  other: { en: "Other", "ar-IQ": "أخرى" },
  upload: { en: "Upload file", "ar-IQ": "رفع ملف" },
  chooseFile: { en: "Choose a file", "ar-IQ": "اختار ملف" },
  assetName: { en: "Workspace name (optional)", "ar-IQ": "اسم الملف داخل المشروع (اختياري)" },
  uploadLimit: { en: "Up to 1 GiB per file. Uploads stream into managed Vault storage.", "ar-IQ": "لحد 1 غيغابايت للملف. الرفع ينحفظ تدريجياً بخزن Vault المُدار." },
  uploadUncertain: { en: "The upload may have been saved. Check the project files before uploading again.", "ar-IQ": "يمكن الملف انحفظ. تحقق من ملفات المشروع قبل رفعه مرة ثانية." },
  uploadFailed: { en: "The file could not be uploaded. Check access and available storage, then retry.", "ar-IQ": "تعذر رفع الملف. تحقق من الصلاحية ومساحة الخزن وجرب مرة ثانية." },
};
function scFileT(key) {
  const locale = el("languageSelect")?.value === "en" ? "en" : "ar-IQ";
  return scFileCopy[key]?.[locale] || scFileCopy[key]?.en || key;
}

const scFilesNav = document.createElement("button");
scFilesNav.type = "button";
scFilesNav.id = "projectFilesNav";
scFilesNav.className = "nav-button hidden";
scFilesNav.dataset.page = "files";
scFilesNav.textContent = scFileT("nav");
document.querySelector('#workspaceNav [data-page="cues"]')?.insertAdjacentElement("afterend", scFilesNav);

let scFilesProbeGeneration = 0;
let scFilesRenderGeneration = 0;
let scFilesScope;

function scFilesScopeFor(projectID) {
  if (!scFilesScope || scFilesScope.projectID !== projectID ||
      scFilesScope.user !== state.user || scFilesScope.csrf !== state.csrf) {
    if (state.page === "files") content.innerHTML = "";
    scFilesNav.classList.add("hidden");
    scFilesScope = {projectID, user: state.user, csrf: state.csrf, search: ""};
  }
  return scFilesScope;
}

function scFilesScopeIsCurrent(scope) {
  return scope === scFilesScope && scope.user === state.user && scope.csrf === state.csrf &&
    scope.projectID === state.project?.project_id;
}

async function scFilesUpdateForProject(projectID) {
  const scope = scFilesScopeFor(projectID);
  const generation = ++scFilesProbeGeneration;
  scFilesNav.classList.add("hidden");
  if (!projectID || !state.user) return;
  try {
    // The endpoint returns 204 only for this live account's media.read grant.
    await api(`/api/v1/projects/${encodeURIComponent(projectID)}/files/availability`);
    if (generation !== scFilesProbeGeneration || state.project?.project_id !== projectID || !scFilesScopeIsCurrent(scope)) return;
    scFilesNav.classList.remove("hidden");
  } catch (error) {
    if (generation !== scFilesProbeGeneration || !scFilesScopeIsCurrent(scope)) return;
    if ([401, 403, 404].includes(error?.status)) {
      // Discard any listing still in flight when read access is denied.
      ++scFilesRenderGeneration;
      scope.search = "";
      scope.page = null;
      scope.revocation = {};
      if (state.page === "files") showScopedFilesUnavailable();
    }
    // Includes 404 (feature disabled, Project absent or denied), 401 revoked,
    // and transport failure: fail closed, without exposing Project metadata.
  }
}

function scFilesUploadState(scope) {
  if (!scFilesScopeIsCurrent(scope) || state.page !== "files" ||
      !scope.page || scope.page.navigation !== state.navigation) return;
  const button = el("projectFileUploadButton");
  if (!button) return;
  button.disabled = !!scope.uploading || !!scope.uncertain;
  button.textContent = scFileT(scope.uploading ? "uploading" : "upload");
  const notice = el("projectFileUploadNotice");
  if (notice) notice.textContent = scope.uncertain ? scFileT("uploadUncertain") : "";
}

async function renderScopedProjectFiles(cursor = "", rawSearch, previous = []) {
  const generation = ++scFilesRenderGeneration;
  const projectID = state.project?.project_id;
  const scope = scFilesScopeFor(projectID);
  if (!projectID || !scope.user || state.page !== "files") return;
  const {navigation} = state;
  const {revocation, uncertain} = scope;
  const active = () => scFilesScopeIsCurrent(scope) && state.page === "files" &&
    state.navigation === navigation && scope.revocation === revocation;
  const current = () => generation === scFilesRenderGeneration && active();
  const search = String(rawSearch ?? scope.search).trim();
  scope.search = search;
  scope.page = {cursor, previous, navigation};
  content.innerHTML = `<p role="status">${esc(scFileT("loading"))}</p>`;
  try {
    const base = `/api/v1/projects/${encodeURIComponent(projectID)}/files`;
    const query = new URLSearchParams({page_size: "100", cursor});
    if (search) query.set("q", search);
    const payload = await api(`${base}?${query}`);
    if (!current()) return;
    const workspace = payload?.workspace;
    if (payload?.scoped !== true || workspace?.project_id !== projectID ||
        !Array.isArray(workspace.files) ||
        (workspace.next_cursor && (typeof workspace.next_cursor !== "string" ||
          workspace.next_cursor === cursor || previous.includes(workspace.next_cursor)))) throw new Error("Invalid scoped Project Files response");

    // Only a listing started after an uncertain POST can release the retry lock.
    if (uncertain && scope.uncertain === uncertain) scope.uncertain = null;
    const rows = workspace.files;
    const counts = { AUDIO: 0, VIDEO: 0, IMAGE: 0, OTHER: 0 };
    for (const item of rows) {
      counts[Object.hasOwn(counts, item.category) ? item.category : "OTHER"]++;
    }
    const humanSize = (value) => {
      const bytes = Number(value);
      if (!Number.isFinite(bytes) || bytes < 0) return "—";
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KiB`;
      if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MiB`;
      return `${(bytes / 1073741824).toFixed(2)} GiB`;
    };
    const table = rows.length
      ? `<div class="table-wrap"><table>
          <thead><tr><th>${esc(scFileT("name"))}</th><th>${esc(scFileT("type"))}</th>
            <th>${esc(scFileT("size"))}</th><th>${esc(scFileT("policy"))}</th></tr></thead>
          <tbody>${rows.map((item) => `<tr>
            <td><strong>${esc(item.media_asset_name)}</strong><br>
              <small class="muted">${esc(item.original_filename || "—")}</small></td>
            <td>${pill(item.category === "OTHER" ? scFileT("other") : item.category)}</td>
            <td>${esc(humanSize(item.size_bytes))}</td>
            <td>${esc(item.asset_policy)}${payload.download_available === true && item.content_version_id && item.asset_policy !== "REFERENCE_ONLY"
              ? `<br><a download href="${esc(`${base}/${encodeURIComponent(item.content_version_id)}/download`)}">${esc(scFileT("download"))}</a>` : ""}</td>
          </tr>`).join("")}</tbody></table></div>`
      : `<div class="empty">${esc(scFileT(search ? "emptySearch" : "empty"))}</div>`;

    content.innerHTML = `
      <div class="page-head">
        <div><p class="eyebrow">${esc(scFileT("eyebrow"))}</p>
          <h1>${esc(scFileT("title"))}</h1><p>${esc(scFileT("description"))}</p></div>
        <button id="refreshScopedFiles" class="button" type="button">${esc(scFileT("refresh"))}</button>
      </div>
      <section class="card" style="margin-bottom:14px">
        <div class="section-title-row">
          <h2>${esc(workspace.project_name)}</h2>
          ${pill(`${scFileT("showing")} ${rows.length} / ${esc(String(workspace.match_count ?? workspace.entry_count ?? rows.length))} ${scFileT("entries")}`, "neutral")}
        </div>
        <div class="toolbar" style="margin-top:12px">
          ${pill(`${scFileT("usage")}: ${humanSize(workspace.logical_bytes)}`, "neutral")}
          <span class="muted">${esc(scFileT("pageCategories"))}</span>
          ${["AUDIO","VIDEO","IMAGE","OTHER"].map((kind) => pill(`${kind}: ${counts[kind]}`)).join("")}
        </div>
        <small class="muted">${esc(scFileT("usageHint"))}</small>
      </section>
      <section class="card">
        <form id="projectFileSearchForm" class="project-file-search-form">
          <label>${esc(scFileT("search"))}<input id="projectFileSearchInput" type="search" maxlength="128" value="${esc(search)}" placeholder="${esc(scFileT("searchPlaceholder"))}"></label>
          <button class="button" type="submit">${esc(scFileT("searchButton"))}</button>
          ${search ? `<button id="clearProjectFileSearch" class="button" type="button">${esc(scFileT("clearSearch"))}</button>` : ""}
        </form>
        ${payload.upload_available === true ? `<form id="projectFileUploadForm" class="project-file-upload-form">
          <label>${esc(scFileT("chooseFile"))}<input id="projectFileUploadInput" type="file" required></label>
          <label>${esc(scFileT("assetName"))}<input id="projectFileAssetName" type="text" maxlength="160"></label>
          <p class="muted">${esc(scFileT("uploadLimit"))}</p>
          <p id="projectFileUploadNotice" role="status" aria-live="polite"></p>
          <button id="projectFileUploadButton" class="button primary" type="submit">${esc(scFileT("upload"))}</button>
        </form>` : ""}
        ${table}
        ${previous.length || workspace.next_cursor ? `<nav class="toolbar scoped-files-pages" aria-label="${esc(scFileT("title"))}">
          ${previous.length ? `<button id="firstScopedFiles" class="button" type="button">${esc(scFileT("first"))}</button>
            <button id="previousScopedFiles" class="button" type="button">${esc(scFileT("previous"))}</button>` : ""}
          <span role="status">${esc(scFileT("page"))} ${previous.length + 1}</span>
          ${workspace.next_cursor ? `<button id="nextScopedFiles" class="button" type="button">${esc(scFileT("next"))}</button>` : ""}
        </nav>` : ""}
      </section>`;
    // The form is replaced on every search, while the POST can still be running.
    const button = el("projectFileUploadButton");
    scFilesUploadState(scope);
    el("projectFileUploadForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const file = el("projectFileUploadInput")?.files?.[0];
      if (!current() || payload.upload_available !== true || !file || !button ||
          button.disabled || scope.uploading || scope.uncertain) return;
      if (file.size <= 0 || file.size > 1024 ** 3) {
        setMessage(globalMessage, scFileT("invalidSize"), "error");
        return;
      }
      scope.uploading = true;
      scFilesUploadState(scope);
      let failure;
      try {
        await api(base, {
          method: "POST",
          headers: {
            "Content-Type": file.type || "application/octet-stream",
            "X-Project-File-Name": encodeURIComponent(file.name),
            "X-Project-Asset-Name": encodeURIComponent(el("projectFileAssetName")?.value || ""),
          },
          body: file,
        });
      } catch (error) {
        failure = error;
      } finally {
        scope.uploading = false;
      }
      if (!scFilesScopeIsCurrent(scope)) return;
      const uncertain = failure && (!failure.status || failure.status >= 500 || failure.status === 408 ||
        failure.payload?.effect_may_have_been_committed === true || failure.payload?.effect_may_be_committed === true);
      if (uncertain) scope.uncertain = {};
      scFilesUploadState(scope);
      if (!active()) return;
      if (failure?.status === 401) {
        ++scFilesProbeGeneration;
        ++scFilesRenderGeneration;
        scope.page = null;
        scope.search = "";
        scope.revocation = {};
        scFilesNav.classList.add("hidden");
        showScopedFilesUnavailable();
        return;
      }
      const denied = failure?.status === 403 || failure?.status === 404;
      if (failure && (current() || uncertain || denied)) {
        setMessage(globalMessage, uncertain ? scFileT("uploadUncertain") :
          errorMessage(failure) || scFileT("uploadFailed"), "error");
      }
      if (denied) {
        // Upload and read grants are independent. Recheck the latest search with a GET.
        content.innerHTML = "";
        await renderScopedProjectFiles();
      } else if (!failure && current()) {
        await renderScopedProjectFiles("", search);
      }
    });
    el("projectFileSearchForm")?.addEventListener("submit", (event) => {
      event.preventDefault();
      if (current()) renderScopedProjectFiles("", el("projectFileSearchInput")?.value || "");
    });
    el("clearProjectFileSearch")?.addEventListener("click", () => current() && renderScopedProjectFiles("", ""));
    el("firstScopedFiles")?.addEventListener("click", () => current() && renderScopedProjectFiles("", search));
    el("previousScopedFiles")?.addEventListener("click", () =>
      current() && previous.length && renderScopedProjectFiles(previous.at(-1), search, previous.slice(0, -1)));
    el("nextScopedFiles")?.addEventListener("click", (event) => {
      if (!current()) return;
      event.currentTarget.disabled = true;
      return renderScopedProjectFiles(workspace.next_cursor, search, [...previous, cursor]);
    });
    el("refreshScopedFiles")?.addEventListener("click", () => {
      if (current()) return renderScopedProjectFiles(cursor, search, previous);
    });
  } catch (error) {
    if (!current()) return;
    const denied = [401, 403, 404].includes(error.status);
    if (denied) {
      // An older availability response must not restore denied navigation.
      ++scFilesProbeGeneration;
      scope.search = "";
      scope.page = null;
      scope.revocation = {};
      scFilesNav.classList.add("hidden");
    }
    showScopedFilesUnavailable(error.payload?.error_code === "PROJECT_FILES_PAGINATION_REQUIRED", !denied);
    if (!denied) {
      el("retryScopedFiles")?.addEventListener("click", () => current() && renderScopedProjectFiles(cursor, search, previous));
      el("firstScopedFiles")?.addEventListener("click", () => current() && renderScopedProjectFiles("", search));
    }
  }
}

function showScopedFilesUnavailable(pagination = false, retry = false) {
  content.innerHTML = `<section class="card"><p class="muted">${esc(scFileT(pagination ? "pagination" : "unavailable"))}</p>
    ${retry ? `<div class="toolbar"><button class="button" id="retryScopedFiles" type="button">${esc(scFileT("retry"))}</button>
      <button class="button" id="firstScopedFiles" type="button">${esc(scFileT("first"))}</button></div>` : ""}</section>`;
}

scFilesNav.addEventListener("click", () => {
  if (scFilesNav.classList.contains("hidden")) return;
  navigate("files");
});
el("languageSelect")?.addEventListener("change", () => {
  scFilesNav.textContent = scFileT("nav");
  if (state.page !== "files" || !state.project) return;
  const page = scFilesScope && scFilesScopeIsCurrent(scFilesScope) ? scFilesScope.page : null;
  if (page && page.navigation === state.navigation) renderScopedProjectFiles(page.cursor, undefined, page.previous);
  else renderScopedProjectFiles();
});
