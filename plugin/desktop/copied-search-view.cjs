// A native leaf is only a surface. The existing copied registration still
// owns the sole reader, disclosure checks, navigation and retirement.
const { searchLocale, translate } = require("../../tools/internal/search-locale.cjs");
const VIEW_TYPE = "okp-search";

function makeSearchView(
  ItemView,
  { controls, isDisposed, getRegistration, current, views, activate, locale },
) {
  const tr = (label) => translate(locale, label);
  return class SearchView extends ItemView {
    getViewType() {
      return VIEW_TYPE;
    }
    getDisplayText() {
      return tr("OKP Search");
    }
    getIcon() {
      return "search";
    }
    async onOpen() {
      if (isDisposed() || this.closing) return;
      this.searchEl = this.contentEl;
      if (controls) {
        this.contentEl.empty();
        this.indexControls = controls.mountIndexControls(
          this.contentEl,
          getRegistration(),
          () => current(this),
          locale,
        );
        views.add(this);
        this.searchEl = this.contentEl.createEl("div", { attr: { style: "min-width:0;" } });
      }
      this.idle();
    }
    async onClose() {
      this.closing = true;
      views.delete(this);
      try {
        this.indexControls?.dispose();
      } finally {
        try {
          this.surface?.close();
        } finally {
          this.contentEl.empty();
        }
      }
    }
    idle(message = "Open OKP Search to start a verified search.") {
      if (isDisposed() || this.closing) return;
      this.searchEl.empty();
      this.searchEl.createEl("p", { text: tr(message), attr: { role: "status" } });
      this.searchEl
        .createEl("button", { text: tr("Open OKP Search"), attr: { type: "button" } })
        .addEventListener("click", activate);
    }
  };
}

function canReveal(controls, disposed, leaf, owns, admittedLeaf) {
  // Withdraw stale evidence before revealing even an operational control-only view.
  const admitted = admittedLeaf(leaf);
  return controls ? !disposed && leaf && owns(leaf) : admitted;
}

function registerOperationalCommands(plugin, owner, activate, isDisposed, locale) {
  const tr = (label) => translate(locale, label);
  plugin.addCommand({
    id: "copied-read-only-search",
    name: tr("Search OKP copied corpus (read-only)"),
    callback: activate,
  });
  for (const [action, name, phases] of [
    ["start", "Start OKP index reconciliation", ["idle", "reconciled"]],
    ["pause", "Pause OKP indexing after the current window", ["indexing"]],
    ["resume", "Resume OKP index reconciliation", ["idle", "paused"]],
  ]) {
    plugin.addCommand({
      id: `${action}-okp-index`,
      name: tr(name),
      checkCallback(checking) {
        if (isDisposed() || !phases.includes(owner.snapshot().phase)) return false;
        if (!checking)
          void owner[action]().catch(() => {
            // The owner publishes the unavailable state without private error details.
          });
        return true;
      },
    });
  }
}

function surfaceFor(view, current, locale) {
  return class PanelSurface {
    static persistent = true;
    static locale = locale;
    persistent = true;
    contentEl = view.searchEl;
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

function registerCopiedDesktopSearch(
  ItemView,
  plugin,
  registerOwner,
  operational = false,
  listen = true,
) {
  const controls = operational ? require("./copied-index-controls.cjs") : null;
  const locale = searchLocale(plugin.okpLocale);
  const tr = (label) => translate(locale, label);
  const views = new Set();
  let stopChanges;
  const workspace = plugin.app.workspace;
  let registration,
    status,
    ribbon,
    pending,
    opening,
    retirement,
    disposed = false;

  const SearchView = makeSearchView(ItemView, {
    controls,
    isDisposed: () => disposed,
    getRegistration: () => registration,
    current: (view) => current(view),
    views,
    activate,
    locale,
  });

  const owns = (leaf) => leaf.getViewState().type === VIEW_TYPE && leaf.view instanceof SearchView;
  const current = (view) =>
    !disposed && !view.closing && owns(view.leaf) && view.leaf.view === view;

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
    if (disposed) return false;
    const admitted = registration.checkAdmission();
    if (controls && !admitted) {
      for (const view of views) view.indexControls.render();
    }
    return admitted && leaf && owns(leaf);
  }
  function admittedView(view) {
    return current(view) && admittedLeaf(view.leaf);
  }
  async function show() {
    if (disposed || opening) return;
    opening = true;
    try {
      const leaf = await findLeaf();
      // Operational controls must remain reachable during maintenance and failure.
      if (!canReveal(controls, disposed, leaf, owns, admittedLeaf)) return;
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
        await registration.searchIn(surfaceFor(view, current, locale));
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
      try {
        try {
          status?.dispose();
        } catch {
          console.error("OKP index status retirement failed");
        }
        stopChanges?.();
        for (const view of views) view.indexControls.dispose();
        views.clear();
      } finally {
        retirement = registration?.dispose();
      }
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
    if (controls && listen) stopChanges = controls.forwardVaultChanges(plugin, registration);
    plugin.registerView(VIEW_TYPE, (leaf) => new SearchView(leaf));
    plugin.addCommand({ id: "open-okp-search", name: tr("Open OKP Search"), callback: activate });
    if (controls) {
      registerOperationalCommands(plugin, registration, activate, () => disposed, locale);
      try {
        status = controls.registerOperationalIndexStatus(
          plugin,
          ItemView,
          registration,
          activate,
          locale,
        );
      } catch {
        // Optional UI must not compromise the single owner or search registration.
        console.error("OKP index status unavailable");
      }
    }
    ribbon = plugin.addRibbonIcon("search", tr("OKP Search"), activate);
  } catch (cause) {
    const retirement = registration ? Promise.resolve(dispose()) : cause.retirement;
    void retirement?.catch(() => {});
    throw Object.assign(Error("PILOT_UNAVAILABLE"), { cause, retirement });
  }
  return { dispose };
}
module.exports = { registerCopiedDesktopSearch, VIEW_TYPE };
