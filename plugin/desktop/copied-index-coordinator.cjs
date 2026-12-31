// #204 bounded lifecycle core. A separately admitted operational desktop owner
// supplies exact grant/receipt validation, atomic receipt publication and the
// existing reader retirement/rebind. This module never selects a root, writes
// a receipt itself, or grants operational access.
const { COPIED_CORPUS_PROFILE } = require("../../core/source-coordinates.mjs");
const {
  validMaintenanceReply,
  validReadOnlyReply,
  validToken,
} = require("../../tools/internal/markdown-maintenance-protocol.mjs");
const { reconcileCopiedWindow } = require("../../tools/internal/copied-maintenance-launcher.mjs");
const { RetiredEnrollmentTimeout } = require("../../tools/internal/markdown-maintenance-child.mjs");

const WORKER_FAILURES = new Map([
  ["NATIVE_RETIREMENT_UNCONFIRMED", "workerRetirement"],
  ["BAD_RESPONSE", "reply"],
  ["TIMEOUT", "timeout"],
  ["COPIED_NATIVE_NOT_ADMITTED", "admission"],
  ["CHILD_EXIT", "exit"],
  ["NATIVE_WRITER_BUSY", "busy"],
]);

async function reconcile(token, runWindow, requireAdmission, reader, diagnose, retire) {
  requireAdmission();
  diagnose("worker");
  let reply, barrier;
  async function authorize() {
    barrier = "requested";
    await retire();
    barrier = "granted";
  }
  try {
    reply = await runWindow(token, undefined, retire && authorize);
  } catch (error) {
    if (error instanceof RetiredEnrollmentTimeout) {
      diagnose("enrollment");
      throw error;
    }
    // The launcher reports this denial only after confirmed child close.
    const denied = barrier === "requested" && reader.isRetired();
    if (!denied || error?.message !== "MAINTENANCE_FAILED") reader.markUncertain();
    diagnose(WORKER_FAILURES.get(error?.message) ?? "worker");
    throw Error("MAINTENANCE_FAILED");
  }
  diagnose("reply");
  if (
    !validMaintenanceReply(reply, { op: "reconcile", token }, true, COPIED_CORPUS_PROFILE) ||
    !reply.result ||
    (retire && barrier !== "granted" && !validReadOnlyReply(reply, token))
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
    async restore(token, diagnose) {
      // A partial rebind can acquire a reader even if startup fails.
      retired = false;
      await restoreReader(token, diagnose);
    },
    isRetired: () => retired,
    markUncertain: () => {
      if (!retired) void retire().catch(() => {});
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
      (!pending || phase === "discovering") &&
      !dirty &&
      phase !== "unavailable" &&
      phase !== "retryable" &&
      !reader.isRetired() &&
      admitted() === true
    );
  } catch {
    return false;
  }
}

function checkAdmission(admitted, diagnose) {
  diagnose("admission");
  if (admitted() !== true) throw Error("REVOKED");
}

function createWindowHandoff(publishReceipt, shouldContinue, setPhase, discovering, hooks) {
  const { trial, diagnose } = hooks;
  let publishing = false;

  async function publish(token, reply) {
    // The verified reply proves retirement. Fence cancellation before the durable CAS.
    publishing = true;
    try {
      if (!discovering() && (!shouldContinue() || reply.result.status === "reconciled"))
        setPhase("finalizing");
      diagnose("publication");
      trial?.begin("durablePublication");
      await publishReceipt(token, reply.token);
      trial?.end("durablePublication");
    } finally {
      publishing = false;
    }
  }

  function continuePlan() {
    if (!shouldContinue()) return false;
    // A revision change during publication can require the bounded follow-up.
    if (!discovering()) setPhase("indexing");
    return shouldContinue();
  }

  return { publish, continuePlan, isPublishing: () => publishing };
}

function createWindowRunner({
  readReceipt,
  runWindow,
  requireAdmission,
  reader,
  diagnose,
  disposed,
  offerRetry,
  pinWrite,
  trial,
}) {
  const run = trial
    ? (token, signal, retire) => runWindow(token, signal, retire, trial)
    : runWindow;
  let retryToken;
  let retryUsed = false;
  async function verifiedReceipt(expected) {
    requireAdmission();
    diagnose("receipt");
    const token = await readReceipt();
    if (!validToken(token) || (expected !== undefined && token !== expected))
      throw Error("REVOKED");
    requireAdmission();
    return token;
  }
  async function runWindowChecked(token, retire, discovering) {
    const verify = pinWrite?.(token, discovering);
    const authorize = retire && (() => retire(verify));
    try {
      return await reconcile(token, run, requireAdmission, reader, diagnose, authorize);
    } catch (error) {
      if (!(error instanceof RetiredEnrollmentTimeout) || retryUsed || disposed()) throw error;
      // The launcher proved no request was sent. Withdraw any retained reader first.
      await reader.retire();
      // Recheck the live owner's full receipt, including mapping and empty group.
      await verifiedReceipt(token);
      if (!disposed()) {
        retryToken = token;
        diagnose("enrollment");
        offerRetry();
      }
      throw error;
    }
  }
  return {
    async read() {
      const token = await verifiedReceipt(retryToken);
      retryToken = undefined;
      return token;
    },
    run: runWindowChecked,
    consumeRetry() {
      retryUsed = true;
    },
    complete() {
      retryUsed = false;
    },
  };
}

async function runWindows({
  state,
  reader,
  windows,
  handoff,
  setPhase,
  diagnose,
  requireAdmission,
}) {
  async function retire(verify) {
    if (state.disposed) throw Error("REVOKED");
    const retained = !verify || state.phase !== "discovering" || state.canDiscover();
    if (state.phase === "discovering") setPhase("indexing");
    diagnose("readerRetirement");
    await reader.retire();
    if (!retained) throw Error("REVOKED");
    await verify?.();
    if (state.disposed) throw Error("REVOKED");
    requireAdmission();
  }
  state.trial?.begin("drain");
  if (state.phase !== "discovering") await retire();
  state.trial?.step("drain", "receiptVerification");
  const token = await windows.read();
  state.trial?.end("receiptVerification");
  return reconcilePlan(
    token,
    () => state.revision,
    handoff.continuePlan,
    async (current) => {
      const discovering = state.phase === "discovering";
      if (!discovering && !reader.isRetired()) await retire();
      const barrier = state.operational || discovering ? retire : undefined;
      const reply = await windows.run(current, barrier, discovering);
      if (discovering && reply.result.status === "paused") {
        state.dirty = true;
        await retire();
      }
      return reply;
    },
    handoff.publish,
  );
}

async function retainOrRestore({ reader, state, requireAdmission, diagnose }, token) {
  if (!reader.isRetired()) {
    if (!state.canDiscover()) throw Error("REVOKED");
    return;
  }
  requireAdmission();
  diagnose("rebind");
  await reader.restore(token, diagnose);
  if (state.disposed) return reader.retire();
  requireAdmission();
}

async function runPlan({
  state,
  reader,
  windows,
  handoff,
  setPhase,
  snapshot,
  diagnose,
  requireAdmission,
}) {
  try {
    requireAdmission();
    const {
      token: currentToken,
      result,
      observed,
    } = await runWindows({ state, reader, windows, handoff, setPhase, diagnose, requireAdmission });
    if (state.disposed) return snapshot();
    if (state.phase !== "discovering") {
      setPhase("finalizing");
      await reader.retire();
    }
    // Only a completed plan can clear a pending change or startup fence.
    const coveredRevision = coveredRevisionFor(result, observed, state.dirty, state.revision);
    if (coveredRevision === state.revision) {
      await retainOrRestore({ reader, state, requireAdmission, diagnose }, currentToken);
    }
    if (state.disposed) return snapshot();
    state.dirty = coveredRevision !== state.revision;
    if (state.dirty) {
      diagnose("readerRetirement");
      await reader.retire();
      if (state.disposed) return snapshot();
    }
    const current = result?.status === "reconciled" && !state.dirty;
    if (current) windows.complete();
    state.phase = current ? "reconciled" : "paused";
    state.aggregate = current ? structuredClone(result) : null;
    return snapshot();
  } catch {
    return failPlan(state, reader);
  }
}

async function failPlan(state, reader) {
  if (state.phase !== "retryable") state.phase = "unavailable";
  state.aggregate = null;
  if (!reader.isRetired()) {
    try {
      await reader.retire();
    } catch (error) {
      state.retirementUnverified = true;
      throw error;
    }
  }
  throw Error("INDEX_UNAVAILABLE");
}

function statusSnapshot(state, reason) {
  // Never reveal tokens, paths, errors containing private data or a guessed percentage.
  return {
    phase: state.phase,
    aggregate: state.aggregate && structuredClone(state.aggregate),
    ...(["unavailable", "retryable"].includes(state.phase) && reason ? { reason } : {}),
    ...(state.retirementUnverified && reason && reason !== "readerRetirement"
      ? { retirementUnverified: true }
      : {}),
    ...(state.phase === "paused" && state.dirty ? { dirty: true } : {}),
  };
}

function initialPhase(pending, state, reader) {
  if (pending || !state.aggregate || state.dirty || reader.isRetired()) return "indexing";
  return state.canDiscover() ? "discovering" : "indexing";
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
  canDiscover = () => false,
  pinWrite,
  trial,
}) {
  const state = {
    phase: requireReconciliation ? "paused" : "idle",
    aggregate: null,
    disposed: false,
    operational: requireReconciliation,
    canDiscover,
    dirty: requireReconciliation,
    revision: 0,
    trial,
  };
  let pending, retirement, reason;
  let pauseRequested = false;
  const reader = createReaderLifecycle(retireReader, restoreReader);
  const diagnose = (stage) => {
    reason = stage;
  };
  const requireAdmission = () => checkAdmission(admitted, diagnose);
  const snapshot = () => statusSnapshot(state, reason);
  function emit() {
    try {
      report(snapshot());
    } catch {
      /* Optional status projection cannot change ownership. */
    }
  }
  function setPhase(next) {
    if (state.disposed || state.phase === next) return;
    state.phase = next;
    emit();
  }
  const handoff = createWindowHandoff(
    publishReceipt,
    () => !pauseRequested && !state.disposed,
    setPhase,
    () => state.phase === "discovering",
    { trial, diagnose },
  );
  const windows = createWindowRunner({
    readReceipt,
    runWindow,
    trial,
    pinWrite,
    requireAdmission,
    reader,
    diagnose,
    disposed: () => state.disposed,
    offerRetry() {
      state.dirty = true;
      state.phase = "retryable";
    },
  });
  const plan = { state, reader, windows, handoff, setPhase, snapshot, diagnose, requireAdmission };
  function start(resuming = false) {
    if (state.disposed || state.phase === "unavailable")
      return Promise.reject(Error("INDEX_UNAVAILABLE"));
    if (pending && (!resuming || state.phase !== "pausing")) return pending;
    if (state.phase === "paused" && !resuming) return Promise.resolve(snapshot());
    if (state.phase === "retryable") {
      if (!resuming) return Promise.reject(Error("INDEX_UNAVAILABLE"));
      windows.consumeRetry();
    }
    if (!pending) trial?.begin("plan");
    pauseRequested = false;
    state.phase = initialPhase(pending, state, reader);
    state.aggregate = null;
    pending ??= Promise.resolve()
      .then(() => runPlan(plan))
      .finally(() => {
        pending = undefined;
        trial?.end("plan");
        emit();
      });
    emit();
    return pending;
  }
  function changed() {
    state.revision++;
    const alreadyDirty = state.dirty;
    state.dirty = true;
    if (state.phase === "retryable") return Promise.resolve(snapshot());
    if (state.phase === "discovering") {
      setPhase("indexing");
      void reader.retire().catch(() => {});
    }
    if (state.phase !== "paused") return start();
    if (alreadyDirty) return pending ?? Promise.resolve(snapshot());
    // Fence disclosures synchronously and keep the writer stopped until Resume.
    const drain = reader.retire();
    emit();
    return drain.then(snapshot, (error) => {
      diagnose("readerRetirement");
      state.phase = "unavailable";
      emit();
      throw error;
    });
  }
  function pause() {
    if (pending && !state.disposed && ["indexing", "discovering"].includes(state.phase)) {
      if (state.phase === "discovering") {
        state.dirty = true;
        void reader.retire().catch(() => {});
      }
      pauseRequested = true;
      setPhase(handoff.isPublishing() ? "finalizing" : "pausing");
    }
    return pending ?? Promise.resolve(snapshot());
  }
  function dispose() {
    if (retirement) return retirement;
    state.disposed = true;
    reason = undefined;
    pauseRequested = true;
    state.phase = "unavailable";
    state.aggregate = null;
    retirement = Promise.resolve(pending).then(reader.retire, reader.retire);
    emit();
    return retirement;
  }
  return {
    start: () => start(),
    pause,
    resume: () => start(true),
    changed,
    dispose,
    snapshot,
    canSearch: () => canDisclose({ ...state, pending, reader, admitted }),
  };
}
module.exports = { createCopiedIndexCoordinator };
