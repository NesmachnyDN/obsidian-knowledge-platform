// Desktop-only projection of existing admitted lifecycle/query events.
const { isDeepStrictEqual } = require("node:util");
const { join } = require("node:path");
const {
  registerManagedMarkdownPilot,
  registerManagedNativeMixedPilot,
} = require("../synthetic/observed-pilot.cjs");
const { MAX_RESULTS } = require("../../tools/fixture-child-protocol.mjs");
const { MD_SCALE_PROFILE } = require("../../core/extraction-profile.mjs");
const { MAX_SOURCES } = require("../../core/source-primitives.mjs");
const { MAX_MARKDOWN_BATCH } = require("../../core/source-coordinates.mjs");
const {
  validMaintenanceOutcomes,
  validMaintenanceOversized,
} = require("../../tools/internal/markdown-maintenance-protocol.mjs");

const VIEW_TYPE = "okp-index-status";
const LABELS = Object.freeze({
  pending: "Pending",
  checking: "Checking index",
  checked: "Maintenance checked",
  stale: "Changes pending",
  failed: "Search or maintenance failed",
  unavailable: "Unavailable",
});
const COMPACT = Object.freeze({
  pending: "pending",
  checking: "checking",
  checked: "search",
  stale: "changes",
  failed: "error",
  unavailable: "unavailable",
});

function queryStats(reply, elapsedMs) {
  if (
    reply?.basis !== "verified-index-candidates" ||
    reply.corpusFreshness !== "unverified" ||
    reply.completeWithinPlan !== false ||
    !Array.isArray(reply.hits) ||
    !Number.isSafeInteger(reply.withheld) ||
    reply.withheld < 0 ||
    reply.hits.length + reply.withheld > MAX_RESULTS ||
    !Number.isFinite(elapsedMs) ||
    elapsedMs < 0
  )
    return null;
  return { hits: reply.hits.length, withheld: reply.withheld, ms: Math.round(elapsedMs) };
}

function indexOverview(snapshot) {
  const { state, catalogued, indexBytes } = snapshot;
  const overview = [
    LABELS[state],
    "Corpus freshness and completeness: unverified",
    catalogued === null
      ? "Source totals and index size: unknown"
      : "Catalogued Markdown sources at last check: " +
        catalogued +
        "; " +
        (indexBytes === null
          ? "index size: unknown"
          : "logical index size at last check: " +
            indexBytes +
            " bytes (DB and present SQLite sidecars; non-atomic)"),
  ];
  if (snapshot.extractionFailure) {
    const { kind, failed } = snapshot.extractionFailure;
    const operation = kind === "selected" ? "Selected refresh" : "Full reconciliation";
    overview.push(
      `${operation}: ${failed} Markdown extraction failures. Full reconciliation required.`,
    );
  }
  return overview;
}

function statusSections(snapshot) {
  const { query, catalogued, maintenance } = snapshot;
  const sizeLimit = snapshot.profile === MD_SCALE_PROFILE ? "1 MiB" : "64 KiB";
  const overview = indexOverview(snapshot);
  const lines = [];
  if (maintenance) {
    const kind = maintenance.kind === "full" ? "Full reconciliation" : "Selected refresh";
    lines.push(
      "Last completed maintenance: " + kind + " at " + new Date(maintenance.at).toISOString(),
    );
    if (maintenance.kind === "full" && maintenance.outcomes) {
      const { complete, empty, partial, pending, failed, unsupported } = maintenance.outcomes;
      lines.push(
        `Markdown outcomes at full reconciliation: ${complete} complete, ${empty} empty, ${partial} partial, ${pending} pending, ${failed} failed, ${unsupported} unsupported`,
      );
      lines.push(
        maintenance.oversized === null
          ? "Markdown excluded over " + sizeLimit + " at full reconciliation: unknown"
          : "Markdown excluded over " +
              sizeLimit +
              " at full reconciliation: " +
              maintenance.oversized,
      );
      if (maintenance.unsupported !== undefined)
        lines.push("Unsupported files excluded at full reconciliation: " + maintenance.unsupported);
    } else lines.push("Markdown outcomes at full reconciliation: unknown");
    if (maintenance.kind === "selected")
      lines.push(
        maintenance.changes
          ? "Selected refresh: " +
              maintenance.changes.processed +
              " processed, " +
              maintenance.changes.unchanged +
              " unchanged"
          : "Selected refresh counts: unknown",
      );
  } else if (catalogued !== null) lines.push("Last completed maintenance: unknown");
  const lastQuery = query
    ? "Last verified query: " +
      query.hits +
      " returned, " +
      query.withheld +
      " withheld, " +
      query.ms +
      " ms"
    : "Last verified query: unavailable";
  return [
    { heading: "Index and coverage", lines: overview },
    ...(lines.length ? [{ heading: "Maintenance", lines }] : []),
    { heading: "Search", lines: [lastQuery] },
  ];
}

function description(snapshot) {
  return statusSections(snapshot).flatMap(({ lines }) => lines);
}

function fullMaintenanceStats(observation, catalogued, profile) {
  const { kind, at } = observation;
  const outcomes = validMaintenanceOutcomes(observation.outcomes, catalogued, profile)
    ? { ...observation.outcomes }
    : null;
  const oversized =
    outcomes && validMaintenanceOversized(observation.oversized, catalogued, profile)
      ? observation.oversized
      : null;
  const unsupported =
    profile === MD_SCALE_PROFILE &&
    oversized !== null &&
    validMaintenanceOversized(observation.unsupported, oversized + catalogued, profile)
      ? observation.unsupported
      : undefined;
  return { kind, at, outcomes, oversized, ...(unsupported === undefined ? {} : { unsupported }) };
}

function maintenanceStats(observation, catalogued, profile) {
  if (
    !observation ||
    !["full", "selected"].includes(observation.kind) ||
    !Number.isSafeInteger(observation.at) ||
    observation.at < 0 ||
    observation.at > 8640000000000000
  )
    return null;
  const { kind, at } = observation;
  if (kind === "full") return fullMaintenanceStats(observation, catalogued, profile);
  const { processed, unchanged } = observation.changes ?? {};
  const valid =
    [processed, unchanged].every((n) => Number.isSafeInteger(n) && n >= 0) &&
    processed + unchanged > 0 &&
    processed + unchanged <= MAX_MARKDOWN_BATCH;
  return { kind, at, changes: valid ? { processed, unchanged } : null };
}

function extractionFailureStats(state, profile, observation) {
  if (state !== "failed" || profile !== MD_SCALE_PROFILE) return undefined;
  const { kind, failed } = observation ?? {};
  if (!Number.isSafeInteger(failed) || failed <= 0) return undefined;
  if (kind === "full" || (kind === "selected" && failed <= MAX_MARKDOWN_BATCH))
    return { kind, failed };
  return undefined;
}

function statusSnapshot(state, count, previous, observation, bytes) {
  if (!Object.hasOwn(LABELS, state)) state = "unavailable";
  const catalogued =
    state === "checked" &&
    Number.isSafeInteger(count) &&
    count >= 0 &&
    (previous.profile === MD_SCALE_PROFILE || count <= MAX_SOURCES)
      ? count
      : null;
  const maintenance =
    catalogued === null
      ? null
      : observation === undefined
        ? previous.state === "checked"
          ? previous.maintenance
          : null
        : maintenanceStats(observation, catalogued, previous.profile);
  const extractionFailure = extractionFailureStats(state, previous.profile, observation);
  return {
    state,
    ...(extractionFailure ? { extractionFailure } : {}),
    query: state === previous.state ? previous.query : null,
    catalogued,
    maintenance,
    indexBytes: catalogued !== null && Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : null,
  };
}

function querySnapshot(reply, elapsedMs, previous) {
  if (previous.extractionFailure) return previous;
  const query = queryStats(reply, elapsedMs);
  const retain = query && previous.state === "checked";
  return {
    state: query ? "checked" : "unavailable",
    query,
    catalogued: retain ? previous.catalogued : null,
    maintenance: retain ? previous.maintenance : null,
    indexBytes: retain ? previous.indexBytes : null,
  };
}

function emptySnapshot(state) {
  return { state, query: null, catalogued: null, maintenance: null, indexBytes: null };
}

function renderActionButton(view, key, text, action, current) {
  const button = view.contentEl.createEl("button", { text });
  button.addEventListener("click", async () => {
    try {
      if (view[key] !== button || !view.contentEl.contains(button) || !current()) return;
      await action();
    } catch {
      // The managed owner handles failure state and retirement; no raw errors.
      console.error("OKP index action unavailable");
    }
  });
  return button;
}

function renderStatusPanel(view, value, disposed, search, refresh, current) {
  // Keep the mounted action outside the changing observations so native
  // keyboard focus is not lost when a lifecycle or query snapshot changes.
  if (disposed || !view.metrics) {
    view.contentEl.empty();
    view.searchButton =
      !disposed && search
        ? renderActionButton(view, "searchButton", "Search OKP", search, current)
        : undefined;
    view.refreshButton =
      !disposed && refresh
        ? renderActionButton(view, "refreshButton", "Refresh Markdown index", refresh, current)
        : undefined;
    view.metrics = view.contentEl.createEl("div", { text: "" });
  }
  view.metrics.empty();
  for (const { heading, lines } of statusSections(value)) {
    view.metrics.createEl("h3", { text: heading });
    for (const text of lines) view.metrics.createEl("p", { text });
  }
}

function withStatusProfile(value, profile) {
  return profile === MD_SCALE_PROFILE ? { ...value, profile } : value;
}

function registerIndexStatus(plugin, ItemView, admitted, search, refresh, profile) {
  const workspace = plugin.app.workspace;
  const views = new Set();
  let snapshot,
    item,
    pendingLeaf,
    opening = false,
    disposed = false;

  class IndexStatusView extends ItemView {
    getViewType() {
      return VIEW_TYPE;
    }
    getDisplayText() {
      return "OKP index";
    }
    async onOpen() {
      if (disposed) {
        this.contentEl.empty();
        return;
      }
      views.add(this);
      update(snapshot, this);
    }
    async onClose() {
      views.delete(this);
      this.searchButton = undefined;
      this.refreshButton = undefined;
      this.metrics = undefined;
      this.contentEl.empty();
      update(snapshot);
    }
    render(value) {
      renderStatusPanel(
        this,
        value,
        disposed,
        search,
        refresh,
        () => !disposed && views.has(this) && ownsView(this.leaf) && this.leaf.view === this,
      );
    }
  }

  function render(value = snapshot ?? emptySnapshot("pending"), openedView) {
    value = withStatusProfile(admitted() ? value : emptySnapshot("unavailable"), profile);
    if (isDeepStrictEqual(snapshot, value)) {
      openedView?.render(value);
      return;
    }
    snapshot = value;
    item.textContent = "OKP: " + (value.query ? value.query.hits + " hits" : COMPACT[value.state]);
    const tooltip = description(value).join(". ") + ". Open OKP index details.";
    item.title = tooltip;
    item.setAttribute("aria-label", tooltip);
    for (const view of views) view.render(value);
  }

  function detachPending() {
    if (!pendingLeaf) return;
    const { leaf, created } = pendingLeaf;
    if (ownsView(leaf) || (created && leaf.getViewState().type === "empty")) leaf.detach();
  }

  function ownsView(leaf) {
    return leaf.getViewState().type === VIEW_TYPE && leaf.view instanceof IndexStatusView;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    snapshot = emptySnapshot("unavailable");
    if (item) {
      item.textContent = "OKP: unavailable";
      item.title = "";
      item.setAttribute("aria-label", "OKP index unavailable");
      item.removeEventListener("click", click);
      item.removeEventListener("keydown", keydown);
      item.remove();
    }
    for (const view of views) view.render(snapshot);
    views.clear();
    detachPending();
    for (const leaf of workspace.getLeavesOfType(VIEW_TYPE)) if (ownsView(leaf)) leaf.detach();
  }

  function update(next, openedView) {
    if (disposed) return;
    try {
      render(next, openedView);
    } catch {
      // The optional projection must not compromise existing search ownership.
      try {
        dispose();
      } catch {
        console.error("OKP index status retirement failed");
      }
    }
  }

  async function show() {
    update(snapshot);
    if (disposed || opening) return;
    opening = true;
    try {
      const candidates = workspace.getLeavesOfType(VIEW_TYPE);
      let leaf = candidates.find(ownsView) ?? candidates.find((candidate) => candidate.isDeferred);
      if (!leaf) {
        leaf = workspace.getRightLeaf(false);
        if (!leaf) return;
        pendingLeaf = { leaf, created: true };
        await leaf.setViewState({ type: VIEW_TYPE, active: false });
      }
      // The public SDK may initially provide a DeferredView. Its type alone
      // cannot establish ownership, even for a newly allocated leaf.
      if (leaf.getViewState().type === VIEW_TYPE && leaf.isDeferred) {
        pendingLeaf ??= { leaf, created: false };
        await leaf.loadIfDeferred();
      }
      update(snapshot);
      if (!disposed && ownsView(leaf)) await workspace.revealLeaf(leaf);
    } catch {
      detachPending();
    } finally {
      update(snapshot);
      if (disposed) detachPending();
      pendingLeaf = undefined;
      opening = false;
    }
  }

  function click() {
    void show().catch(() => console.error("OKP index view unavailable"));
  }
  function keydown(event) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    click();
  }

  try {
    item = plugin.addStatusBarItem();
    item.setAttribute("role", "button");
    item.tabIndex = 0;
    item.addEventListener("click", click);
    item.addEventListener("keydown", keydown);
    plugin.registerView(VIEW_TYPE, (leaf) => new IndexStatusView(leaf));
    render();
  } catch (error) {
    dispose();
    throw error;
  }

  return {
    state(state, count, observation, bytes) {
      update(statusSnapshot(state, count, snapshot, observation, bytes));
    },
    query(reply, elapsedMs) {
      update(querySnapshot(reply, elapsedMs, snapshot));
    },
    dispose,
  };
}

// Compose optional UI with the already-owned search registration. UI failure
// must never skip existing worker retirement or prevent search.
function registerDesktopStatusPilot(
  ItemView,
  Modal,
  plugin,
  root,
  start,
  operations,
  mixed = false,
  Notice,
) {
  let status, registration;
  try {
    status = registerIndexStatus(
      plugin,
      ItemView,
      () =>
        registration?.checkAdmission() ??
        plugin.app.vault.adapter.getBasePath() === (operations.vault ?? join(root, "sources")),
      () => registration?.search(),
      operations.scope === "restricted" ? () => registration?.refresh() : undefined,
      operations.profile,
    );
  } catch {
    console.error("OKP index status unavailable");
  }
  function retireStatus() {
    try {
      status?.dispose();
    } catch {
      console.error("OKP index status retirement failed");
    }
  }
  try {
    const register =
      mixed === true ? registerManagedNativeMixedPilot : registerManagedMarkdownPilot;
    registration = register(Modal, plugin, root, start, operations, status, Notice);
    return {
      dispose() {
        retireStatus();
        return registration.dispose();
      },
    };
  } catch (error) {
    retireStatus();
    throw error;
  }
}

module.exports = { registerIndexStatus, registerDesktopStatusPilot, VIEW_TYPE };
