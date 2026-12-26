const {
  RESTRICTED_PRACTICAL_MODE,
  isNamedMixedSearchMode,
  isPracticalSearchMode,
  isVerifiedSearchMode,
} = require("../../tools/internal/mixed-pilot-mode.mjs");
const { MD_SCALE_PROFILE } = require("../../core/extraction-profile.mjs");
const { dirname, join } = require("node:path");
const {
  checkedFixtureRoot,
  validMarkdownPilotRoot,
} = require("../../tools/fixture-child-protocol.mjs");
const observedModal = require("./observed-search-modal.cjs");
const { navigateOriginal } = require("./native-file-handoff.cjs");

// Integration adapter requiring an admitted owned session factory.
function registerObservedPilot(Modal, plugin, vaultRoot, start) {
  const { app } = plugin;
  if (
    join(checkedFixtureRoot(dirname(vaultRoot)), "sources") !== vaultRoot ||
    app.vault.adapter.getBasePath() !== vaultRoot
  )
    throw Error("REVOKED");
  return registerOwnedPilot(Modal, plugin, vaultRoot, start).dispose;
}

// The trusted caller supplies the admitted mixed session and viewer boundary.
function registerNamedMixedPilot(Modal, plugin, root, start, openBinary) {
  if (!validMarkdownPilotRoot(root)) throw Error("REVOKED");
  const vaultRoot = join(root, "sources");
  if (plugin.app.vault.adapter.getBasePath() !== vaultRoot || typeof openBinary !== "function")
    throw Error("REVOKED");
  return registerOwnedPilot(Modal, plugin, vaultRoot, start, undefined, { open: openBinary })
    .dispose;
}

// A qualified caller supplies admitted session and maintenance factories.
function registerManagedMarkdownPilot(Modal, plugin, root, start, operations, status) {
  return registerManagedPilot(Modal, plugin, root, start, operations, undefined, status);
}

function registerManagedNamedMixedPilot(Modal, plugin, root, start, operations, openBinary) {
  if (typeof openBinary !== "function") throw Error("REVOKED");
  return registerManagedPilot(Modal, plugin, root, start, operations, { open: openBinary });
}

// Fixed desktop candidate: host-owned file opening.
function registerManagedNativeMixedPilot(Modal, plugin, root, start, operations, status, Notice) {
  const binary = {
    practical: operations?.practical === true,
    nativeHandoff: true,
    notice: observedModal.createDocxNotice(Notice),
  };
  return registerManagedPilot(Modal, plugin, root, start, operations, binary, status);
}

function managedRoot(root, operations, mixed) {
  if (!mixed && operations?.scope === "restricted") {
    const { MARKDOWN_COORDINATES } = require("../../core/source-coordinates.mjs");
    if (
      operations.vault !== root ||
      typeof operations.checkCoordinates !== "function" ||
      typeof operations.subtree !== "string" ||
      !MARKDOWN_COORDINATES.path(operations.subtree + "/x.md") ||
      operations.sourceRoot !== join(root, operations.subtree)
    )
      throw Error("REVOKED");
    return root;
  }
  if (
    !validMarkdownPilotRoot(root) ||
    operations?.scope !== "public" ||
    operations.sourceRoot !== join(root, "sources")
  )
    throw Error("REVOKED");
  return operations.sourceRoot;
}

function registerManagedPilot(Modal, plugin, root, start, operations, binary, status) {
  const mixed = Boolean(binary);
  const vaultRoot = managedRoot(root, operations, mixed);
  if (
    plugin.app.vault.adapter.getBasePath() !== vaultRoot ||
    mixed !== (operations.mixed === true) ||
    !["verify", "selected", "reconcile", "close"].every(
      (key) => typeof operations[key] === "function",
    )
  )
    throw Error("REVOKED");
  const { bindMarkdownActualization } = require("../../tools/internal/markdown-actualization.mjs");
  const { MARKDOWN_COORDINATES, MIXED_COORDINATES } = require("../../core/source-coordinates.mjs");
  const maintenance = bindMarkdownActualization(
    operations,
    mixed ? MIXED_COORDINATES : MARKDOWN_COORDINATES,
    status?.state,
  );
  if (operations.scope === "restricted") {
    maintenance.selection = operations.subtree;
    maintenance.profile = operations.profile;
    maintenance.check = operations.checkCoordinates;
  }
  const { dispose, notify, checkAdmission, search, refresh } = registerOwnedPilot(
    Modal,
    plugin,
    vaultRoot,
    start,
    maintenance,
    binary,
    status,
  );
  // The projection checks admission without reporting back to itself.
  return { dispose, checkAdmission, search, refresh, uncertain: () => notify("uncertain") };
}

// Registration may fail after the host retains a callback. Revoke admission
// before exposing the failure; the owner must await the existing retirement.
function registerPilotCallbacks(plugin, { mixed, managed, callback, refresh }, notify, dispose) {
  try {
    plugin.addCommand({
      id: mixed
        ? "named-mixed-search-fixture"
        : managed
          ? "managed-markdown-search-fixture"
          : "observed-search-fixture",
      name: mixed
        ? "Search named mixed OKP pilot"
        : managed
          ? "Search managed OKP Markdown pilot"
          : "Search observed OKP synthetic pilot",
      callback,
    });
    if (refresh)
      plugin.addCommand({
        id: "refresh-ordinary-markdown-index",
        name: "Refresh OKP Markdown index",
        callback: refresh,
      });
    for (const event of ["modify", "create", "delete", "rename"])
      plugin.registerEvent(plugin.app.vault.on(event, (file) => notify(event, file?.path)));
  } catch (cause) {
    const retirement = Promise.resolve(dispose());
    // The receipt still rejects for the owner, even if observed later.
    void retirement.catch(() => {});
    throw Object.assign(new Error("PILOT_UNAVAILABLE", { cause }), { retirement });
  }
}

function validSessionMode(session, binary, maintenance) {
  if (maintenance?.profile === MD_SCALE_PROFILE)
    return session.profile === MD_SCALE_PROFILE && session.searchMode === RESTRICTED_PRACTICAL_MODE;
  return (
    session.profile === undefined &&
    session.searchMode !== RESTRICTED_PRACTICAL_MODE &&
    isPracticalSearchMode(session.searchMode) === (binary?.practical === true) &&
    (!maintenance || binary || session.searchMode === "verified")
  );
}

function validateOwnedSession(session, vaultRoot, binary, maintenance) {
  const mixed = Boolean(binary);
  const namedMixed = isNamedMixedSearchMode(session.searchMode);
  const selection = maintenance?.selection;
  if (
    !validSessionMode(session, binary, maintenance) ||
    session.sourceRoot !== (selection ? join(vaultRoot, selection) : vaultRoot) ||
    session.scope !== (selection ? "restricted" : "public") ||
    (mixed ? session.mixed !== true || !namedMixed : session.mixed === true || namedMixed)
  )
    throw Error("REVOKED");
}

function guardedPilotSession(session, vaultRoot, context) {
  const { maintenance, binary, admitted, ensureAdmitted, getActive, status } = context;
  validateOwnedSession(session, vaultRoot, binary, maintenance);
  // Only verified replies carry query-local candidate counts.
  const project = status && isVerifiedSearchMode(session.searchMode);
  let stopping = false;
  const unavailable = () => status.state("unavailable");
  if (status) {
    session.onTerminal?.((failed) => {
      if (failed) unavailable();
    });
    // A logical session can also end outside its owner's stop request.
    void session.exited.then(() => {
      if (admitted() && !stopping && !session.failed?.()) unavailable();
    }, unavailable);
  }
  const read = status ? observe : (method, input, current) => session[method](input, current);
  async function observe(method, input, current) {
    try {
      return await session[method](input, current);
    } catch (error) {
      if (session.failed?.() || error?.cause === "AUTHORITY") unavailable();
      else if (current()) {
        if (error?.message === "REVOKED") unavailable();
        else if (method === "search") status.state("failed");
      }
      throw error;
    }
  }
  return {
    ...session,
    original: async (hit, current) => {
      const target = await read("original", hit, current);
      if (!maintenance?.selection) return target;
      return { ...target, path: maintenance.selection + "/" + target.path };
    },
    waitForIdle: Boolean(maintenance || binary),
    revoke() {
      stopping = true;
      try {
        if (status) admitted();
      } finally {
        session.revoke();
      }
    },
    async search(query, current = () => true) {
      ensureAdmitted();
      const permitted = () => admitted() && current();
      const started = project ? performance.now() : 0;
      try {
        if (maintenance && !(await maintenance.flush(false, permitted)))
          throw Error("RECONCILIATION_REQUIRED");
        ensureAdmitted();
        if (getActive()?.closed || !current()) throw Error("REVOKED");
      } catch (error) {
        getActive()?.close();
        throw error;
      }
      let result;
      try {
        result = await read("search", query, permitted);
      } finally {
        ensureAdmitted();
      }
      if (project && permitted() && !session.failed?.())
        status.query(result, performance.now() - started);
      return result;
    },
  };
}

// A command issued just after an idle modal closes must not be lost between
// physical child exit and logical release. Preserve both receipt barriers.
async function releaseClosedPilot(session, modal, release) {
  await Promise.all([session.exited, modal.idle]);
  release(session);
}

async function retireManagedRegistration(pending, maintenance, isQuarantined) {
  // Drain startup, reader and modal before checking quarantine. An unproved
  // startup or binary lease retirement must retain the writer reservation.
  const outcomes = await Promise.allSettled(pending);
  if (isQuarantined() || outcomes.some((outcome) => outcome.status === "rejected"))
    throw Error("UNRETIRED");
  await maintenance?.close();
}

function checkSelection(maintenance, app, vaultRoot) {
  if (app.vault.adapter.getBasePath() !== vaultRoot) return false;
  try {
    maintenance?.check?.();
    return true;
  } catch {
    return false;
  }
}

function eventPath(selection, event, path) {
  if (!selection || typeof path !== "string") return path ?? undefined;
  if (path.startsWith(selection + "/")) return path.slice(selection.length + 1);
  // A rename may have moved a source out of scope.
  if (event === "rename" || path === selection || selection.startsWith(path + "/"))
    return undefined;
  return null;
}

function invalidateOpening(opening, maintenance, disposed) {
  opening.invalidated = true;
  if (!disposed) maintenance.hint("uncertain");
}

function canPrepare(opening, admitted, owned, active, refreshOnly) {
  return !opening && admitted() && (refreshOnly || !owned || (active?.closed && !active.busy));
}

function invalidateForRefresh(maintenance, active) {
  maintenance.hint("uncertain");
  active?.invalidate();
  active?.close();
}

function registerOwnedActions(
  plugin,
  { mixed, maintenance, prepare, open, notify, dispose, admitted },
) {
  const managed = Boolean(maintenance);
  const callbacks = {
    mixed,
    managed,
    callback: managed ? () => prepare() : open,
    refresh: maintenance?.selection ? () => prepare(true) : undefined,
  };
  registerPilotCallbacks(plugin, callbacks, notify, dispose);
  return {
    notify,
    dispose,
    checkAdmission: () => admitted(false),
    search: callbacks.callback,
    refresh: callbacks.refresh,
  };
}

async function openManaged(start, current, own, publish, retireStartup) {
  let session;
  try {
    session = await start(current);
  } catch (error) {
    if (!current() && error?.message === "REVOKED") return;
    throw error;
  }
  own(session);
  if (!current()) {
    await retireStartup(session);
    return;
  }
  try {
    publish(session);
  } catch (error) {
    await retireStartup(session);
    throw error;
  }
}

function registerOwnedPilot(Modal, plugin, vaultRoot, start, maintenance, binary, status) {
  const mixed = Boolean(binary);
  const { app } = plugin;
  const clearReceipt = binary?.notice?.clear ?? (() => {});
  let active,
    owned,
    opening,
    closing,
    disposed = false,
    registered = false,
    quarantined = false;

  function admitted(report = true) {
    if (registered && !disposed && !quarantined && checkSelection(maintenance, app, vaultRoot))
      return true;
    // Observed access loss fences navigation even without the optional status UI.
    active?.invalidate();
    clearReceipt();
    if (opening && !opening.invalidated) invalidateOpening(opening, maintenance, disposed);
    if (report) status?.state("unavailable");
    return false;
  }
  function quarantine() {
    quarantined = true;
    active?.close();
  }
  function ensureAdmitted() {
    if (admitted()) return;
    if (!disposed) maintenance?.hint("uncertain");
    active?.close();
    throw Error("REVOKED");
  }
  function release(session) {
    if (owned === session) {
      owned = undefined;
      active = undefined;
    }
  }
  function retire(session) {
    session.revoke();
    return session.exited.then(() => release(session));
  }
  async function retireStartup(session) {
    try {
      await retire(session);
    } catch (error) {
      quarantined = true;
      throw error;
    }
  }
  async function prepare(refreshOnly = false) {
    if (!canPrepare(opening, admitted, owned, active, refreshOnly)) return;
    const settled = Promise.withResolvers();
    const attempt = { invalidated: false, done: settled.promise };
    opening = attempt;
    const current = () => admitted() && !attempt.invalidated;
    try {
      clearReceipt();
      if (refreshOnly) invalidateForRefresh(maintenance, active);
      if (owned) await releaseClosedPilot(owned, active, release);
      const ready = current() && (await maintenance.flush(true, current));
      if (current() && ready && !refreshOnly)
        await openManaged(start, current, (session) => (owned = session), publish, retireStartup);
    } catch (error) {
      status?.state(error?.message === "REVOKED" ? "unavailable" : "failed");
      throw Error("PILOT_UNAVAILABLE");
    } finally {
      opening = undefined;
      settled.resolve();
    }
  }
  function open() {
    if (owned || !admitted()) return;
    let session;
    try {
      session = start();
      owned = session;
      publish(session);
    } catch {
      if (session) void retire(session).catch(() => {});
      throw Error("PILOT_UNAVAILABLE");
    }
  }
  function publish(session) {
    const getActive = () => active;
    const guards = { maintenance, binary, admitted, ensureAdmitted, getActive, status };
    const guarded = guardedPilotSession(session, vaultRoot, guards);
    active = observedModal.createOwnedSearchModal(
      Modal,
      app,
      guarded,
      navigateOriginal.bind(null, app, guarded),
      () => release(session),
      admitted,
      binary,
      quarantine,
    );
    active.open();
  }
  function notify(event, path) {
    if (!registered) return;
    const relative = eventPath(maintenance?.selection, event, path);
    if (relative === null) return;
    if (opening) return invalidateOpening(opening, maintenance, disposed);
    if (!admitted()) {
      if (!disposed) maintenance?.hint("uncertain");
      active?.close();
      return;
    }
    active?.invalidate();
    if (maintenance?.hint(event, relative)) active?.close();
    clearReceipt();
  }
  function dispose() {
    disposed = true;
    clearReceipt();
    if (closing) return closing;
    maintenance?.hint("uncertain");
    const pending = [opening?.done, owned?.exited, active?.idle];
    active?.close();
    if (maintenance || mixed) {
      closing = retireManagedRegistration(pending, maintenance, () => quarantined);
      if (binary?.notice) closing = binary.notice.retirement(closing);
    }
    return closing;
  }
  const actions = registerOwnedActions(plugin, {
    mixed,
    maintenance,
    prepare,
    open,
    notify,
    dispose,
    admitted,
  });
  registered = true;
  return actions;
}

module.exports = {
  registerObservedPilot,
  registerManagedMarkdownPilot,
  registerManagedNamedMixedPilot,
  registerManagedNativeMixedPilot,
  registerNamedMixedPilot,
  navigateOriginal,
};
