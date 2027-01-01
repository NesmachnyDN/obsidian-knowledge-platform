// Shared native status bar and right-leaf ownership; projections supply only presentation data.
const { isDeepStrictEqual } = require("node:util");
const VIEW_TYPE = "okp-index-status";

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

function observeMetrics(view, current) {
  const metrics = view.metrics;
  const ResizeObserver = metrics.ownerDocument?.defaultView?.ResizeObserver;
  if (!ResizeObserver) return;
  const observer = new ResizeObserver(([entry]) => {
    if (view.metricsObserver !== observer || !current()) return;
    const wide = entry.contentRect.width > 320;
    if (view.wideMetrics === wide) return;
    view.wideMetrics = wide;
    for (const list of view.metricLists) setGridLayout(list, wide);
  });
  view.metricsObserver = observer;
  observer.observe(metrics);
}

function stopObservingMetrics(view) {
  view.metricsObserver?.disconnect();
  view.metricsObserver = undefined;
  view.wideMetrics = undefined;
  view.formatGroups = undefined;
  view.metricLists = [];
}

function setGridLayout(list, wide) {
  const columns = wide ? "minmax(0,1fr) fit-content(55%)" : "minmax(0,1fr)";
  list.setAttribute(
    "style",
    `display:grid; grid-template-columns:${columns}; gap:var(--size-4-1) var(--size-4-2); margin:0;`,
  );
}

function renderStructuredPanel(view, sections) {
  const parent = view.metrics;
  const previous = view.formatGroups;
  const focused = parent.ownerDocument?.activeElement;
  view.formatGroups = new Map();
  parent.empty();
  view.metricLists = [];
  let restoreFocus;
  const style =
    "font-size:var(--font-ui-small); line-height:var(--line-height-tight); overflow-wrap:anywhere;";
  parent.setAttribute(
    "style",
    style + "color:var(--text-normal); min-width:0; flex:1 1 auto; min-height:0; overflow-y:auto;",
  );
  for (const { heading, lines, rows, format } of sections) {
    if (format) {
      const group = parent.createEl("details", {});
      const summary = group.createEl("summary", {
        text: heading,
        attr: { style: "cursor:pointer; padding:var(--size-4-1) 0; display:flow-root list-item;" },
      });
      const { label, value } = rows[0];
      summary.createEl("span", {
        text: value + " " + label,
        attr: {
          style: "float:right; max-width:65%; text-align:right; font-variant-numeric:tabular-nums;",
        },
      });
      const prior = previous?.get(format);
      group.open = prior?.group.open ?? false;
      if (prior && prior.summary === focused) restoreFocus = summary;
      view.formatGroups.set(format, { group, summary });
      renderMetricList(view, group, rows);
      continue;
    }
    parent.createEl("div", {
      text: heading,
      attr: {
        role: "heading",
        "aria-level": "3",
        style:
          "font-weight:var(--font-medium); color:var(--text-muted); margin:var(--size-4-3) 0 var(--size-4-1);",
      },
    });
    for (const [index, text] of lines.entries()) {
      parent.createEl("p", {
        text,
        attr: {
          style:
            "margin:var(--size-4-1) 0;" +
            (index ? "color:var(--text-muted);" : "font-weight:var(--font-medium);"),
        },
      });
    }
    if (rows) renderMetricList(view, parent, rows);
  }
  restoreFocus?.focus({ preventScroll: true });
}

function renderMetricList(view, parent, rows) {
  const list = parent.createEl("dl", {});
  view.metricLists.push(list);
  setGridLayout(list, view.wideMetrics);
  for (const { label, value } of rows) {
    list.createEl("dt", { text: label, attr: { style: "color:var(--text-muted);" } });
    list.createEl("dd", {
      text: value,
      attr: {
        style: "margin:0; text-align:right; font-variant-numeric:tabular-nums; min-width:0;",
      },
    });
  }
}

function mountStatusPanel(view, disposed, search, refresh, current, presentation) {
  stopObservingMetrics(view);
  view.indexControls?.dispose();
  view.indexControls = undefined;
  view.contentEl.empty();
  view.searchButton =
    !disposed && search
      ? renderActionButton(view, "searchButton", presentation.searchLabel, search, current)
      : undefined;
  view.refreshButton =
    !disposed && refresh
      ? renderActionButton(view, "refreshButton", "Refresh Markdown index", refresh, current)
      : undefined;
  const parent =
    !disposed && presentation.mountControls
      ? view.contentEl.createEl("div", {
          attr: {
            style:
              "display:flex; flex-direction:column; height:100%; min-height:0; min-width:0; overflow:hidden;",
          },
        })
      : view.contentEl;
  if (!disposed) view.indexControls = presentation.mountControls?.(parent, current);
  view.metrics = parent.createEl("div", { text: "" });
  if (!disposed && presentation.structured) observeMetrics(view, current);
}

function renderStatusPanel(view, value, disposed, search, refresh, current, presentation) {
  // Keep the mounted action outside the changing observations so native
  // keyboard focus is not lost when a lifecycle or query snapshot changes.
  if (disposed || !view.metrics)
    mountStatusPanel(view, disposed, search, refresh, current, presentation);
  view.indexControls?.render(value.phase);
  if (!presentation.structured) view.metrics.empty();
  const sections = presentation.sections(value);
  if (presentation.structured) return renderStructuredPanel(view, sections);
  for (const { heading, lines } of sections) {
    view.metrics.createEl("h3", { text: heading });
    for (const text of lines) view.metrics.createEl("p", { text });
  }
}

function registerStatusSurface(plugin, ItemView, search, refresh, presentation) {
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
      return presentation.title;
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
      stopObservingMetrics(this);
      this.indexControls?.dispose();
      this.indexControls = undefined;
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
        presentation,
      );
    }
  }

  function render(value = snapshot ?? presentation.empty("pending"), openedView) {
    value = presentation.normalize(value);
    if (isDeepStrictEqual(snapshot, value)) {
      openedView?.render(value);
      return;
    }
    snapshot = value;
    item.textContent = "OKP: " + presentation.compact(value);
    const tooltip = presentation.tooltip(value);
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
    snapshot = presentation.empty("unavailable");
    presentation.onDispose?.();
    if (item) {
      item.textContent = "OKP: " + presentation.compact(snapshot);
      item.title = "";
      item.setAttribute(
        "aria-label",
        presentation.unavailableLabel ?? presentation.tooltip(snapshot),
      );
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
    update(presentation.current ? presentation.current() : snapshot);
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

  return { update, snapshot: () => snapshot, dispose };
}

module.exports = { registerStatusSurface, VIEW_TYPE };
