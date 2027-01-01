// A native leaf is only a surface. The existing copied registration still
// owns the sole reader, disclosure checks, navigation and retirement.
const { searchLocale, translate } = require("../../tools/internal/search-locale.cjs");
const VIEW_TYPE = "okp-search";

function makeSearchView(ItemView, { isDisposed, connect, locale }) {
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
      if (isDisposed() || this.searchEl) return;
      this.openLifetime = {};
      this.connectionGeneration = {};
      this.searchEl = this.contentEl;
      this.unsubscribe = connect(this);
    }
    async onClose() {
      this.unsubscribe?.();
      this.unsubscribe = undefined;
      this.openLifetime = undefined;
      this.attempt = undefined;
      this.searchEl = undefined;
      try {
        this.surface?.close();
      } finally {
        this.contentEl.empty();
      }
    }
    idle(message) {
      if (isDisposed() || !this.searchEl) return;
      this.searchEl.empty();
      this.searchEl.createEl("p", { text: tr(message), attr: { role: "status" } });
    }
  };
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
    ["pause", "Pause OKP indexing after the current window", ["discovering", "indexing"]],
    ["resume", "Resume OKP index reconciliation", ["idle", "paused", "pausing", "retryable"]],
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
      if (!current(view) || view.surface) {
        // The retiring modal must release its session without clearing a newer form.
        this.contentEl = { empty() {} };
        this.onClose();
        return;
      }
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
      view.connectionGeneration = {};
      try {
        this.onClose();
      } finally {
        view.idle("Search session closed. Open OKP Search to start a new session.");
      }
    }
  };
}

function createViewConnection(registration, operational, current, admittedView, locale) {
  function unavailable(view) {
    if (!current(view)) return;
    view.connectionGeneration = {};
    view.attempt = undefined;
    view.surface?.close();
    let message = "Search unavailable.";
    if (operational) {
      const { phase, dirty } = registration.snapshot();
      switch (phase) {
        case "idle":
          message = "Search is unavailable. Start or resume reconciliation to check the index";
          break;
        case "discovering":
          message = "Search is paused while files are being checked.";
          break;
        case "indexing":
          message = "Reconciling · search temporarily paused";
          break;
        case "pausing":
          message = "Search is paused. You can cancel the pause request";
          break;
        case "finalizing":
          message = "Search is paused. Wait for the index to finish saving";
          break;
        case "paused":
          message = dirty
            ? "Search is unavailable. Resume to check the index"
            : "Search is unavailable. Resume reconciliation";
          break;
        case "retryable":
          message = "Search is unavailable. Retry reconciliation once";
          break;
        case "unavailable":
          message =
            "OKP search is unavailable. Retry is unavailable. Contact your administrator for help";
          break;
        default:
          message = "Search is unavailable. Contact your administrator for help.";
      }
    }
    view.idle(message);
  }

  function connectionFailed(view) {
    view.connectionGeneration = {};
    view.attempt = undefined;
    view.surface?.close();
    view.idle("Search connection failed. Open OKP Search to retry.");
  }

  async function mount(view, attempt) {
    const valid = () => current(view) && view.attempt === attempt;
    try {
      await registration.searchIn(surfaceFor(view, valid, locale));
      if (!valid()) return;
      if (!admittedView(view)) return unavailable(view);
      if (!view.surface) {
        view.connectionGeneration = {};
        view.idle("Search unavailable.");
      }
      return view.surface;
    } catch {
      if (valid()) connectionFailed(view);
    } finally {
      if (view.attempt === attempt) view.attempt = undefined;
    }
  }

  function connectView(view) {
    if (!current(view)) return;
    try {
      if (!admittedView(view)) return unavailable(view);
      if (view.surface) return view.surface;
      if (view.attempt) return view.attempt.done;
      view.idle("Preparing OKP Search…");
      const attempt = {};
      view.attempt = attempt;
      attempt.done = mount(view, attempt);
      return attempt.done;
    } catch {
      connectionFailed(view);
    }
  }

  function watchView(view, defer) {
    const unsubscribe = registration.subscribe?.(() => connectView(view));
    // A command creating a leaf connects after reveal and its admission recheck.
    if (!defer) connectView(view);
    return unsubscribe;
  }

  return { watchView, connectView, unavailable, connectionFailed };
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
  let stopChanges;
  const workspace = plugin.app.workspace;
  let connection,
    registration,
    status,
    ribbon,
    pending,
    opening,
    retirement,
    disposed = false;

  const SearchView = makeSearchView(ItemView, {
    isDisposed: () => disposed,
    connect(view) {
      const defer = opening && view.leaf === pending && !opening.target;
      if (defer) opening.target = activationTarget(view);
      return connection.watchView(view, defer);
    },
    locale,
  });

  const owns = (leaf) => leaf.getViewState().type === VIEW_TYPE && leaf.view instanceof SearchView;
  const current = (view) =>
    !disposed && !!view.searchEl && owns(view.leaf) && view.leaf.view === view;

  function activationTarget(view) {
    const { openLifetime, connectionGeneration } = view;
    const sameLifetime = () => current(view) && view.openLifetime === openLifetime;
    // Pending-to-mounted is the same connection; retirement invalidates it.
    const sameConnection = () =>
      sameLifetime() && view.connectionGeneration === connectionGeneration;
    return { view, sameLifetime, sameConnection };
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
    if (disposed) return false;
    return registration.checkAdmission() && leaf && owns(leaf);
  }
  function admittedView(view) {
    return current(view) && admittedLeaf(view.leaf);
  }
  async function revealSearch(leaf, target) {
    // Recheck admission before reveal so retained hits are withdrawn synchronously.
    const admitted = admittedLeaf(leaf);
    if (!target.sameLifetime()) return false;
    if (!admitted) {
      connection.unavailable(target.view);
      if (!operational) return false;
    }
    let stillAdmitted;
    try {
      await workspace.revealLeaf(leaf);
    } finally {
      stillAdmitted = admittedLeaf(leaf);
      if (!stillAdmitted && target.sameConnection()) connection.unavailable(target.view);
    }
    return stillAdmitted && target.sameConnection();
  }
  async function show() {
    const leaf = await findLeaf();
    if (!leaf) return;
    const target = (opening.target ??= activationTarget(leaf.view));
    if (!(await revealSearch(leaf, target))) return;
    const { view } = target;
    const surface = await connection.connectView(view);
    if (!target.sameConnection()) return;
    if (!admittedView(view)) {
      if (surface === view.surface && !view.attempt) connection.unavailable(view);
    } else if (target.sameConnection() && surface === view.surface) surface?.input.focus();
  }

  async function activate() {
    if (disposed || opening) return;
    opening = {};
    try {
      await show();
    } catch {
      const { target } = opening;
      if (target?.sameConnection() && !target.view.surface)
        connection.connectionFailed(target.view);
    } finally {
      if (disposed && pending && owns(pending)) pending.detach();
      pending = undefined;
      opening = undefined;
    }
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
    connection = createViewConnection(registration, operational, current, admittedView, locale);
    if (controls && listen) stopChanges = controls.forwardVaultChanges(plugin, registration);
    plugin.registerView(VIEW_TYPE, (leaf) => new SearchView(leaf));
    plugin.addCommand({ id: "open-okp-search", name: tr("Open OKP Search"), callback: activate });
    if (controls) {
      registerOperationalCommands(plugin, registration, activate, () => disposed, locale);
      try {
        status = controls.registerOperationalIndexStatus(plugin, ItemView, registration, locale);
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
