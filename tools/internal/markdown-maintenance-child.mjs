import { COPIED_CORPUS_PROFILE } from "../../core/source-coordinates.mjs";
import { phaseTime, validPhases } from "./copied-maintenance-reply.mjs";
import { MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES } from "../fixture-child-protocol.mjs";
import { encodeFrame, frameReader } from "./fixture-stdio-frames.mjs";
import {
  validMaintenanceReply,
  validWriteBarrier,
  validReadOnlyReply,
} from "./markdown-maintenance-protocol.mjs";

// Only issued after the exact child and its subgroup have retired, before
// any request could reach the writer. A generic timeout carries no such proof.
export class RetiredEnrollmentTimeout extends Error {}

function observeReply(ordinary, profile, enrolled, measure, timeoutMs) {
  if (
    ordinary !== true ||
    profile !== COPIED_CORPUS_PROFILE ||
    typeof enrolled !== "function" ||
    typeof measure !== "function"
  )
    return;
  let sent, validated, phases;
  return {
    dispatch() {
      sent = phaseTime();
    },
    separate(message) {
      if (message?.result && Object.hasOwn(message, "writerUsV1")) {
        if (message.result.status !== "paused") phases = message.writerUsV1;
        delete message.writerUsV1;
      }
    },
    accepted() {
      validated = phaseTime();
    },
    retired() {
      if (!validPhases(phases, validated - sent)) return;
      const closedAt = phaseTime();
      if (!(closedAt >= validated && closedAt - sent <= timeoutMs * 1000)) return;
      try {
        measure([...phases, validated - sent, closedAt - validated]);
      } catch {
        // Diagnostics cannot prevent settlement.
      }
    },
  };
}

// Own exactly one already-spawned child. Settlement always follows stdio/process close,
// including failures; an unretired process never releases the owner's writer slot.
export function ownMaintenanceChild(
  child,
  request,
  {
    timeoutMs = 60_000,
    cancelled = false,
    ordinary = false,
    profile,
    enrolled,
    retire,
    measure,
  } = {},
) {
  const done = Promise.withResolvers();
  let failure,
    reply,
    received = 0,
    closed = false;
  const deadline = performance.now() + timeoutMs;
  const enrollmentDeadline = Math.min(deadline, performance.now() + 5000);
  let polling, retirement;
  let dispatched = false;
  let enrollmentStopped = false;
  function stop(code) {
    if (code !== "TIMEOUT") enrollmentStopped = false;
    if (failure) return;
    failure = code;
    clearTimeout(polling);
    if (enrolled && !closed) {
      // Reject without acknowledging close or releasing the launcher reservation.
      retirement = setTimeout(() => done.reject(Error("NATIVE_RETIREMENT_UNCONFIRMED")), 5000);
    }
    // A failed spawn can expose a handle with no positive PID before its
    // asynchronous error/close. Never signal that handle (PID 0 is a group).
    if (!closed && Number.isSafeInteger(child.pid) && child.pid > 0) {
      const signalled = child.kill("SIGKILL");
      enrollmentStopped = signalled === true && code === "TIMEOUT" && !!enrolled && !dispatched;
    }
  }
  const timer = setTimeout(() => stop("TIMEOUT"), timeoutMs);
  let barrier, approved;
  const observation = observeReply(ordinary, profile, enrolled, measure, timeoutMs);
  async function authorize() {
    try {
      await retire();
      if (failure || closed || reply || performance.now() >= deadline) return stop("TIMEOUT");
      if (!reader.requireBoundary()) return;
      approved = true;
      child.stdin.end(encodeFrame({ op: "write", token: request.token }, MAX_REQUEST_BYTES));
    } catch {
      stop("MAINTENANCE_FAILED");
    }
  }
  function accept(message) {
    observation?.separate(message);
    if (!validMaintenanceReply(message, request, ordinary, profile)) return false;
    observation?.accepted();
    return true;
  }
  const reader = frameReader(
    MAX_RESPONSE_BYTES,
    (message) => {
      if (retire && !barrier && !reply && dispatched && validWriteBarrier(message, request.token)) {
        barrier = true;
        void authorize();
        return;
      }
      if (barrier && !approved) return stop("BAD_RESPONSE");
      if (reply || !accept(message)) return stop("BAD_RESPONSE");
      if (retire && !approved && !message.error && !validReadOnlyReply(message, request.token))
        return stop("BAD_RESPONSE");
      reply = message;
      if (message.error) stop(message.error);
    },
    () => stop("BAD_RESPONSE"),
  );
  child.stdout?.on("data", (chunk) => {
    received += chunk.length;
    if (performance.now() >= deadline) stop("TIMEOUT");
    else if (received > (retire ? 2 : 1) * (MAX_RESPONSE_BYTES + 4)) stop("BAD_RESPONSE");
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
    if (
      failure === "TIMEOUT" &&
      enrollmentStopped &&
      received === 0 &&
      child.cleanRetirement === true &&
      signal === "SIGKILL"
    )
      done.reject(new RetiredEnrollmentTimeout("TIMEOUT"));
    else if (failure) done.reject(Error(failure));
    else {
      observation?.retired();
      done.resolve(reply);
    }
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
      dispatched = true;
      observation?.dispatch();
      if (retire)
        child.stdin.write(encodeFrame({ op: "discover", token: request.token }, MAX_REQUEST_BYTES));
      else child.stdin.end(encodeFrame(request, MAX_REQUEST_BYTES));
    } catch {
      stop("BAD_REQUEST");
    }
  }
  if (cancelled) stop("CLOSED");
  else if (!child.stdin || !child.stdout) stop("CHILD_EXIT");
  else dispatch();
  return { done: done.promise, cancel: () => stop("CLOSED") };
}
