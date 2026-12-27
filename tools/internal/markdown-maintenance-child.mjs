import { MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES } from "../fixture-child-protocol.mjs";
import { encodeFrame, frameReader } from "./fixture-stdio-frames.mjs";
import { validMaintenanceReply } from "./markdown-maintenance-protocol.mjs";

// Own exactly one already-spawned child. Settlement always follows stdio/process close,
// including failures; an unretired process never releases the owner's writer slot.
export function ownMaintenanceChild(
  child,
  request,
  { timeoutMs = 60_000, cancelled = false, ordinary = false, profile } = {},
) {
  const done = Promise.withResolvers();
  let failure,
    reply,
    received = 0,
    closed = false;
  const deadline = performance.now() + timeoutMs;
  function stop(code) {
    if (failure) return;
    failure = code;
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
  child.stdout?.on("error", () => stop("CHILD_EXIT"));
  child.stdin?.on("error", () => stop("CHILD_EXIT"));
  child.on("error", () => stop("CHILD_EXIT"));
  child.once("close", (code, signal) => {
    closed = true;
    clearTimeout(timer);
    reader.end();
    if (!reply || code !== 0 || signal) failure ??= "CHILD_EXIT";
    // Close can arrive before an overdue timer callback.
    if (performance.now() >= deadline) failure ??= "TIMEOUT";
    if (failure) done.reject(Error(failure));
    else done.resolve(reply);
  });
  if (cancelled) stop("CLOSED");
  else if (!child.stdin || !child.stdout) stop("CHILD_EXIT");
  else {
    try {
      child.stdin.end(encodeFrame(request, MAX_REQUEST_BYTES));
    } catch {
      stop("BAD_REQUEST");
    }
  }
  return { done: done.promise, cancel: () => stop("CLOSED") };
}
