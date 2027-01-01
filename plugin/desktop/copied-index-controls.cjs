const { translate, searchLocale } = require("../../tools/internal/search-locale.cjs");
const {
  COPIED_FORMATS,
  CURRENT_OUTCOMES,
  validCopiedFormatOutcomes,
} = require("../../core/coverage-contract.mjs");

const LABELS = {
  idle: "Ready to start or resume",
  discovering: "Checking originals · verified candidates only",
  indexing: "Reconciling · search temporarily paused",
  pausing: "Pause requested · finishing current window",
  finalizing: "Finalizing index · saving verified state",
  paused: "Paused",
  reconciled: "Reconciled",
  retryable: "Worker start timed out · retry reconciliation once",
  unavailable: "Index unavailable · retry blocked",
};

const REASONS = {
  admission: "Check pilot access and runtime",
  receipt: "Check index receipt and catalogue",
  publication: "Receipt publication failed",
  readerRetirement: "Reader retirement unverified",
  workerRetirement: "Worker retirement unverified",
  worker: "Check worker exit, resource limits and SQLite",
  exit: "Worker exited without a verified result",
  busy: "Writer already reserved",
  timeout: "Worker timed out",
  reply: "Invalid or failed worker reply",
  rebind: "Reader verification failed",
  readerPin: "Initial reader receipt pin failed",
  readerSnapshot: "Initial reader snapshot failed",
  readerBind: "Reader startup failed",
  readerRepin: "Reader receipt recheck failed",
  readerVerification: "Reader mapping or grant verification failed",
  readerRegistration: "Reader registration failed",
  readerAdmission: "Final reader admission failed",
  admissionLost: "Pilot access revoked",
  enrollment: "Worker start timed out",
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
  unavailable: "Index unavailable",
  retryable: "Index unavailable",
};

function unavailableDetails(snapshot, tr) {
  const lines = [];
  if (Object.hasOwn(REASONS, snapshot?.reason)) lines.push(tr(REASONS[snapshot.reason]));
  if (snapshot?.retirementUnverified === true) lines.push(tr(REASONS.readerRetirement));
  if (snapshot?.admissionLost === true) lines.push(tr(REASONS.admissionLost));
  lines.push(tr("Check diagnostics and confirm retirement before reopening Obsidian"));
  return lines;
}

function operationalStatusPresentation(snapshot, locale) {
  const tr = (label) => translate(locale, label);
  const phase = Object.hasOwn(LABELS, snapshot?.phase) ? snapshot.phase : "unavailable";
  const lines = [tr(LABELS[phase])];
  let compact = tr(COMPACT[phase]);
  if (phase === "unavailable") lines.push(...unavailableDetails(snapshot, tr));
  if (phase === "paused" && snapshot.dirty) {
    compact = tr("Reconciliation required");
    lines.push(tr("Reconciliation required · Resume to restore search"));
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
  lines.push(tr("Corpus freshness and completeness: unverified"));
  if (phase === "reconciled") {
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
  return { phase, compact, sections };
}

function tooltip({ sections }, tr) {
  const lines = [...sections[0].lines];
  const overview = sections[1];
  if (overview?.rows) {
    const counts = overview.rows.map(({ label, value }) => value + " " + label);
    lines.splice(-1, 0, [overview.heading, ...counts, ...overview.lines].join(" · "));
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
