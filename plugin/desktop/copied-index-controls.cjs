const { translate } = require("../../tools/internal/search-locale.cjs");
const {
  COPIED_FORMATS,
  CURRENT_OUTCOMES,
  validCopiedFormatOutcomes,
} = require("../../core/coverage-contract.mjs");

const LABELS = {
  idle: "Ready to start or resume",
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

function coverage(aggregate, tr) {
  if (aggregate?.status !== "reconciled") return "";
  const counts = [];
  const add = (value, label) => {
    if (Number.isSafeInteger(value) && value >= 0) counts.push(`${value} ${tr(label)}`);
  };
  add(aggregate.planned, "catalogued");
  add(aggregate.excluded, "excluded");
  for (const key of ["complete", "empty", "partial", "pending", "failed", "unsupported"])
    add(aggregate.outcomes?.[key], key);
  add(aggregate.oversized, "oversized");
  add(aggregate.unsupported, "unsupported files");
  return counts.length
    ? `${tr("Last reconciliation")} · ${counts.join(" · ")} · ${tr(aggregate.completeWithinPlan === true ? "Complete within plan" : "Coverage incomplete")}`
    : tr("Coverage unavailable");
}

const COMPACT = {
  idle: "Index ready to start",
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
  if (phase === "reconciled") {
    const aggregate = snapshot.aggregate;
    const details = coverage(aggregate, tr) || tr("Coverage unavailable");
    lines.push(details);
    if (details === tr("Coverage unavailable")) compact = details;
    else if (aggregate.completeWithinPlan !== true)
      compact = tr("Reconciled · coverage incomplete");
  } else {
    lines.push(tr("Coverage unavailable"));
  }
  lines.push(tr("Corpus freshness and completeness: unverified"));
  const sections = [{ heading: tr("Index status"), lines }];
  if (phase === "reconciled") {
    const { byFormat, outcomes } = snapshot.aggregate ?? {};
    const formatLines = validCopiedFormatOutcomes(byFormat, outcomes)
      ? COPIED_FORMATS.map((format) => {
          const counts = byFormat[format];
          const total = CURRENT_OUTCOMES.reduce((sum, outcome) => sum + counts[outcome], 0);
          return (
            format +
            " · " +
            [
              `${total} ${tr("catalogued")}`,
              ...CURRENT_OUTCOMES.map((outcome) => `${counts[outcome]} ${tr(outcome)}`),
            ].join(" · ")
          );
        })
      : [tr("Format coverage unavailable")];
    sections.push({ heading: tr("Coverage by format"), lines: formatLines });
  }
  return { phase, compact, sections };
}

// The status bar and right leaf share one projection and one owner subscription.
function registerOperationalIndexStatus(plugin, ItemView, owner, search, locale) {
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
  const surface = registerStatusSurface(plugin, ItemView, search, undefined, {
    title: tr("OKP index"),
    searchLabel: tr("Open OKP Search"),
    empty: (state) => project({ phase: state === "pending" ? "idle" : "unavailable" }),
    normalize: (value) => value,
    compact: (value) => value.compact,
    sections: (value) => value.sections,
    tooltip: (value) =>
      value.sections[0].lines.join(". ") + ". " + tr("Open OKP index details") + ".",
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
        "display:grid; gap:6px; margin-bottom:12px; padding:9px 10px; border:1px solid var(--background-modifier-border); border-radius:8px; background:var(--background-secondary); color:var(--text-normal); font-size:var(--font-ui-small);",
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
    if (failed && ["retryable", "indexing", "finalizing", "reconciled"].includes(phase)) {
      try {
        failed = owner.snapshot().phase !== phase;
      } catch {
        // An unreadable owner cannot lift the fence.
      }
    }
    if (failed || !Object.hasOwn(LABELS, phase)) phase = "unavailable";
    progress.hidden = !["indexing", "pausing", "finalizing"].includes(phase);
    buttons.get("start").textContent = tr(
      phase === "idle" ? "Start / resume reconciliation" : "Start reconciliation",
    );
    buttons.get("start").disabled = phase !== "idle" && phase !== "reconciled";
    buttons.get("pause").disabled = phase !== "indexing";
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
        style: "height:auto; padding:5px 8px; white-space:normal; font-size:var(--font-ui-small);",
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
