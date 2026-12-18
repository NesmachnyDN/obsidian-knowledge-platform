// Desktop-only projection of existing admitted lifecycle/query events.
const { isDeepStrictEqual } = require("node:util");
const { join } = require("node:path");
const { registerManagedMarkdownPilot } = require("../synthetic/observed-pilot.cjs");
const { MAX_RESULTS } = require("../../tools/fixture-child-protocol.mjs");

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

function description(snapshot) {
  const { state, query } = snapshot;
  const lines = [
    LABELS[state],
    "Corpus freshness and completeness: unverified",
    "Source totals and index size: unknown",
  ];
  if (query)
    lines.push(
      "Last verified query: " +
        query.hits +
        " returned, " +
        query.withheld +
        " withheld, " +
        query.ms +
        " ms",
    );
  else lines.push("Last verified query: unavailable");
  return lines;
}

function registerIndexStatus(plugin, ItemView, admitted) {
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
      this.contentEl.empty();
      update(snapshot);
    }
    render(value) {
      this.contentEl.empty();
      for (const text of description(value)) this.contentEl.createEl("p", { text });
    }
  }

  function render(value = snapshot ?? { state: "pending", query: null }, openedView) {
    if (!admitted()) value = { state: "unavailable", query: null };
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
    const type = pendingLeaf.getViewState().type;
    if (type === "empty" || (type === VIEW_TYPE && pendingLeaf.view instanceof IndexStatusView))
      pendingLeaf.detach();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    snapshot = { state: "unavailable", query: null };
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
    for (const leaf of workspace.getLeavesOfType(VIEW_TYPE))
      if (leaf.view instanceof IndexStatusView) leaf.detach();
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
      let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
      if (!leaf) {
        leaf = workspace.getRightLeaf(false);
        if (!leaf) return;
        pendingLeaf = leaf;
        await leaf.setViewState({ type: VIEW_TYPE, active: false });
        update(snapshot);
      }
      if (!disposed && leaf.getViewState().type === VIEW_TYPE) await workspace.revealLeaf(leaf);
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
    state(state) {
      if (!Object.hasOwn(LABELS, state)) state = "unavailable";
      update({ state, query: state === snapshot.state ? snapshot.query : null });
    },
    query(reply, elapsedMs) {
      const query = queryStats(reply, elapsedMs);
      update({ state: query ? "checked" : "unavailable", query });
    },
    dispose,
  };
}

// Compose optional UI with the already-owned search registration. UI failure
// must never skip existing worker retirement or prevent Markdown search.
function registerDesktopStatusPilot(ItemView, Modal, plugin, root, start, operations) {
  let status;
  try {
    status = registerIndexStatus(
      plugin,
      ItemView,
      () => plugin.app.vault.adapter.getBasePath() === join(root, "sources"),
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
    const registration = registerManagedMarkdownPilot(
      Modal,
      plugin,
      root,
      start,
      operations,
      status,
    );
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
