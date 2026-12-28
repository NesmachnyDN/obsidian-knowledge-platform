const { COPIED_CORPUS_PROFILE } = require("../../core/source-coordinates.mjs");
const observedModal = require("./observed-search-modal.cjs");

function validateCopiedSession(session, binary, maintenance) {
  if (
    session.profile !== COPIED_CORPUS_PROFILE ||
    session.searchMode !== COPIED_CORPUS_PROFILE ||
    session.scope !== "restricted" ||
    session.sourceRoot !== maintenance.sourceRoot ||
    session.mixed !== undefined ||
    !binary?.nativeHandoff
  )
    throw Error("REVOKED");
}

function guardCopiedPin(operations, readerFailed) {
  function checked(pin) {
    try {
      return pin();
    } catch {
      readerFailed();
      throw Error("REVOKED");
    }
  }
  return (path, expectedStamp) => {
    const verify = checked(() => operations.pinFile(path, expectedStamp));
    return () => checked(verify);
  };
}

function registerCopiedReadPilot(
  registerOwnedPilot,
  Modal,
  plugin,
  root,
  start,
  operations,
  Notice,
  options,
) {
  if (
    root !== "/pilot/Architecture-Knowledge-Pilot" ||
    operations.vault !== root ||
    plugin.app.vault.adapter.getBasePath() !== root ||
    plugin.app.vault.configDir !== ".obsidian" ||
    operations.scope !== "restricted" ||
    operations.profile !== COPIED_CORPUS_PROFILE ||
    operations.sourceRoot !== "/pilot/Copy/Notes" ||
    typeof start !== "function" ||
    !["check", "pinFile", "close"].every((key) => typeof operations[key] === "function")
  )
    throw Error("REVOKED");
  operations.check();
  const binary = {
    nativeHandoff: true,
    notice: observedModal.createDocxNotice(Notice),
    locale: plugin.okpLocale,
  };
  return registerOwnedPilot(Modal, plugin, root, start, operations, binary, undefined, options);
}

// Registration may fail after the host retains a callback. Revoke admission
// before exposing the failure; the owner must await the existing retirement.
function registerPilotCallbacks(
  plugin,
  { mixed, managed, copied, callback, refresh },
  notify,
  dispose,
) {
  try {
    plugin.addCommand({
      id: copied
        ? "copied-read-only-search"
        : mixed
          ? "named-mixed-search-fixture"
          : managed
            ? "managed-markdown-search-fixture"
            : "observed-search-fixture",
      name: copied
        ? require("../../tools/internal/search-locale.cjs").translate(
            plugin.okpLocale,
            "Search OKP copied corpus (read-only)",
          )
        : mixed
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

function registerOwnedActions(
  plugin,
  { mixed, maintenance, prepare, open, notify, dispose, admitted, options },
) {
  const managed = Boolean(maintenance);
  const callbacks = {
    mixed,
    managed,
    copied: maintenance?.profile === COPIED_CORPUS_PROFILE,
    callback: managed ? () => prepare() : open,
    refresh: maintenance?.selection ? () => prepare(true) : undefined,
  };
  if (!callbacks.copied || options?.callbacks !== false)
    registerPilotCallbacks(plugin, callbacks, notify, dispose);
  return {
    notify,
    dispose,
    checkAdmission: () => admitted(false),
    search: callbacks.callback,
    searchIn: callbacks.copied ? (Surface) => prepare(false, Surface) : undefined,
    refresh: callbacks.refresh,
  };
}

// Retire retained disclosures before the caller returns a physical retirement receipt.
function fenceCopiedReader(opening, active, owned) {
  if (opening) opening.invalidated = true;
  try {
    active?.invalidate();
    active?.close();
    if (owned && !active) owned.revoke();
    return true;
  } catch {
    return false;
  }
}

async function confirmStartupRetirement(error) {
  try {
    if (error.retirement) await error.retirement;
    return true;
  } catch {
    return false;
  }
}

function invalidateCopied(maintenance, clearReceipt, opening, active) {
  maintenance.close();
  clearReceipt();
  if (opening) opening.invalidated = true;
  active?.close();
}

async function retireManagedRegistration(pending, maintenance, isQuarantined) {
  // Drain startup, reader and modal before checking quarantine. An unproved
  // startup or binary lease retirement must retain the writer reservation.
  const outcomes = await Promise.allSettled(pending);
  if (isQuarantined() || outcomes.some((outcome) => outcome.status === "rejected"))
    throw Error("UNRETIRED");
  await maintenance?.close();
}

function closeReader(externalOwner, opening, active, owned) {
  if (externalOwner) return fenceCopiedReader(opening, active, owned);
  active?.close();
  return true;
}

function finishRetirement(pending, maintenance, binary, isQuarantined) {
  if (!maintenance && !binary) return undefined;
  const closing = retireManagedRegistration(pending, maintenance, isQuarantined);
  return binary?.notice ? binary.notice.retirement(closing) : closing;
}

async function failPreparation(error, copied, status, quarantine, invalidate) {
  if (copied) {
    if (!(await confirmStartupRetirement(error))) quarantine();
    invalidate();
  }
  status?.state(error?.message === "REVOKED" ? "unavailable" : "failed");
  throw Error("PILOT_UNAVAILABLE");
}

async function retireStartup(session, retire, quarantine) {
  try {
    await retire(session);
  } catch (error) {
    quarantine();
    throw error;
  }
}

module.exports = {
  retireStartup,
  closeReader,
  finishRetirement,
  failPreparation,
  fenceCopiedReader,
  confirmStartupRetirement,
  invalidateCopied,
  guardCopiedPin,
  registerCopiedReadPilot,
  registerOwnedActions,
  validateCopiedSession,
};
