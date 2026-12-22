const {
  isNamedMixedSearchMode,
  isPracticalSearchMode,
  isVerifiedSearchMode,
} = require("../../tools/internal/mixed-pilot-mode.mjs");
const { MD_SCALE_PROFILE } = require("../../core/extraction-profile.mjs");
const { isDeepStrictEqual } = require("node:util");
const { dirname, join } = require("node:path");
const {
  checkedFixtureRoot,
  validMarkdownPilotRoot,
} = require("../../tools/fixture-child-protocol.mjs");
const observedModal = require("./observed-search-modal.cjs");
const { selectMarkdownOriginal, nativeMixedHandoff } = require("./native-file-handoff.cjs");

const BINARY_OPEN_MS = 1000;

function matchesBinaryView(view, original, hit) {
  return (
    view?.path === original.path &&
    view.profile === original.profile &&
    view.revision === hit.revision &&
    typeof view.select === "function"
  );
}

// Observe invalid asynchronous returns without accepting or waiting for them.
function observeRejectedReturn(value) {
  void new Promise((resolve) => resolve(value)).catch(() => {});
}

// Trusted host lease: retirement synchronously acknowledges revocation and
// cleanup, including any late completion. No active opener survives an ack.
function checkedBinaryLease(lease, quarantine) {
  let retired = false,
    ready,
    release;
  function retire() {
    if (retired) return;
    retired = true;
    try {
      const ack = release.call(lease);
      if (ack === true) return;
      observeRejectedReturn(ack);
    } catch {
      // A thrown retirement cannot acknowledge cleanup.
    }
    quarantine();
  }
  try {
    try {
      ready = lease?.ready;
    } finally {
      // Capture retirement even when reading readiness fails; never re-read it.
      release = lease?.retire;
    }
    if (typeof ready?.then !== "function" || typeof release !== "function")
      throw Error("BAD_OPENER");
    return { ready, retire };
  } catch {
    observeRejectedReturn(ready);
    observeRejectedReturn(lease);
    retire();
    throw Error("BAD_OPENER");
  }
}

async function navigateBinary(original, hit, current, verify, openBinary, signal, quarantine) {
  signal.throwIfAborted();
  const deadline = performance.now() + BINARY_OPEN_MS;
  const { ready, retire } = checkedBinaryLease(
    openBinary({ path: original.path, profile: original.profile }),
    quarantine,
  );
  let selected = false;
  const cancelled = Promise.withResolvers();
  const stop = () => {
    retire();
    cancelled.reject(Error("REVOKED"));
  };
  const timer = setTimeout(stop, Math.max(0, deadline - performance.now()));
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  try {
    const view = await Promise.race([ready, cancelled.promise]);
    clearTimeout(timer);
    if (performance.now() >= deadline) throw Error("TIMEOUT");
    await verify();
    if (!current() || signal.aborted || !matchesBinaryView(view, original, hit))
      throw Error("MISMATCH");
    view.select(original.locator);
    selected = true;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
    if (!selected) retire();
  }
}

async function navigateOriginal(app, session, hit, current, recheck, binary) {
  const check = async () => {
    if (!current()) throw Error("REVOKED");
    const target = await session.original(hit, current);
    if (!current()) throw Error("REVOKED");
    return target;
  };
  const original = await check();
  if (!current()) throw Error("REVOKED");
  const verify = async () => {
    await recheck();
    const latest = await check();
    if (!current() || !isDeepStrictEqual(original, latest)) throw Error("MISMATCH");
  };
  if (original.profile && original.profile !== MD_SCALE_PROFILE) {
    if (!binary) throw Error("MISMATCH");
    if (binary.nativeHandoff)
      return nativeMixedHandoff(app, original, current, verify, binary.signal);
    await navigateBinary(
      original,
      hit,
      current,
      verify,
      binary.open,
      binary.signal,
      binary.quarantine,
    );
    return;
  }
  if (original.profile === MD_SCALE_PROFILE) await verify();
  const leaf = app.workspace.getLeaf(false);
  if (!current()) throw Error("REVOKED");
  await leaf.setViewState({
    type: "markdown",
    state: { file: original.path, mode: "source" },
    active: true,
  });
  await verify();
  return selectMarkdownOriginal(leaf, original, hit.excerpt, current, hit.preview);
}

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

function registerManagedPilot(Modal, plugin, root, start, operations, binary, status) {
  if (!validMarkdownPilotRoot(root)) throw Error("REVOKED");
  const vaultRoot = join(root, "sources");
  const mixed = Boolean(binary);
  if (
    plugin.app.vault.adapter.getBasePath() !== vaultRoot ||
    operations?.sourceRoot !== vaultRoot ||
    operations.scope !== "public" ||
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
  const { dispose, notify, checkAdmission } = registerOwnedPilot(
    Modal,
    plugin,
    vaultRoot,
    start,
    maintenance,
    binary,
    status,
  );
  // The projection checks admission without reporting back to itself.
  return { dispose, checkAdmission, uncertain: () => notify("uncertain") };
}

// Registration may fail after the host retains a callback. Revoke admission
// before exposing the failure; the owner must await the existing retirement.
function registerPilotCallbacks(plugin, { mixed, managed, callback }, notify, dispose) {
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
    for (const event of ["modify", "create", "delete", "rename"])
      plugin.registerEvent(plugin.app.vault.on(event, (file) => notify(event, file?.path)));
  } catch (cause) {
    const retirement = Promise.resolve(dispose());
    // The receipt still rejects for the owner, even if observed later.
    void retirement.catch(() => {});
    throw Object.assign(new Error("PILOT_UNAVAILABLE", { cause }), { retirement });
  }
}

function validateOwnedSession(session, vaultRoot, binary, maintenance) {
  const mixed = Boolean(binary);
  const namedMixed = isNamedMixedSearchMode(session.searchMode);
  if (
    isPracticalSearchMode(session.searchMode) !== (binary?.practical === true) ||
    session.sourceRoot !== vaultRoot ||
    session.scope !== "public" ||
    (mixed ? session.mixed !== true || !namedMixed : session.mixed === true || namedMixed) ||
    (maintenance && !mixed && session.searchMode !== "verified")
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
    original: (hit, current) => read("original", hit, current),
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
  function invalidateOpening() {
    opening.invalidated = true;
    if (!disposed) maintenance.hint("uncertain");
  }
  function admitted(report = true) {
    if (registered && !disposed && !quarantined && app.vault.adapter.getBasePath() === vaultRoot)
      return true;
    // Observed access loss fences navigation even without the optional status UI.
    active?.invalidate();
    clearReceipt();
    if (opening && !opening.invalidated) invalidateOpening();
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
  async function openManaged(current) {
    let session;
    try {
      session = await start(current);
    } catch (error) {
      if (!current() && error?.message === "REVOKED") return;
      throw error;
    }
    owned = session;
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
  async function prepare() {
    if (opening || !admitted() || (owned && (!active?.closed || active.busy))) return;
    const settled = Promise.withResolvers();
    const attempt = { invalidated: false, done: settled.promise };
    opening = attempt;
    const current = () => admitted() && !attempt.invalidated;
    try {
      clearReceipt();
      if (owned) await releaseClosedPilot(owned, active, release);
      const ready = current() && (await maintenance.flush(true, current));
      if (current() && ready) await openManaged(current);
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
    if (opening) return invalidateOpening();
    if (!admitted()) {
      if (!disposed) maintenance?.hint("uncertain");
      active?.close();
      return;
    }
    active?.invalidate();
    if (maintenance?.hint(event, path)) active?.close();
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
  const managed = Boolean(maintenance);
  const callbacks = { mixed, managed, callback: managed ? prepare : open };
  registerPilotCallbacks(plugin, callbacks, notify, dispose);
  registered = true;
  return { notify, dispose, checkAdmission: () => admitted(false) };
}

module.exports = {
  registerObservedPilot,
  registerManagedMarkdownPilot,
  registerManagedNamedMixedPilot,
  registerManagedNativeMixedPilot,
  registerNamedMixedPilot,
  navigateOriginal,
};
