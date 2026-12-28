import { MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES } from "../fixture-child-protocol.mjs";
import { encodeFrame, frameReader } from "./fixture-stdio-frames.mjs";
import { validMaintenanceReply } from "./markdown-maintenance-protocol.mjs";

// Own exactly one already-spawned child. Settlement always follows stdio/process close,
// including failures; an unretired process never releases the owner's writer slot.
export function ownMaintenanceChild(
  child,
  request,
  { timeoutMs = 60_000, cancelled = false, ordinary = false, profile, enrolled } = {},
) {
  const done = Promise.withResolvers();
  let failure,
    reply,
    received = 0,
    closed = false;
  const deadline = performance.now() + timeoutMs;
  const enrollmentDeadline = Math.min(deadline, performance.now() + 5000);
  let polling, retirement;
  function stop(code) {
    if (failure) return;
    failure = code;
    clearTimeout(polling);
    if (enrolled && !closed) {
      // Reject without acknowledging close or releasing the launcher reservation.
      retirement = setTimeout(() => done.reject(Error("NATIVE_RETIREMENT_UNCONFIRMED")), 5000);
    }
    // A failed spawn can expose a handle with no positive PID before its
    // asynchronous error/close. Never signal that handle (PID 0 is a group).
    if (!closed && Number.isSafeInteger(child.pid) && child.pid > 0) child.kill("SIGKILL");
  }
  const timer = setTimeout(() => stop("TIMEOUT"), timeoutMs);
  const reader = frameReader(
    MAX_RESPONSE_BYTES,
    (message) => {
      if (reply || !validMaintenanceReply(message, request, ordinary, profile))
        return stop("BAD_RESPONSE");
      reply = message;
      if (message.error) stop(message.error);
    },
    () => stop("BAD_RESPONSE"),
  );
  child.stdout?.on("data", (chunk) => {
    received += chunk.length;
    if (performance.now() >= deadline) stop("TIMEOUT");
    else if (received > MAX_RESPONSE_BYTES + 4) stop("BAD_RESPONSE");
    else reader.push(chunk);
  });
  if (enrolled) child.once("exit", () => clearTimeout(polling));
  child.stdout?.on("error", () => stop("CHILD_EXIT"));
  child.stdin?.on("error", () => stop("CHILD_EXIT"));
  child.on("error", (error) => {
    stop("CHILD_EXIT");
    if (enrolled && error.message === "NATIVE_RETIREMENT_UNCONFIRMED") {
      clearTimeout(timer);
      clearTimeout(retirement);
      done.reject(error);
    }
  });
  child.once("close", (code, signal) => {
    closed = true;
    clearTimeout(timer);
    clearTimeout(polling);
    clearTimeout(retirement);
    reader.end();
    if (!reply || code !== 0 || signal) failure ??= "CHILD_EXIT";
    // Close can arrive before an overdue timer callback.
    if (performance.now() >= deadline) failure ??= "TIMEOUT";
    if (failure) done.reject(Error(failure));
    else done.resolve(reply);
  });
  function dispatch() {
    if (closed || failure) return;
    if (enrolled) {
      if (performance.now() >= enrollmentDeadline) return stop("TIMEOUT");
      try {
        if (!enrolled()) {
          polling = setTimeout(dispatch, 5);
          return;
        }
      } catch {
        return stop("CHILD_EXIT");
      }
      if (performance.now() >= enrollmentDeadline) return stop("TIMEOUT");
    }
    try {
      child.stdin.end(encodeFrame(request, MAX_REQUEST_BYTES));
    } catch {
      stop("BAD_REQUEST");
    }
  }
  if (cancelled) stop("CLOSED");
  else if (!child.stdin || !child.stdout) stop("CHILD_EXIT");
  else dispatch();
  return { done: done.promise, cancel: () => stop("CLOSED") };
}
