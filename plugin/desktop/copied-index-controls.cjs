const { translate, searchLocale } = require("../../tools/internal/search-locale.cjs");
const {
  COPIED_FORMATS,
  CURRENT_OUTCOMES,
  validCopiedFormatOutcomes,
} = require("../../core/coverage-contract.mjs");

const LABELS = {
  idle: "Search is unavailable. Start or resume reconciliation to check the index",
  discovering:
    "Checking files. Search may be unavailable during the check. Only verified results are shown",
  indexing: "Reconciling · search temporarily paused",
  pausing: "Pause requested · finishing the current step",
  finalizing: "Search is paused. Wait for the index to finish saving",
  paused: "Paused",
  reconciled: "Reconciled",
  retryable: "Search is unavailable. Retry reconciliation once",
  unavailable:
    "OKP search is unavailable. Retry is unavailable. Contact your administrator for help",
};

function coverage(aggregate, row) {
  const counts = [];
  if (aggregate?.status !== "reconciled") return counts;
  const add = (value, label) => {
    if (Number.isSafeInteger(value) && value >= 0) counts.push(row(label, value));
  };
  add(aggregate.planned, "catalogued");
  add(aggregate.excluded, "excluded");
  for (const key of ["complete", "empty", "partial", "pending", "failed", "unsupported"])
    add(aggregate.outcomes?.[key], key);
  add(aggregate.oversized, "oversized");
  add(aggregate.unsupported, "unsupported files");
  return counts;
}

const COMPACT = {
  idle: "Index ready to start",
  discovering: "Reconciling",
  indexing: "Reconciling",
  pausing: "Pause requested",
  finalizing: "Finalizing",
  paused: "Paused",
  reconciled: "Reconciled",
  unavailable: "Search unavailable",
  retryable: "Retry reconciliation",
};

function operationalStatusPresentation(snapshot, locale) {
  const tr = (label) => translate(locale, label);
  const phase = Object.hasOwn(LABELS, snapshot?.phase) ? snapshot.phase : "unavailable";
  const lines = [tr(LABELS[phase])];
  let compact = tr(COMPACT[phase]);
  if (phase === "pausing") lines.push(tr("Search is paused. You can cancel the pause request"));
  if (phase === "paused" && snapshot.dirty) {
    compact = tr("Reconciliation required");
    lines.push(tr("Reconciliation required"));
    lines.push(tr("Search is unavailable. Resume to check the index"));
  } else if (phase === "paused") {
    lines.push(tr("Search may be unavailable. Resume to continue reconciliation"));
  }
  const numbers = new Intl.NumberFormat(searchLocale(locale));
  const row = (label, value) => ({ label: tr(label), value: numbers.format(value) });
  const aggregate = phase === "reconciled" ? snapshot.aggregate : undefined;
  const rows = coverage(aggregate, row);
  const overview = { heading: tr("Index status"), lines };
  const sections = [overview];
  if (rows.length) {
    const outcome = tr(
      aggregate.completeWithinPlan === true ? "Complete within plan" : "Coverage incomplete",
    );
    if (aggregate.completeWithinPlan !== true) compact = tr("Reconciled · coverage incomplete");
    sections.push({ heading: tr("Last reconciliation"), lines: [outcome], rows });
  } else {
    lines.push(tr("Coverage unavailable"));
    if (phase === "reconciled") compact = tr("Coverage unavailable");
  }
  if (phase === "reconciled") {
    appendReconciledDetails(sections, aggregate, rows.length > 0, tr, row);
  }
  return { phase, compact, sections };
}

function appendReconciledDetails(sections, aggregate, hasCoverage, tr, row) {
  const { lines } = sections[0];
  lines.push(tr("Search may be unavailable. Only verified results are shown"));
  lines.push(tr("Recent changes may be missing from results"));
  lines.push(tr("Select Start reconciliation to check for changes"));
  if (!hasCoverage || aggregate.completeWithinPlan !== true) {
    lines.push(tr("Some files or parts of files may be missing from results"));
  }
  if (aggregate?.outcomes?.partial > 0 || aggregate?.outcomes?.failed > 0) {
    lines.push(
      tr(
        "If text extraction is incomplete, repeating reconciliation may not help. Contact your administrator for help",
      ),
    );
  }
  const { byFormat, outcomes } = aggregate ?? {};
  const formats = { heading: tr("Coverage by format"), lines: [] };
  sections.push(formats);
  if (validCopiedFormatOutcomes(byFormat, outcomes)) {
    for (const format of COPIED_FORMATS) {
      const counts = byFormat[format];
      const total = CURRENT_OUTCOMES.reduce((sum, outcome) => sum + counts[outcome], 0);
      sections.push({
        heading: format,
        format,
        lines: [],
        rows: [row("catalogued", total), ...CURRENT_OUTCOMES.map((key) => row(key, counts[key]))],
      });
    }
  } else {
    formats.lines.push(tr("Format coverage unavailable"));
  }
}

function tooltip({ sections }, tr) {
  const lines = [...sections[0].lines];
  const overview = sections[1];
  if (overview?.rows) {
    const counts = overview.rows.map(({ label, value }) => value + " " + label);
    lines.push([overview.heading, ...counts, ...overview.lines].join(" · "));
  }
  return [...lines, tr("Open OKP index details")].join(". ") + ".";
}

// The status bar and right leaf share one projection and one owner subscription.
function registerOperationalIndexStatus(plugin, ItemView, owner, locale) {
  const { registerStatusSurface } = require("./index-status-surface.cjs");
  const tr = (label) => translate(locale, label);
  const project = (value) => operationalStatusPresentation(value, locale);
  const current = () => {
    try {
      return project(owner.snapshot());
    } catch {
      return project({ phase: "unavailable" });
    }
  };
  let unsubscribe;
  const surface = registerStatusSurface(plugin, ItemView, undefined, undefined, {
    title: tr("OKP index"),
    empty: (state) => project({ phase: state === "pending" ? "idle" : "unavailable" }),
    normalize: (value) => value,
    compact: (value) => value.compact,
    sections: (value) => value.sections,
    structured: true,
    tooltip: (value) => tooltip(value, tr),
    current,
    mountControls: (parent, ownsView) =>
      mountIndexControls(parent, owner, ownsView, locale, () => surface.update(current())),
    onDispose: () => unsubscribe?.(),
  });
  try {
    unsubscribe = owner.subscribe(() => surface.update(current()));
    surface.update(current());
    return surface;
  } catch (error) {
    surface.dispose();
    throw error;
  }
}

function mountIndexControls(parent, owner, current, locale = "en", update) {
  const tr = (label) => translate(locale, label);
  const group = parent.createEl("section", {
    attr: {
      "aria-label": tr("Index controls"),
      style:
        "display:grid; flex:0 0 auto; gap:var(--size-2-3); margin-bottom:var(--size-4-2); padding:var(--size-4-2); min-width:0; border:1px solid var(--background-modifier-border); border-radius:8px; background:var(--background-secondary); color:var(--text-normal); font-size:var(--font-ui-small);",
    },
  });
  const progress = group.createEl("progress", {
    attr: {
      "aria-label": tr("Index reconciliation in progress"),
      style: "width:100%; height:5px;",
    },
  });
  const actions = group.createEl("div", {
    attr: { style: "display:flex; flex-wrap:wrap; gap:6px;" },
  });
  const buttons = new Map();
  let disposed = false;
  let failed = false;

  function render(phase) {
    if (disposed) return;
    if (
      failed &&
      ["retryable", "discovering", "indexing", "finalizing", "reconciled"].includes(phase)
    ) {
      try {
        failed = owner.snapshot().phase !== phase;
      } catch {
        // An unreadable owner cannot lift the fence.
      }
    }
    if (failed || !Object.hasOwn(LABELS, phase)) phase = "unavailable";
    progress.hidden = !["discovering", "indexing", "pausing", "finalizing"].includes(phase);
    buttons.get("start").textContent = tr(
      phase === "idle" ? "Start / resume reconciliation" : "Start reconciliation",
    );
    buttons.get("start").disabled = phase !== "idle" && phase !== "reconciled";
    buttons.get("pause").disabled = !["discovering", "indexing"].includes(phase);
    const resumeLabel = {
      pausing: "Cancel pause request",
      retryable: "Retry reconciliation",
    };
    buttons.get("resume").textContent = tr(resumeLabel[phase] ?? "Resume");
    buttons.get("resume").disabled = !["paused", "pausing", "retryable"].includes(phase);
  }

  for (const [action, text] of [
    ["start", "Start reconciliation"],
    ["pause", "Pause after window"],
    ["resume", "Resume"],
  ]) {
    const button = actions.createEl("button", {
      text: tr(text),
      attr: {
        type: "button",
        style:
          "height:auto; max-width:100%; overflow-wrap:anywhere; padding:var(--size-4-1) var(--size-4-2); white-space:normal; font-size:var(--font-ui-small);",
      },
    });
    const click = async () => {
      if (disposed || button.disabled) return;
      try {
        if (!current() || !parent.contains(button)) return;
        await owner[action]();
      } catch {
        if (disposed) return;
        // The owner publishes its transition before the action settles.
        // Re-render from that snapshot, never infer authority from the error.
        failed = true;
        render("unavailable");
      }
      if (!disposed) update();
    };
    button.addEventListener("click", click);
    buttons.set(action, button);
    button.removeClick = () => button.removeEventListener("click", click);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const button of buttons.values()) button.removeClick();
    group.empty();
  }
  return { dispose, render };
}

// One set of host callbacks per owner, independent of leaf and reader lifetimes.
function forwardVaultChanges(plugin, owner) {
  const { vault } = plugin.app;
  const refs = [];
  let active = true;
  function dispose() {
    active = false;
    for (const ref of refs.splice(0)) vault.offref(ref);
  }
  try {
    for (const event of ["modify", "create", "delete", "rename"]) {
      const ref = vault.on(event, (file, oldPath) => {
        if (active) owner.notify(event, file?.path, oldPath);
      });
      refs.push(ref);
      plugin.registerEvent(ref);
    }
  } catch (error) {
    dispose();
    throw error;
  }
  return dispose;
}

// Own the single event subscription before the async reader admission. A
// bounded dirty marker is sufficient because maintenance reconciles the plan.
async function bindOperationalEvents(plugin, bind, visiblePath) {
  let owner, dirty;
  const stop = forwardVaultChanges(plugin, {
    notify(event, path, oldPath) {
      if (owner) return owner.notify(event, path, oldPath);
      if (visiblePath(path) || (event === "rename" && visiblePath(oldPath)))
        dirty ??= [event, path, oldPath];
    },
  });
  try {
    owner = await bind();
    if (dirty) owner.notify(...dirty);
    dirty = undefined;
    return Object.freeze({
      ...owner,
      dispose: () => {
        try {
          stop();
        } catch {
          return Promise.resolve(owner.dispose()).then(() => {
            throw Error("EVENT_RETIREMENT_UNVERIFIED");
          });
        }
        return owner.dispose();
      },
    });
  } catch (error) {
    try {
      stop();
    } finally {
      if (owner) await owner.dispose();
    }
    throw error;
  }
}

module.exports = {
  mountIndexControls,
  forwardVaultChanges,
  bindOperationalEvents,
  registerOperationalIndexStatus,
};
