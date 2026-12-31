import {
  MAX_RESPONSE_BYTES,
  RUNTIME,
  VERSION,
  exact,
  record,
  sizeWithin,
  validReply,
  validRequest,
} from "../fixture-child-protocol.mjs";

import { isPropertyCode } from "../../core/property-query.mjs";

function matchesWindow(window, selection) {
  if (!selection?.count) return window === undefined;
  return window?.kind === selection.kind && window.offset === selection.offset;
}

function selectedReply(message, selection) {
  if (!message.ok) return true;
  const counts = message.result?.matchCounts;
  const window = message.result?.window;
  if (!matchesWindow(window, selection)) return false;
  if (!selection) return counts === undefined;
  const hits = message.result?.hits;
  if (!Array.isArray(hits)) return false;
  return selection.kind === "sources"
    ? Array.isArray(counts) && new Set(hits.map((hit) => hit.sourceId)).size === hits.length
    : counts === undefined &&
        (selection.kind === "fragments" ||
          hits.every((hit) => hit.sourceId === selection.sourceId));
}

function validateSearchReply(message, request, validateReply, scope) {
  return (
    validateReply(message, request.op, request.id, scope, request.limit) &&
    (!isPropertyCode(message.error) || request.automaticProperty) &&
    selectedReply(message, request.selection)
  );
}

function originalPayload(message) {
  return message.raw ?? message.target;
}

function failure(code) {
  return new Error(code);
}

function readinessError(message, expectedRuntime) {
  if (
    exact(message, ["v", "id", "ok", "error"]) &&
    message.v === VERSION &&
    message.id === 0 &&
    message.ok === false &&
    ["INCOMPATIBLE", "BAD_REQUEST"].includes(message.error)
  )
    return message.error;
  if (
    !exact(message, ["v", "id", "ok", "ready", "node", "sqlite"]) ||
    message.id !== 0 ||
    message.ok !== true ||
    message.ready !== true
  )
    return "BAD_RESPONSE";
  if (
    message.v !== VERSION ||
    message.node !== expectedRuntime.node ||
    message.sqlite !== expectedRuntime.sqlite
  )
    return "INCOMPATIBLE";
}

// The first terminal outcome wins, even if cancellation rejects a pending
// original or a bad proof is followed by a successful close handshake.
function retirementOutcome() {
  let failed;
  const terminal = Promise.withResolvers();
  function record(unexpected) {
    if (failed !== undefined) return;
    failed = unexpected;
    terminal.resolve(unexpected);
  }
  return {
    failed: () => failed === true,
    onTerminal(notify) {
      // Delivery is one-shot even for late subscribers. An optional observer
      // cannot interfere with the transport's retirement or reject its exit.
      void terminal.promise.then(notify).catch(() => {});
    },
    record,
  };
}

function pendingRequest(promise, id, op, input, requestMs, onTimeout) {
  return {
    ...promise,
    id,
    op,
    limit: input?.limit,
    selection: input?.selection && { ...input.selection },
    automaticProperty: input?.predicate?.type === "auto",
    deadline: performance.now() + requestMs,
    timer: setTimeout(onTimeout, requestMs),
  };
}

// Separate binding enables deterministic tests using only synthetic owned transports.
export function bindOwnedFixtureChild(
  child,
  scope,
  {
    trial,
    readyMs = 2500,
    requestMs = 1000,
    graceMs = 250,
    expectedRuntime = RUNTIME,
    validateReply = validReply,
    resultOf = (message) => message.hits,
    markdownOriginal,
    allowSelection = false,
  } = {},
) {
  let phase = "starting";
  const outcome = retirementOutcome();
  let id = 0;
  let inflight;
  let forcedTimer;
  let exited = false;
  const output = Promise.withResolvers();
  const exit = Promise.withResolvers();
  output.promise.catch(() => {});
  const readyDeadline = performance.now() + readyMs;
  const readyTimer = setTimeout(() => retire("TIMEOUT"), readyMs);

  function stopChild() {
    if (exited) return;
    child.kill("SIGTERM");
    forcedTimer = setTimeout(() => {
      if (!exited) child.kill("SIGKILL");
    }, graceMs);
  }

  function retire(code, unexpected = true) {
    if (phase === "closed") return;
    if (trial?.active()) trial.fail();
    outcome.record(unexpected);
    phase = "closed";
    clearTimeout(readyTimer);
    output.reject(failure(code));
    if (inflight) {
      clearTimeout(inflight.timer);
      inflight.reject(failure(code));
      inflight = undefined;
    }
    stopChild();
  }

  function receive(message) {
    if (phase === "closed") return;
    if (
      !record(message) ||
      !sizeWithin(
        message,
        inflight?.op === "original" ? markdownOriginal.limit : MAX_RESPONSE_BYTES,
      )
    )
      return retire("BAD_RESPONSE");
    if (phase === "starting") return acceptReadiness(message);
    const request = inflight;
    if (request && performance.now() >= request.deadline) return retire("TIMEOUT");
    if (
      !request ||
      !(request.op === "original"
        ? markdownOriginal.validReply(message, request.id)
        : validateSearchReply(message, request, validateReply, scope))
    )
      return retire("BAD_RESPONSE");
    inflight = undefined;
    clearTimeout(request.timer);
    if (!message.ok) request.reject(failure(message.error));
    else if (request.op === "close") {
      outcome.record(false);
      phase = "closed";
      // The worker disconnects after the ack. Retire only that owned child if it fails to exit.
      forcedTimer = setTimeout(stopChild, graceMs);
      request.resolve(exit.promise);
    } else
      request.resolve(request.op === "original" ? originalPayload(message) : resultOf(message));
  }

  function acceptReadiness(message) {
    if (performance.now() >= readyDeadline) return retire("TIMEOUT");
    const error = readinessError(message, expectedRuntime);
    if (error) return retire(error);
    clearTimeout(readyTimer);
    trial?.end("readerSpawnToReady");
    phase = "ready";
    output.resolve();
  }

  function request(op, input) {
    if (phase === "closed") return Promise.reject(failure("CLOSED"));
    if (phase !== "ready") return Promise.reject(failure("NOT_READY"));
    if (inflight) return Promise.reject(failure("BUSY"));
    const next = id + 1;
    const message = { v: VERSION, id: next, op, ...(op !== "close" ? { input } : {}) };
    if (
      !(op === "original"
        ? markdownOriginal?.validRequest(message)
        : validRequest(message, allowSelection))
    )
      return Promise.reject(failure("BAD_REQUEST"));
    id = next;
    const promise = Promise.withResolvers();
    inflight = pendingRequest(promise, id, op, input, requestMs, () => retire("TIMEOUT"));
    try {
      child.send(message, (error) => {
        if (error) retire("CHILD_EXIT");
      });
    } catch {
      retire("CHILD_EXIT");
    }
    return promise.promise;
  }

  child.on("message", receive);
  child.on("error", () => retire("CHILD_EXIT"));
  child.once("close", () => {
    exited = true;
    clearTimeout(forcedTimer);
    retire("CHILD_EXIT");
    exit.resolve();
  });
  return {
    ready: output.promise,
    exited: exit.promise,
    failed: outcome.failed,
    onTerminal: outcome.onTerminal,
    search: (input) => request("search", input),
    ...(markdownOriginal
      ? {
          original: (input) => request("original", input),
          rejectOriginal: () => outcome.record(true),
        }
      : {}),
    close: () => request("close"),
    revoke() {
      if (phase === "closed" || inflight?.op === "close") return;
      if (phase === "starting" || inflight) retire("CANCELLED", false);
      else void request("close").catch(() => retire("CHILD_EXIT"));
    },
    cancel() {
      if (!inflight || inflight.op === "close") return false;
      retire("CANCELLED", false);
      return true;
    },
  };
}
