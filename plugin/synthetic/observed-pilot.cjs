const { isDeepStrictEqual } = require("node:util");
const { dirname, join } = require("node:path");
const {
  checkedFixtureRoot,
  validMarkdownPilotRoot,
} = require("../../tools/fixture-child-protocol.mjs");
const { createObservedSearchModal } = require("./observed-search-modal.cjs");

async function navigateOriginal(app, session, hit, current, recheck) {
  const check = async () => {
    if (!current()) throw Error("REVOKED");
    const target = await session.original(hit);
    if (!current()) throw Error("REVOKED");
    return target;
  };
  const original = await check();
  if (!current()) throw Error("REVOKED");
  const leaf = app.workspace.getLeaf(false);
  await leaf.setViewState({
    type: "markdown",
    state: { file: original.path, mode: "source" },
    active: true,
  });
  await recheck();
  const latest = await check();
  const editor = leaf.view.editor;
  if (
    !current() ||
    !isDeepStrictEqual(original, latest) ||
    leaf.view.file?.path !== original.path ||
    editor.getValue().replace(/\r\n|\r/gu, "\n") !== original.text ||
    editor.getRange(original.from, original.to) !== hit.excerpt
  )
    throw Error("MISMATCH");
  editor.setSelection(original.from, original.to);
}

// Integration adapter, NOT a host admission/activation entrypoint.
// The future qualified harness must supply the admitted owned session factory.
function registerObservedPilot(Modal, plugin, vaultRoot, start) {
  const { app } = plugin;
  if (
    join(checkedFixtureRoot(dirname(vaultRoot)), "sources") !== vaultRoot ||
    app.vault.adapter.getBasePath() !== vaultRoot
  )
    throw Error("REVOKED");
  return registerOwnedPilot(Modal, plugin, vaultRoot, start).dispose;
}

// This adapter is only for the already-owned disposable Markdown pilot.
// A qualified caller must still supply an admitted session factory.
function registerManagedMarkdownPilot(Modal, plugin, root, start, operations) {
  if (!validMarkdownPilotRoot(root)) throw Error("REVOKED");
  const vaultRoot = join(root, "sources");
  if (
    plugin.app.vault.adapter.getBasePath() !== vaultRoot ||
    operations?.sourceRoot !== vaultRoot ||
    operations.scope !== "public" ||
    !["verify", "selected", "reconcile", "close"].every(
      (key) => typeof operations[key] === "function",
    )
  )
    throw Error("REVOKED");
  const { bindMarkdownActualization } = require("../../tools/internal/markdown-actualization.mjs");
  const maintenance = bindMarkdownActualization(operations);
  const { dispose, notify } = registerOwnedPilot(Modal, plugin, vaultRoot, start, maintenance);
  return { dispose, uncertain: () => notify("uncertain") };
}

function registerOwnedPilot(Modal, plugin, vaultRoot, start, maintenance) {
  const { app } = plugin;
  let active,
    owned,
    opening,
    closing,
    disposed = false;
  const admitted = () => !disposed && app.vault.adapter.getBasePath() === vaultRoot;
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
    void session.exited.then(
      () => release(session),
      () => {},
    );
  }
  async function prepare() {
    if (owned || opening || !admitted()) return;
    const settled = Promise.withResolvers();
    const attempt = { invalidated: false, done: settled.promise };
    opening = attempt;
    try {
      const ready = await maintenance.flush(true);
      if (!admitted()) {
        if (!disposed) maintenance.hint("uncertain");
        return;
      }
      if (ready && !attempt.invalidated) open();
    } catch {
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
      if (
        session.sourceRoot !== vaultRoot ||
        session.scope !== "public" ||
        session.mixed === true ||
        (maintenance && session.searchMode !== "verified")
      )
        throw Error("REVOKED");
      const guarded = {
        ...session,
        waitForIdle: Boolean(maintenance),
        async search(query) {
          ensureAdmitted();
          try {
            if (maintenance && !(await maintenance.flush(false)))
              throw Error("RECONCILIATION_REQUIRED");
            ensureAdmitted();
            if (active?.closed) throw Error("REVOKED");
          } catch (error) {
            active?.close();
            throw error;
          }
          const result = await session.search(query);
          ensureAdmitted();
          return result;
        },
      };
      active = createObservedSearchModal(
        Modal,
        app,
        guarded,
        (hit, current, recheck) =>
          navigateOriginal(app, session, hit, () => admitted() && current(), recheck),
        () => release(session),
      );
      active.open();
    } catch {
      if (session) retire(session);
      throw Error("PILOT_UNAVAILABLE");
    }
  }
  plugin.addCommand({
    id: maintenance ? "managed-markdown-search-fixture" : "observed-search-fixture",
    name: maintenance ? "Search managed OKP Markdown pilot" : "Search observed OKP synthetic pilot",
    callback: maintenance ? prepare : open,
  });
  function notify(event, path) {
    if (opening) {
      opening.invalidated = true;
      if (!disposed) maintenance.hint("uncertain");
      return;
    }
    if (!admitted()) {
      if (!disposed) maintenance?.hint("uncertain");
      active?.close();
      return;
    }
    active?.invalidate();
    if (maintenance?.hint(event, path)) active?.close();
  }
  for (const event of ["modify", "create", "delete", "rename"])
    plugin.registerEvent(app.vault.on(event, (file) => notify(event, file?.path)));
  return {
    notify,
    dispose() {
      if (closing) return closing;
      disposed = true;
      const pending = [opening?.done, owned?.exited, active?.idle];
      active?.close();
      if (maintenance)
        closing = (async () => {
          try {
            // Keep the maintenance owner until both transport and editor
            // operation have retired; startup cannot admit after disposal.
            await Promise.all(pending);
          } finally {
            await maintenance.close();
          }
        })();
      return closing;
    },
  };
}

module.exports = { registerObservedPilot, registerManagedMarkdownPilot, navigateOriginal };
