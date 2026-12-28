// Shared presentation for the modal and the future native ItemView.
// Use the host theme; nothing here owns a search session or discloses new data.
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

function propertyInputs(form) {
  const details = form.createEl("details", {
    attr: {
      style:
        "border: 1px solid var(--background-modifier-border); border-radius: 8px; padding: 9px 12px; min-width: 0;",
    },
  });
  const summary = details.createEl("summary", {
    text: "Properties filter",
    attr: { style: "cursor: pointer; font-weight: 500; color: var(--text-normal);" },
  });
  const fields = details.createEl("div", {
    attr: {
      style:
        "display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); gap: 10px; margin-top: 12px;",
    },
  });
  const key = field(fields, "Property key", "input", {
    type: "text",
    maxlength: "64",
    placeholder: "e.g. status",
  });
  const type = field(fields, "Property type", "select");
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
    type.createEl("option", { text, attr: { value } });
  type.value = "none";
  const value = field(fields, "Property value", "input", {
    type: "text",
    maxlength: "256",
    placeholder: "Value to match",
  });
  const reset = details.createEl("button", {
    text: "Clear filter",
    attr: { type: "button", style: WRAP + " margin-top: 10px; padding: 5px 10px;" },
  });
  return { key, type, value, reset, summary };
}

function updateFilterSummary(filter) {
  filter.summary.textContent =
    filter.key.value || filter.type.value !== "none" || filter.value.value
      ? "Properties filter · configured"
      : "Properties filter";
}

function searchForm(container, caption) {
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
      placeholder: "Enter a word or phrase",
      style: INPUT + " font-size: var(--font-ui-medium);",
    },
  });
  const submit = query.createEl("button", {
    text: "Search",
    attr: {
      type: "submit",
      class: "mod-cta",
      style: "height: 36px; padding: 0 18px; flex: 0 0 auto;",
    },
  });
  return { form, input, submit, filter: propertyInputs(form) };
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

function createResults(container) {
  return container.createEl("ol", {
    attr: {
      "aria-label": "Search results",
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
function previewDisclosure(hit) {
  const p = hit.preview;
  const label = {
    "fts-match": "FTS match",
    "span-too-wide": "First window (FTS span exceeds window)",
    "span-resource-limit": "First window (FTS preview resource limit)",
    "span-unavailable": "First window (FTS span unverified)",
  }[p.kind];
  // Only a window starting at zero can cover the entire UTF-16 unit.
  if (p.offset === 0 && hit.excerpt.length === p.length)
    return { disclosure: label + " — ", trailing: label + " — " };
  const meta =
    label +
    " [" +
    p.offset +
    ", " +
    (p.offset + hit.excerpt.length) +
    ") of " +
    p.length +
    " UTF-16 units";
  return { disclosure: meta + ": ", trailing: meta + " — " };
}

function displayedExcerpt(hit) {
  return hit.preview
    ? { ...previewDisclosure(hit), excerpt: hit.excerpt }
    : { disclosure: "", trailing: "", excerpt: hit.excerpt };
}

function compactResultMetadata(hit) {
  const locator = hit.locator;
  const place = locator?.page
    ? "Page " + locator.page + ", line " + locator.line
    : hit.line
      ? "Line " + hit.line
      : "Text fragment";
  const preview = hit.preview;
  if (!preview) return place;
  if (preview.kind !== "fts-match") return place + " · Match not located in preview";
  if (preview.offset !== 0 || hit.excerpt.length !== preview.length)
    return place + " · Partial excerpt";
  return place;
}

function copiedResultDetails(hit, response) {
  const matchCount = response.matchCounts?.find((entry) => entry.sourceId === hit.sourceId);
  return { ...hit, matchCount };
}

function countLabel({ count, complete }) {
  const label = count === 1 ? " match" : " matches";
  return (complete ? "" : "≥") + count + label;
}

function resultButton(row, location, disclosure, excerpt) {
  row.setAttribute("style", ROW);
  const copiedHit = typeof disclosure === "object" ? disclosure : null;
  const compact = Boolean(copiedHit?.sourcePath);
  const hint = compact ? { title: location, "aria-description": location } : {};
  const button = row.createEl("button", { attr: { type: "button", style: RESULT, ...hint } });
  const count = compact && copiedHit.matchCount;
  const heading = count
    ? button.createEl("span", {
        attr: { style: "display:flex; align-items:baseline; gap:8px; min-width:0;" },
      })
    : button;
  heading.createEl("span", {
    text: compact ? copiedHit.sourcePath.split("/").at(-1) : location + " — ",
    attr: {
      style:
        "display: block; color: var(--text-accent); font-weight: 600; " +
        (compact
          ? "min-width:0; flex:1 1 auto; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;"
          : "overflow-wrap: anywhere;"),
    },
  });
  if (count)
    heading.createEl("span", {
      text: countLabel(count),
      attr: {
        style: "flex:0 0 auto; " + SECONDARY,
        title: count.complete
          ? "Occurrences in indexed document text"
          : "At least this many indexed occurrences; count or extraction incomplete",
      },
    });
  const metadata = compact
    ? compactResultMetadata(copiedHit)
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
  return { button, body };
}

function expansionButton(row) {
  return row.createEl("button", {
    text: "Show more",
    attr: {
      type: "button",
      "aria-expanded": "false",
      style:
        WRAP +
        " display: block; margin: 0 12px 10px; padding: 5px 10px; font-size: var(--font-ui-small);",
    },
  });
}

function modeButton(container, text, action) {
  const button = container.createEl("button", {
    text,
    attr: { type: "button", style: WRAP + " padding: 5px 10px; font-size: var(--font-ui-small);" },
  });
  button.addEventListener("click", action);
  return button;
}

function sourceMatchesButton(row, modal, hit, permitted) {
  modeButton(row, "Find matches in document", () => {
    if (permitted()) return modal.search({ kind: "source", sourceId: hit.sourceId, offset: 0 });
  });
}

function copiedResultStatus(response, selection) {
  const label = selection?.kind === "sources" ? "verified documents" : "verified fragments";
  const count = response.hits.length;
  return count
    ? "Showing " + count + " " + label + " (up to 5). Select a result to open the original."
    : "No " + label + " on this page. Corpus not exhaustively searched.";
}

// Each page is a new guarded query: do not leave previous page hit handles
// active or infer an exhaustive count from verified, bounded candidates.
function renderGroupingControls(modal, selection, response, permit) {
  const container = modal.groupControls;
  container.empty();
  const generation = modal.generation;
  const hits = modal.hits;
  const current = () =>
    !modal.closed && modal.shown && modal.generation === generation && modal.hits === hits;
  const search = (next) => () => {
    if (permit(current)) return modal.search(next);
  };
  if (selection?.kind !== "sources")
    modeButton(container, "By documents", search({ kind: "sources", offset: 0 }));
  if (selection) modeButton(container, "All fragments", search(null));
  if (!selection) return;
  const offset = selection.offset ?? 0;
  if (offset > 0)
    modeButton(container, "Previous", search({ ...selection, offset: Math.max(0, offset - 5) }));
  if (response.hits.length + (response.withheld ?? 0) === 5 && offset < 100_000)
    modeButton(container, "Next", search({ ...selection, offset: offset + 5 }));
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
  updateFilterSummary,
  createStatus,
  createResults,
  resultButton,
  displayedExcerpt,
  copiedResultDetails,
  expansionButton,
  sourceMatchesButton,
  copiedResultStatus,
  renderGroupingControls,
  styleModal,
  SECONDARY,
};
