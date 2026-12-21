import { isDeepStrictEqual } from "node:util";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { checkedDocxScaleFrame, MAX_DOCX_SCALE_REPLY } from "../../core/docx-scale-evidence.mjs";

const EXIT_REASONS = new Map([
  [20, "NATIVE_SHORT_INPUT"],
  [21, "NATIVE_INPUT_LENGTH"],
  [22, "NATIVE_REVISION_MISMATCH"],
  [23, "NATIVE_OUTPUT_LIMIT"],
]);

function checkedClose(status, exited, inputSent, stdoutEOF, stderrEOF, failure, signal, deadline) {
  if (performance.now() >= deadline) failure ??= "NATIVE_TIMEOUT";
  if (signal?.aborted) failure ??= "NATIVE_CANCELLED";
  if (failure) throw Error(failure);
  if (status.signal) throw Error("NATIVE_SIGNAL");
  if (status.code !== 0) throw Error(EXIT_REASONS.get(status.code) ?? "NATIVE_EXIT");
  if (!inputSent) throw Error("NATIVE_SHORT_INPUT");
  if (!isDeepStrictEqual(exited, status) || !stdoutEOF || !stderrEOF)
    throw Error("NATIVE_INCOMPLETE_CLOSE");
}

// Like the batched PDF supervisor, own the exact bwrap child until close.
// A single bounded frame needs neither staging callbacks nor a chunk protocol.
export async function superviseDocxScale(launch, snapshot, revision, signal, timeoutMs = 15000) {
  signal?.throwIfAborted();
  const frame = Buffer.allocUnsafe(MAX_DOCX_SCALE_REPLY);
  const deadline = performance.now() + timeoutMs;
  let child;
  try {
    child = launch();
  } catch {
    throw Error("NATIVE_LAUNCH_FAILED");
  }
  let failure, exited;
  let received = 0,
    stdoutEOF = false,
    stderrEOF = false;
  function stop(reason) {
    if (failure) return;
    failure = reason;
    if (!exited && Number.isSafeInteger(child.pid) && child.pid > 0) child.kill("SIGKILL");
    child.stdin.destroy();
    child.stdout.destroy();
    child.stderr.destroy();
  }
  const abort = () => stop("NATIVE_CANCELLED");
  const closed = new Promise((resolve) => {
    child.once("exit", (code, signal) => {
      exited = { code, signal };
    });
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  child.on("error", () => stop("NATIVE_LAUNCH_FAILED"));
  child.stdout.on("error", () => stop("NATIVE_STDOUT_FAILED"));
  child.stderr.on("error", () => stop("NATIVE_STDERR_FAILED"));
  child.stdout.on("data", (chunk) => {
    if (failure) return;
    if (chunk.length > frame.length - received) stop("NATIVE_OUTPUT_LIMIT");
    else {
      chunk.copy(frame, received);
      received += chunk.length;
    }
  });
  child.stdout.once("end", () => {
    stdoutEOF = true;
  });
  // Zero diagnostic bytes are admissible. Drain no arbitrary diagnostic text.
  child.stderr.on("data", () => stop("NATIVE_STDERR"));
  child.stderr.once("end", () => {
    stderrEOF = true;
  });
  const timer = setTimeout(() => stop("NATIVE_TIMEOUT"), Math.max(0, deadline - performance.now()));
  signal?.addEventListener("abort", abort, { once: true });
  try {
    if (signal?.aborted) abort();
    // pipeline owns stdin backpressure and error observation, including EPIPE.
    const sent = pipeline(Readable.from([snapshot], { objectMode: false }), child.stdin).then(
      () => true,
      () => {
        if (!exited) stop("NATIVE_SHORT_INPUT");
        return false;
      },
    );
    const [status, inputSent] = await Promise.all([closed, sent]);
    checkedClose(status, exited, inputSent, stdoutEOF, stderrEOF, failure, signal, deadline);
    let reply;
    try {
      reply = checkedDocxScaleFrame(frame.subarray(0, received), revision);
    } catch {
      throw Error("NATIVE_INVALID_DOCX_SCALE_REPLY");
    }
    if (performance.now() >= deadline) throw Error("NATIVE_TIMEOUT");
    return reply;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
