// Bounded search interaction shared by the modal and desktop sidebar.
const { translate, searchFailure } = require("../internal/search-locale.cjs");
const { validSearch } = require("../fixture-child-protocol.mjs");
const { propertyPredicate, setMode } = require("../internal/search-presentation.cjs");

// A drill-down is query-local, not an implicit filter for later submissions.
function resetSourceScope(modal) {
  modal.sourceId = undefined;
  modal.sourceFields = undefined;
  modal.returnPage = undefined;
  if (modal.mode === "source") setMode(modal, "sources");
}

function selectMode(modal, plugin, selection) {
  if (!plugin.copied) return;
  if (selection.kind === "source") {
    if (plugin.query?.selection?.kind === "sources") modal.returnPage = plugin.query.selection;
    modal.returnPage ??= { kind: "sources", offset: 0 };
    modal.sourceId = selection.sourceId;
    modal.sourceFields = modal.fields();
  } else resetSourceScope(modal);
  setMode(modal, selection.kind);
}

function sameFields(fields, snapshot) {
  return fields?.every((value, i) => value === snapshot[i]);
}

function initialSelection(modal) {
  if (modal.mode === "source" && !sameFields(modal.sourceFields, modal.fields()))
    resetSourceScope(modal);
  return modal.mode === "source"
    ? { kind: "source", sourceId: modal.sourceId, offset: 0 }
    : { kind: modal.mode, offset: 0 };
}

function checkedQuery(modal, plugin, selection, snapshot) {
  const tr = (label) => translate(modal.locale, label);
  const term = snapshot[0];
  if (!validSearch({ term, predicate: null, limit: 5 }) || /\p{Cc}/u.test(term)) {
    modal.status.textContent = tr("Enter a valid search term (1–256 characters).");
    return null;
  }
  const query = {
    term,
    predicate: propertyPredicate(...snapshot.slice(1)),
    limit: modal.pageSize,
    ...(plugin.copied ? { selection: { ...selection, count: true } } : {}),
  };
  if (validSearch(query, Boolean(plugin.copied))) return query;
  modal.status.textContent = tr(
    plugin.copied
      ? "Enter a valid property key and value, or leave both empty."
      : "Enter a valid property key, type and value, or leave the filter empty.",
  );
  return null;
}

function restorePageFocus(modal, focus) {
  if (!focus || !modal.pageControls) return;
  const button = modal.pageControls[focus];
  (button.disabled ? modal.pageControls.size : button).focus();
}

function finishSearch(modal, current, retryFocus, pageFocus, trial) {
  trial?.invalidate();
  modal.setBusy(false);
  if (!current()) return;
  if (retryFocus && !modal.submit.disabled) modal.submit.focus();
  else restorePageFocus(modal, pageFocus);
}

// An explicit action belongs to the displayed query, not subsequently edited fields.
function selectionForDisplayedQuery(modal, plugin, selection, snapshot) {
  if (plugin.copied && modal.shown && !sameFields(modal.pageFields, snapshot)) {
    resetSourceScope(modal);
    return initialSelection(modal);
  }
  return selection;
}

function renderPage(modal, response, snapshot) {
  modal.render(response);
  if (modal.shown) modal.pageFields = snapshot;
}

function measureDisplay(trial, modal, current) {
  if (!trial?.active() || !modal.shown) return;
  try {
    if (current()) trial.display();
  } catch {
    trial.fail();
  }
}

function beginSubmit(trial) {
  trial?.step("formToSubmit", "submit");
}

async function runSearch(modal, plugin, selection, focus, canDisclose) {
  if (modal.closed || modal.busy) return;
  beginSubmit(plugin.trial);
  const snapshot = modal.fields();
  selection = selectionForDisplayedQuery(modal, plugin, selection, snapshot);
  selectMode(modal, plugin, selection);
  modal.generation++;
  modal.clear();
  const query = checkedQuery(modal, plugin, selection, snapshot);
  if (!query) {
    resetSourceScope(modal);
    return;
  }
  const generation = modal.generation;
  const current = () =>
    !modal.closed && modal.generation === generation && sameFields(snapshot, modal.fields());
  modal.setBusy(true);
  modal.status.textContent = translate(modal.locale, "Searching…");
  plugin.query = query;
  let retryFocus = false;
  let pageFocus;
  try {
    const response = await plugin.search(current);
    plugin.trial?.begin("display");
    if (!canDisclose(modal, plugin, current)) return;
    renderPage(modal, response, snapshot);
    measureDisplay(plugin.trial, modal, current);
    pageFocus = focus;
  } catch (error) {
    if (current()) {
      resetSourceScope(modal);
      modal.clear();
      if (plugin.copied && error?.message === "RESULT_LIMIT" && query.limit > 5) {
        modal.pageSize = 5;
        modal.status.textContent = translate(
          modal.locale,
          "Page too large. Search again to show 5 results per page.",
        );
        retryFocus = true;
        return;
      }
      modal.status.textContent = searchFailure(
        modal.locale,
        error?.message,
        plugin.copied && query.predicate?.type === "auto",
        plugin.mixed,
      );
    }
  } finally {
    finishSearch(modal, current, retryFocus, pageFocus, plugin.trial);
  }
}

module.exports = { initialSelection, resetSourceScope, runSearch };
