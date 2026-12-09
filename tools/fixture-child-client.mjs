import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  MAX_RESPONSE_BYTES,
  RUNTIME,
  VERSION,
  checkedFixtureRoot,
  exact,
  record,
  sizeWithin,
  validReply,
  validRequest,
} from "./fixture-child-protocol.mjs";

const WORKER = fileURLToPath(new URL("./fixture-child-worker.mjs", import.meta.url));

function failure(code) {
  return new Error(code);
}

// Separate binding enables deterministic tests using only synthetic owned transports.
export function bindOwnedFixtureChild(
  child,
  scope,
  { readyMs = 2500, requestMs = 1000, graceMs = 250 } = {},
) {
  let phase = "starting";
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

  function retire(code) {
    if (phase === "closed") return;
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

  function acceptReadiness(message) {
    if (performance.now() >= readyDeadline) return retire("TIMEOUT");
    if (
      exact(message, ["v", "id", "ok", "error"]) &&
      message.v === VERSION &&
      message.id === 0 &&
      message.ok === false &&
      ["INCOMPATIBLE", "BAD_REQUEST"].includes(message.error)
    )
      return retire(message.error);
    if (
      !exact(message, ["v", "id", "ok", "ready", "node", "sqlite"]) ||
      message.id !== 0 ||
      message.ok !== true ||
      message.ready !== true
    )
      return retire("BAD_RESPONSE");
    if (message.v !== VERSION || message.node !== RUNTIME.node || message.sqlite !== RUNTIME.sqlite)
      return retire("INCOMPATIBLE");
    clearTimeout(readyTimer);
    phase = "ready";
    output.resolve();
  }

  function receive(message) {
    if (phase === "closed") return;
    if (!record(message) || !sizeWithin(message, MAX_RESPONSE_BYTES)) return retire("BAD_RESPONSE");
    if (phase === "starting") return acceptReadiness(message);
    const request = inflight;
    if (request && performance.now() >= request.deadline) return retire("TIMEOUT");
    if (!request || !validReply(message, request.op, request.id, scope, request.limit))
      return retire("BAD_RESPONSE");
    inflight = undefined;
    clearTimeout(request.timer);
    if (!message.ok) request.reject(failure(message.error));
    else if (request.op === "close") {
      phase = "closed";
      // The worker disconnects after the ack. Retire only that owned child if it fails to exit.
      forcedTimer = setTimeout(stopChild, graceMs);
      request.resolve(exit.promise);
    } else request.resolve(message.hits);
  }

  function request(op, input) {
    if (phase === "closed") return Promise.reject(failure("CLOSED"));
    if (phase !== "ready") return Promise.reject(failure("NOT_READY"));
    if (inflight) return Promise.reject(failure("BUSY"));
    const next = id + 1;
    const message = { v: VERSION, id: next, op, ...(op === "search" ? { input } : {}) };
    if (!validRequest(message)) return Promise.reject(failure("BAD_REQUEST"));
    id = next;
    const promise = Promise.withResolvers();
    inflight = {
      ...promise,
      id,
      op,
      limit: input?.limit,
      deadline: performance.now() + requestMs,
      timer: setTimeout(() => retire("TIMEOUT"), requestMs),
    };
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
    search: (input) => request("search", input),
    close: () => request("close"),
    cancel() {
      if (!inflight || inflight.op !== "search") return false;
      retire("CANCELLED");
      return true;
    },
  };
}

export function startFixtureChild(fixtureRoot, scope) {
  if (!["public", "restricted"].includes(scope)) throw failure("BAD_REQUEST");
  const root = checkedFixtureRoot(fixtureRoot);
  if (process.versions.node !== RUNTIME.node || process.versions.sqlite !== RUNTIME.sqlite)
    throw failure("INCOMPATIBLE");
  try {
    const child = fork(WORKER, [root, scope], {
      execPath: process.execPath,
      execArgv: [],
      env: { LANG: "C.UTF-8" },
      cwd: root,
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    return bindOwnedFixtureChild(child, scope);
  } catch {
    throw failure("CHILD_EXIT");
  }
}
