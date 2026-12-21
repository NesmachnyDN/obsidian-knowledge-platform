// Supervises only the exact inner bwrap child. The outer maintenance owner
// still owns cgroup retirement and any later atomic storage publication.
import { isDeepStrictEqual } from "node:util";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pdfBatchedWire } from "./pdf-batched-wire.mjs";

function cleanClosure(exited, closedStatus, stdoutEOF, stderrEOF, signal) {
  return isDeepStrictEqual(exited, closedStatus) && stdoutEOF && stderrEOF && !signal?.aborted;
}

export async function superviseBatchedPdf(
  launch,
  source,
  revision,
  sink,
  signal,
  verify,
  timeoutMs = 90000,
  candidateFailure = false,
) {
  if (typeof sink.discard !== "function") throw Error("invalid-pdf-sink");
  let child,
    exited,
    stdoutEOF = false,
    stderrEOF = false,
    discardFailed = false;
  const wire = pdfBatchedWire(
    revision,
    {
      stage: sink.stage,
      discard() {
        if (child) {
          if (!exited) child.kill("SIGKILL");
          child.stdin.destroy();
          child.stdout.destroy();
          child.stderr.destroy();
        }
        // A broken sink cannot certify success or interrupt child retirement.
        try {
          sink.discard();
        } catch {
          discardFailed = true;
        }
      },
    },
    candidateFailure,
  );
  const abort = () => wire.abort();
  let timer;
  try {
    signal?.throwIfAborted();
    child = launch();
    const closed = new Promise((resolve) => {
      child.once("exit", (code, signal) => {
        exited = { code, signal };
      });
      child.once("close", (code, signal) => resolve({ code, signal }));
    });
    child.on("error", abort);
    child.stdin.on("error", abort);
    child.stdout.on("error", abort);
    child.stderr.on("error", abort);
    child.stdout.on("data", (chunk) => wire.push(chunk));
    child.stdout.once("end", () => {
      stdoutEOF = true;
      wire.end();
    });
    child.stderr.on("data", abort);
    child.stderr.once("end", () => {
      stderrEOF = true;
    });
    signal?.addEventListener("abort", abort, { once: true });
    timer = setTimeout(abort, timeoutMs);
    if (signal?.aborted) abort();
    const sent = pipeline(Readable.from(source, { objectMode: false }), child.stdin).catch(abort);
    const [closedStatus] = await Promise.all([closed, sent]);
    await verify();
    if (!cleanClosure(exited, closedStatus, stdoutEOF, stderrEOF, signal)) abort();
    const result = wire.finish({
      admitted: true,
      code: closedStatus.code,
      signal: closedStatus.signal,
      diagnostic: false,
      cancelled: false,
    });
    if (discardFailed) throw Error("invalid-pdf-sink");
    return result;
  } catch (error) {
    abort();
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
