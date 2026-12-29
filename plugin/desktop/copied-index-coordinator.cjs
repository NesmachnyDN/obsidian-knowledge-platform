// #204 bounded lifecycle core. A separately admitted operational desktop owner
// supplies exact grant/receipt validation, atomic receipt publication and the
// existing reader retirement/rebind. This module never selects a root, writes
// a receipt itself, or grants operational access.
const { COPIED_CORPUS_PROFILE } = require("../../core/source-coordinates.mjs");
const {
  validMaintenanceReply,
  validToken,
} = require("../../tools/internal/markdown-maintenance-protocol.mjs");
const { reconcileCopiedWindow } = require("../../tools/internal/copied-maintenance-launcher.mjs");

async function reconcile(token, runWindow, requireAdmission, markUncertain) {
  requireAdmission();
  let reply;
  try {
    reply = await runWindow(token);
  } catch {
    // A rejected launch supplies no positive worker retirement receipt.
    markUncertain();
    throw Error("MAINTENANCE_FAILED");
  }
  if (
    !validMaintenanceReply(reply, { op: "reconcile", token }, true, COPIED_CORPUS_PROFILE) ||
    !reply.result
  )
    throw Error("MAINTENANCE_FAILED");
  requireAdmission();
  return reply;
}

async function reconcilePlan(token, revision, shouldContinue, runWindow, publish) {
  let result, observed;
  let followUp = false;
  while (shouldContinue()) {
    observed = revision();
    const reply = await runWindow(token);
    await publish(token, reply);
    token = reply.token;
    result = reply.result;
    if (result.status !== "reconciled") continue;
    if (observed === revision() || followUp) break;
    // At most one extra reconciliation for changes crossing a completed plan.
    followUp = true;
  }
  return { token, result, observed };
}

function createReaderLifecycle(retireReader, restoreReader) {
  let retired = false,
    uncertain = false,
    drain;
  async function drainReader() {
    try {
      await retireReader();
      retired = true;
    } catch {
      uncertain = true;
      throw Error("INDEX_RETIREMENT_UNVERIFIED");
    }
  }
  function retire() {
    if (uncertain) return Promise.reject(Error("INDEX_RETIREMENT_UNVERIFIED"));
    if (retired) return Promise.resolve();
    drain ??= drainReader().finally(() => {
      drain = undefined;
    });
    return drain;
  }
  return {
    retire,
    async restore(token) {
      // A partial rebind can acquire a reader even if startup fails.
      retired = false;
      await restoreReader(token);
    },
    isRetired: () => retired,
    markUncertain: () => {
      uncertain = true;
    },
  };
}

function coveredRevisionFor(result, observed, dirty, revision) {
  return result?.status === "reconciled" ? observed : dirty ? undefined : revision;
}

function canDisclose({ disposed, pending, dirty, phase, reader, admitted }) {
  try {
    return (
      !disposed &&
      !pending &&
      !dirty &&
      phase !== "unavailable" &&
      !reader.isRetired() &&
      admitted() === true
    );
  } catch {
    return false;
  }
}

function checkAdmission(admitted) {
  if (admitted() !== true) throw Error("REVOKED");
}

function createWindowHandoff(publishReceipt, shouldContinue, setPhase) {
  let publishing = false;

  async function publish(token, reply) {
    // The verified reply proves retirement. Fence cancellation before the durable CAS.
    publishing = true;
    try {
      if (!shouldContinue() || reply.result.status === "reconciled") setPhase("finalizing");
      await publishReceipt(token, reply.token);
    } finally {
      publishing = false;
    }
  }

  function continuePlan() {
    if (!shouldContinue()) return false;
    // A revision change during publication can require the bounded follow-up.
    setPhase("indexing");
    return shouldContinue();
  }

  return { publish, continuePlan, isPublishing: () => publishing };
}

function createCopiedIndexCoordinator({
  admitted,
  readReceipt,
  publishReceipt,
  retireReader,
  restoreReader,
  runWindow = reconcileCopiedWindow,
  report = () => {},
  requireReconciliation = false,
}) {
  let phase = requireReconciliation ? "paused" : "idle",
    aggregate = null,
    pending,
    disposed = false,
    pauseRequested = false,
    dirty = requireReconciliation;
  let retirement,
    revision = 0;
  const reader = createReaderLifecycle(retireReader, restoreReader);
  const requireAdmission = () => checkAdmission(admitted);
  function snapshot() {
    // Never reveal tokens, paths, errors containing private data or a guessed percentage.
    return {
      phase,
      aggregate: aggregate && structuredClone(aggregate),
      ...(phase === "paused" && dirty ? { dirty: true } : {}),
    };
  }
  function emit() {
    try {
      report(snapshot());
    } catch {
      /* Optional status projection cannot change ownership. */
    }
  }
  function setPhase(next) {
    if (disposed || phase === next) return;
    phase = next;
    emit();
  }
  const handoff = createWindowHandoff(publishReceipt, () => !pauseRequested && !disposed, setPhase);
  async function restore(token) {
    requireAdmission();
    await reader.restore(token);
    if (disposed) return reader.retire();
    requireAdmission();
  }
  async function run() {
    try {
      requireAdmission();
      await reader.retire();
      requireAdmission();
      const token = await readReceipt();
      if (!validToken(token)) throw Error("REVOKED");
      const {
        token: currentToken,
        result,
        observed,
      } = await reconcilePlan(
        token,
        () => revision,
        handoff.continuePlan,
        (value) => reconcile(value, runWindow, requireAdmission, reader.markUncertain),
        handoff.publish,
      );
      if (disposed) return snapshot();
      setPhase("finalizing");
      // A checkpoint can precede discovery of a new source. Only a completed
      // plan can clear a pending change or the fence established at startup.
      const coveredRevision = coveredRevisionFor(result, observed, dirty, revision);
      if (coveredRevision === revision) await restore(currentToken);
      if (disposed) return snapshot();
      dirty = coveredRevision !== revision;
      if (dirty) await reader.retire();
      if (disposed) return snapshot();
      const current = result?.status === "reconciled" && !dirty;
      phase = current ? "reconciled" : "paused";
      aggregate = current ? structuredClone(result) : null;
      return snapshot();
    } catch {
      phase = "unavailable";
      aggregate = null;
      if (!reader.isRetired()) await reader.retire();
      throw Error("INDEX_UNAVAILABLE");
    }
  }
  function start(resuming = false) {
    if (disposed || phase === "unavailable") return Promise.reject(Error("INDEX_UNAVAILABLE"));
    if (pending && (!resuming || phase !== "pausing")) return pending;
    if (phase === "paused" && !resuming) return Promise.resolve(snapshot());
    pauseRequested = false;
    phase = "indexing";
    aggregate = null;
    pending ??= Promise.resolve()
      .then(run)
      .finally(() => {
        pending = undefined;
        emit();
      });
    emit();
    return pending;
  }
  function changed() {
    revision++;
    const alreadyDirty = dirty;
    dirty = true;
    if (phase !== "paused") return start();
    if (alreadyDirty) return pending ?? Promise.resolve(snapshot());
    // Fence disclosures synchronously and keep the writer stopped until Resume.
    const drain = reader.retire();
    emit();
    return drain.then(snapshot, (error) => {
      phase = "unavailable";
      emit();
      throw error;
    });
  }
  function pause() {
    if (pending && !disposed && phase === "indexing") {
      pauseRequested = true;
      setPhase(handoff.isPublishing() ? "finalizing" : "pausing");
    }
    return pending ?? Promise.resolve(snapshot());
  }
  function dispose() {
    if (retirement) return retirement;
    disposed = true;
    pauseRequested = true;
    phase = "unavailable";
    aggregate = null;
    retirement = Promise.resolve(pending).then(reader.retire, reader.retire);
    emit();
    return retirement;
  }
  function canSearch() {
    return canDisclose({ disposed, pending, dirty, phase, reader, admitted });
  }
  return {
    start: () => start(),
    pause,
    resume: () => start(true),
    changed,
    dispose,
    snapshot,
    canSearch,
  };
}
module.exports = { createCopiedIndexCoordinator };
