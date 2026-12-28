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

function resultButton(row, location, disclosure, excerpt) {
  row.setAttribute("style", ROW);
  const button = row.createEl("button", { attr: { type: "button", style: RESULT } });
  button.createEl("span", {
    text: location + " — ",
    attr: {
      style:
        "display: block; color: var(--text-accent); font-weight: 600; overflow-wrap: anywhere;",
    },
  });
  if (disclosure)
    button.createEl("span", { text: disclosure, attr: { style: "display: block; " + SECONDARY } });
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
  expansionButton,
  styleModal,
  SECONDARY,
};
