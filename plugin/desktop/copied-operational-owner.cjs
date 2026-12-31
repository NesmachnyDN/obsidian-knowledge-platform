const { bindCopiedRead, copiedSnapshot, checkCopiedMapping } = require("./copied-read.cjs");
const { createCopiedOperationalReceipt } = require("./copied-operational-receipt.cjs");
const { createCopiedIndexCoordinator } = require("./copied-index-coordinator.cjs");
const { registerCopiedReadPilot } = require("../synthetic/observed-pilot.cjs");
const { unchanged } = require("../../tools/fixture-inventory.mjs");

const { phaseTime, phaseLimit } = require("../../tools/internal/copied-maintenance-reply.mjs");

const VISIBLE = "/pilot/Architecture-Knowledge-Pilot";
const EVENTS = new Set(["modify", "create", "delete", "rename"]);
let reserved = false;

function visiblePath(path) {
  return (
    typeof path === "string" &&
    !path.includes("\\") &&
    !path.includes("\0") &&
    path.split("/").every((part) => part && !part.startsWith("."))
  );
}

function requireAccess(condition) {
  if (!condition) throw Error("REVOKED");
}

function verifyReceipt(accepted, expected) {
  const current = copiedSnapshot();
  unchanged(accepted.proof.observed, current.proof.observed);
  requireAccess(
    current.proof.root === accepted.proof.root &&
      current.proof.token === expected &&
      current.grant.stamp === accepted.grant.stamp,
  );
}

async function bindReader({ expected, receipt, available, own, Modal, plugin, Notice, diagnose }) {
  requireAccess(available());
  diagnose("readerPin");
  requireAccess((await receipt.pinReceipt()) === expected);
  diagnose("readerSnapshot");
  const accepted = copiedSnapshot();
  requireAccess(accepted.proof.token === expected && available());
  diagnose("readerBind");
  const bound = await bindCopiedRead(VISIBLE);
  // Own even a partial bind before the next await or registration attempt.
  own({ dispose: () => bound.operations.close() });
  requireAccess(available());
  diagnose("readerRepin");
  requireAccess((await receipt.pinReceipt()) === expected);
  requireAccess(available());
  diagnose("readerVerification");
  verifyReceipt(accepted, expected);
  bound.operations.check();
  diagnose("readerRegistration");
  try {
    const registration = registerCopiedReadPilot(
      Modal,
      plugin,
      VISIBLE,
      bound.start,
      bound.operations,
      Notice,
      {
        callbacks: false,
      },
    );
    own({ ...registration, pinGeneration: bound.operations.pinGeneration });
    bound.operations.pinGeneration?.();
  } catch (error) {
    if (error.retirement) own({ dispose: () => error.retirement });
    throw error;
  }
  diagnose("readerAdmission");
  requireAccess(available());
}

function notifySubscribers(listeners, snapshot) {
  for (const listener of Array.from(listeners)) {
    if (!listeners.has(listener)) continue;
    try {
      listener(snapshot());
    } catch {
      // A subscriber has no authority over the lifecycle.
    }
  }
}

function admittedVault(plugin) {
  try {
    const { vault } = plugin.app;
    return vault.configDir === ".obsidian" && vault.adapter.getBasePath() === VISIBLE;
  } catch {
    return false;
  }
}

// The caller owns host admission and forwards vault events once. No host
// callback belongs to an individual reader generation.
function createReaderSlot(trial) {
  let reader, retiring;
  function retire() {
    if (retiring) return retiring;
    if (!reader) return Promise.resolve();
    const finish = trial?.span(11);
    const owned = reader;
    reader = undefined;
    const settled = Promise.withResolvers();
    retiring = settled.promise;
    void retiring.catch(() => {});
    try {
      Promise.resolve(owned.dispose()).then(
        () => {
          finish?.();
          retiring = undefined;
          settled.resolve();
        },
        () => settled.reject(Error("INDEX_RETIREMENT_UNVERIFIED")),
      );
    } catch {
      settled.reject(Error("INDEX_RETIREMENT_UNVERIFIED"));
    }
    return settled.promise;
  }

  return {
    retire,
    current: () => reader,
    busy: () => !!reader || !!retiring,
    own(value) {
      reader = value;
    },
  };
}

function canRetain(reader, revoke) {
  if (!reader?.pinGeneration) return false;
  try {
    requireAccess(reader.checkAdmission());
    reader.pinGeneration();
    return true;
  } catch {
    revoke();
    return false;
  }
}

function pinWrite(token, slot, discovering) {
  const initial = copiedSnapshot();
  requireAccess(initial.proof.token === token);
  const verify = discovering ? slot.current().pinGeneration() : undefined;
  if (discovering) requireAccess(typeof verify === "function");
  // The active worker occupies the group. Recheck the presentation and
  // original receipt without running the empty-group publication protocol.
  return async () => {
    const checkMapping = await checkCopiedMapping();
    verifyReceipt(initial, token);
    verify?.();
    checkMapping();
  };
}

// One local sink for startup or the first plan with an admitted reader.
// Nested reader retirement can overlap writer dispatch. Check each partition
// independently against the enclosing trial.
function createTrial(sink, afterStartup) {
  if (typeof sink !== "function") return;
  const values = Array(16).fill(0);
  let start,
    previous,
    timer,
    active = true,
    windows = 0;
  function cancel() {
    active = false;
    if (timer !== undefined) clearTimeout(timer);
    sink = undefined;
  }
  function time() {
    if (!active || afterStartup || start === undefined) return;
    const now = phaseTime();
    if (!(now >= previous && now - start < phaseLimit)) return cancel();
    previous = now;
    return now;
  }
  function add(index, us) {
    values[index] += us;
    if (!Number.isSafeInteger(values[index]) || values[index] > phaseLimit) cancel();
  }
  return {
    cancel,
    report(phase) {
      if (phase === "reconciled" && afterStartup) {
        afterStartup = false;
        return;
      }
      if (phase === "reconciled") return this.complete();
      if (["paused", "unavailable", "retryable"].includes(phase)) return cancel();
      if (phase !== "indexing" && phase !== "discovering") return;
      if (!active || afterStartup || start !== undefined) return;
      previous = start = phaseTime();
      if (start === undefined) return cancel();
      timer = setTimeout(cancel, phaseLimit / 1000);
      timer.unref?.();
    },
    span(index) {
      const from = time();
      if (from === undefined) return;
      return () => {
        const to = time();
        if (to === undefined) return;
        if (index !== 15) add(index, 1);
        add(index === 15 ? index : index + 1, to - from);
      };
    },
    window() {
      if (time() === undefined) return;
      windows++;
      return (sample) => {
        if (time() === undefined) return;
        add(0, 1);
        sample.forEach((us, i) => add(i + 1, us));
      };
    },
    complete() {
      const elapsed = time() - start;
      const deliver = sink;
      cancel();
      if (
        !deliver ||
        !values[0] ||
        values[0] !== windows ||
        values[9] + values[10] + values[15] > elapsed ||
        values[12] + values[14] > elapsed
      )
        return;
      try {
        deliver([...values, elapsed]);
      } catch {
        // A failed sink cannot interrupt status delivery.
      }
    },
  };
}

function trialHooks(trial, receipt) {
  if (!trial) return { publishReceipt: receipt.publishReceipt };
  return {
    measure: trial.window,
    async publishReceipt(previous, next) {
      const finish = trial.span(15);
      await receipt.publishReceipt(previous, next);
      finish?.();
    },
  };
}

async function createCopiedOperationalOwner(Modal, plugin, Notice, diagnostic, afterStartup) {
  requireAccess(!reserved);
  reserved = true;
  const listeners = new Set();
  let disposal, index, receipt;
  const trial = createTrial(diagnostic, afterStartup === true);
  const slot = createReaderSlot(trial);
  let disposed = false,
    failed = false;

  const admitted = () => !failed && admittedVault(plugin);

  async function restoreReader(expected, diagnose) {
    requireAccess(!slot.busy());
    const finish = trial?.span(13);
    await bindReader({
      expected,
      receipt,
      available: () => !disposed && admitted(),
      own: slot.own,
      diagnose,
      Modal,
      plugin,
      Notice,
    });
    requireAccess(!disposed && admitted() && slot.current().checkAdmission());
    finish?.();
  }

  function report(status) {
    trial?.report(failed ? "unavailable" : status.phase);
    // Only the discovery phase may retain a reader across a maintenance window.
    if (["indexing", "unavailable", "retryable"].includes(status.phase)) slot.retire();
    notifySubscribers(listeners, snapshot);
  }

  function snapshot() {
    if (disposed) return { phase: "unavailable", aggregate: null };
    if (!admitted()) {
      failed = true;
      trial?.cancel();
      slot.retire();
      const status = index.snapshot();
      if (status.phase === "unavailable" && status.reason)
        return status.reason === "admission" ? status : { ...status, admissionLost: true };
      return { phase: "unavailable", aggregate: null, reason: "admission" };
    }
    return index.snapshot();
  }

  function subscribe(listener) {
    if (typeof listener !== "function" || disposed) throw Error("REVOKED");
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function checkAdmission() {
    const reader = slot.current();
    if (disposed || failed || !index.canSearch() || !reader) {
      if (!disposed && !failed && !admitted()) {
        failed = true;
        report(snapshot());
      }
      return false;
    }
    if (reader.checkAdmission()) return true;
    failed = true;
    report(snapshot());
    return false;
  }

  async function searchIn(Surface) {
    if (!checkAdmission()) return;
    const owned = slot.current();
    try {
      await owned.searchIn(Surface);
    } finally {
      if (slot.current() === owned) checkAdmission();
    }
  }

  function start() {
    if (disposed || failed) return Promise.reject(Error("INDEX_UNAVAILABLE"));
    return index.start();
  }

  function notify(event, path, oldPath) {
    if (disposed || failed || !EVENTS.has(event)) return;
    if (!visiblePath(path) && !(event === "rename" && visiblePath(oldPath))) return;
    if (!admitted()) {
      failed = true;
      report(snapshot());
      return;
    }
    // A changed directory can invalidate the previous mapping. Retire that
    // generation before checking the new mapping through the strict receipt.
    const operation = index.changed();
    void operation.catch(() => {});
    return operation;
  }

  function dispose() {
    if (disposal) return disposal;
    disposed = true;
    trial?.cancel();
    const settled = Promise.withResolvers();
    disposal = settled.promise;
    void disposal.catch(() => {});
    const drain = index.dispose();
    listeners.clear();
    drain.then(
      () => {
        reserved = false;
        settled.resolve();
      },
      () => settled.reject(Error("INDEX_RETIREMENT_UNVERIFIED")),
    );
    return disposal;
  }

  try {
    receipt = createCopiedOperationalReceipt();
    // The receipt authenticates the committed catalogue. Changes observed by
    // a previous owner or made while closed may still be absent from it.
    requireAccess(admitted());
    await receipt.readReceipt();
    requireAccess(admitted());
    index = createCopiedIndexCoordinator({
      requireReconciliation: true,
      pinWrite: (token, discovering) => pinWrite(token, slot, discovering),
      canDiscover: () =>
        canRetain(slot.current(), () => {
          failed = true;
        }),
      admitted,
      readReceipt: receipt.readReceipt,
      ...trialHooks(trial, receipt),
      retireReader: slot.retire,
      restoreReader,
      report,
    });
    return Object.freeze({
      checkAdmission,
      searchIn,
      dispose,
      snapshot,
      subscribe,
      start,
      pause: index.pause,
      resume: () => {
        if (disposed || failed) return Promise.reject(Error("INDEX_UNAVAILABLE"));
        return index.resume();
      },
      notify,
    });
  } catch {
    disposed = true;
    try {
      await slot.retire();
      reserved = false;
    } catch {
      throw Error("INDEX_RETIREMENT_UNVERIFIED");
    }
    throw Error("PILOT_UNAVAILABLE");
  }
}

module.exports = { createCopiedOperationalOwner, visiblePath };
