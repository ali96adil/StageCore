(async () => {
  async function report(locale) {
    const language = el("languageSelect");
    language.value = locale;
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === "en" ? "ltr" : "rtl";
    // Exercise the real scoped cursor API on the two-file fixture.
    const originalFetch = window.fetch;
    let paged = false;
    try {
      window.fetch = (path, options) => originalFetch.call(window,
        String(path).replace("page_size=100", "page_size=1"), options);
      await renderScopedProjectFiles("", "");
      const first = content.querySelector("tbody tr")?.innerText;
      el("nextScopedFiles")?.click();
      const advanced = await waitFor(() => el("previousScopedFiles") && content.querySelector("tbody tr")?.innerText !== first);
      el("previousScopedFiles")?.click();
      paged = advanced && await waitFor(() => el("nextScopedFiles") &&
        !el("previousScopedFiles") && content.querySelector("tbody tr")?.innerText === first);
    } finally {
      window.fetch = originalFetch;
    }
    await renderScopedProjectFiles("", "");
    const refresh = el("refreshScopedFiles");
    refresh?.focus();
    const rows = content.querySelectorAll("tbody tr");
    const searchInput = el("projectFileSearchInput");
    searchInput.value = "opening";
    el("projectFileSearchForm").dispatchEvent(new Event("submit", {cancelable: true}));
    const searchFinished = await waitFor(() => {
      const searchRows = content.querySelectorAll("tbody tr");
      return searchRows.length === 1 && content.innerText.includes(locale === "en" ? "Showing 1 / 1 entries" : "المعروض 1 / 1 عنصر");
    });
    const searchRows = content.querySelectorAll("tbody tr");
    const searchPassed = searchFinished && searchRows.length === 1 && searchRows[0].innerText.includes("opening.wav");
    el("clearProjectFileSearch")?.click();
    const clearFinished = await waitFor(() => content.querySelectorAll("tbody tr").length === 2);
    const restoredRefresh = el("refreshScopedFiles");
    restoredRefresh?.focus();
    const result = {
      status: paged && rows.length === 2 && searchPassed && clearFinished ? "PASS" : "FAIL",
      locale,
      rows: rows.length,
      search_rows: searchRows.length,
      search_match: searchPassed,
      search_cleared: clearFinished,
      text: content.innerText,
      html: content.innerHTML,
      rtl: document.documentElement.dir === "rtl",
      page_overflow: document.documentElement.scrollWidth > window.innerWidth,
      zoom_percent: Math.round(window.devicePixelRatio * 100),
      viewport_width: window.innerWidth,
      document_width: document.documentElement.scrollWidth,
      keyboard_focusable: !!restoredRefresh && document.activeElement === restoredRefresh,
      upload_form: !!el("projectFileUploadForm"),
      download_link: !!content.querySelector("a[download]"),
    };
    const screenshotResponse = await fetch("/project-files-browser-screenshot-ready", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({locale}),
    });
    if (!screenshotResponse.ok) throw new Error(`Project Files screenshot capture failed for ${locale}: ${screenshotResponse.status}`);
    await fetch("/project-files-browser-report", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify(result),
    });
  }
  async function waitFor(predicate) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (predicate()) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return predicate();
  }
  await report("ar-IQ");
  await report("en");
})();
