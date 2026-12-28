// Fixed native execution from a trusted public fixture authority. No parser
// option, executable, source path or host mount is selected by an IPC frame.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { readFileSync, writeSync } from "node:fs";
import { requireNativeEnrollment } from "./native-host.mjs";

const MAX_INPUT = 65536;
const MAX_OUTPUT = 1048576;
export const MAX_BATCHED_SOURCE = 64 * 1024 ** 2;
export const MAX_DOCX_SCALE_SOURCE = 32 * 1024 ** 2;
const WORKER = fileURLToPath(new URL("../../worker", import.meta.url));
const BWRAP = "/usr/bin/bwrap";
const BWRAP_SHA256 = "e318903862396f96de3df57264e0158682b952fd3fb53ac23d876413e7b30f71";
const args = [
  "--unshare-user",
  "--uid",
  "65532",
  "--gid",
  "65532",
  "--unshare-net",
  "--unshare-pid",
  "--unshare-ipc",
  "--unshare-uts",
  "--die-with-parent",
  "--cap-drop",
  "ALL",
  "--clearenv",
  "--ro-bind",
  "/native-rootfs",
  "/",
  // The pinned rootfs has /src but no worker subdirectory. Build only
  // this private mountpoint, never modify the rootfs or expose the payload.
  "--size",
  "1048576",
  "--tmpfs",
  "/src",
  "--ro-bind",
  WORKER,
  "/src/worker",
  "--remount-ro",
  "/src",
  "--ro-bind",
  "/native-input",
  "/input",
  "--proc",
  "/proc",
  "--dev",
  "/dev",
  "--size",
  "67108864",
  "--tmpfs",
  "/tmp",
  "--size",
  "737148928",
  "--tmpfs",
  "/scratch",
  "--chdir",
  "/src",
  "--setenv",
  "LANG",
  "C.UTF-8",
  "--setenv",
  "PATH",
  "/usr/bin:/bin",
  "--setenv",
  "HOME",
  "/scratch/home",
  "--setenv",
  "XDG_CACHE_HOME",
  "/scratch/cache",
  "--setenv",
  "TMPDIR",
  "/scratch/tmp",
  "--remount-ro",
  "/",
  "/usr/bin/python3",
  "-B",
  "-s",
  "-E",
  "-m",
  "worker.native_peer",
];

function digest(raw) {
  return createHash("sha256").update(raw).digest("hex");
}

function validIdentity(identity, maxBytes) {
  return (
    identity !== null &&
    typeof identity === "object" &&
    !Array.isArray(identity) &&
    Object.keys(identity).length === 2 &&
    Number.isSafeInteger(identity.bytes) &&
    identity.bytes >= 1 &&
    identity.bytes <= maxBytes &&
    typeof identity.sha256 === "string" &&
    /^[a-f0-9]{64}$/u.test(identity.sha256)
  );
}

function parseAuthority(text, kinds, maxBytes) {
  const value = JSON.parse(text);
  if (!value || Array.isArray(value) || typeof value !== "object")
    throw Error("NATIVE_AUTHORITY_INVALID");
  const entries = Object.entries(value);
  if (entries.length < 1 || entries.length > 1000) throw Error("NATIVE_AUTHORITY_INVALID");
  const allowed = { pdf: new Map(), docx: new Map() };
  for (const [name, identity] of entries) {
    const kind = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.(pdf|docx)$/u.exec(name)?.[1];
    if (
      !kinds.includes(kind) ||
      !validIdentity(identity, typeof maxBytes === "number" ? maxBytes : maxBytes[kind])
    )
      throw Error("NATIVE_AUTHORITY_INVALID");
    if (allowed[kind].has(identity.sha256) && allowed[kind].get(identity.sha256) !== identity.bytes)
      throw Error("NATIVE_AUTHORITY_INVALID");
    allowed[kind].set(identity.sha256, identity.bytes);
  }
  return allowed;
}

export function nativeAuthority(text) {
  return parseAuthority(text, ["pdf", "docx"], MAX_INPUT);
}

export function batchedPdfAuthority(text) {
  return parseAuthority(text, ["pdf"], MAX_BATCHED_SOURCE).pdf;
}

// This route is admitted only by a trusted synthetic host. A synchronous
// bounded stderr record precedes each spawn; failure to record forbids launch.
// No request selects the sink, and stdout remains the existing IPC channel.
function nativeReceipt(event, kind, revision) {
  const line =
    "OKP_NATIVE_RECEIPT " +
    JSON.stringify({
      event,
      kind,
      revision,
      pid: process.pid,
      ns: process.hrtime.bigint().toString(),
    }) +
    "\n";
  if (writeSync(2, line) !== Buffer.byteLength(line)) throw Error("NATIVE_RECEIPT_FAILED");
}

function checkedReply(result, revision) {
  if (
    result.error ||
    result.status !== 0 ||
    result.signal ||
    result.stderr.length ||
    result.stdout.length > MAX_OUTPUT
  )
    throw Error("NATIVE_EXTRACTION_FAILED");
  const reply = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(result.stdout));
  if (reply?.revision !== revision) throw Error("NATIVE_EXTRACTION_FAILED");
  return reply;
}

export function extractNative(kind, raw, allowed, launch = spawnSync, receipt = nativeReceipt) {
  if (
    !["pdf", "docx"].includes(kind) ||
    !Buffer.isBuffer(raw) ||
    raw.length < 1 ||
    raw.length > MAX_INPUT
  )
    throw Error("NATIVE_INPUT_NOT_ADMITTED");
  const revision = digest(raw);
  if (allowed[kind].get(revision) !== raw.length) {
    receipt("denied", kind, revision);
    throw Error("NATIVE_INPUT_NOT_ADMITTED");
  }
  receipt("attempt", kind, revision);
  const result = launch(BWRAP, [...args, kind], {
    input: raw,
    env: {},
    timeout: kind === "pdf" ? 20000 : 5000,
    maxBuffer: MAX_OUTPUT,
    killSignal: "SIGKILL",
    stdio: ["pipe", "pipe", "pipe"],
  });
  const reply = checkedReply(result, revision);
  receipt("complete", kind, revision);
  return reply;
}

export function verifyRuntime() {
  if (digest(readFileSync(BWRAP)) !== BWRAP_SHA256) throw Error("NATIVE_RUNTIME_MISMATCH");
}

// Preserve the synthetic factory signatures while keeping their public
// stderr receipt route out of restricted copied maintenance.
const publicExtractors = new WeakSet();
function publicExtractor(extract) {
  publicExtractors.add(extract);
  return extract;
}

export function rejectPublicExtractors(adapters) {
  if (
    publicExtractors.has(adapters.batchedPdfExtractor) ||
    publicExtractors.has(adapters.docxExtractor)
  )
    throw Error("COPIED_NATIVE_NOT_ADMITTED");
}

export function createNativeAdapters() {
  verifyRuntime();
  const allowed = nativeAuthority(readFileSync("/native-authority.json", "utf8"));
  return {
    pdfExtractor: (raw) => extractNative("pdf", raw, allowed, spawnSync, nativeReceipt),
    docxExtractor: publicExtractor((raw) =>
      extractNative("docx", raw, allowed, spawnSync, nativeReceipt),
    ),
  };
}

// Candidate-only trusted caller seam. Neither this path nor the sink is IPC data.
export async function extractBatchedPdf(
  path,
  revision,
  allowed,
  sink,
  signal,
  launch,
  receipt,
  candidateFailure = false,
) {
  const { withBatchedPdfSource } = await import("./batched-pdf-source.mjs");
  const { superviseBatchedPdf } = await import("./batched-pdf-supervisor.mjs");
  const kind = "pdf-batched-v2";
  let staged = false;
  try {
    const result = await withBatchedPdfSource(
      path,
      revision,
      allowed,
      signal,
      async (source, verify) => {
        receipt("attempt", kind, revision);
        const terminal = await superviseBatchedPdf(
          () =>
            launch(BWRAP, [...args, kind, revision], {
              env: {},
              stdio: ["pipe", "pipe", "pipe"],
            }),
          source,
          revision,
          sink,
          signal,
          verify,
          undefined,
          candidateFailure,
        );
        staged = true;
        return terminal;
      },
    );
    // The pinned descriptor has closed successfully before certifying completion.
    signal?.throwIfAborted();
    receipt("complete", kind, revision);
    return result;
  } catch (error) {
    // The supervisor discards on its own failures; handle late descriptor,
    // cancellation or receipt failures after it returned provisional evidence.
    if (staged) sink.discard();
    throw error;
  }
}

// Only the enrolled synthetic writer may construct this unactivated adapter.
export function createBatchedPdfExtractor() {
  requireNativeEnrollment();
  verifyRuntime();
  const allowed = batchedPdfAuthority(readFileSync("/native-authority.json", "utf8"));
  return publicExtractor((path, revision, sink, signal) =>
    extractBatchedPdf(path, revision, allowed, sink, signal, spawn, nativeReceipt),
  );
}

// The same immutable native authority admits separate bounded binary profiles.
export function createCandidateNativeAdapters() {
  requireNativeEnrollment();
  verifyRuntime();
  const allowed = parseAuthority(readFileSync("/native-authority.json", "utf8"), ["pdf", "docx"], {
    pdf: MAX_BATCHED_SOURCE,
    docx: MAX_INPUT,
  });
  return {
    docxExtractor: publicExtractor((raw) =>
      extractNative("docx", raw, allowed, spawnSync, nativeReceipt),
    ),
    batchedPdfExtractor: publicExtractor((path, revision, sink, signal) =>
      extractBatchedPdf(path, revision, allowed.pdf, sink, signal, spawn, nativeReceipt, true),
    ),
  };
}

// Separate authority and factory: the active and batched PDF adapters retain
// their original DOCX cap and never select scale by suffix or IPC fields.
export function docxScaleAuthority(text) {
  const allowed = parseAuthority(text, ["docx"], MAX_DOCX_SCALE_SOURCE).docx;
  if ([...allowed.keys()].some((revision) => revision.length !== 64))
    throw Error("NATIVE_AUTHORITY_INVALID");
  return allowed;
}

function scaleReceipt(receipt, event, kind, revision) {
  try {
    receipt(event, kind, revision);
  } catch {
    throw Error("NATIVE_RECEIPT_FAILED");
  }
}

// Explicit launch/receipt injection is reserved for synthetic tests.
export async function extractDocxScale(path, revision, allowed, signal, launch, receipt) {
  const { readDocxScaleSource } = await import("./docx-scale-source.mjs");
  const { superviseDocxScale } = await import("./docx-scale-supervisor.mjs");
  const kind = "docx-scale-v2";
  const snapshot = await readDocxScaleSource(path, revision, allowed, signal);
  signal?.throwIfAborted();
  scaleReceipt(receipt, "attempt", kind, revision);
  const result = await superviseDocxScale(
    () =>
      launch(BWRAP, [...args, kind, revision, String(snapshot.length)], {
        env: {},
        stdio: ["pipe", "pipe", "pipe"],
      }),
    snapshot,
    revision,
    signal,
  );
  signal?.throwIfAborted();
  // This certifies a validated transport result, including truthful producer
  // partial/failed outcomes. It is not a product coverage or commit receipt.
  scaleReceipt(receipt, "complete", kind, revision);
  return result;
}

export function createDocxScaleExtractor() {
  requireNativeEnrollment();
  verifyRuntime();
  const allowed = docxScaleAuthority(readFileSync("/native-authority.json", "utf8"));
  return publicExtractor((path, revision, signal) =>
    extractDocxScale(path, revision, allowed, signal, spawn, nativeReceipt),
  );
}

export function practicalNativeAuthority(text) {
  return parseAuthority(text, ["pdf", "docx"], {
    pdf: MAX_BATCHED_SOURCE,
    docx: MAX_DOCX_SCALE_SOURCE,
  });
}

export function createPracticalNativeAdapters() {
  requireNativeEnrollment();
  verifyRuntime();
  const allowed = practicalNativeAuthority(readFileSync("/native-authority.json", "utf8"));
  return {
    batchedPdfExtractor: publicExtractor((path, revision, sink, signal) =>
      extractBatchedPdf(path, revision, allowed.pdf, sink, signal, spawn, nativeReceipt, true),
    ),
    docxExtractor: publicExtractor((path, revision, signal) =>
      extractDocxScale(path, revision, allowed.docx, signal, spawn, nativeReceipt),
    ),
  };
}
