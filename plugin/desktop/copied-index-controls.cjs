const { translate } = require("../../tools/internal/search-locale.cjs");
const {
  COPIED_FORMATS,
  CURRENT_OUTCOMES,
  validCopiedFormatOutcomes,
} = require("../../core/coverage-contract.mjs");
const { SECONDARY } = require("../../tools/internal/search-presentation.cjs");

const LABELS = {
  idle: "Ready to start or resume",
  indexing: "Reconciling · search temporarily paused",
  pausing: "Pausing after the current window",
  paused: "Paused",
  reconciled: "Reconciled",
  unavailable: "Index unavailable · check admission or maintenance failure",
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
  pausing: "Pausing",
  paused: "Paused",
  reconciled: "Reconciled",
  unavailable: "Index unavailable",
};

function operationalStatusPresentation(snapshot, locale) {
  const tr = (label) => translate(locale, label);
  const phase = Object.hasOwn(LABELS, snapshot?.phase) ? snapshot.phase : "unavailable";
  const lines = [tr(LABELS[phase])];
  let compact = tr(COMPACT[phase]);
  if (phase === "paused" && snapshot.dirty) {
    compact = tr("Reconciliation required");
    lines.push(tr("Reconciliation required · Resume to restore search"));
  }
  if (phase === "reconciled") {
    const aggregate = snapshot.aggregate;
    const details = coverage(aggregate, tr) || tr("Coverage unavailable");
    lines.push(details);
    if (details === tr("Coverage unavailable")) compact = details;
    else if (aggregate.completeWithinPlan !== true) compact = tr("Coverage incomplete");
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
  return { compact, sections };
}

// A read-only projection of the canonical copied owner. No worker, reader,
// query, scan, or independent lifecycle is started by the status surface.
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

function mountIndexControls(parent, owner, current, locale = "en") {
  const tr = (label) => translate(locale, label);
  const group = parent.createEl("section", {
    attr: {
      "aria-label": tr("Index controls"),
      style:
        "display:grid; gap:6px; margin-bottom:12px; padding:9px 10px; border:1px solid var(--background-modifier-border); border-radius:8px; background:var(--background-secondary); color:var(--text-normal); font-size:var(--font-ui-small);",
    },
  });
  const status = group.createEl("div", { attr: { role: "status", "aria-atomic": "true" } });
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
  let unsubscribe;

  function render() {
    if (disposed) return;
    const snapshot = failed ? null : owner.snapshot();
    const phase = Object.hasOwn(LABELS, snapshot?.phase) ? snapshot.phase : "unavailable";
    status.textContent = `${tr("Index status")} · ${tr(LABELS[phase])}`;
    if (phase === "paused" && snapshot.dirty)
      status.textContent += " · " + tr("Reconciliation required · Resume to restore search");
    if (phase === "reconciled") {
      const text = coverage(snapshot.aggregate, tr);
      if (text) status.createEl("div", { text, attr: { style: SECONDARY } });
    }
    progress.hidden = phase !== "indexing" && phase !== "pausing";
    buttons.get("start").textContent = tr(
      phase === "idle" ? "Start / resume reconciliation" : "Start reconciliation",
    );
    buttons.get("start").disabled = phase !== "idle" && phase !== "reconciled";
    buttons.get("pause").disabled = phase !== "indexing";
    buttons.get("resume").disabled = phase !== "paused";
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
      if (disposed || button.disabled || !current()) return;
      try {
        await owner[action]();
      } catch {
        failed = true;
      }
      render();
    };
    button.addEventListener("click", click);
    buttons.set(action, button);
    button.removeClick = () => button.removeEventListener("click", click);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    unsubscribe?.();
    for (const button of buttons.values()) button.removeClick();
    group.empty();
  }
  try {
    unsubscribe = owner.subscribe(render);
    render();
  } catch (error) {
    dispose();
    throw error;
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
