// Shared presentation for the modal and the future native ItemView.
// Use the host theme; nothing here owns a search session or discloses new data.
const { translate, matchCountLabel, indexedStatus, resultStatus } = require("./search-locale.cjs");
const { compactPreviewLabel } = require("./search-locale.cjs");
const { markText } = require("./search-highlight.cjs");
const INPUT = "width: 100%; min-width: 0; box-sizing: border-box; height: 36px;";
const LABEL = "display: grid; gap: 5px; min-width: 0; font-size: 0.85em; font-weight: 500;";
const WRAP =
  "box-sizing: border-box; max-width: 100%; height: auto; white-space: normal; overflow-wrap: anywhere;";
const RESULT =
  WRAP +
  " display: block; width: 100%; text-align: left; padding: 12px; background: var(--background-primary); box-shadow: none; border: 0; border-radius: 8px; line-height: 1.5;";
const ROW =
  "border: 1px solid var(--background-modifier-border); border-radius: 9px; background: var(--background-primary); margin: 0; min-width: 0;";
const SECONDARY =
  "color: var(--text-muted); font-size: var(--font-ui-small); line-height: 1.5; overflow-wrap: anywhere;";

function field(parent, caption, tag, attributes = {}) {
  const label = parent.createEl("label", { text: caption, attr: { style: LABEL } });
  return label.createEl(tag, { attr: { style: INPUT, ...attributes } });
}

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/u;

function propertyValue(type, raw) {
  if (type === "string") return raw;
  if (type === "number" && NUMBER.test(raw)) return Number(raw);
  if (type === "boolean" && (raw === "true" || raw === "false")) return raw === "true";
  if (type === "null" && raw === "null") return null;
  if (type === "date" && /^\d{4}-\d{2}-\d{2}$/u.test(raw)) return raw;
  return undefined;
}

function propertyPredicate(key, type, raw) {
  if (type === "auto") return key || raw ? { key, type, value: raw } : null;
  if (type === "none") return key === "" && raw === "" ? null : undefined;
  if (!raw || raw.length > 256 || /\p{Cc}/u.test(raw)) return undefined;
  const list = type.startsWith("list-");
  const atomType = list ? type.slice(5) : type;
  if (list && !["string", "number", "boolean", "null"].includes(atomType)) return undefined;
  const value = propertyValue(atomType, raw);
  if (value === undefined) return undefined;
  return { key, type: list ? "list" : atomType, value };
}

function propertyInputs(form, locale, automatic) {
  const tr = (label) => translate(locale, label);
  const details = form.createEl("details", {
    attr: {
      style:
        "border: 1px solid var(--background-modifier-border); border-radius: 8px; padding: 9px 12px; min-width: 0;",
    },
  });
  const summary = details.createEl("summary", {
    text: tr("Properties filter"),
    attr: { style: "cursor: pointer; font-weight: 500; color: var(--text-normal);" },
  });
  const fields = details.createEl("div", {
    attr: {
      style:
        "display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); gap: 10px; margin-top: 12px;",
    },
  });
  const key = field(fields, tr("Property key"), "input", {
    type: "text",
    maxlength: "64",
    placeholder: tr("e.g. status"),
  });
  const type = automatic ? undefined : field(fields, tr("Property type"), "select");
  if (type)
    for (const [value, text] of [
      ["none", "No filter"],
      ["string", "Text"],
      ["number", "Number"],
      ["boolean", "Boolean (true/false)"],
      ["date", "Date (YYYY-MM-DD)"],
      ["null", "Null (enter null)"],
      ["list-string", "List contains text"],
      ["list-number", "List contains number"],
      ["list-boolean", "List contains boolean (true/false)"],
      ["list-null", "List contains null (enter null)"],
    ])
      type.createEl("option", { text: tr(text), attr: { value } });
  if (type) type.value = "none";
  const value = field(fields, tr("Property value"), "input", {
    type: "text",
    maxlength: "256",
    placeholder: tr("Value to match"),
  });
  const reset = details.createEl("button", {
    text: tr("Clear filter"),
    attr: { type: "button", style: WRAP + " margin-top: 10px; padding: 5px 10px;" },
  });
  return { key, ...(type ? { type } : {}), value, reset, summary };
}

function updateFilterSummary(filter, locale = "en") {
  const tr = (label) => translate(locale, label);
  filter.summary.textContent =
    filter.key.value || (filter.type && filter.type.value !== "none") || filter.value.value
      ? tr("Properties filter · configured")
      : tr("Properties filter");
}

function searchForm(container, caption, locale = "en", automatic = false) {
  const tr = (label) => translate(locale, label);
  const form = container.createEl("form", {
    attr: { style: "display: grid; gap: 12px; min-width: 0; margin: 0 0 12px;" },
  });
  const query = form.createEl("div", {
    attr: { style: "display: flex; flex-wrap: wrap; align-items: end; gap: 8px;" },
  });
  const label = query.createEl("label", {
    text: caption,
    attr: { style: LABEL + " flex: 1 1 180px;" },
  });
  const input = label.createEl("input", {
    attr: {
      type: "text",
      maxlength: "256",
      placeholder: tr("Enter a word or phrase"),
      style: INPUT + " font-size: var(--font-ui-medium);",
    },
  });
  const submit = query.createEl("button", {
    text: tr("Search"),
    attr: {
      type: "submit",
      class: "mod-cta",
      style: "height: 36px; padding: 0 18px; flex: 0 0 auto;",
    },
  });
  return { form, input, submit, filter: propertyInputs(form, locale, automatic) };
}

function createStatus(container, subtle = false) {
  return container.createEl("p", {
    attr: {
      role: "status",
      style:
        (subtle ? SECONDARY : "font-weight: 500; overflow-wrap: anywhere;") + " margin: 10px 0;",
    },
  });
}

function createResults(container, locale = "en") {
  return container.createEl("ol", {
    attr: {
      "aria-label": translate(locale, "Search results"),
      style:
        "display: grid; gap: 10px; list-style: none; padding: 0; margin: 12px 0 0; min-width: 0;",
    },
  });
}

// The preview disclosure is presentation metadata, not part of the bounded
// excerpt: keep it separate so a long label/locator prefix can never truncate
// the disclosure that explains the excerpt window. The interval is the
// delivered window [offset, offset + excerpt.length) in the full UTF-16 unit
// of preview.length units; a complete window keeps the short kind label.
// `disclosure` is the legacy metadata prefix ("meta: " / "FTS match — ") used
// for an unclipped collapsed excerpt; `trailing` joins the exact delivered
// excerpt after the same metadata ("meta — " / "FTS match — "), matching the
// existing complete-window wording and the clipped/expanded forms.
function previewDisclosure(hit, locale, receiptLabel) {
  const p = hit.preview;
  const label = translate(
    locale,
    receiptLabel ??
      {
        "fts-match": "FTS match",
        "span-too-wide": "First window (FTS span exceeds window)",
        "span-resource-limit": "First window (FTS preview resource limit)",
        "span-unavailable": "First window (FTS span unverified)",
      }[p.kind],
  );
  // Only a window starting at zero can cover the entire UTF-16 unit.
  if (p.offset === 0 && hit.excerpt.length === p.length)
    return { disclosure: label + " — ", trailing: label + " — " };
  const meta =
    label +
    " [" +
    p.offset +
    ", " +
    (p.offset + hit.excerpt.length) +
    ")" +
    translate(locale, " of ") +
    p.length +
    " " +
    translate(locale, "UTF-16 units");
  return { disclosure: meta + ": ", trailing: meta + " — " };
}

function displayedExcerpt(hit, locale = "en", receiptLabel) {
  return hit.preview
    ? { ...previewDisclosure(hit, locale, receiptLabel), excerpt: hit.excerpt }
    : { disclosure: "", trailing: "", excerpt: hit.excerpt };
}

function compactResultMetadata(hit, locale) {
  const tr = (label) => translate(locale, label);
  const locator = hit.locator;
  const place = locator?.page
    ? tr("Page ") + locator.page + tr(", line ") + locator.line
    : hit.line
      ? tr("Line ") + hit.line
      : tr("Text fragment");
  const preview = hit.preview;
  if (!preview) return place;
  if (preview.kind !== "fts-match")
    return place + " · " + compactPreviewLabel(locale, preview.kind);
  if (preview.offset !== 0 || hit.excerpt.length !== preview.length)
    return place + " · " + tr("Partial excerpt");
  return place;
}

function copiedResultDetails(hit, response) {
  const matchCount = response.matchCounts?.find((entry) => entry.sourceId === hit.sourceId);
  return { ...hit, matchCount };
}

function markExcerpt(body, hit, text, term, clipped = false) {
  const preview = hit?.preview;
  if (preview?.kind !== "fts-match" || !term) {
    body.textContent = text;
    return;
  }
  const visible = clipped ? text.slice(0, -1) : text;
  markText(body, visible, term, {
    left: preview.offset === 0,
    right: !clipped && preview.offset + hit.excerpt.length === preview.length,
  });
  if (clipped) body.createEl("span", { text: "…" });
}

function markTitle(element, name, term) {
  if (!term) return;
  const stem = name.replace(/\.[^.]*$/u, "");
  markText(element, stem, term);
  if (stem.length < name.length) element.createEl("span", { text: name.slice(stem.length) });
}

function renderHeading(button, { compact, copiedHit, location, locale, term }) {
  const count = compact && copiedHit.matchCount;
  const heading = count
    ? button.createEl("span", {
        attr: { style: "display:flex; align-items:baseline; gap:8px; min-width:0;" },
      })
    : button;
  const name = compact ? copiedHit.sourcePath.split("/").at(-1) : location + " — ";
  const title = heading.createEl("span", {
    text: name,
    attr: {
      style:
        "display: block; color: var(--text-accent); font-weight: 600; " +
        (compact
          ? "min-width:0; flex:1 1 auto; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;"
          : "overflow-wrap: anywhere;"),
    },
  });
  if (compact && copiedHit.preview?.kind === "fts-match") markTitle(title, name, term);
  if (count)
    heading.createEl("span", {
      text: matchCountLabel(locale, count.count, count.complete),
      attr: {
        style: "flex:0 0 auto; " + SECONDARY,
        title: count.complete
          ? translate(locale, "Occurrences in indexed document text")
          : translate(
              locale,
              "At least this many indexed occurrences; count or extraction incomplete",
            ),
      },
    });
}

function resultButton(row, location, disclosure, excerpt, { locale = "en", term, clipped } = {}) {
  row.setAttribute("style", ROW);
  const copiedHit = typeof disclosure === "object" ? disclosure : null;
  const compact = Boolean(copiedHit?.sourcePath);
  const hint = compact ? { title: location, "aria-description": location } : {};
  const button = row.createEl("button", { attr: { type: "button", style: RESULT, ...hint } });
  renderHeading(button, { compact, copiedHit, location, locale, term });
  const metadata = compact
    ? compactResultMetadata(copiedHit, locale)
    : typeof disclosure === "string"
      ? disclosure
      : "";
  if (metadata)
    button.createEl("span", { text: metadata, attr: { style: "display: block; " + SECONDARY } });
  const body = button.createEl("span", {
    text: excerpt,
    attr: {
      style:
        "display: block; font-weight: normal; color: var(--text-normal); white-space: pre-wrap; overflow-wrap: anywhere; margin-top: 4px;",
    },
  });
  if (compact) markExcerpt(body, copiedHit, excerpt, term, clipped);
  return { button, body };
}

const COPIED_ACTION_INSET = " display: block; margin: 0 12px 10px; max-width: calc(100% - 24px);";

function expansionButton(row, locale = "en", copied = false) {
  const inset = copied ? COPIED_ACTION_INSET : " display: block; margin: 0 12px 10px;";
  return row.createEl("button", {
    text: translate(locale, "Show more"),
    attr: {
      type: "button",
      "aria-expanded": "false",
      style: WRAP + inset + " padding: 5px 10px; font-size: var(--font-ui-small);",
    },
  });
}

function modeButton(container, text, action, spacing = "", pageName) {
  const padding = pageName ? "2px 6px" : "5px 10px";
  const button = container.createEl("button", {
    text,
    attr: {
      type: "button",
      ...(pageName && { title: pageName, "aria-label": pageName }),
      style: WRAP + ` padding: ${padding}; font-size: var(--font-ui-small);` + spacing,
    },
  });
  button.addEventListener("click", action);
  return button;
}

function sourceMatchesButton(row, modal, hit, permitted) {
  modeButton(
    row,
    translate(modal.locale, "Find matches in document"),
    () => {
      if (permitted()) return modal.search({ kind: "source", sourceId: hit.sourceId, offset: 0 });
    },
    COPIED_ACTION_INSET,
  );
}

function copiedResultStatus(response, selection, locale = "en") {
  return response.window
    ? indexedStatus(locale, response.window)
    : resultStatus(locale, response.hits.length, selection?.kind === "sources");
}

function setModalBusy(modal, waitForIdle, value) {
  modal.busy = value;
  if (waitForIdle) {
    if (value) {
      const idle = Promise.withResolvers();
      modal.idle = idle.promise;
      modal.finishOperation = idle.resolve;
    } else {
      modal.finishOperation?.();
      modal.finishOperation = undefined;
    }
  }
  if (modal.closed) return;
  modal.input.disabled = value;
  modal.submit.disabled = value;
  for (const button of modal.modeButtons ?? []) button.disabled = value;
  if (modal.pageControls) modal.pageControls.size.disabled = value;
  for (const field of [modal.filter.key, modal.filter.type, modal.filter.value, modal.filter.reset])
    if (field) field.disabled = value;
}

function setMode(modal, kind) {
  modal.mode = kind;
  modal.modeButtons.forEach((button, i) => {
    const active = kind === (i === 0 ? "sources" : "fragments");
    button.setAttribute("aria-pressed", String(active));
    button.setAttribute("class", active ? "mod-cta" : "");
  });
}

function modeControls(form, modal, resetSourceScope) {
  const group = form.createEl("div", {
    attr: {
      role: "group",
      "aria-label": translate(modal.locale, "Result mode"),
      style: "display:flex; flex-wrap:wrap; gap:4px; min-width:0;",
    },
  });
  return ["sources", "fragments"].map((kind, index) => {
    const button = modeButton(
      group,
      translate(modal.locale, index ? "Fragments" : "Documents"),
      () => {
        if (modal.busy || modal.closed || modal.mode === kind) return;
        resetSourceScope(modal);
        setMode(modal, kind);
        if (modal.shown) return modal.search();
      },
      " flex:1 1 100px;",
    );
    return button;
  });
}

function pageLabel(locale, response, size) {
  const { offset, total, exact, kind } = response.window;
  const count = response.hits.length;
  const tr = (key) => translate(locale, key);
  const scope = kind === "source" ? tr("In this document") + " · " : "";
  const verified = tr("Verified on page") + " " + count;
  const indexed = indexedStatus(locale, response.window);
  if (!exact) return scope + verified + " · " + indexed + " · " + tr("Total unknown");
  if (!total) return scope + verified + " · " + indexed;
  const page = tr("Page ") + (Math.floor(offset / size) + 1) + "/" + Math.ceil(total / size);
  const range = response.withheld ? verified : `${offset + 1}–${offset + count}`;
  return scope + range + " · " + indexed + " · " + page;
}

function renderGroupingControls(modal, selection, response, permit) {
  const container = modal.groupControls;
  container.empty();
  const generation = modal.generation;
  const current = () =>
    !modal.closed && !modal.busy && modal.shown && modal.generation === generation;
  const tr = (key) => translate(modal.locale, key);
  const size = modal.pageSize;
  const window = response.window;
  const offset = selection.offset;
  const next = window?.hasNext === true && offset + size <= 100_000;
  const label = window ? pageLabel(modal.locale, response, size) : tr("Total unknown");
  const note =
    window?.hasNext === null
      ? tr("Next page unavailable. More results unknown. Refine your query.")
      : window?.hasNext && !next
        ? tr("Page limit reached. More results in the index, but no next page. Refine your query.")
        : "";
  const status = createStatus(container, true);
  status.setAttribute("style", SECONDARY + " flex:1 0 100%; margin:0;");
  status.textContent = label + (note ? " · " + note : "");
  const go = (target, focus) => () => {
    if (permit(current)) return modal.search(target, focus);
  };
  if (selection.kind === "source")
    modeButton(container, tr("By documents"), go(modal.returnPage, "previous"));
  const previous = modeButton(
    container,
    "←",
    go({ ...selection, offset: offset - size }, "previous"),
    "",
    tr("Previous"),
  );
  previous.disabled = !window?.hasPrevious;
  const forward = modeButton(
    container,
    "→",
    go({ ...selection, offset: offset + size }, "next"),
    "",
    tr("Next"),
  );
  forward.disabled = !next;
  const select = field(container, tr("Results per page"), "select", {
    style: "width: auto; max-width: 100%; justify-self: start; font-size: var(--font-ui-small);",
  });
  for (const value of ["5", "10", "20"])
    select.createEl("option", { text: value, attr: { value } });
  select.value = String(size);
  select.addEventListener("change", () => {
    if (!permit(current) || !["5", "10", "20"].includes(select.value)) return;
    modal.pageSize = Number(select.value);
    modal.returnPage = { kind: "sources", offset: 0 };
    return modal.search({ ...selection, offset: 0 }, "size");
  });
  modal.pageControls = { previous, next: forward, size: select };
}

function styleModal(modal) {
  const style = modal.modalEl?.style;
  if (!style) return;
  style.width = "min(760px, calc(100vw - 32px))";
  style.maxWidth = "calc(100vw - 32px)";
  style.maxHeight = "calc(100vh - 48px)";
  style.overflowY = "auto";
}

module.exports = {
  searchForm,
  propertyPredicate,
  updateFilterSummary,
  createStatus,
  createResults,
  resultButton,
  markExcerpt,
  displayedExcerpt,
  copiedResultDetails,
  expansionButton,
  sourceMatchesButton,
  copiedResultStatus,
  renderGroupingControls,
  modeControls,
  setMode,
  setModalBusy,
  styleModal,
  SECONDARY,
};
