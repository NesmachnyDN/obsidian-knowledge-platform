const {
  RESTRICTED_PRACTICAL_MODE,
  isNamedMixedSearchMode,
  isPracticalSearchMode,
  isVerifiedSearchMode,
} = require("../../tools/internal/mixed-pilot-mode.mjs");
const { MD_SCALE_PROFILE } = require("../../core/extraction-profile.mjs");
const { COPIED_CORPUS_PROFILE } = require("../../core/source-coordinates.mjs");
const { isPropertyCode } = require("../../core/property-query.mjs");
const { dirname, join } = require("node:path");
const {
  checkedFixtureRoot,
  validMarkdownPilotRoot,
} = require("../../tools/fixture-child-protocol.mjs");
const observedModal = require("./observed-search-modal.cjs");
const registration = require("./observed-registration.cjs");
const { navigateOriginal } = require("./native-file-handoff.cjs");

// Integration adapter requiring an admitted owned session factory.
function copiedPropertyFailure(method, input, error) {
  return method === "search" && input?.predicate?.type === "auto" && isPropertyCode(error?.message);
}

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
  if (maintenance?.profile === COPIED_CORPUS_PROFILE)
    return registration.validateCopiedSession(session, binary, maintenance);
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
  const copied = maintenance?.profile === COPIED_CORPUS_PROFILE;
  if (copied) {
    session.onTerminal?.((failed) => {
      if (failed) context.readerFailed();
    });
    void session.exited.then(context.readerFailed, context.readerFailed);
  }
  const read = copied
    ? readCopied
    : status
      ? observe
      : (method, input, current) => session[method](input, current);
  async function readCopied(method, input, current) {
    try {
      return await session[method](input, current);
    } catch (error) {
      if (session.failed?.() || error?.cause === "AUTHORITY" || error?.message === "REVOKED") {
        context.readerFailed();
        throw Error("REVOKED");
      }
      if (copiedPropertyFailure(method, input, error)) {
        if (admitted() && !stopping && current()) throw Error(error.message);
        throw Error("REVOKED");
      }
      throw Error(error?.message === "RESULT_LIMIT" ? "RESULT_LIMIT" : "REVOKED");
    }
  }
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
    ...(copied && context.trial ? { trial: context.trial } : {}),
    ...(copied ? { pinFile: registration.guardCopiedPin(maintenance, context.readerFailed) } : {}),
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
        if (!copied && maintenance && !(await maintenance.flush(false, permitted)))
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

function checkSelection(maintenance, app, vaultRoot) {
  try {
    if (app.vault.adapter.getBasePath() !== vaultRoot) return false;
    if (maintenance?.profile === COPIED_CORPUS_PROFILE && app.vault.configDir !== ".obsidian")
      return false;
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
  if (!disposed) maintenance.hint?.("uncertain");
}

function canPrepare(opening, admitted, owned, active, refreshOnly) {
  return !opening && admitted() && (refreshOnly || !owned || (active?.closed && !active.busy));
}

function invalidateForRefresh(maintenance, active) {
  maintenance.hint("uncertain");
  active?.invalidate();
  active?.close();
}

async function openManaged(start, current, own, publish, retireStartup) {
  let session;
  try {
    session = await start(current);
  } catch (error) {
    if (!current() && error?.message === "REVOKED" && !error.retirement) return;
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

function requireAdmission(admitted, maintenance, isDisposed, getActive) {
  return () => {
    if (admitted()) return;
    if (!isDisposed()) maintenance?.hint?.("uncertain");
    getActive()?.close();
    throw Error("REVOKED");
  };
}

function createOwnedSurface(Modal, app, session, vaultRoot, guards, release, quarantine) {
  const guarded = guardedPilotSession(session, vaultRoot, guards);
  return observedModal.createOwnedSearchModal(
    Modal,
    app,
    guarded,
    navigateOriginal.bind(null, app, guarded),
    () => release(session),
    guards.admitted,
    guards.binary,
    quarantine,
  );
}

function registerOwnedPilot(Modal, plugin, vaultRoot, start, maintenance, binary, status, options) {
  const { app } = plugin;
  const copied = maintenance?.profile === COPIED_CORPUS_PROFILE;
  const externalOwner = copied && options?.callbacks === false;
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
    if (copied && registered && !disposed) {
      registration.invalidateCopied(maintenance, clearReceipt, opening, active);
      return false;
    }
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
  const ensureAdmitted = requireAdmission(
    admitted,
    maintenance,
    () => disposed,
    () => active,
  );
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
  function markQuarantined() {
    quarantined = true;
  }
  const retireStartup = (session) => registration.retireStartup(session, retire, markQuarantined);
  const trial = copied ? options?.trial : undefined;
  async function prepare(refreshOnly = false, Surface = Modal) {
    if (!canPrepare(opening, admitted, owned, active, refreshOnly)) return;
    const settled = Promise.withResolvers();
    const attempt = { invalidated: false, done: settled.promise };
    opening = attempt;
    const current = () => admitted() && !attempt.invalidated;
    try {
      clearReceipt();
      if (refreshOnly) invalidateForRefresh(maintenance, active);
      if (owned) await releaseClosedPilot(owned, active, release);
      const ready = current() && (copied || (await maintenance.flush(true, current)));
      const show = (session) => publish(session, Surface);
      if (current() && ready && !refreshOnly) {
        trial?.begin("deferredStart");
        await openManaged(start, current, (session) => (owned = session), show, retireStartup);
        trial?.end("deferredStart");
      }
    } catch (error) {
      await registration.failPreparation(error, copied, status, markQuarantined, () => {
        if (!disposed) registration.invalidateCopied(maintenance, clearReceipt, opening, active);
      });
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
  function publish(session, Surface = Modal) {
    const getActive = () => active;
    const readerFailed = () => {
      if (disposed || owned !== session || active?.closed) return;
      registration.invalidateCopied(maintenance, clearReceipt, opening, active);
    };
    const guards = {
      trial,
      maintenance,
      binary,
      admitted,
      ensureAdmitted,
      getActive,
      status,
      readerFailed,
    };
    active = createOwnedSurface(Surface, app, session, vaultRoot, guards, release, quarantine);
    active.open();
    trial?.begin("formToSubmit");
    if (copied && session.failed?.()) readerFailed();
  }
  function notify(event, path) {
    if (!registered) return;
    if (copied) return registration.invalidateCopied(maintenance, clearReceipt, opening, active);
    const relative = eventPath(maintenance?.selection, event, path);
    if (relative === null) return;
    if (opening) return invalidateOpening(opening, maintenance, disposed);
    if (!admitted()) {
      if (!disposed) maintenance?.hint?.("uncertain");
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
    maintenance?.hint?.("uncertain");
    const pending = [opening?.done, owned?.exited, active?.idle];
    if (!registration.closeReader(externalOwner, opening, active, owned)) quarantined = true;
    closing = registration.finishRetirement(pending, maintenance, binary, () => quarantined);
    return closing;
  }
  const actions = registration.registerOwnedActions(plugin, {
    mixed: Boolean(binary),
    maintenance,
    prepare,
    open,
    notify,
    dispose,
    admitted,
    options,
  });
  registered = true;
  return actions;
}

function registerCopiedReadPilot(...args) {
  return registration.registerCopiedReadPilot(registerOwnedPilot, ...args);
}

module.exports = {
  registerObservedPilot,
  registerManagedMarkdownPilot,
  registerManagedNamedMixedPilot,
  registerManagedNativeMixedPilot,
  registerCopiedReadPilot,
  registerNamedMixedPilot,
  navigateOriginal,
};
