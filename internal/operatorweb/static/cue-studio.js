"use strict";

/*
 * SC-008 Cue Studio, progressive enhancement on top of the existing Cue API.
 * This file does not change runtime execution, snapshots or the Cue schema.
 */
(function () {
  const tr = (ar, en) => document.documentElement.lang.startsWith("ar") ? ar : en;
  const sc008Strings = {
    "cue.studio.choose": {"en": "Choose an action", "ar-IQ": "اختر نوع الإجراء"},
    "cue.studio.optional": {"en": "Timing, links and notes", "ar-IQ": "التوقيت، الربط والملاحظات"},
    "cue.studio.close_warning": {"en": "Discard unsaved Cue changes?", "ar-IQ": "تجاهل تغييرات الكيو غير المحفوظة؟"},
  };
  const phrase = (key) => sc008Strings[key][document.documentElement.lang.startsWith("ar") ? "ar-IQ" : "en"];
  const pick = (id) => document.getElementById(id);
  const actionCards = () => Array.from(pick("actionsEditor")?.querySelectorAll(".action-editor") || []);
  const cardField = (card, selector) => card.querySelector(selector);
  let initialFormState = "";
  let actionClipboard = null;
  let crossProjectPastedCards = [];
  let crossProjectPasteContext = null;

  function safeObject(raw) {
    try { return JSON.parse(raw || "{}"); } catch (_) { return {}; }
  }

  function actionKind(card) {
    const cap = cardField(card, ".action-capability")?.value || "";
    if (cap === "osc.send") return "osc";
    if (cap === "midi.send") return "midi";
    if (cap.startsWith("lighting.")) return "lighting";
    if (cap.startsWith("tablet.")) return "tablet";
    if (cap.startsWith("laser.")) return "laser";
    if (cap.startsWith("visual.")) return "visual";
    return "advanced";
  }

  function summarize(card) {
    const kind = actionKind(card);
    const target = cardField(card, ".action-target")?.value.trim() || tr("بلا هدف", "No target");
    const params = safeObject(cardField(card, ".action-parameters")?.value);
    let detail = "";
    if (kind === "osc") {
      const addr = cardField(card, ".f002-osc-address")?.value || params.address || "";
      detail = addr;
    } else if (kind === "midi") {
      const message = cardField(card, ".f002-midi-message")?.value || "MIDI";
      const ch = cardField(card, ".f002-midi-channel")?.value || "";
      detail = message + (ch ? " · Ch " + ch : "");
    } else if (kind === "lighting") {
      detail = Object.keys(params.levels || {}).join(", ") || params.command_type ||
        cardField(card, ".action-capability")?.value || "";
    } else if (kind === "tablet" || kind === "laser" || kind === "visual") {
      detail = params.command_type || params.action ||
        cardField(card, ".action-capability")?.value || "";
    }
    const labels = {
      osc: tr("VDMX / OSC", "VDMX / OSC"),
      midi: tr("Ableton / MIDI", "Ableton / MIDI"),
      lighting: tr("إضاءة / DMX", "Lighting / DMX"),
      tablet: tr("تابلت / فيديو", "Tablet / Video"),
      laser: "StageLaser",
      visual: tr("محرك مرئي", "Native Visual"),
      advanced: tr("إجراء متقدم", "Advanced action"),
    };
    return { kind, title: labels[kind], summary: [target, detail].filter(Boolean).join(" · ") };
  }

  function updateCard(card) {
    if (!card?.classList.contains("sc008-action-card")) return;
    const data = summarize(card);
    const title = card.querySelector(".sc008-action-name");
    const summary = card.querySelector(".sc008-action-summary");
    const badge = card.querySelector(".sc008-action-type");
    if (title) title.textContent = data.title;
    if (summary) summary.textContent = data.summary;
    if (badge) badge.textContent = data.kind.toUpperCase();
    card.dataset.actionKind = data.kind;
  }

  function refreshActions() {
    const cards = actionCards();
    cards.forEach((card, index) => {
      const number = card.querySelector(".action-title");
      if (number) number.textContent = String(index + 1).padStart(2, "0");
      card.querySelector(".sc008-action-select")?.setAttribute("aria-label",
        tr(`تحديد الإجراء ${index + 1} للنسخ`, `Select action ${index + 1} to copy`));
      updateCard(card);
      const up = card.querySelector(".sc008-up");
      const down = card.querySelector(".sc008-down");
      if (up) up.disabled = index === 0;
      if (down) down.disabled = index === cards.length - 1;
    });
    const total = pick("sc008ActionCount");
    if (total) total.textContent = String(cards.length);
    const empty = pick("sc008Empty");
    if (empty) empty.hidden = cards.length > 0;
    refreshClipboardButtons();
  }

  function expandCard(card, shouldOpen) {
    const body = card.querySelector(".sc008-action-body");
    const button = card.querySelector(".sc008-expand");
    if (!body || !button) return;
    body.hidden = !shouldOpen;
    button.setAttribute("aria-expanded", String(shouldOpen));
    button.textContent = shouldOpen ? tr("طي", "Collapse") : tr("تعديل", "Edit");
  }

  function moveCard(card, delta) {
    const parent = card.parentNode;
    const cards = actionCards();
    const old = cards.indexOf(card);
    const next = old + delta;
    if (!parent || old < 0 || next < 0 || next >= cards.length) return;
    if (delta < 0) parent.insertBefore(card, cards[next]);
    else parent.insertBefore(cards[next], card);
    refreshActions();
    card.querySelector(".sc008-expand")?.focus();
  }

  function serializeActionCopy(card, raw = null) {
    // Translate visual OSC/MIDI fields into the existing canonical payload.
    f002SyncActionCard(card);
    const read = (selector) => cardField(card, selector)?.value;
    const parse = (selector) => {
      const value = read(selector) || "{}";
      try { return JSON.parse(value); }
      catch (error) {
        if (!raw) throw error;
        raw[selector] = value;
        return {};
      }
    };
    return {
      action_id: "",
      target_ref: read(".action-target") || "",
      capability_key: read(".action-capability") || "",
      parameters: parse(".action-parameters"),
      timeout_policy: parse(".action-timeout"),
      error_policy: parse(".action-error"),
      execution_mode: read(".action-mode") || "SEQUENTIAL",
      priority_class: read(".action-priority") || "P1",
      enabled: cardField(card, ".action-enabled")?.checked ?? true,
    };
  }

  function clipboardAction() {
    return clipboardActions()[0] || null;
  }

  function clipboardActions() {
    if (actionClipboard && actionClipboard.user === state.user) {
      return actionClipboard.actions || (actionClipboard.action ? [actionClipboard.action] : []);
    }
    actionClipboard = null;
    return [];
  }

  function refreshClipboardButtons() {
    if (!isCurrentCrossProjectMapContext()) {
      crossProjectPasteContext = null;
      crossProjectPastedCards = [];
    } else {
      crossProjectPastedCards = crossProjectPastedCards.filter((card) => card?.isConnected !== false);
    }
    const selectedCount = actionCards().filter((card) => cardField(card, ".sc008-action-select")?.checked).length;
    const copy = pick("sc008CopySelectedActions");
    if (copy) copy.disabled = !state.user || !state.project?.project_id || selectedCount === 0;
    const actions = clipboardActions();
    const paste = pick("sc008PasteAction");
    if (paste) {
      paste.disabled = actions.length === 0;
      paste.textContent = actions.length > 1
        ? tr(`لصق ${actions.length} إجراءات`, `Paste ${actions.length} actions`)
        : tr("لصق إجراء", "Paste action");
    }
    const mapTargets = pick("sc008MapCopiedTargets");
    if (mapTargets) {
      const hasTargets = crossProjectPastedCards.some((card) =>
        String(cardField(card, ".action-target")?.value || "").trim());
      mapTargets.disabled = !hasTargets || !(state.f002Targets || []).some((target) =>
        String(target?.logical_name || "").trim());
    }
  }

  function warnIfActionTargetUnavailable(action) {
    const targets = state.f002Targets;
    if (!Array.isArray(targets)) return;
    const targetRef = String(action?.target_ref || "").trim();
    if (targetRef && targets.some((target) => String(target.logical_name || "").trim() === targetRef)) return;
    setMessage(globalMessage,
      tr("الهدف غير متاح في إعدادات هذا المشروع. أضف الهدف أو أعد تعيينه قبل الاعتماد على هذا الكيو.", "Target is not available in this Project configuration. Add or remap the target before relying on this Cue."),
      "warn");
  }

  function copyActionToClipboard(card) {
    if (!state.user || !state.project?.project_id) return;
    try {
      const action = serializeActionCopy(card);
      actionClipboard = { user: state.user, projectID: state.project.project_id, action, actions: [action] };
      refreshClipboardButtons();
    } catch (_) {
      window.alert(tr("راجع قيم هذا الإجراء قبل نسخه.", "Review this action's fields before copying."));
      expandCard(card, true);
    }
  }

  function copySelectedActionsToClipboard() {
    if (!state.user || !state.project?.project_id) return;
    const selected = actionCards().filter((card) => cardField(card, ".sc008-action-select")?.checked);
    if (!selected.length) return;
    const actions = [];
    let invalid;
    try {
      for (const card of selected) {
        try { actions.push(serializeActionCopy(card)); }
        catch (error) { invalid = card; throw error; }
      }
      actionClipboard = { user: state.user, projectID: state.project.project_id, actions };
      refreshClipboardButtons();
    } catch (_) {
      window.alert(tr("راجع قيم الإجراءات المحددة قبل نسخها.", "Review the selected actions before copying."));
      if (invalid) expandCard(invalid, true);
    }
  }

  function pasteClipboardAction() {
    const actions = clipboardActions();
    if (!actions.length || !state.project?.project_id) return;
    const sourceProjectID = actionClipboard?.projectID || "";
    const crossProject = sourceProjectID !== state.project?.project_id;
    if (crossProject) {
      const targets = state.f002Targets || [];
      const copiedTargets = actions.map((action) => String(action?.target_ref || "").trim()).filter(Boolean);
      const hasUnavailableTarget = copiedTargets.some((targetRef) =>
        !targets.some((target) => String(target?.logical_name || "").trim() === targetRef));
      if (copiedTargets.length) {
        setMessage(globalMessage, hasUnavailableTarget
          ? tr(
            "أُضيفت الإجراءات إلى المسودة. بعض أهداف المشروع المصدر غير معرفة هنا؛ أعد تعيينها في كل إجراء قبل النشر.",
            "Actions were added to this Draft. Some source Project targets are not configured here; remap each affected action before publishing.",
          )
          : tr(
            "أُضيفت الإجراءات إلى المسودة، ولم تُنسخ إعدادات الأجهزة. راجع توافق كل هدف مع إعدادات هذا المشروع قبل النشر.",
            "Actions were added to this Draft without copying device configuration. Verify each target against this Project before publishing.",
          ), "warn");
      }
    } else {
      for (const action of actions) warnIfActionTargetUnavailable(action);
    }
    for (const action of actions) {
      addActionEditor(structuredClone(action));
    }
    const inserted = actionCards().slice(-actions.length);
    crossProjectPastedCards = crossProject ? inserted : [];
    crossProjectPasteContext = crossProject
      ? { user: state.user, projectID: state.project.project_id }
      : null;
    actionCards().forEach((item) => expandCard(item, item === inserted.at(-1)));
    refreshActions();
    inserted.at(-1)?.querySelector(".sc008-expand")?.focus();
  }

  function applyCrossProjectTargetMap(cards, mapping) {
    let changed = 0;
    for (const card of cards || []) {
      const input = cardField(card, ".action-target");
      const source = String(input?.value || "").trim();
      const destination = String(mapping?.[source] || "").trim();
      if (!input || !source || !destination) continue;
      const picker = cardField(card, ".sc008-target-picker");
      if (picker && Array.from(picker.options || []).some((option) => option.value === destination)) {
        picker.value = destination;
        picker.dispatchEvent(new Event("change", { bubbles: true }));
      } else {
        input.value = destination;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
      changed++;
    }
    return changed;
  }

  function isCurrentCrossProjectMapContext(cards = []) {
    return !!crossProjectPasteContext && crossProjectPasteContext.user === state.user &&
      crossProjectPasteContext.projectID === state.project?.project_id &&
      !cards.some((card) => card?.isConnected === false);
  }

  function showCrossProjectTargetMapDialog() {
    if (!isCurrentCrossProjectMapContext()) {
      crossProjectPasteContext = null;
      crossProjectPastedCards = [];
      refreshClipboardButtons();
      return;
    }
    const cards = crossProjectPastedCards.filter((card) => card?.isConnected !== false);
    const sourceTargets = [...new Set(cards.map((card) =>
      String(cardField(card, ".action-target")?.value || "").trim()).filter(Boolean))];
    const destinationTargets = [...new Set((state.f002Targets || []).map((target) =>
      String(target?.logical_name || "").trim()).filter(Boolean))];
    if (!sourceTargets.length || !destinationTargets.length) return;

    pick("sc008TargetMapDialog")?.remove();
    const dialog = document.createElement("dialog");
    dialog.id = "sc008TargetMapDialog";
    dialog.className = "dialog sc008-target-map-dialog";
    dialog.setAttribute("aria-labelledby", "sc008TargetMapTitle");
    const form = document.createElement("form");
    const heading = document.createElement("div");
    heading.className = "dialog-head";
    const title = document.createElement("h2");
    title.id = "sc008TargetMapTitle";
    title.textContent = tr("تعيين أهداف الإجراءات المنسوخة", "Map copied action targets");
    heading.append(title);
    const guidance = document.createElement("p");
    guidance.textContent = tr(
      "اختر هدف هذا المشروع لكل هدف مصدر. هذا يغيّر مسودة الإجراءات فقط؛ راجع توافق الإجراء والهدف قبل النشر.",
      "Choose a target in this Project for each source target. This only changes the Draft; verify action and target compatibility before publishing.",
    );
    form.append(heading, guidance);

    const selects = new Map();
    for (const source of sourceTargets) {
      const label = document.createElement("label");
      label.className = "sc008-target-map-row";
      const sourceName = document.createElement("span");
      sourceName.textContent = source;
      const select = document.createElement("select");
      select.required = true;
      select.setAttribute("aria-label", tr(`هدف المشروع لهذا الإجراء: ${source}`, `Destination target for ${source}`));
      const placeholder = document.createElement("option");
      placeholder.value = "";
      placeholder.textContent = tr("اختر هدفاً معرفاً…", "Choose a configured target…");
      select.append(placeholder);
      for (const destination of destinationTargets) {
        const option = document.createElement("option");
        option.value = destination;
        option.textContent = destination;
        select.append(option);
      }
      if (destinationTargets.includes(source)) select.value = source;
      label.append(sourceName, select);
      form.append(label);
      selects.set(source, select);
    }

    const actions = document.createElement("div");
    actions.className = "dialog-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "button ghost";
    cancel.textContent = tr("إلغاء", "Cancel");
    cancel.addEventListener("click", () => dialog.close());
    const apply = document.createElement("button");
    apply.type = "button";
    apply.className = "button primary";
    apply.textContent = tr("تطبيق على المسودة", "Apply to Draft");
    actions.append(cancel, apply);
    form.append(actions);
    apply.addEventListener("click", () => {
      if (!isCurrentCrossProjectMapContext(cards)) {
        crossProjectPasteContext = null;
        crossProjectPastedCards = [];
        refreshActions();
        dialog.close();
        return;
      }
      if (!form.reportValidity()) return;
      const mapping = Object.fromEntries([...selects].map(([source, select]) => [source, select.value]));
      applyCrossProjectTargetMap(cards, mapping);
      crossProjectPastedCards = [];
      crossProjectPasteContext = null;
      refreshActions();
      dialog.close();
    });
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
    selects.values().next().value?.focus();
  }

  function duplicateCard(card) {
    try {
      const copy = serializeActionCopy(card);
      addActionEditor(copy);
      const inserted = actionCards().at(-1);
      card.parentNode.insertBefore(inserted, card.nextSibling);
      actionCards().forEach((item) => expandCard(item, item === inserted));
      refreshActions();
    } catch (_) {
      window.alert(tr("راجع قيم هذا الإجراء قبل نسخه.", "Review this action's fields before duplicating."));
      expandCard(card, true);
    }
  }

  function uiSignature(card) {
    const builder = card.querySelector(".f002-action-builder");
    if (!builder) return "";
    return Array.from(builder.querySelectorAll("input, select, textarea"))
      .map((node) => [node.className, node.value, node.type === "checkbox" ? node.checked : null]);
  }

  const previousSync = f002SyncActionCard;
  f002SyncActionCard = function sc008SafeSync(card) {
    // A no-op edit must not rewrite recognized OSC/MIDI payloads and discard
    // extension fields that the visual builder does not understand.
    if (card.dataset.sc008Existing === "true" &&
        card.dataset.sc008OriginalVisual === JSON.stringify(uiSignature(card))) return;
    previousSync(card);
  };

  function enhanceTargetPicker(card) {
    if (!["osc", "midi"].includes(actionKind(card))) return;
    const input = cardField(card, ".action-target");
    const label = input?.closest("label");
    const targets = state.f002Targets || [];
    if (!input || !label || !targets.length || label.querySelector(".sc008-target-picker")) return;

    // Keep the existing canonical input and legacy/freeform targets intact.
    // A friendly picker only mirrors its value; it never changes cue schema.
    if (label.firstChild?.nodeType === Node.TEXT_NODE) {
      label.firstChild.textContent = tr("الجهاز / الهدف", "Device / target");
    }
    const select = document.createElement("select");
    select.className = "sc008-target-picker";
    select.required = true;
    select.setAttribute("aria-label", tr("اختر الهدف", "Choose target"));
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = tr("اختر من الأهداف المعرفة…", "Choose a configured target…");
    select.append(placeholder);
    for (const target of targets) {
      const name = String(target.logical_name || "").trim();
      if (!name) continue;
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name;
      select.append(option);
    }
    const manual = document.createElement("option");
    manual.value = "__manual__";
    manual.textContent = tr("هدف آخر (متقدم)…", "Other target (advanced)…");
    select.append(manual);
    const current = input.value.trim();
    select.value = Array.from(select.options).some((option) => option.value === current)
      ? current : current ? "__manual__" : "";

    const apply = () => {
      const other = select.value === "__manual__";
      input.type = other ? "text" : "hidden";
      input.required = other;
      if (!other) input.value = select.value;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };
    select.addEventListener("change", apply);
    input.after(select);
    if (current) {
      if (select.value !== "__manual__") apply();
    } else apply();
  }

  function decorateAction(card, existing) {
    if (!card || card.classList.contains("sc008-action-card")) return;
    card.classList.add("sc008-action-card");
    card.dataset.sc008Existing = String(!!existing);
    card.dataset.sc008OriginalVisual = JSON.stringify(uiSignature(card));
    const header = card.querySelector(".action-head");
    if (!header) return;
    const originalDelete = header.querySelector(".remove-action");
    const name = document.createElement("span");
    name.className = "sc008-action-name";
    const summary = document.createElement("small");
    summary.className = "sc008-action-summary";
    const type = document.createElement("span");
    type.className = "sc008-action-type";
    const titleGroup = document.createElement("div");
    titleGroup.className = "sc008-action-identity";
    titleGroup.append(name, summary, type);
    header.querySelector(".action-title")?.after(titleGroup);

    const tools = document.createElement("div");
    tools.className = "sc008-action-tools";
    const selectionLabel = document.createElement("label");
    selectionLabel.className = "sc008-select-action";
    const selection = document.createElement("input");
    selection.type = "checkbox";
    selection.className = "sc008-action-select";
    selection.setAttribute("aria-label", tr("تحديد الإجراء للنسخ", "Select action to copy"));
    selection.addEventListener("change", refreshClipboardButtons);
    const selectionText = document.createElement("span");
    selectionText.textContent = tr("تحديد", "Select");
    selectionLabel.append(selection, selectionText);
    tools.append(selectionLabel);
    const make = (cls, label, fn) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button ghost " + cls;
      button.textContent = label;
      button.setAttribute("aria-label", label);
      button.addEventListener("click", fn);
      tools.appendChild(button);
      return button;
    };
    make("sc008-up", "↑", () => moveCard(card, -1));
    make("sc008-down", "↓", () => moveCard(card, 1));
    make("sc008-copy", tr("تكرار", "Duplicate"), () => duplicateCard(card));
    make("sc008-copy-clipboard", tr("نسخ للكيوهات", "Copy to other Cues"), () => copyActionToClipboard(card));
    make("sc008-expand", tr("تعديل", "Edit"), () => expandCard(card, card.querySelector(".sc008-action-body")?.hidden));
    if (originalDelete) {
      originalDelete.textContent = "×";
      originalDelete.title = tr("حذف الإجراء", "Remove action");
      tools.append(originalDelete);
      originalDelete.addEventListener("click", refreshActions);
    }
    header.append(tools);
    const body = document.createElement("div");
    body.className = "sc008-action-body";
    Array.from(card.children).forEach((child) => {
      if (child !== header && !child.matches("input.action-id")) body.appendChild(child);
    });
    card.append(body);
    enhanceTargetPicker(card);
    card.addEventListener("input", () => updateCard(card));
    card.addEventListener("change", () => updateCard(card));
    expandCard(card, !existing);
    updateCard(card);
  }

  function finishAddonComposer(previousCount) {
    const cards = actionCards();
    if (cards.length <= previousCount) return;
    const composer = pick("f002CueComposer");
    if (composer) composer.hidden = true;
    const latest = cards.at(-1);
    cards.forEach((card) => expandCard(card, card === latest));
    refreshActions();
    latest?.scrollIntoView({ block: "nearest" });
  }

  // Reuse the existing canonical Add-on action builders and keep their
  // validation/error messages. Collapse the setup composer ONLY on a
  // successful creation, so error messages stay visible to the operator.
  for (const functionName of [
    "f002AddTabletAction",
    "f002AddLightingAction",
    "f002AddStageLaserAction",
  ]) {
    const original = ({
      f002AddTabletAction,
      f002AddLightingAction,
      f002AddStageLaserAction,
    })[functionName];
    const wrapped = async (...args) => {
      const oldCount = actionCards().length;
      await original(...args);
      finishAddonComposer(oldCount);
    };
    if (functionName === "f002AddTabletAction") f002AddTabletAction = wrapped;
    if (functionName === "f002AddLightingAction") f002AddLightingAction = wrapped;
    if (functionName === "f002AddStageLaserAction") f002AddStageLaserAction = wrapped;
  }

  const previousAdd = addActionEditor;
  addActionEditor = function sc008AddAction(action = null) {
    previousAdd(action);
    const card = actionCards().at(-1);
    decorateAction(card, !!action?.action_id);
    refreshActions();
  };

  function showCreator(kind) {
    const composer = pick("f002CueComposer");
    if (!composer) return false;
    const sectionKey = {
      tablet: "stagecore.tablet-controller",
      lighting: "stagecore.lighting-controller",
      laser: "stagecore.stagelaser-controller",
    }[kind];
    let selected = null;
    composer.querySelectorAll("[data-f002-extension], [data-f002-import]").forEach((node) => {
      const match = sectionKey
        ? node.dataset.f002Extension === sectionKey
        : kind === "import" && node.hasAttribute("data-f002-import");
      node.hidden = !match;
      if (match) selected = node;
    });
    composer.hidden = !selected;
    selected?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    return !!selected;
  }

  function createCoreAction(kind) {
    const type = kind === "midi" ? "midi.send"
      : kind === "visual" ? "visual.play"
      : kind === "advanced" ? "local.echo" : "osc.send";
    const eligible = kind === "visual" && typeof f037TargetsForCapability === "function"
      ? f037TargetsForCapability("visual.play").map(({ target }) => target)
      : (state.f002Targets || []).filter((target) => {
        const name = String(target.logical_name || "").toLowerCase();
        return kind === "midi" ? /audio|ableton|midi/.test(name) : /osc|vdmx|video/.test(name);
      });
    const targetName = eligible.length === 1 ? eligible[0].logical_name : "";
    const payload = kind === "osc" ? { address: "", arguments: [] }
      : kind === "visual" ? { contract_version: 1, layer_id: "" } : {};
    addActionEditor({ capability_key: type, target_ref: targetName, parameters: payload });
    const added = actionCards().at(-1);
    // A newly created MIDI action has no destination yet, so it cannot pass
    // the existing parseMIDIParameters round-trip parser on construction.
    // Open its typed MIDI editor explicitly; the operator must choose a
    // destination before the submit serializer builds canonical MIDI bytes.
    if (kind === "midi") {
      const select = added?.querySelector(".f002-action-kind");
      if (select) {
        select.value = "midi";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
    actionCards().forEach((card) => expandCard(card, card === added));
    const picker = pick("sc008Picker");
    picker?.classList.remove("is-open");
    pick("f002CueComposer")?.setAttribute("hidden", "");
    added?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const focus = added?.querySelector(".action-target");
    focus?.focus();
  }

  function pickerCards() {
    const addons = state.f002InstalledAddons || new Set();
    const list = [
      { key: "osc", icon: "◉", name: "VDMX / OSC", desc: tr("مسار OSC وقيمه، مع اكتشاف VDMX", "OSC path, typed values, VDMX discovery") },
      { key: "midi", icon: "♫", name: "Ableton / MIDI", desc: tr("وجهة MIDI والنوتة والقناة", "MIDI destination, notes, channel") },
    ];
    if (addons.has("stagecore.lighting-controller")) list.push({
      key: "lighting", icon: "☼", name: tr("إضاءة / DMX", "Lighting / DMX"),
      desc: tr("مستوى الإضاءة والفيد", "Channels, levels and fade"),
    });
    if (addons.has("stagecore.tablet-controller")) list.push({
      key: "tablet", icon: "▣", name: tr("تابلت / فيديو", "Tablet / Video"),
      desc: tr("ميديا، لايف، اتجاه وسُطوع", "Media, live, orientation and brightness"),
    });
    if (addons.has("stagecore.stagelaser-controller")) list.push({
      key: "laser", icon: "◇", name: "StageLaser",
      desc: tr("تشغيل آمن وإطفاء وفلاش", "Safe on/off and flash"),
    });
    // Native Visual is built into the Hub, not an Add-on. Only advertise
    // the focused editor when the Project has a visual-capable Machine Role.
    const visualConfigured = typeof f037TargetsForCapability === "function" &&
      f037TargetsForCapability("visual.play").length > 0;
    if (visualConfigured) list.push({
      key: "visual", icon: "◩", name: tr("محرك الفيديو الداخلي", "Native Visual Engine"),
      desc: tr("تشغيل الطبقات والانتقالات والمؤثرات", "Layers, transitions and effects"),
    });
    if (pick("f002CueComposer")?.querySelector("[data-f002-import]")) list.push({
      key: "import", icon: "⊞", name: tr("تركيب من كيو موجود", "Compose from Cue"),
      desc: tr("نسخ الإجراءات بدون تغيير الأصل", "Copy actions without altering source"),
    });
    list.push({ key: "advanced", icon: "⚙", name: tr("إجراء متقدم", "Advanced action"),
      desc: tr("قدرات أخرى مع الحفاظ على JSON", "Other capabilities, preserve raw JSON") });
    return list;
  }

  function ensurePicker(workspace) {
    let picker = pick("sc008Picker");
    if (!picker) {
      picker = document.createElement("section");
      picker.id = "sc008Picker";
      picker.className = "sc008-picker";
      workspace.appendChild(picker);
    }
    picker.classList.toggle("is-open", actionCards().length === 0);
    const heading = document.createElement("div");
    heading.className = "sc008-picker-head";
    const title = document.createElement("h3");
    title.textContent = phrase("cue.studio.choose");
    const description = document.createElement("p");
    description.textContent = tr("تظهر لك إعدادات النوع المختار فقط. تقدر تضيف أكثر من نوع بنفس الكيو.",
      "See only the selected editor. Mix action types in the same Cue.");
    heading.append(title, description);
    const choices = document.createElement("div");
    choices.className = "sc008-picker-grid";
    picker.replaceChildren(heading, choices);
    for (const option of pickerCards()) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "sc008-choice";
      button.dataset.sc008Kind = option.key;
      const icon = document.createElement("span");
      icon.className = "sc008-choice-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = option.icon;
      const label = document.createElement("strong");
      label.textContent = option.name;
      const detail = document.createElement("small");
      detail.textContent = option.desc;
      button.append(icon, label, detail);
      button.addEventListener("click", () => {
        if (["osc", "midi", "visual", "advanced"].includes(option.key)) createCoreAction(option.key);
        else {
          picker.classList.remove("is-open");
          showCreator(option.key);
        }
      });
      choices.appendChild(button);
    }
  }

  function createOptionalDetails(form) {
    let details = pick("sc008Optional");
    if (details) return details;
    details = document.createElement("details");
    details.id = "sc008Optional";
    details.className = "sc008-optional";
    const summary = document.createElement("summary");
    summary.textContent = phrase("cue.studio.optional");
    details.append(summary);
    const critical = pick("cueCriticality")?.closest("label");
    const enabled = pick("cueEnabled")?.closest("label");
    const settings = document.createElement("div");
    settings.className = "form-grid two sc008-optional-flags";
    if (critical) settings.append(critical);
    if (enabled) settings.append(enabled);
    details.append(settings);
    // Keep original inputs and linked-cue checkbox listeners unchanged.
    const delay = pick("cueStartDelaySeconds")?.closest("section");
    if (delay) {
      const help = delay.querySelector("p");
      if (help) {
        const explainer = document.createElement("details");
        const explainSummary = document.createElement("summary");
        explainSummary.textContent = tr("شرح التوقيت", "Timing details");
        explainer.append(explainSummary, help);
        delay.append(explainer);
      }
      details.append(delay);
    }
    const linked = form.querySelector(".cue-link-editor");
    if (linked) details.append(linked);
    const notes = pick("cueNotes")?.closest("label");
    if (notes) details.append(notes);
    // Move the *outer* Advanced execution policy disclosure; F-002 may
    // have wrapped its label in a nested details element. Moving only that
    // inner element leaves an empty duplicate panel in the Cue form.
    const policyField = pick("cueExecutionPolicy");
    const policy = policyField?.closest("details.card") ||
      policyField?.closest("details");
    if (policy) details.append(policy);
    return details;
  }

  // Dialog-local history only. Save continues through the existing Draft API.
  function createDraftHistory(limit) {
    let entries = [];
    let position = -1;
    return {
      reset(value) {
        entries = [value];
        position = 0;
      },
      record(value) {
        if (value === null || value === entries[position]) return;
        entries = entries.slice(0, position + 1);
        entries.push(value);
        if (entries.length > limit) entries.shift();
        position = entries.length - 1;
      },
      current() { return entries[position]; },
      canMove(delta) { return position + delta >= 0 && position + delta < entries.length; },
      move(delta) {
        if (!this.canMove(delta)) return undefined;
        position += delta;
        return entries[position];
      },
    };
  }

  const draftHistory = createDraftHistory(30);
  const historyFields = ["cueLabel", "cueName", "cueColor", "cueCriticality", "cueEnabled",
    "cueExecutionPolicy", "cueStartDelaySeconds", "cueNotes"];
  const timecodeFields = ["f018CueTimecodeMode", "f018CueBindingID", "f018CueAt", "f018CueExpiry"];
  let historyTimer;
  let restoringDraft = false;

  function readDraftHistory(includeIncomplete = false) {
    try {
      const fields = historyFields.map((id) => {
        const field = pick(id);
        return field.type === "checkbox" ? field.checked : field.value;
      });
      const links = Array.from(pick("linkedCuesEditor").querySelectorAll(".linked-cue-checkbox:checked"), (node) => node.value);
      const actions = actionCards().map((card) => {
        // Guided synchronization writes canonical JSON. Run it on a clone
        // so recording history never changes the visible edit or raw text.
        const clone = card.cloneNode(true);
        const controls = card.querySelectorAll("input,select,textarea");
        clone.querySelectorAll("input,select,textarea").forEach((node, index) => {
          node.value = controls[index].value;
          if (node.type === "checkbox") node.checked = controls[index].checked;
        });
        const raw = includeIncomplete ? {} : null;
        const action = serializeActionCopy(clone, raw);
        if (raw && Object.keys(raw).length) action.recovery_raw = raw;
        action.action_id = cardField(card, ".action-id").value;
        return action;
      });
      const timecode = timecodeFields.map((id) => pick(id)?.value);
      return JSON.stringify({fields, links, actions, timecode});
    } catch (_) {
      return null; // keep invalid in-progress JSON editable
    }
  }

  function refreshHistoryButtons(current = draftHistory.current()) {
    const undo = pick("sc009UndoDraft");
    const redo = pick("sc009RedoDraft");
    if (undo) undo.disabled = current !== null && !draftHistory.canMove(-1);
    if (redo) redo.disabled = current === null || !draftHistory.canMove(1);
  }

  function recordDraftHistory() {
    if (restoringDraft || !pick("cueDialog")?.open) return;
    const current = readDraftHistory();
    draftHistory.record(current);
    refreshHistoryButtons(current);
  }

  function restoreDraftHistory(delta) {
    clearTimeout(historyTimer);
    const current = readDraftHistory();
    draftHistory.record(current);
    // Invalid text can be discarded explicitly by Undo to recover the
    // nearest valid checkpoint. Redo never records invalid JSON.
    const stored = current === null && delta < 0 ? draftHistory.current() : draftHistory.move(delta);
    if (typeof stored !== "string") return;
    applyEditorDraft(JSON.parse(stored));
    refreshHistoryButtons();
  }

  function applyEditorDraft(draft) {
    restoringDraft = true;
    try {
      historyFields.forEach((id, index) => {
        const field = pick(id);
        if (field.type === "checkbox") field.checked = draft.fields[index];
        else field.value = draft.fields[index];
      });
      pick("linkedCuesEditor").querySelectorAll(".linked-cue-checkbox").forEach((node) => {
        node.checked = draft.links.includes(node.value);
      });
      updateLinkedCuesEditorState();
      if (Array.isArray(draft.timecode)) {
        timecodeFields.forEach((id, index) => {
          const field = pick(id);
          if (field && typeof draft.timecode[index] === "string") field.value = draft.timecode[index];
        });
        if (typeof f018SyncCueBindingEnabled === "function") f018SyncCueBindingEnabled();
      }
      pick("actionsEditor").replaceChildren();
      draft.actions.forEach((action) => {
        addActionEditor(action);
        const card = actionCards().at(-1);
        for (const [field, mode] of [
          [".action-parameters", ".f002-action-kind"],
          [".action-timeout", ".f002-timeout-kind"],
          [".action-error", ".f002-error-kind"],
        ]) {
          if (typeof action.recovery_raw?.[field] !== "string") continue;
          const select = cardField(card, mode);
          if (select) {
            select.value = "advanced";
            select.dispatchEvent(new Event("change", { bubbles: true }));
          }
          cardField(card, field).value = action.recovery_raw[field];
        }
      });
      refreshActions();
    } finally {
      restoringDraft = false;
    }
  }

  function bindDraftHistory(form, anchor) {
    if (!anchor) return;
    for (const [id, delta, label] of [
      ["sc009UndoDraft", -1, tr("تراجع", "Undo")],
      ["sc009RedoDraft", 1, tr("إعادة", "Redo")],
    ]) {
      const button = pick(id) || document.createElement("button");
      button.id = id;
      button.type = "button";
      button.className = "button ghost";
      button.textContent = label;
      button.setAttribute("aria-keyshortcuts", delta < 0 ? "Control+Z Meta+Z" : "Control+Y Meta+Y Meta+Shift+Z Control+Shift+Z");
      button.onclick = () => restoreDraftHistory(delta);
      if (!button.isConnected) anchor.after(button);
    }
    if (!form.dataset.sc009History) {
      form.dataset.sc009History = "true";
      const schedule = (event) => {
        if (event?.target?.closest?.("#sc009EditorRecovery, #sc009ActionPresets")) return;
        clearTimeout(historyTimer);
        historyTimer = setTimeout(recordDraftHistory, 300);
      };
      form.addEventListener("input", schedule);
      form.addEventListener("change", schedule);
      new MutationObserver(schedule).observe(pick("actionsEditor"), {childList:true, subtree:true});
      pick("cueDialog")?.addEventListener("keydown", (event) => {
        if (!event || event.defaultPrevented || event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey) return;
        const target = event.target;
        if (target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(String(target?.tagName || "").toUpperCase()) ||
            target?.closest?.("input,textarea,select,[contenteditable='true']")) return;
        const key = String(event.code || event.key || "").toLowerCase();
        const isUndo = key === "keyz" || key === "z";
        const isRedo = key === "keyy" || key === "y";
        const delta = isUndo ? (event.shiftKey ? 1 : -1) : (isRedo ? 1 : 0);
        if (!delta) return;
        restoreDraftHistory(delta);
        event.preventDefault();
      });
      pick("cueDialog")?.addEventListener("close", (event) => {
        if (event.currentTarget.open) return;
        clearTimeout(historyTimer);
        draftHistory.reset(null);
      });
    }
    clearTimeout(historyTimer);
    draftHistory.reset(readDraftHistory());
    refreshHistoryButtons();
  }

  function bindEditorRecovery(form, cue, workspace) {
    const dialog = pick("cueDialog");
    dialog?.disposeRecovery?.();
    const projectID = state.project?.project_id;
    const {user, csrf, navigation} = state;
    const base = readDraftHistory(true);
    if (!dialog || !projectID || !user || !base) return;
    const cueID = cue?.cue_id || "";
    const path = `/api/v1/projects/${encodeURIComponent(projectID)}/cue-editor-recovery`;
    const panel = document.createElement("div");
    panel.id = "sc009EditorRecovery";
    const status = document.createElement("p");
    status.className = "muted";
    status.setAttribute("role", "status");
    const restore = document.createElement("button");
    const discard = document.createElement("button");
    for (const button of [restore, discard]) {
      button.type = "button";
      button.className = "button ghost";
      button.hidden = true;
    }
    restore.textContent = tr("استرجع المسودة", "Recover draft");
    discard.textContent = tr("احذف النسخة المحفوظة", "Discard recovery");
    panel.append(status, restore, discard);
    pick(panel.id)?.remove();
    workspace.prepend(panel);

    const localStatus = document.createElement("p");
    localStatus.className = "muted";
    localStatus.setAttribute("role", "status");
    const localRestore = restore.cloneNode();
    localRestore.id = "sc009LocalRestore";
    const localDiscard = discard.cloneNode();
    localDiscard.id = "sc009LocalDiscard";
    localDiscard.textContent = tr("احذف المسودة المحلية", "Discard local draft");
    const localReview = document.createElement("textarea");
    localReview.id = "sc009LocalReview";
    localReview.hidden = true;
    localReview.readOnly = true;
    localReview.setAttribute("aria-label", tr("تعديلات المسودة المحلية", "Local draft edits"));
    const localChoices = document.createElement("select");
    localChoices.setAttribute("aria-label", tr("المسودات المحلية", "Local recovery drafts"));
    panel.append(localStatus, localChoices, localRestore, localDiscard, localReview);

    const keepLocal = document.createElement("button");
    keepLocal.id = "sc009KeepLocal";
    keepLocal.type = "button";
    keepLocal.className = "button ghost";
    keepLocal.textContent = tr("احفظ محلياً وأغلق", "Keep locally and close");
    const retry = document.createElement("button");
    retry.id = "sc009Retry";
    retry.type = "button";
    retry.className = "button ghost";
    retry.hidden = true;
    retry.textContent = tr("تحقق من نسخة الخادم", "Check Hub recovery");
    const serverReview = document.createElement("textarea");
    serverReview.hidden = true;
    serverReview.id = "sc009ServerReview";
    serverReview.readOnly = true;
    serverReview.setAttribute("aria-label", tr("معاينة نسخة الخادم", "Hub recovery preview"));
    panel.append(keepLocal, retry, serverReview);

    const scope = user.user_id && JSON.stringify([user.user_id, projectID, cueID]);
    const prefix = scope && "stagecore.cue-recovery.v2:" + scope + ":";
    const legacyKey = scope && "stagecore.cue-recovery.v1:" + scope;
    const localMessage = (ar, en) => { localStatus.textContent = tr(ar, en); };
    const baseline = JSON.parse(base);
    const { timecode, ...previousBaseline } = baseline;
    const legacyBase = JSON.stringify(previousBaseline);
    const validDraft = (draft) => Array.isArray(draft?.fields) &&
      draft.fields.length === historyFields.length &&
      draft.fields.every((value, i) => typeof value === typeof baseline.fields[i]) &&
      Array.isArray(draft.links) && draft.links.every(id => typeof id === "string") &&
      Array.isArray(draft.actions) && draft.actions.every(action =>
        action && typeof action === "object" && !Array.isArray(action)) &&
      (draft.timecode === undefined || (Array.isArray(draft.timecode) &&
        draft.timecode.length === timecodeFields.length &&
        draft.timecode.every(value => value === null || typeof value === "string")));
    const compatible = (saved) => saved?.version === 1 && saved.cue_id === cueID &&
      (saved.base === base || saved.base === legacyBase) && validDraft(saved.draft);
    // Both store methods limit the encoded recovery document to 16 KiB.
    const encoder = new TextEncoder();
    const fitsHub = doc => encoder.encode(JSON.stringify(doc)).byteLength <= 16 * 1024;
    const sizeNotice = () => tr("تتجاوز المسودة حد الخادم (16 KiB). تحقق من حالة الحفظ المحلي.",
      "This draft exceeds the Hub limit (16 KiB). Check the browser storage status.");
    const candidates = [];
    let localPending = null;
    let ownedKey = "";
    let ownedDraft = base;
    let ownedRaw = "";
    const recoveryDocument = (current) => ({ version: 1, cue_id: cueID, base, draft: JSON.parse(current) });
    const addCandidate = (storage, key) => {
      const raw = storage.getItem(key);
      const saved = JSON.parse(raw || "null");
      if (saved?.version === 1 && saved.cue_id === cueID && saved.draft) candidates.push({ storage, key, saved, raw });
    };
    try {
      if (prefix) {
        for (let i = 0; i < window.localStorage.length; i++) {
          const key = window.localStorage.key(i);
          if (key?.startsWith(prefix)) {
            try { addCandidate(window.localStorage, key); } catch (_) { /* A damaged draft does not hide valid copies. */ }
          }
        }
        addCandidate(window.sessionStorage, legacyKey);
      }
    } catch (_) {
      localMessage("تخزين المسودات في المتصفح غير متاح.", "Browser draft storage is unavailable.");
    }
    function writeLocal(current) {
      if (!prefix) {
        localMessage("تعذّر تحديد حساب التخزين المحلي.", "Browser storage needs an identified account.");
        return false;
      }
      try {
        if (current === ownedDraft && (!ownedKey || window.localStorage.getItem(ownedKey) === ownedRaw)) return true;
        // Each revision has its own key. A different tab can remove only the
        // revision it reviewed, even if the original editor has since edited it.
        const key = current === base ? "" : prefix + window.crypto.getRandomValues(new Uint32Array(4)).join("-");
        const raw = key ? JSON.stringify({...recoveryDocument(current), stored_at: Date.now()}) : "";
        if (key) {
          window.localStorage.setItem(key, raw);
          if (window.localStorage.getItem(key) !== raw) throw new Error("Local draft not retained");
        }
        const previous = ownedKey;
        const previousRaw = ownedRaw;
        ownedKey = key;
        ownedRaw = raw;
        ownedDraft = current;
        if (previous && window.localStorage.getItem(previous) === previousRaw) {
          window.localStorage.removeItem(previous);
        }
        return true;
      } catch (_) {
        localMessage("تعذّر تخزين المسودة في المتصفح.", "The browser could not store this draft.");
        return false;
      }
    }
    const showLocalCandidate = () => {
      localChoices.hidden = candidates.length < 2;
      localReview.hidden = true;
      localRestore.hidden = localDiscard.hidden = !localPending;
      if (!localPending) return;
      const matches = compatible(localPending.saved);
      localRestore.textContent = matches ? tr("استرجع المسودة المحلية", "Recover local draft") :
        tr("راجع المسودة المحلية", "Review local draft");
      localMessage(matches ? "توجد مسودة محفوظة في المتصفح." : "تغيّر الكيو منذ حفظ المسودة. راجع التعديلات قبل نقلها.",
        matches ? "A recovery draft is available in this browser." : "The Cue changed since this draft was saved. Review the edits before transferring them.");
    };
    const refreshLocalChoices = (preferred = "") => {
      localChoices.textContent = "";
      candidates.forEach(({saved}, index) => {
        const option = document.createElement("option");
        option.value = String(index);
        const when = Number.isFinite(saved.stored_at) ? new Date(saved.stored_at).toLocaleString() : "";
        const name = saved.draft?.fields?.[1];
        option.textContent = [tr("مسودة ", "Draft ") + (index + 1),
          typeof name === "string" ? name.slice(0, 64) : "", when].filter(Boolean).join(" · ");
        localChoices.append(option);
      });
      const index = Math.max(0, candidates.findIndex(item => item.key === preferred));
      localChoices.value = String(index);
      localPending = candidates[index] || null;
      showLocalCandidate();
    };
    localChoices.onchange = () => {
      localPending = candidates[Number(localChoices.value)] || null;
      showLocalCandidate();
    };
    function stillAvailable(candidate) {
      try {
        if (candidate.storage.getItem(candidate.key) === candidate.raw) return true;
      } catch (_) {
        localMessage("تعذّر فحص المسودة المحلية.", "Could not check this local copy.");
        return false;
      }
      candidates.splice(candidates.indexOf(candidate), 1);
      refreshLocalChoices();
      localMessage("تغيّرت النسخة في تبويب آخر. راجع القائمة.", "This copy changed in another tab. Review the list.");
      return false;
    }
    function removeLocalCandidate() {
      if (!localPending || !stillAvailable(localPending)) return false;
      try {
        localPending.storage.removeItem(localPending.key);
      } catch (_) {
        localMessage("تعذّر حذف المسودة المحلية.", "The browser could not remove this draft.");
        return false;
      }
      candidates.splice(candidates.indexOf(localPending), 1);
      refreshLocalChoices();
      return true;
    }
    refreshLocalChoices();

    let generation = "";
    let blocked = true;
    let ownsRecovery = false;
    let lastSaved = base;
    let timer;
    let queue = Promise.resolve();
    const lifetime = new AbortController();
    const editor = dialog.viewCurrent;
    const sameScope = () => state.user === user && state.csrf === csrf && state.navigation === navigation &&
      state.project?.project_id === projectID && dialog.viewCurrent === editor;
    let finished = false;
    const active = () => !finished && dialog.open && sameScope() && panel.isConnected;
    const ownsView = () => active() && (!dialog.savingView || dialog.savingView !== editor);
    const message = (ar, en) => { if (active()) status.textContent = tr(ar, en); };
    const checkpointsPath = `/api/v1/projects/${encodeURIComponent(projectID)}/cues/${encodeURIComponent(cueID)}/editor-checkpoints`;
    const checkpointSection = document.createElement("details");
    checkpointSection.id = "sc009NamedCheckpoints";
    checkpointSection.hidden = !cueID;
    const checkpointSummary = document.createElement("summary");
    checkpointSummary.textContent = tr("نقاط حفظ المسودة", "Draft checkpoints");
    const checkpointStatus = document.createElement("p");
    checkpointStatus.className = "muted";
    checkpointStatus.setAttribute("role", "status");
    const checkpointName = document.createElement("input");
    checkpointName.maxLength = 64;
    checkpointName.placeholder = tr("اسم نقطة الحفظ", "Checkpoint name");
    checkpointName.setAttribute("aria-label", checkpointName.placeholder);
    const checkpointSave = document.createElement("button");
    checkpointSave.type = "button";
    checkpointSave.className = "button";
    checkpointSave.textContent = tr("احفظ نقطة", "Save checkpoint");
    const checkpointList = document.createElement("select");
    checkpointList.setAttribute("aria-label", tr("نقاط الحفظ", "Saved checkpoints"));
    const checkpointPreview = document.createElement("textarea");
    checkpointPreview.hidden = true;
    checkpointPreview.readOnly = true;
    checkpointPreview.setAttribute("aria-label", tr("معاينة نقطة الحفظ", "Checkpoint preview"));
    const checkpointRestore = document.createElement("button");
    checkpointRestore.type = "button";
    checkpointRestore.className = "button ghost";
    checkpointRestore.hidden = true;
    checkpointRestore.textContent = tr("استرجع إلى المحرر", "Restore into editor");
    const checkpointDelete = document.createElement("button");
    checkpointDelete.type = "button";
    checkpointDelete.className = "button ghost";
    checkpointDelete.hidden = true;
    checkpointDelete.textContent = tr("احذف نقطة الحفظ", "Delete checkpoint");
    checkpointSection.append(checkpointSummary, checkpointStatus, checkpointName,
      checkpointSave, checkpointList, checkpointPreview, checkpointRestore, checkpointDelete);
    panel.append(checkpointSection);
    let checkpointRecords = [];
    let selectedCheckpoint = null;
    const checkpointCanRestore = record => record?.document?.version === 1 &&
      record.document.cue_id === cueID && validDraft(record.document.draft);
    let checkpointEpoch = 0;
    let checkpointBusy = false;
    let checkpointsLoaded = false;
    const renderCheckpointSelection = () => {
      selectedCheckpoint = checkpointRecords.find((record) => record.checkpoint_id === checkpointList.value) || null;
      checkpointPreview.hidden = !selectedCheckpoint;
      checkpointRestore.hidden = !selectedCheckpoint || !checkpointCanRestore(selectedCheckpoint);
      checkpointDelete.hidden = !selectedCheckpoint;
      checkpointPreview.value = selectedCheckpoint ? JSON.stringify(selectedCheckpoint.document?.draft, null, 2) : "";
    };
    const renderCheckpointList = (preferredID = "") => {
      checkpointList.textContent = "";
      checkpointRecords.forEach((record) => {
        const option = document.createElement("option");
        option.value = record.checkpoint_id;
        option.textContent = `${record.name} · ${record.created_at}`;
        checkpointList.append(option);
      });
      checkpointList.hidden = checkpointRecords.length === 0;
      checkpointList.value = checkpointRecords.some((record) => record.checkpoint_id === preferredID) ?
        preferredID : (checkpointRecords[0]?.checkpoint_id || "");
      renderCheckpointSelection();
    };
    checkpointList.onchange = renderCheckpointSelection;
    checkpointSave.onclick = async () => {
      if (!cueID || !ownsView() || checkpointBusy) return;
      const name = checkpointName.value.trim();
      const current = readDraftHistory(true);
      if (!name || !current) {
        checkpointStatus.textContent = tr("أدخل اسماً وتأكد من صلاحية حقول المسودة.", "Enter a name and make sure the draft fields are valid.");
        return;
      }
      const document = recoveryDocument(current);
      if (!fitsHub(document)) {
        checkpointStatus.textContent = sizeNotice();
        return;
      }
      checkpointBusy = checkpointSave.disabled = true;
      try {
        const created = await api(checkpointsPath, {
          method: "POST", json: { name, document },
        });
        if (!active()) return;
        if (!created?.checkpoint_id || created.cue_id !== cueID) throw new Error("Unexpected checkpoint");
        ++checkpointEpoch;
        checkpointRecords = [created, ...checkpointRecords.filter((record) => record.checkpoint_id !== created.checkpoint_id)].slice(0, 20);
        if (checkpointName.value.trim() === name) checkpointName.value = "";
        renderCheckpointList(created.checkpoint_id);
        checkpointStatus.textContent = tr("حُفظت نقطة المسودة. لم يتغير الكيو المنشور.", "Draft checkpoint saved. The authored Cue was not changed.");
      } catch (_) {
        if (active()) checkpointStatus.textContent = tr("تعذّر حفظ نقطة المسودة.", "Could not save the draft checkpoint.");
      } finally {
        checkpointBusy = checkpointSave.disabled = false;
      }
    };
    checkpointRestore.onclick = () => {
      if (!ownsView() || checkpointBusy || !checkpointCanRestore(selectedCheckpoint)) return;
      const current = readDraftHistory(true);
      const stale = !compatible(selectedCheckpoint.document);
      if ((stale || current !== base) && !window.confirm(tr(
        stale ? "تغيّر الكيو منذ نقطة الحفظ. استرجاعها إلى المحرر؟" : "استبدال التعديلات الحالية بمسودة نقطة الحفظ؟",
        stale ? "The Cue changed since this checkpoint. Restore it into the editor?" : "Replace the current edits with this checkpoint draft?",
      ))) return;
      applyEditorDraft(selectedCheckpoint.document.draft);
      recordDraftHistory();
      schedule();
      checkpointStatus.textContent = tr("استُرجعت المسودة في المحرر فقط. احفظ الكيو عند الجاهزية.", "Draft restored into the editor only. Save the Cue when ready.");
    };
    checkpointDelete.onclick = async () => {
      if (!ownsView() || checkpointBusy || !selectedCheckpoint || !window.confirm(tr("حذف نقطة الحفظ المحددة؟", "Delete this checkpoint?"))) return;
      const deleting = selectedCheckpoint;
      checkpointBusy = checkpointDelete.disabled = true;
      try {
        await api(`${checkpointsPath}/${encodeURIComponent(deleting.checkpoint_id)}`, { method: "DELETE" });
        if (!active()) return;
        ++checkpointEpoch;
        checkpointRecords = checkpointRecords.filter((record) => record.checkpoint_id !== deleting.checkpoint_id);
        renderCheckpointList();
        checkpointStatus.textContent = tr("حُذفت نقطة الحفظ.", "Checkpoint deleted.");
      } catch (_) {
        if (active()) checkpointStatus.textContent = tr("تعذّر حذف نقطة الحفظ.", "Could not delete the checkpoint.");
      } finally {
        checkpointBusy = checkpointDelete.disabled = false;
      }
    };
    const loadCheckpoints = async () => {
      if (!cueID || !active() || checkpointBusy) return;
      const epoch = ++checkpointEpoch;
      try {
        const result = await api(checkpointsPath);
        if (!active() || epoch !== checkpointEpoch) return;
        checkpointsLoaded = true;
        checkpointRecords = Array.isArray(result.checkpoints) ?
          result.checkpoints.filter((record) => record?.cue_id === cueID && record?.checkpoint_id && record?.name) : [];
        renderCheckpointList(selectedCheckpoint?.checkpoint_id);
        if (checkpointRecords.length) checkpointStatus.textContent = tr("تُحفظ هذه النقاط لهذا المستخدم والكيو فقط.", "These checkpoints are saved for this user and Cue only.");
      } catch (_) {
        if (active() && epoch === checkpointEpoch) checkpointStatus.textContent = tr("تعذّر تحميل نقاط الحفظ.", "Could not load checkpoints.");
      }
    };
    const clearRecovery = async () => {
      if (generation) {
        await api(path, { method: "DELETE", headers: { "If-Match": generation } });
        generation = "";
      }
    };
    let loading = false;
    let needsRead = true;
    // Internet reachability is not a reliable indicator of access to a local Hub.
    // Pause automatic writes on disconnect, but let a manual check reach the LAN.
    let pauseWrites = false;
    let deleting = false;
    let pendingWrite = null;
    let writing = false;
    const reportFailure = (error) => {
      if (!active()) return;
      // A lost response may already have changed the generation. Never replay
      // the previous write against a newly fetched generation automatically.
      blocked = needsRead = true;
      pendingWrite = null;
      retry.hidden = false;
      restore.hidden = discard.hidden = serverReview.hidden = true;
      if (error?.status === 409) {
        message("تغيّرت نسخة الخادم في تبويب آخر. افحص النسخة قبل الاختيار.",
          "Another tab changed the Hub copy. Check Hub recovery before choosing a version.");
      } else {
        message("تعذّر الاتصال بنسخة الخادم. تحقق من الحفظ المحلي ثم أعد المحاولة.",
          "Hub recovery unavailable. Check browser storage and retry when connected.");
      }
    };
    const cacheLocal = () => {
      if (!active() || restoringDraft) return false;
      const current = readDraftHistory(true);
      if (current === null) {
        localMessage("تعذّرت قراءة الحقول. أبقِ المحرر مفتوحاً.", "Cannot read the draft. Keep this editor open.");
        return false;
      }
      const stored = writeLocal(current);
      if (stored && !localPending) {
        localMessage(current === base ? "" : "حُفظت مسودة في المتصفح.",
          current === base ? "" : "Draft stored in this browser.");
      }
      return stored;
    };
    const flush = (keepalive = false) => {
      if (!active() || blocked || localPending || restoringDraft || pauseWrites) return;
      const current = readDraftHistory(true);
      if (current === null) {
        message("تعذّر قراءة حقول المحرر. آخر نسخة محفوظة تبقى متاحة.",
          "The editor fields could not be read. The last saved recovery is still available.");
        return;
      }
      // Keep one request in flight and only the newest unsent state. The
      // snapshot may be a return to the baseline while a write is pending.
      pendingWrite = {current, keepalive};
      if (writing) return;
      writing = true;
      queue = queue.then(async () => {
        try {
          while (pendingWrite && active() && !blocked && !pauseWrites && !localPending) {
            const next = pendingWrite;
            pendingWrite = null;
            if (next.current === lastSaved) continue;
            if (next.current === base) {
              if (ownsRecovery) await clearRecovery();
              ownsRecovery = false;
              lastSaved = base;
              message("", "");
              continue;
            }
            const document = recoveryDocument(next.current);
            if (!fitsHub(document)) {
              status.textContent = sizeNotice();
              continue;
            }
            const saved = await api(path, {method: "PUT", json: {generation, document}, keepalive: next.keepalive});
            if (!saved?.generation) throw new Error("Missing recovery generation");
            generation = saved.generation;
            ownsRecovery = true;
            lastSaved = next.current;
            if (!pendingWrite && ownedDraft === lastSaved) {
              message("حُفظت نسخة استرجاع على الخادم.", "Recovery saved on the Hub.");
            }
          }
        } catch (error) {
          reportFailure(error);
        } finally {
          writing = false;
          pendingWrite = null;
        }
      });
    };
    const schedule = (event) => {
      if (!active() || restoringDraft || panel.contains?.(event?.target || null) ||
          event?.target?.closest?.("#sc009ActionPresets")) return;
      cacheLocal();
      clearTimeout(timer);
      timer = setTimeout(flush, 400);
    };
    const options = { signal: lifetime.signal };
    form.addEventListener("input", schedule, options);
    form.addEventListener("change", schedule, options);
    const changes = new MutationObserver(schedule);
    changes.observe(pick("actionsEditor"), { childList: true, subtree: true });
    const reconnect = () => {
      if (!ownsView() || loading || deleting || writing) return;
      pauseWrites = false;
      retry.hidden = true;
      if (needsRead) load();
      else if (blocked) message("راجع نسخة الخادم قبل المتابعة.", "Review Hub recovery before continuing.");
      else {
        message("", "");
        flush();
      }
      if (!checkpointsLoaded) loadCheckpoints();
    };
    retry.onclick = reconnect;
    window.addEventListener("online", reconnect, options);
    window.addEventListener("offline", () => {
      if (!active()) return;
      pauseWrites = true;
      cacheLocal();
      retry.hidden = false;
      message("انقطع الاتصال. راجع حالة الحفظ المحلي.", "Offline. Check browser storage status.");
    }, options);
    window.addEventListener("pagehide", () => { cacheLocal(); flush(true); }, options);
    window.addEventListener("storage", event => {
      if (!active() || !prefix || event.storageArea !== window.localStorage ||
          (event.key !== null && !event.key.startsWith(prefix))) return;
      const selected = localPending?.key;
      if (event.key === null) {
        for (let i = candidates.length - 1; i >= 0; i--) {
          if (candidates[i].storage === event.storageArea) candidates.splice(i, 1);
        }
      } else {
        const index = candidates.findIndex(item => item.key === event.key);
        if (index >= 0) candidates.splice(index, 1);
        if (event.newValue && event.key !== ownedKey) {
          try { addCandidate(event.storageArea, event.key); } catch (_) { /* ignore incomplete records */ }
        }
      }
      refreshLocalChoices(selected);
      if (!event.newValue && (event.key === ownedKey || event.key === null)) {
        ownedKey = ownedRaw = "";
        ownedDraft = base;
        localMessage("حُذفت النسخة المحلية في تبويب آخر. احفظها قبل الإغلاق.",
          "Another tab removed this copy. Keep it locally before closing.");
      } else if (!localPending) {
        localMessage("", "");
      }
    }, options);
    keepLocal.onclick = () => {
      if (!ownsView() || !cacheLocal()) return;
      clearTimeout(timer);
      finished = true;
      dialog.close();
    };

    localRestore.onclick = () => {
      if (!ownsView() || !localPending || !stillAvailable(localPending)) return;
      if (!compatible(localPending.saved)) {
        localReview.value = JSON.stringify(localPending.saved.draft, null, 2);
        localReview.hidden = false;
        return;
      }
      if (readDraftHistory(true) !== base &&
          !window.confirm(tr("استبدال التعديلات الحالية بمسودة التبويب؟", "Replace current edits with this tab's draft?"))) return;
      const recovered = localPending.saved.draft;
      if (!writeLocal(JSON.stringify(recovered))) return;
      applyEditorDraft(recovered);
      recordDraftHistory();
      removeLocalCandidate();
      schedule();
    };
    localDiscard.onclick = () => {
      if (!ownsView() || !window.confirm(tr("حذف المسودة المحلية؟", "Delete this local recovery draft?"))) return;
      if (!localPending || !removeLocalCandidate()) return;
      schedule();
    };
    const closeRecovery = () => {
      if (!active()) return;
      writeLocal(base);
      finished = true;
      clearTimeout(timer);
      blocked = true;
      queue = queue.then(async () => {
        // A save/discard event from an obsolete editor must not delete the
        // previous Project's server recovery after the operator switched
        // projects. Its local copy remains available in the original scope.
        if (ownsRecovery && sameScope()) {
          await clearRecovery();
        }
      }).catch(reportFailure);
    };
    dialog.addEventListener("stagecore:cue-saved", closeRecovery, options);
    dialog.addEventListener("stagecore:cue-discard", closeRecovery, options);
    const dispose = () => {
      finished = true;
      clearTimeout(timer);
      changes.disconnect();
      lifetime.abort();
      panel.remove();
      if (dialog.disposeRecovery === dispose) delete dialog.disposeRecovery;
    };
    dialog.disposeRecovery = dispose;
    dialog.addEventListener("close", () => { if (!dialog.open) dispose(); }, options);
    async function load() {
      if (!active() || loading || writing || deleting) return;
      loading = blocked = true;
      retry.disabled = true;
      try {
        const saved = await api(path);
        if (!active()) return;
        if (typeof saved?.generation !== "string") throw new Error("Invalid recovery response");
        needsRead = false;
        retry.hidden = !pauseWrites;
        ownsRecovery = false;
        generation = saved.generation;
        lastSaved = base;
        const document = saved.document;
        if (!generation) {
          blocked = false;
          message("", "");
          flush();
          return;
        }
        const draft = document?.draft;
        const matches = compatible(document);
        const sameCue = document?.cue_id === cueID;
        message(matches ? "توجد مسودة محفوظة لهذا الكيو. راجعها قبل الاسترجاع." :
          "نسخة الخادم لكيو آخر أو لإصدار سابق. لم تُستبدل.",
          matches ? "Review the Hub draft before restoring it." :
          "The Hub copy belongs to another Cue or revision. It has not been overwritten.");
        serverReview.value = JSON.stringify(draft ?? {}, null, 2);
        serverReview.hidden = false;
        restore.hidden = !matches;
        discard.hidden = !sameCue;
        restore.onclick = () => {
          if (!ownsView() || !matches || deleting || restore.hidden || (readDraftHistory(true) !== base &&
              !window.confirm(tr("استبدال التعديلات الحالية بالمسودة المحفوظة؟", "Replace these edits with the saved draft?")))) return;
          applyEditorDraft(draft);
          lastSaved = readDraftHistory(true);
          recordDraftHistory();
          ownsRecovery = true;
          blocked = false;
          restore.hidden = discard.hidden = serverReview.hidden = true;
          cacheLocal();
          message("استُرجعت المسودة.", "Draft recovered.");
        };
        discard.onclick = async () => {
          if (!ownsView() || !sameCue || deleting || discard.hidden ||
              !window.confirm(tr("حذف نسخة الاسترجاع من الخادم؟", "Delete this Hub recovery copy?"))) return;
          deleting = discard.disabled = restore.disabled = true;
          try {
            await clearRecovery();
            if (!active()) return;
            blocked = false;
            restore.hidden = discard.hidden = serverReview.hidden = true;
            message("حُذفت نسخة الاسترجاع.", "Recovery discarded.");
            flush();
          } catch (error) {
            reportFailure(error);
          } finally {
            deleting = discard.disabled = restore.disabled = false;
          }
        };
      } catch (error) {
        reportFailure(error);
      } finally {
        loading = retry.disabled = false;
      }
    }
    load();
    loadCheckpoints();
  }

  function bindActionPresets(workspace) {
    const {user, csrf, navigation} = state;
    const editor = pick("cueDialog")?.viewCurrent;
    const projectID = state.project?.project_id;
    if (!user || !projectID) return;
    const path = `/api/v1/projects/${encodeURIComponent(projectID)}/cue-action-presets`;
    const panel = document.createElement("details");
    panel.id = "sc009ActionPresets";
    const heading = document.createElement("summary");
    heading.textContent = tr("قوالب الإجراءات", "Action presets");
    const status = document.createElement("p");
    status.className = "muted";
    status.setAttribute("role", "status");
    const name = document.createElement("input");
    name.placeholder = tr("اسم القالب", "Preset name");
    name.setAttribute("aria-label", name.placeholder);
    name.maxLength = 64;
    const description = document.createElement("input");
    description.placeholder = tr("وصف مختصر (اختياري)", "Short description (optional)");
    description.setAttribute("aria-label", description.placeholder);
    description.maxLength = 280;
    const search = document.createElement("input");
    search.type = "search";
    search.className = "sc010-preset-search";
    search.placeholder = tr("ابحث في أسماء القوالب والأهداف والإجراءات", "Search preset names, targets, and actions");
    search.setAttribute("aria-label", search.placeholder);
    const button = (text) => {
      const result = document.createElement("button");
      result.type = "button";
      result.className = "button ghost";
      result.textContent = text;
      return result;
    };
    const save = button(tr("احفظ الإجراء المنسوخ", "Save copied action"));
    const list = document.createElement("ul");
    const emptySearch = document.createElement("p");
    emptySearch.className = "muted sc010-preset-empty";
    emptySearch.setAttribute("role", "status");
    emptySearch.textContent = tr("لا توجد قوالب مطابقة.", "No matching presets.");
    emptySearch.hidden = true;
    panel.append(heading, name, description, save, status, search, list, emptySearch);
    pick(panel.id)?.remove();
    workspace.append(panel);
    const active = () => pick("cueDialog")?.open && panel.isConnected &&
      pick("cueDialog").viewCurrent === editor && state.csrf === csrf && state.navigation === navigation &&
      state.user === user && state.project?.project_id === projectID;
    const filterRows = () => {
      const query = String(search.value || "").trim().toLocaleLowerCase();
      let visibleRows = false;
      for (const row of list.children) {
        row.hidden = Boolean(query) && !String(row.dataset.searchText || "").includes(query);
        visibleRows ||= !row.hidden;
      }
      emptySearch.hidden = visibleRows || list.children.length === 0;
    };
    let refreshGeneration = 0;
    const refresh = async () => {
      const generation = ++refreshGeneration;
      const current = () => active() && generation === refreshGeneration;
      let presets;
      try { ({presets} = await api(path)); }
      catch (error) {
        if (!current()) return;
        if ([401, 403, 404].includes(error.status)) list.replaceChildren();
        status.textContent = errorMessage(error);
        return;
      }
      if (!current()) return;
      const targets = new Map();
      for (const target of state.f002Targets || []) {
        const logicalName = String(target?.logical_name || "").trim();
        if (logicalName && !targets.has(logicalName)) targets.set(logicalName, target.logical_type || "");
      }
      list.replaceChildren();
      for (const preset of presets) {
        const row = document.createElement("li");
        const actions = Array.isArray(preset.actions) ? preset.actions : [preset.action].filter(Boolean);
        row.dataset.searchText = `${preset.name || ""} ${preset.description || ""} ${JSON.stringify(actions)}`.toLocaleLowerCase();
        const targetPresent = actions.length > 0 && actions.every((action) => {
          const targetRef = String(action?.target_ref || "").trim();
          return targetRef && targets.has(targetRef);
        });
        const targetStatus = document.createElement("p");
        targetStatus.className = targetPresent ? "muted" : "message warn";
        targetStatus.setAttribute("role", targetPresent ? "status" : "alert");
        const missingTargetNotice = tr(
          "الهدف غير موجود في إعدادات هذا المشروع. أضف هدفاً أو أعد تعيينه قبل الاعتماد على هذا الكيو.",
          "Target is not present in this Project configuration. Add or remap a target before relying on this Cue.",
        );
        targetStatus.textContent = targetPresent
          ? tr("الهدف موجود في إعدادات هذا المشروع.", "Target is available in this Project configuration.")
          : missingTargetNotice;
        const remaps = document.createElement("details");
        remaps.className = "sc010-preset-remaps";
        const remapHeading = document.createElement("summary");
        remapHeading.textContent = tr("إعادة تعيين الأهداف المفقودة", "Remap missing targets for this Cue");
        remaps.append(remapHeading);
        const mappedTargets = new Map();
        const missingTargets = new Map();
        actions.forEach((action, index) => {
          const originalTarget = String(action?.target_ref || "").trim();
          if (originalTarget && targets.has(originalTarget)) return;
          if (!missingTargets.has(originalTarget)) missingTargets.set(originalTarget, []);
          missingTargets.get(originalTarget).push(index);
        });
        const renderRemaps = () => {
          if (remaps.dataset.ready || !remaps.open) return;
          remaps.dataset.ready = "true";
          for (const [originalTarget, indexes] of missingTargets) {
            const label = document.createElement("label");
            label.className = "sc010-preset-remap";
            const caption = document.createElement("span");
            const actionNumbers = indexes.map((index) => index + 1).join(", ");
            caption.textContent = tr(
              `الإجراءات ${actionNumbers} — الهدف الحالي: ${originalTarget || "غير محدد"}`,
              `Actions ${actionNumbers} — current target: ${originalTarget || "unset"}`,
            );
            const select = document.createElement("select");
            select.className = "sc010-target-remap";
            select.setAttribute("aria-label", caption.textContent);
            const empty = document.createElement("option");
            empty.value = "";
            empty.textContent = tr("أبقِ الهدف كما هو", "Keep current target");
            select.append(empty);
            for (const [logicalName, type] of targets) {
              const option = document.createElement("option");
              option.value = logicalName;
              option.textContent = `${logicalName} · ${type}`;
              select.append(option);
            }
            select.addEventListener("change", () => {
              const replacement = String(select.value || "").trim();
              if (replacement) mappedTargets.set(originalTarget, replacement);
              else mappedTargets.delete(originalTarget);
              targetStatus.className = "message warn";
              if (Array.from(missingTargets.keys()).every((target) => mappedTargets.has(target))) {
                targetStatus.textContent = tr(
                  "ستُطبّق إعادة التعيين على نسخة المسودة فقط. تحقّق من توافق الهدف قبل النشر.",
                  "Targets will be remapped in this Draft Cue only. Verify target compatibility before publishing.",
                );
              } else {
                targetStatus.textContent = missingTargetNotice;
              }
            });
            label.append(caption, select);
            remaps.append(label);
          }
        };
        remaps.addEventListener("toggle", renderRemaps);
        const preview = document.createElement("details");
        const previewHeading = document.createElement("summary");
        previewHeading.textContent = actions.length > 1
          ? tr(`معاينة ${actions.length} إجراءات`, `Preview ${actions.length} actions`)
          : tr("معاينة تفاصيل الإجراء", "Preview action details");
        const previewContent = document.createElement("pre");
        previewContent.className = "mono muted";
        previewContent.textContent = JSON.stringify(actions.length > 1 ? actions : actions[0] || {}, null, 2);
        preview.append(previewHeading, previewContent);
        const insert = button(actions.length > 1
          ? tr(`أضف ${actions.length} إجراءات إلى الكيو`, `Add ${actions.length} actions to Cue`)
          : tr("أضف إلى الكيو", "Add to Cue"));
        insert.onclick = () => {
          if (!active() || !Array.from(list.children).includes(row)) return;
          actions.forEach((action, index) => {
            const copy = structuredClone(action);
            const originalTarget = String(action?.target_ref || "").trim();
            if (mappedTargets.has(originalTarget)) copy.target_ref = mappedTargets.get(originalTarget);
            addActionEditor({ ...copy, action_id: "" });
          });
          refreshActions();
        };
        const remove = button(tr("احذف القالب", "Delete preset"));
        remove.onclick = async () => {
          if (!active() || remove.disabled || !Array.from(list.children).includes(row) || !window.confirm(tr("حذف قالب «" + preset.name + "»؟", "Delete preset “" + preset.name + "”?"))) return;
          remove.disabled = true;
          try {
            await api(path + "/" + encodeURIComponent(preset.preset_id), { method: "DELETE" });
            if (active()) await refresh();
          } catch (error) {
            if (active()) status.textContent = errorMessage(error);
          } finally {
            remove.disabled = false;
          }
        };
        row.append(preset.name);
        if (preset.description) {
          const descriptionText = document.createElement("p");
          descriptionText.className = "muted sc010-preset-description";
          descriptionText.textContent = preset.description;
          row.append(descriptionText);
        }
        row.append(targetStatus);
        if (missingTargets.size) row.append(remaps);
        row.append(preview, insert, " ", remove);
        list.append(row);
      }
      filterRows();
    };
    search.addEventListener("input", filterRows);
    panel.addEventListener("toggle", () => {
      if (panel.open && active()) refresh().catch((error) => {
        if (active()) status.textContent = errorMessage(error);
      });
    });
    save.onclick = async () => {
      if (!active() || save.disabled) return;
      const actions = clipboardActions();
      const label = name.value.trim();
      if (!actions.length || !label) {
        status.textContent = tr("انسخ إجراءً أو مجموعة إجراءات واكتب اسم القالب.", "Copy one or more actions and enter a preset name.");
        return;
      }
      save.disabled = true;
      try {
        const preset = actions.length > 1 ? { name: label, actions } : { name: label, action: actions[0] };
        const summary = description.value.trim();
        if (summary) preset.description = summary;
        await api(path, { method: "POST", json: preset });
        if (!active()) return;
        if (name.value.trim() === label && description.value.trim() === summary) {
          name.value = "";
          description.value = "";
        }
        status.textContent = tr("حُفظ القالب.", "Preset saved.");
        await refresh();
      } catch (error) {
        if (active()) status.textContent = error.status === 409
          ? tr("الاسم موجود أو وصلت إلى ٣٢ قالباً.", "The name exists or the 32-preset limit was reached.")
          : errorMessage(error);
      } finally {
        save.disabled = false;
      }
    };
  }

  function formSignature() {
    // Compare the authored Draft representation, not every control nested
    // under the form. Recovery, history, presets, and clipboard widgets are
    // mounted asynchronously and are not Cue edits.
    return readDraftHistory(true);
  }

  function bindFormGuards() {
    const form = pick("cueForm");
    if (form.dataset.sc008Guarded) return;
    form.dataset.sc008Guarded = "true";
    form.addEventListener("click", (event) => {
      if (!event.target.closest("#closeCueDialog, #cancelCueButton")) return;
      const currentFormState = formSignature();
      if (initialFormState !== null && initialFormState === currentFormState) return;
      if (!window.confirm(phrase("cue.studio.close_warning"))) {
        event.preventDefault();
        event.stopImmediatePropagation();
      } else {
        pick("cueDialog")?.dispatchEvent(new Event("stagecore:cue-discard"));
      }
    }, true);
    pick("cueDialog")?.addEventListener("cancel", (event) => {
      if (initialFormState !== formSignature() &&
          !window.confirm(tr("تجاهل التغييرات غير المحفوظة؟", "Discard unsaved changes?"))) {
        event.preventDefault();
      } else if (initialFormState !== formSignature()) {
        pick("cueDialog")?.dispatchEvent(new Event("stagecore:cue-discard"));
      }
    });
    form.addEventListener("invalid", (event) => {
      const card = event.target.closest(".sc008-action-card");
      if (card) expandCard(card, true);
      const optional = event.target.closest("#sc008Optional");
      if (optional) optional.open = true;
    }, true);
  }

  function initializeEditor(cue) {
    const form = pick("cueForm");
    if (!form || !pick("actionsEditor")) return;
    form.classList.add("sc008-form");
    pick("cueDialog")?.classList.add("sc008-dialog");
    const meta = pick("cueName")?.closest(".form-grid.two");
    const workspace = pick("sc008Workarea") || document.createElement("section");
    workspace.id = "sc008Workarea";
    workspace.className = "sc008-workarea";
    if (!workspace.isConnected && meta) meta.after(workspace);

    const heading = pick("addActionButton")?.closest(".section-title-row");
    if (heading) workspace.append(heading);
    ensurePicker(workspace);
    const composer = pick("f002CueComposer");
    if (composer) workspace.append(composer);
    workspace.append(pick("actionsEditor"));

    const empty = pick("sc008Empty") || document.createElement("p");
    empty.id = "sc008Empty";
    empty.className = "sc008-empty";
    empty.textContent = tr("اختَر نوع إجراء حتى تبني الكيو.", "Choose an action to start building this Cue.");
    workspace.append(empty);

    const counter = pick("sc008ActionCount") || document.createElement("span");
    counter.id = "sc008ActionCount";
    counter.className = "sc008-count";
    heading?.querySelector("h3")?.append(" ", counter);
    const addButton = pick("addActionButton");
    if (addButton) addButton.textContent = tr("+ إضافة إجراء", "+ Add action");
    const paste = pick("sc008PasteAction") || document.createElement("button");
    paste.id = "sc008PasteAction";
    paste.className = "button ghost";
    paste.type = "button";
    paste.textContent = tr("لصق إجراء", "Paste action");
    paste.disabled = !clipboardAction();
    paste.onclick = pasteClipboardAction;
    if (!paste.isConnected) addButton?.after(paste);
    const mapTargets = pick("sc008MapCopiedTargets") || document.createElement("button");
    mapTargets.id = "sc008MapCopiedTargets";
    mapTargets.className = "button ghost";
    mapTargets.type = "button";
    mapTargets.textContent = tr("تعيين أهداف النسخ", "Map copied targets");
    mapTargets.disabled = true;
    mapTargets.onclick = showCrossProjectTargetMapDialog;
    if (!mapTargets.isConnected) paste.after(mapTargets);
    const copySelected = pick("sc008CopySelectedActions") || document.createElement("button");
    copySelected.id = "sc008CopySelectedActions";
    copySelected.className = "button ghost";
    copySelected.type = "button";
    copySelected.textContent = tr("نسخ المحدد للكيوهات", "Copy selected to other Cues");
    copySelected.disabled = true;
    copySelected.onclick = copySelectedActionsToClipboard;
    if (!copySelected.isConnected) mapTargets.after(copySelected);
    const optional = createOptionalDetails(form);
    if (!optional.isConnected) workspace.after(optional);
    optional.open = !!(cue?.notes_summary || cue?.criticality === "CRITICAL" ||
      cue?.enabled === false || (cue?.execution_policy?.linked_cue_ids || []).length ||
      Number(cue?.execution_policy?.start_delay_ms || 0) > 0);

    if (composer) {
      composer.hidden = true;
      composer.querySelectorAll("[data-f002-extension],[data-f002-import]")
        .forEach((section) => { section.hidden = true; });
    }
    actionCards().forEach((card, index) => {
      decorateAction(card, !!cue?.actions?.[index]?.action_id);
      expandCard(card, index === 0);
    });
    refreshActions();
    bindFormGuards();
    initialFormState = formSignature();
    bindDraftHistory(form, paste);
    bindEditorRecovery(form, cue, workspace);
    bindActionPresets(workspace);
  }

  // Base Cue creation attaches a click listener. Capture before that listener
  // so the Add action button opens the type picker rather than a raw OSC card.
  pick("addActionButton")?.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    const picker = pick("sc008Picker");
    picker?.classList.toggle("is-open");
    pick("f002CueComposer")?.setAttribute("hidden", "");
    if (picker?.classList.contains("is-open")) picker.scrollIntoView({ block: "nearest" });
  }, true);

  const previousOpen = openCueEditor;
  openCueEditor = function sc008OpenCueEditor(cue) {
    previousOpen(cue);
    initializeEditor(cue);
  };

  async function moveCueToPosition(cue) {
    const current = captureOperatorView("cues");
    if (!current()) return;
    if (!cue || !(state.cues || []).length) return;
    const ordered = state.cues || [];
    const sourceIndex = ordered.findIndex((item) => item.cue_id === cue.cue_id);
    if (sourceIndex < 0) return;
    const raw = window.prompt(
      tr("انقل كيو «" + cue.name + "» إلى أي رقم؟ (1–" + ordered.length + ")",
        "Move Cue “" + cue.name + "” to position (1–" + ordered.length + ")"),
      String(sourceIndex + 1)
    );
    if (raw === null || !current() || state.cues !== ordered) return;
    const value = raw.trim();
    const number = Number(value);
    if (!/^[0-9]+$/.test(value) || !Number.isSafeInteger(number) ||
        number < 1 || number > ordered.length) {
      window.alert(tr("أدخل رقماً صحيحاً ضمن نطاق الكيوهات.",
        "Enter an integer position within the Cue list."));
      return;
    }
    if (number === sourceIndex + 1) return;
    const moved = [...ordered];
    const [item] = moved.splice(sourceIndex, 1);
    moved.splice(number - 1, 0, item);
    try {
      await api(`/api/v1/projects/${encodeURIComponent(state.project.project_id)}/cues/reorder`, {
        method: "POST",
        json: { cue_ids: moved.map((entry) => entry.cue_id), expected_cue_ids: ordered.map(entry => entry.cue_id) },
      });
      if (!current()) return;
      await renderCues(tr("تم تحديث ترتيب الكيوهات في المسودة.", "Draft Cue order updated."));
    } catch (error) {
      if (!current()) return;
      if (error.payload?.error_code === "CUE_ORDER_CHANGED") {
        await renderCues(tr("تغيّر ترتيب الكيوهات. راجع القائمة المحدّثة قبل النقل.",
          "Cue order changed. Review the refreshed list before moving again."), "warn");
        return;
      }
      setMessage(globalMessage, errorMessage(error), error?.status === 409 ? "warn" : "error");
    }
  }

  function cueActionExecutionModeText(mode) {
    switch (String(mode || "SEQUENTIAL").toUpperCase()) {
      case "SEQUENTIAL":
        return tr("تتابعي؛ ينتظر هذا الإجراء، وقد تستمر إجراءات متوازية سابقة بالتزامن.",
          "Sequential; waits for this Action while earlier parallel Actions may continue.");
      case "PARALLEL":
        return tr("متوازٍ؛ يُنتظر عند الحاجز التالي أو نهاية الكيو، وقد ينتهي مبكراً عند الإيقاف أو الفشل.",
          "Parallel; joined at the next barrier or end of Cue, and may end earlier on STOP or failure.");
      case "PARALLEL_BARRIER":
        return tr("حاجز متوازٍ؛ يبدأ بالتزامن ثم ينتظر كل الإجراءات المعلقة.",
          "Parallel barrier; starts concurrently, then waits for all pending Actions.");
      default:
        return tr("نمط تنفيذ غير مدعوم: ", "Unsupported execution mode: ") + String(mode);
    }
  }

  // Read-only planning from the loaded revision. No runtime API is used.
  function planCueInspection(root, cues) {
    const byID = new Map(cues.map((cue) => [cue.cue_id, cue]));
    const parents = new Map();
    const ambiguous = new Set();
    for (const cue of cues) {
      for (const child of cueLinkedIDs(cue)) {
        if (parents.has(child) && parents.get(child) !== cue.cue_id) {
          ambiguous.add(child);
        } else {
          parents.set(child, cue.cue_id);
        }
      }
    }
    const parent = ambiguous.has(root.cue_id) ? undefined : parents.get(root.cue_id);
    const active = new Set();
    const seen = new Set();
    const stack = [{ id: root.cue_id }];
    const group = [];
    const issues = [];
    while (stack.length) {
      const { id, done } = stack.pop();
      if (done) {
        active.delete(id);
        continue;
      }
      if (active.has(id)) {
        issues.push({ kind: "cycle", id });
        continue;
      }
      if (seen.has(id)) continue;
      if (ambiguous.delete(id)) issues.push({ kind: "multiple-parents", id });
      const cue = byID.get(id);
      if (!cue || (cue.enabled === false && id !== root.cue_id)) {
        issues.push({ kind: cue ? "disabled" : "missing", id });
        continue;
      }
      seen.add(id);
      active.add(id);
      group.push({
        cue,
        delay: cuePolicyObject(cue).start_delay_ms || 0,
        actions: [...(cue.actions || [])].sort((a, b) => a.order_index - b.order_index),
      });
      stack.push({ id, done: true });
      for (const child of cueLinkedIDs(cue).reverse()) stack.push({ id: child });
    }
    return { group, issues, parent, linkedCuesConcurrent: group.length > 1 };
  }

  function cueInspectionTarget(targets, targetRef) {
    return (Array.isArray(targets) ? targets : []).find((target) =>
      target.logical_name === targetRef || target.target_ref === targetRef || target.alias_id === targetRef) || null;
  }

  function cueInspectionParameters(action) {
    const value = action?.parameters;
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
    if (typeof value !== "string") return {};
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  // This is a local, hypothetical dispatch timeline. With no latency
  // assumption, offsets are lower bounds because capability completion time
  // is unknown. It deliberately never calls an execution API.
  function cueInspectionTimeline(plan, options = {}) {
    const targets = Array.isArray(options.targets) ? options.targets : [];
    const scenario = options.scenario || "baseline";
    const offlineTarget = String(options.offlineTarget || "");
    const latencyMS = Math.max(0, Number(options.latencyMS) || 0);
    const rows = [];

    for (const member of plan.group || []) {
      let cursorMS = 0;
      let gate = [];
      let pending = [];
      let blockedReason = "";
      const actions = [...(member.actions || [])].sort((a, b) => a.order_index - b.order_index);
      for (const action of actions) {
        const mode = String(action.execution_mode || "SEQUENTIAL").toUpperCase();
        const actionDelayMS = Math.max(0, Number(action.timeout_policy?.start_delay_ms) || 0);
        const waitFor = [...gate];
        const dispatchMS = cursorMS + actionDelayMS;
        const timeoutMS = Number(action.timeout_policy?.timeout_ms) || 0;
        const target = cueInspectionTarget(targets, action.target_ref);
        const logicalType = String(target?.logical_type || "").toUpperCase();
        const capability = String(action.capability_key || "").toLowerCase();
        const onError = String(action.error_policy?.on_error || "CONTINUE").toUpperCase();
        let outcome = action.enabled === false ? "SKIPPED_DISABLED"
          : blockedReason ? "SIMULATED_NOT_REACHED" : "PLANNED_ONLY";
        let reason = action.enabled === false ? "ACTION_DISABLED" : blockedReason;

        if (action.enabled !== false && !blockedReason) {
          if (scenario === "offline-target" && action.target_ref && action.target_ref === offlineTarget) {
            outcome = "SIMULATED_BLOCKED";
            reason = "VIRTUAL_TARGET_OFFLINE";
          } else if (scenario === "missing-companion" && logicalType === "MACHINE_ROLE") {
            outcome = "SIMULATED_BLOCKED";
            reason = "COMPANION_MISSING_FOR_MACHINE_ROLE";
          } else if (scenario === "missing-companion" && !target) {
            outcome = "UNVERIFIED_TARGET";
            reason = "TARGET_METADATA_UNAVAILABLE_COMPANION_IMPACT_UNKNOWN";
          } else if (scenario === "missing-dmx" &&
              (capability.startsWith("lighting.") || logicalType.includes("LIGHTING") || logicalType.includes("DMX"))) {
            outcome = "SIMULATED_BLOCKED";
            reason = "DMX_NODE_MISSING";
          } else if (action.target_ref && !target) {
            outcome = "UNVERIFIED_TARGET";
            reason = "TARGET_MAPPING_NOT_CONFIRMED_IN_LOADED_CONFIGURATION";
          }
          if (outcome === "PLANNED_ONLY" && latencyMS > 0 && timeoutMS > 0 && latencyMS > timeoutMS) {
            outcome = "SIMULATED_TIMEOUT";
            reason = "ASSUMED_LATENCY_EXCEEDS_ACTION_TIMEOUT";
          }
        }

        const parameters = cueInspectionParameters(action);
        const rawFade = Number(parameters.fade_ms);
        const fadeMS = Number.isFinite(rawFade) && rawFade >= 0 ? rawFade : null;
        const row = {
          cueID: member.cue.cue_id,
          cueDelayMS: Number(member.delay) || 0,
          action,
          mode,
          actionDelayMS,
          timeoutMS,
          fadeMS,
          dispatchMS: outcome === "SIMULATED_NOT_REACHED" ? null : (Number(member.delay) || 0) + dispatchMS,
          waitFor,
          outcome,
          reason,
          latencyMS: action.enabled === false ? 0 : latencyMS,
          completionMS: outcome === "SIMULATED_TIMEOUT" ? timeoutMS
            : outcome === "SIMULATED_BLOCKED" || action.enabled === false ? 0 : latencyMS,
        };
        rows.push(row);
        if (action.enabled === false || blockedReason) continue;

        // Match Cue Engine scheduling: PARALLEL dispatches in the background;
        // SEQUENTIAL waits for its own completion; PARALLEL_BARRIER joins all
        // pending Actions, including itself, before later Actions are started.
        if (mode === "PARALLEL") {
          pending.push({
            id: action.action_id,
            completionMS: dispatchMS + row.completionMS,
            fatal: (row.outcome === "SIMULATED_BLOCKED" || row.outcome === "SIMULATED_TIMEOUT") && onError !== "CONTINUE",
          });
        } else if (mode === "SEQUENTIAL") {
          cursorMS = dispatchMS + row.completionMS;
          gate = action.action_id ? [action.action_id] : [];
          if ((row.outcome === "SIMULATED_BLOCKED" || row.outcome === "SIMULATED_TIMEOUT") && onError !== "CONTINUE") {
            blockedReason = "ACTION_POLICY_FAIL_CUE:" + (action.action_id || "UNKNOWN_ACTION");
          }
        } else if (mode === "PARALLEL_BARRIER") {
          pending.push({
            id: action.action_id,
            completionMS: dispatchMS + row.completionMS,
            fatal: (row.outcome === "SIMULATED_BLOCKED" || row.outcome === "SIMULATED_TIMEOUT") && onError !== "CONTINUE",
          });
          cursorMS = Math.max(cursorMS, ...pending.map((item) => item.completionMS));
          gate = pending.map((item) => item.id).filter(Boolean);
          if (pending.some((item) => item.fatal)) blockedReason = "PARALLEL_BARRIER_FATAL_ACTION_FAILURE";
          pending = [];
        } else {
          row.outcome = "PLAN_UNSUPPORTED";
          row.reason = "UNSUPPORTED_EXECUTION_MODE";
          blockedReason = "PREVIOUS_UNSUPPORTED_EXECUTION_MODE:" + (action.action_id || "UNKNOWN_ACTION");
        }
      }
    }
    return rows;
  }

  function renderCueInspectionTimeline(parent, rows, options) {
    const line = (tag, value, className = "") => {
      const node = document.createElement(tag);
      node.textContent = value;
      if (className) node.className = className;
      parent.append(node);
      return node;
    };
    line("p", tr(
      "محاكاة محلية فقط؛ لا تُرسل أوامر. الزمن حد أدنى مبني على التأخيرات المحفوظة، واكتمال الجهاز غير معلوم.",
      "Local simulation only; no commands are sent. Timing is a lower bound from authored delays; device completion is unknown."
    ), "muted");
    line("p", tr(
      "المعاينة لا تثبت إرسال الأمر أو إقرار التطبيق أو ملاحظة خرج فعلي.",
      "This preview does not establish command dispatch, application acknowledgment, or physically observed output."
    ), "muted");
    if (options.latencyMS > 0) line("p", tr(
      "زمن افتراضي مفترض لكل إجراء: ", "Assumed virtual latency per Action: "
    ) + options.latencyMS + " ms · " + tr("ليس قياساً للجهاز.", "not measured from a device."), "muted");
    const list = document.createElement("ol");
    list.className = "cue-inspection-timeline";
    for (const row of rows) {
      const time = row.dispatchMS === null
        ? tr("لن يصل إليه المسار: ", "Not reached in this scenario: ") + row.reason
        : row.waitFor.length
        ? tr("بعد اكتمال ", "after completion of ") + row.waitFor.join(", ") + " · ≥ GO + " + row.dispatchMS + " ms"
        : "≥ GO + " + row.dispatchMS + " ms";
      const values = [
        row.cueID,
        row.action.action_id || tr("إجراء بلا معرّف", "Action without ID"),
        row.action.capability_key || tr("قدرة غير معروفة", "Unknown capability"),
        row.action.target_ref || tr("هدف غير محدد", "No target selected"),
        time,
        cueActionExecutionModeText(row.mode),
        row.fadeMS === null ? "" : tr("Fade ", "Fade ") + row.fadeMS + " ms",
        row.timeoutMS ? tr("مهلة ", "Timeout ") + row.timeoutMS + " ms" : "",
        row.latencyMS ? tr("زمن افتراضي ", "Assumed latency ") + row.latencyMS + " ms" : "",
        row.outcome,
        row.reason,
      ].filter(Boolean).join(" · ");
      const item = document.createElement("li");
      item.textContent = values;
      list.append(item);
    }
    parent.append(list);
    if (!rows.length) line("p", tr("لا توجد إجراءات في هذه السلسلة.", "This Cue group contains no Actions."));
  }

  function cueInspector(cue, cues, projectID, findings) {
    const viewCurrent = captureOperatorView("cues");
    const details = document.createElement("details");
    const title = document.createElement("summary");
    details.classList.add("cue-inspector");
    title.textContent = tr("فاحص الكيو · تشغيل جاف", "Cue Inspector · Dry-run");
    details.append(title);
    details.addEventListener("toggle", () => {
      if (!details.open || details.childElementCount > 1) return;
      const navigation = document.createElement("nav");
      navigation.className = "cue-inspection-navigation";
      navigation.setAttribute("aria-label", tr("التنقل بين الكيوهات", "Cue navigation"));
      const previous = document.createElement("button");
      previous.type = "button";
      previous.className = "button ghost";
      previous.textContent = tr("الكيو السابق (K)", "Previous Cue (K)");
      previous.setAttribute("aria-label", tr("افحص الكيو السابق (K)", "Inspect previous Cue (K)"));
      previous.setAttribute("aria-keyshortcuts", "k");
      const next = document.createElement("button");
      next.type = "button";
      next.className = "button ghost";
      next.textContent = tr("الكيو التالي (J)", "Next Cue (J)");
      next.setAttribute("aria-label", tr("افحص الكيو التالي (J)", "Inspect next Cue (J)"));
      next.setAttribute("aria-keyshortcuts", "j");
      const moveSelection = (offset) => {
        const rows = Array.from(content.querySelectorAll("tr[data-cue-id]")).filter((row) => !row.hidden);
        const index = rows.findIndex((row) => row.dataset.cueId === cue.cue_id);
        if (index < 0 || !viewCurrent()) return;
        const target = rows[index + offset];
        const targetDetails = target?.querySelector("details");
        const targetSummary = targetDetails?.querySelector("summary");
        if (!target || !targetDetails || !targetSummary) return;
        details.open = false;
        targetDetails.open = true;
        target.scrollIntoView({ block: "nearest" });
        targetSummary.focus({ preventScroll: true });
      };
      const rows = Array.from(content.querySelectorAll("tr[data-cue-id]")).filter((row) => !row.hidden);
      const index = rows.findIndex((row) => row.dataset.cueId === cue.cue_id);
      previous.disabled = index <= 0;
      next.disabled = index < 0 || index >= rows.length - 1;
      previous.addEventListener("click", () => moveSelection(-1));
      next.addEventListener("click", () => moveSelection(1));
      details.addEventListener("keydown", (event) => {
        if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        const target = event.target;
        if (target?.isContentEditable || target?.closest?.("input,textarea,select,[contenteditable='true']")) return;
        const key = String(event.key || "").toLowerCase();
        const button = key === "k" ? previous : key === "j" ? next : null;
        if (!button || button.disabled || !details.open) return;
        event.preventDefault();
        button.click();
      });
      navigation.append(previous, next);
      details.append(navigation);
      const plan = planCueInspection(cue, cues);
      const line = (parent, tag, value) => {
        const item = document.createElement(tag);
        item.textContent = value;
        parent.append(item);
        return item;
      };
      line(details, "p", tr("خطة لنسخة التأليف المحمّلة، بدون نشر أو إرسال أي أمر. أوقات التنفيذ الفعلية تعتمد على الأجهزة.", "Plan for the loaded authoring revision. Nothing is published or dispatched. Actual execution time depends on the devices."));
      if (cue.enabled === false) line(details, "p", tr("هذا الكيو معطّل.", "This Cue is disabled."));
      if (plan.parent) line(details, "p", tr("يُشغّل من الكيو الأب ", "Triggered by parent Cue ") + plan.parent);
      if (plan.linkedCuesConcurrent) line(details, "p", tr(
        "الكيوهات المرتبطة تبدأ بالتوازي؛ تأخير بدء كل كيو محسوب من GO وليس من انتهاء الكيو السابق.",
        "Linked Cues start concurrently; each Cue start delay is measured from GO, not from the previous Cue completing."
      ));
      for (const { cue: member, delay, actions } of plan.group) {
        line(details, "strong", [member.display_label, member.name,
          tr("بدء من GO + ", "Start from GO + ") + delay + " ms"].filter(Boolean).join(" · "));
        if (member.notes_summary) line(details, "p", member.notes_summary);
        for (const finding of findings.get(member.cue_id) || []) {
          line(details, "p", [finding.severity, finding.code, finding.message].filter(Boolean).join(" · "));
        }
        const list = document.createElement("ol");
        for (const action of actions) {
          const delay = action.timeout_policy?.start_delay_ms || 0;
          const timeout = action.timeout_policy?.timeout_ms;
          const errorPolicy = action.error_policy || {};
          line(list, "li", [action.capability_key, action.target_ref,
            cueActionExecutionModeText(action.execution_mode),
            delay ? tr("انتظار الإجراء قبل الإرسال ", "Action delay before dispatch ") + delay + " ms" : "",
            timeout ? tr("مهلة ", "Timeout ") + timeout + " ms" : "",
            errorPolicy.require_application_ack ? tr("يتطلب إقرار التطبيق", "Requires application ACK") : "",
            errorPolicy.retry_before_dispatch ? tr("إعادة واحدة قبل الإرسال فقط", "One retry before dispatch only") : "",
            action.enabled === false ? tr("معطّل", "Disabled") : ""].filter(Boolean).join(" · "));
        }
        if (list.childElementCount) details.append(list);
      }
      for (const { kind, id } of plan.issues) {
        const labels = {
          cycle: tr("حلقة ربط", "Link cycle"),
          disabled: tr("رابط لكيو معطّل", "Link to disabled Cue"),
          missing: tr("رابط لكيو مفقود", "Link to missing Cue"),
          "multiple-parents": tr("الكيو مرتبط بأكثر من كيو أب", "Cue is linked by more than one parent"),
        };
        line(details, "p", labels[kind] + " · " + id);
      }
      const scenarioPanel = document.createElement("section");
      scenarioPanel.className = "cue-inspection-scenario";
      const scenarioTitle = document.createElement("strong");
      scenarioTitle.textContent = tr("محاكاة مسار المسودة", "Draft path simulation");
      scenarioPanel.append(scenarioTitle);
      const scenarioControls = document.createElement("div");
      scenarioControls.className = "cue-inspection-controls";
      const scenarioSelect = document.createElement("select");
      scenarioSelect.setAttribute("aria-label", tr("سيناريو افتراضي", "Virtual scenario"));
      [
        ["baseline", tr("المسار الأساسي", "Baseline path")],
        ["offline-target", tr("هدف افتراضي غير متصل", "Virtual target offline")],
        ["missing-companion", tr("Companion مفقود", "Companion missing")],
        ["missing-dmx", tr("عقدة DMX مفقودة", "DMX node missing")],
      ].forEach(([value, label]) => {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        scenarioSelect.append(option);
      });
      scenarioControls.append(scenarioSelect);
      const targetRefs = [...new Set(plan.group.flatMap((member) => member.actions || [])
        .map((action) => String(action.target_ref || "").trim()).filter(Boolean))];
      const targetSelect = document.createElement("select");
      targetSelect.setAttribute("aria-label", tr("الهدف الافتراضي غير المتصل", "Virtual offline target"));
      const targetPlaceholder = document.createElement("option");
      targetPlaceholder.value = "";
      targetPlaceholder.textContent = tr("اختر هدفاً", "Choose a target");
      targetSelect.append(targetPlaceholder);
      targetRefs.forEach((ref) => {
        const option = document.createElement("option");
        option.value = ref;
        option.textContent = ref;
        targetSelect.append(option);
      });
      targetSelect.hidden = true;
      scenarioControls.append(targetSelect);
      const latencySelect = document.createElement("select");
      latencySelect.setAttribute("aria-label", tr("زمن المحاكاة الافتراضي", "Assumed virtual latency"));
      [[0, "0 ms"], [100, "100 ms"], [250, "250 ms"], [1000, "1000 ms"]].forEach(([value, label]) => {
        const option = document.createElement("option");
        option.value = String(value);
        option.textContent = label;
        latencySelect.append(option);
      });
      scenarioControls.append(latencySelect);
      scenarioSelect.addEventListener("change", () => {
        targetSelect.hidden = scenarioSelect.value !== "offline-target";
      });
      const previewButton = document.createElement("button");
      previewButton.type = "button";
      previewButton.className = "button ghost";
      previewButton.textContent = tr("اعرض المحاكاة", "Preview simulation");
      scenarioControls.append(previewButton);
      const simulationResult = document.createElement("div");
      simulationResult.className = "cue-inspection-result";
      simulationResult.setAttribute("role", "status");
      previewButton.addEventListener("click", () => {
        simulationResult.replaceChildren();
        const options = {
          scenario: scenarioSelect.value,
          offlineTarget: targetSelect.value,
          latencyMS: Number(latencySelect.value),
          targets: state.f002Targets || [],
        };
        const rows = cueInspectionTimeline(plan, options);
        renderCueInspectionTimeline(simulationResult, rows, options);
      });
      scenarioPanel.append(scenarioControls, simulationResult);
      details.append(scenarioPanel);
      const button = line(details, "button", tr("افحص جاهزية النسخة المنشورة", "Check published snapshot readiness"));
      button.type = "button";
      button.className = "button ghost";
      const result = document.createElement("div");
      result.setAttribute("role", "status");
      details.append(result);
      button.addEventListener("click", async () => {
        if (!viewCurrent() || state.project?.project_id !== projectID) return;
        button.disabled = true;
        result.textContent = tr("جاري فحص الجاهزية…", "Checking readiness…");
        try {
          const report = await api(`/api/v1/projects/${encodeURIComponent(projectID)}/preflight`);
          if (!viewCurrent() || !result.isConnected || state.project?.project_id !== projectID) return;
          result.replaceChildren();
          line(result, "strong", tr("النسخة المنشورة ", "Published snapshot ") +
            [report.snapshot_version, report.runtime_snapshot_id, report.status].filter(Boolean).join(" · "));
          const list = document.createElement("ul");
          for (const check of report.checks || []) {
            if (check.status !== "PASS") {
              line(list, "li", [check.status, check.category, check.summary, check.detail].filter(Boolean).join(" · "));
            }
          }
          if (list.childElementCount) result.append(list);
        } catch (error) {
          if (viewCurrent() && result.isConnected && state.project?.project_id === projectID) result.textContent = errorMessage(error);
        } finally {
          if (button.isConnected) button.disabled = false;
        }
      });

      if (state.currentRevision?.status === "DRAFT" && canEdit()) {
        const quickEdit = document.createElement("section");
        quickEdit.className = "cue-inspection-quick-edit";
        const editButton = document.createElement("button");
        editButton.type = "button";
        editButton.className = "button ghost sc014-quick-edit-open";
        editButton.textContent = tr("تعديل الملصق والملاحظات", "Edit label and notes");
        const form = document.createElement("form");
        form.className = "sc014-quick-edit-form";
        form.hidden = true;
        const label = document.createElement("label");
        label.textContent = tr("ملصق الكيو", "Cue label");
        const labelInput = document.createElement("input");
        labelInput.type = "text";
        labelInput.setAttribute("aria-label", tr("ملصق الكيو", "Cue label"));
        labelInput.value = cue.display_label || "";
        label.append(labelInput);
        const notes = document.createElement("label");
        notes.textContent = tr("ملاحظات المشغل", "Operator notes");
        const notesInput = document.createElement("textarea");
        notesInput.rows = 2;
        notesInput.setAttribute("aria-label", tr("ملاحظات المشغل", "Operator notes"));
        notesInput.value = cue.notes_summary || "";
        notes.append(notesInput);
        const actions = document.createElement("div");
        actions.className = "sc014-quick-edit-actions";
        const saveButton = document.createElement("button");
        saveButton.type = "submit";
        saveButton.className = "button primary";
        saveButton.textContent = tr("احفظ في المسودة", "Save to Draft");
        const cancelButton = document.createElement("button");
        cancelButton.type = "button";
        cancelButton.className = "button ghost";
        cancelButton.textContent = tr("إلغاء", "Cancel");
        actions.append(saveButton, cancelButton);
        const status = document.createElement("p");
        status.className = "muted";
        status.setAttribute("role", "status");
        status.setAttribute("aria-live", "polite");
        form.append(label, notes, actions, status);
        quickEdit.append(editButton, form);
        details.append(quickEdit);
        const revisionID = state.currentRevision?.revision_id;

        editButton.addEventListener("click", () => {
          if (!viewCurrent() || state.project?.project_id !== projectID || state.currentRevision?.status !== "DRAFT" || !canEdit()) return;
          editButton.hidden = true;
          form.hidden = false;
          labelInput.focus();
        });
        cancelButton.addEventListener("click", () => {
          form.reset();
          labelInput.value = cue.display_label || "";
          notesInput.value = cue.notes_summary || "";
          status.textContent = "";
          form.hidden = true;
          editButton.hidden = false;
          editButton.focus();
        });
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          if (saveButton.disabled) return;
          if (!viewCurrent() || state.project?.project_id !== projectID || state.currentRevision?.revision_id !== revisionID ||
              state.currentRevision?.status !== "DRAFT" || !canEdit()) {
            status.textContent = tr("تغيّرت المسودة أو الصلاحية؛ أعد فتح فاحص الكيو قبل الحفظ.",
              "The Draft or your access changed. Reopen the Cue Inspector before saving.");
            return;
          }
          saveButton.disabled = true;
          status.textContent = tr("جاري حفظ الملصق والملاحظات في المسودة…", "Saving label and notes to Draft…");
          const writeActions = (cue.actions || []).map((action, index) => ({
            action_id: action.action_id || undefined,
            order_index: Number.isInteger(action.order_index) ? action.order_index : index,
            execution_mode: action.execution_mode || "SEQUENTIAL",
            target_ref: action.target_ref || "",
            capability_key: action.capability_key || "",
            parameters: action.parameters ?? {},
            timeout_policy: action.timeout_policy ?? {},
            error_policy: action.error_policy ?? {},
            priority_class: action.priority_class || "P1",
            enabled: action.enabled !== false,
          }));
          const body = {
            display_label: labelInput.value.trim(),
            name: cue.name,
            order_index: cue.order_index,
            cue_type: cue.cue_type || "STANDARD",
            criticality: cue.criticality || "NORMAL",
            enabled: cue.enabled !== false,
            execution_policy: cuePolicyObject(cue),
            notes_summary: notesInput.value.trim(),
            actions: writeActions,
          };
          try {
            await api(`/api/v1/projects/${encodeURIComponent(projectID)}/cues/${encodeURIComponent(cue.cue_id)}`,
              { method: "PUT", json: body });
            if (!viewCurrent() || !form.isConnected || state.project?.project_id !== projectID) return;
            const scrollY = window.scrollY;
            await renderCues(tr("تم تحديث الملصق والملاحظات في المسودة.", "Cue label and notes updated in Draft."));
            if (!viewCurrent()) return;
            window.scrollTo(0, scrollY);
            const row = Array.from(content.querySelectorAll("tr[data-cue-id]"))
              .find((item) => item.dataset.cueId === cue.cue_id && !item.hidden);
            const summary = row?.querySelector("details > summary");
            if (summary) {
              row.querySelector("details").open = true;
              summary.focus({ preventScroll: true });
            }
          } catch (error) {
            if (viewCurrent() && form.isConnected && state.project?.project_id === projectID) status.textContent = errorMessage(error);
          } finally {
            if (saveButton.isConnected) saveButton.disabled = false;
          }
        });
      }
    });
    return details;
  }

  function setCueDraftHistoryButtonState(undo, redo, status) {
    undo.disabled = !status?.can_undo;
    redo.disabled = !status?.can_redo;
  }

  function installProjectDraftHistoryShortcuts() {
    if (document.documentElement.dataset.sc009ProjectHistoryShortcuts) return;
    document.documentElement.dataset.sc009ProjectHistoryShortcuts = "true";
    document.addEventListener("keydown", (event) => {
      if (state.page !== "cues" || event.defaultPrevented || event.isComposing ||
          !(event.ctrlKey || event.metaKey) || event.altKey || document.querySelector("dialog[open]")) return;
      const target = event.target;
      if (target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(String(target?.tagName || "").toUpperCase()) ||
          target?.closest?.("input,textarea,select,[contenteditable='true']")) return;
      const key = String(event.code || event.key || "").toLowerCase();
      const isUndo = key === "keyz" || key === "z";
      const isRedo = key === "keyy" || key === "y";
      const wantsUndo = isUndo && !event.shiftKey;
      const wantsRedo = (isRedo && !event.shiftKey) || (isUndo && event.shiftKey);
      if (!wantsUndo && !wantsRedo) return;
      const button = document.querySelector(`#sc009ProjectDraftHistory button:nth-of-type(${wantsUndo ? 1 : 2})`);
      if (!button || button.disabled) return;
      event.preventDefault();
      button.click();
    });
  }

  function refreshCueInspectorNavigation() {
    const rows = Array.from(content.querySelectorAll("tr[data-cue-id]")).filter((row) => !row.hidden);
    const positions = new Map(rows.map((row, index) => [row, index]));
    content.querySelectorAll(".cue-inspection-navigation").forEach(nav => {
      const index = positions.get(nav.closest("tr[data-cue-id]"));
      if (index === undefined) return;
      const buttons = nav.querySelectorAll("button");
      if (buttons.length !== 2) return;
      buttons[0].disabled = index === 0;
      buttons[1].disabled = index === rows.length - 1;
    });
  }

  function enhanceCueList() {
    const tableWrap = content.querySelector(".cue-list-table-wrap");
    const tbody = tableWrap?.querySelector("tbody");
    if (!tbody || tableWrap.dataset.cueStudioEnhanced === "true") return;
    tableWrap.dataset.cueStudioEnhanced = "true";
    pick("cueListReviewFilter")?.addEventListener("cue-visibility", refreshCueInspectorNavigation);
    if (state.currentRevision?.status === "DRAFT" && canEdit()) {
      const historyToolbar = document.createElement("section");
      historyToolbar.id = "sc009ProjectDraftHistory";
      historyToolbar.className = "sc009-project-history";
      historyToolbar.setAttribute("aria-label", tr("سجل تغييرات مسودة الكيوهات", "Cue Draft change history"));
      const historyTitle = document.createElement("strong");
      historyTitle.textContent = tr("سجل المسودة", "Draft history");
      const historyStatus = document.createElement("span");
      historyStatus.className = "muted";
      historyStatus.setAttribute("role", "status");
      historyStatus.setAttribute("aria-live", "polite");
      const undo = document.createElement("button");
      undo.type = "button";
      undo.className = "button ghost";
      undo.setAttribute("aria-keyshortcuts", "Control+Z Meta+Z");
      undo.textContent = tr("تراجع عن تغيير", "Undo change");
      const redo = document.createElement("button");
      redo.type = "button";
      redo.className = "button ghost";
      redo.setAttribute("aria-keyshortcuts", "Control+Y Control+Shift+Z Meta+Y Meta+Shift+Z");
      redo.textContent = tr("إعادة تغيير", "Redo change");
      undo.disabled = redo.disabled = true;
      historyToolbar.append(historyTitle, undo, redo, historyStatus);
      tableWrap.before(historyToolbar);

      const projectID = state.project?.project_id;
      const historyCurrent = captureOperatorView("cues");
      const historyPath = `/api/v1/projects/${encodeURIComponent(projectID || "")}/cue-draft-history`;
      const loadHistory = async () => {
        try {
          const result = await api(historyPath);
          if (!historyCurrent() || !historyToolbar.isConnected || state.project?.project_id !== projectID) return;
          setCueDraftHistoryButtonState(undo, redo, result);
          historyStatus.textContent = result.can_undo || result.can_redo
            ? tr("التغييرات محفوظة لهذا المستخدم في المسودة الحالية.", "Changes are persisted for this user in the current Draft.")
            : tr("لا توجد تغييرات قابلة للتراجع.", "No changes are available to undo.");
        } catch (error) {
          if (!historyCurrent() || !historyToolbar.isConnected || state.project?.project_id !== projectID) return;
          undo.disabled = redo.disabled = true;
          historyStatus.textContent = errorMessage(error);
        }
      };
      const moveHistory = async (direction, button) => {
        if (!historyCurrent() || !historyToolbar.isConnected || button.disabled || state.project?.project_id !== projectID) return;
        undo.disabled = redo.disabled = true;
        historyStatus.textContent = direction === "UNDO"
          ? tr("جاري التراجع عن تغيير المسودة…", "Undoing Draft change…")
          : tr("جاري إعادة تغيير المسودة…", "Redoing Draft change…");
        try {
          await api(historyPath, {method: "POST", json: {direction}});
          if (!historyCurrent() || !historyToolbar.isConnected || state.project?.project_id !== projectID) return;
          await renderCues(direction === "UNDO"
            ? tr("تم التراجع عن آخر تغيير للمسودة.", "Undid the latest Draft change.")
            : tr("تمت إعادة تغيير المسودة.", "Redid the Draft change."));
        } catch (error) {
          if (!historyCurrent() || !historyToolbar.isConnected || state.project?.project_id !== projectID) return;
          if (error?.status === 409) {
            await renderCues(tr("تغيّرت المسودة أو ارتباطات الكيو؛ حُدثت القائمة. راجعها قبل التراجع.",
              "The Draft or Cue references changed. The list was refreshed; review it before undoing."), "warn");
            return;
          }
          historyStatus.textContent = errorMessage(error);
          loadHistory();
        }
      };
      undo.addEventListener("click", () => moveHistory("UNDO", undo));
      redo.addEventListener("click", () => moveHistory("REDO", redo));
      installProjectDraftHistoryShortcuts();
      loadHistory();
    }
    const rows = Array.from(tbody.querySelectorAll("tr"));
    const cues = state.cues || [];
    const findings = cueValidationIndex(cues, state.validation).direct;
    const classify = (cue) => {
      const types = new Set((cue?.actions || []).map((a) => {
        const cap = a.capability_key || "";
        if (cap === "osc.send") return "osc";
        if (cap === "midi.send") return "midi";
        if (cap.startsWith("lighting.")) return "lighting";
        if (cap.startsWith("tablet.")) return "tablet";
        if (cap.startsWith("laser.")) return "laser";
        if (cap.startsWith("visual.")) return "visual";
        return "advanced";
      }));
      return types;
    };
    rows.forEach((row, index) => {
      const cue = cues[index];
      if (!cue) return;
      const cell = row.children[5];
      if (!cell) return;
      cell.append(cueInspector(cue, cues, state.project.project_id, findings));

      const types = Array.from(classify(cue)).slice(0, 3);
      const badges = document.createElement("div");
      badges.className = "sc008-type-badges";
      types.forEach((kind) => {
        const item = document.createElement("small");
        item.className = "sc008-type-badge";
        item.textContent = kind.toUpperCase();
        badges.append(item);
      });
      cell.append(badges);
    });

    // Keep the daily actions visible; place destructive and infrequent
    // controls in an accessible per-Cue disclosure, preserving click handlers.
    rows.forEach((row) => {
      const actions = row.querySelector(".row-actions");
      if (!actions) return;
      const secondary = Array.from(actions.querySelectorAll(
        ".cue-up,.cue-down,.cue-toggle,.cue-duplicate,.cue-delete"));
      if (!secondary.length) return;
      // Moving to a position uses the existing atomic reorder endpoint and
      // stable Cue IDs, not repeated one-step reorders.
      if (actions.querySelector(".cue-up,.cue-down")) {
        const cue = cues[rows.indexOf(row)];
        const move = document.createElement("button");
        move.type = "button";
        move.className = "button sc008-move-position";
        move.textContent = tr("نقل إلى رقم…", "Move to position…");
        move.addEventListener("click", () => moveCueToPosition(cue));
        secondary.push(move);
      }
      const menu = document.createElement("details");
      menu.className = "sc008-row-more";
      const title = document.createElement("summary");
      title.textContent = tr("المزيد", "More");
      menu.append(title);
      const buttons = document.createElement("div");
      buttons.className = "sc008-row-more-actions";
      secondary.forEach((button) => buttons.append(button));
      menu.append(buttons);
      actions.append(menu);
    });
  }

  const previousRender = renderCues;
  renderCues = async function sc008RenderCues(...args) {
    const current = captureOperatorView("cues");
    const request = state.cueStudioRequest = {};
    await previousRender(...args);
    if (current() && request === state.cueStudioRequest) enhanceCueList();
  };
})();
