// A native leaf is only a surface. The existing copied registration still
// owns the sole reader, disclosure checks, navigation and retirement.
const VIEW_TYPE = "okp-search";

function registerCopiedDesktopSearch(ItemView, plugin, registerOwner) {
  const workspace = plugin.app.workspace;
  let registration,
    ribbon,
    pending,
    opening,
    retirement,
    disposed = false;

  class SearchView extends ItemView {
    getViewType() {
      return VIEW_TYPE;
    }
    getDisplayText() {
      return "OKP Search";
    }
    getIcon() {
      return "search";
    }
    async onOpen() {
      this.idle();
    }
    async onClose() {
      this.closing = true;
      try {
        this.surface?.close();
      } finally {
        this.contentEl.empty();
      }
    }
    idle(message = "Open OKP Search to start a verified search.") {
      this.contentEl.empty();
      if (disposed || this.closing) return;
      this.contentEl.createEl("p", { text: message, attr: { role: "status" } });
      this.contentEl
        .createEl("button", { text: "Open OKP Search", attr: { type: "button" } })
        .addEventListener("click", activate);
    }
  }

  const owns = (leaf) => leaf.getViewState().type === VIEW_TYPE && leaf.view instanceof SearchView;
  const current = (view) =>
    !disposed && !view.closing && owns(view.leaf) && view.leaf.view === view;

  function surfaceFor(view) {
    return class PanelSurface {
      static persistent = true;
      persistent = true;
      contentEl = view.contentEl;
      setTitle() {}
      open() {
        if (!current(view) || view.surface) throw Error("REVOKED");
        view.surface = this;
        this.contentEl.empty();
        try {
          this.onOpen();
        } catch (error) {
          this.close();
          throw error;
        }
      }
      close() {
        if (view.surface !== this) return;
        view.surface = undefined;
        try {
          this.onClose();
        } finally {
          view.idle("Search session closed. Open OKP Search to retry.");
        }
      }
    };
  }

  async function findLeaf() {
    const candidates = workspace.getLeavesOfType(VIEW_TYPE);
    let leaf = candidates.find(owns) ?? candidates.find((candidate) => candidate.isDeferred);
    if (!leaf) {
      leaf = workspace.getLeftLeaf(false);
      if (!leaf) return;
      pending = leaf;
      await leaf.setViewState({ type: VIEW_TYPE, active: false });
    }
    if (leaf.getViewState().type === VIEW_TYPE && leaf.isDeferred) await leaf.loadIfDeferred();
    if (!disposed && owns(leaf)) return leaf;
  }

  function admittedLeaf(leaf) {
    // Admission also withdraws retained evidence synchronously on loss.
    return !disposed && registration.checkAdmission() && leaf && owns(leaf);
  }
  function admittedView(view) {
    return current(view) && registration.checkAdmission();
  }
  async function show() {
    if (disposed || opening) return;
    opening = true;
    try {
      const leaf = await findLeaf();
      if (!admittedLeaf(leaf)) return;
      try {
        await workspace.revealLeaf(leaf);
      } catch (error) {
        if (!disposed) registration.checkAdmission();
        throw error;
      }
      if (!admittedLeaf(leaf)) return;
      const view = leaf.view;
      if (!admittedView(view)) return;
      if (!view.surface) {
        view.idle("Connecting to the verified search index…");
        await registration.searchIn(surfaceFor(view));
      }
      if (!admittedView(view)) return;
      if (view.surface) view.surface.input.focus();
      else view.idle("Search unavailable or another search window is active.");
    } finally {
      if (disposed && pending && owns(pending)) pending.detach();
      pending = undefined;
      opening = false;
    }
  }

  function activate() {
    return show().catch(() => {
      if (!disposed)
        for (const leaf of workspace.getLeavesOfType(VIEW_TYPE)) {
          if (owns(leaf) && !leaf.view.surface) leaf.view.idle("Search unavailable.");
        }
    });
  }

  function dispose() {
    if (disposed) return retirement;
    disposed = true;
    try {
      retirement = registration?.dispose();
      return retirement;
    } finally {
      try {
        ribbon?.remove();
        for (const leaf of workspace.getLeavesOfType(VIEW_TYPE)) if (owns(leaf)) leaf.detach();
      } catch {
        console.error("OKP search view cleanup failed");
      }
    }
  }

  try {
    registration = registerOwner();
    plugin.registerView(VIEW_TYPE, (leaf) => new SearchView(leaf));
    plugin.addCommand({ id: "open-okp-search", name: "Open OKP Search", callback: activate });
    ribbon = plugin.addRibbonIcon("search", "OKP Search", activate);
  } catch (cause) {
    const retirement = registration ? Promise.resolve(dispose()) : cause.retirement;
    void retirement?.catch(() => {});
    throw Object.assign(Error("PILOT_UNAVAILABLE"), { cause, retirement });
  }
  return { dispose };
}
module.exports = { registerCopiedDesktopSearch, VIEW_TYPE };
