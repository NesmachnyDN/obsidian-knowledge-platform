// Fixed native execution from a trusted public fixture authority. No parser
// option, executable, source path or host mount is selected by an IPC frame.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { readFileSync, writeSync } from "node:fs";

const MAX_INPUT = 65536;
const MAX_OUTPUT = 1048576;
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

function validIdentity(identity) {
  return (
    identity !== null &&
    typeof identity === "object" &&
    !Array.isArray(identity) &&
    Object.keys(identity).length === 2 &&
    Number.isSafeInteger(identity.bytes) &&
    identity.bytes >= 1 &&
    identity.bytes <= MAX_INPUT &&
    typeof identity.sha256 === "string" &&
    /^[a-f0-9]{64}$/u.test(identity.sha256)
  );
}

export function nativeAuthority(text) {
  const value = JSON.parse(text);
  if (!value || Array.isArray(value) || typeof value !== "object")
    throw Error("NATIVE_AUTHORITY_INVALID");
  const entries = Object.entries(value);
  if (entries.length < 1 || entries.length > 1000) throw Error("NATIVE_AUTHORITY_INVALID");
  const allowed = { pdf: new Map(), docx: new Map() };
  for (const [name, identity] of entries) {
    const kind = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.(pdf|docx)$/u.exec(name)?.[1];
    if (!kind || !validIdentity(identity)) throw Error("NATIVE_AUTHORITY_INVALID");
    if (allowed[kind].has(identity.sha256) && allowed[kind].get(identity.sha256) !== identity.bytes)
      throw Error("NATIVE_AUTHORITY_INVALID");
    allowed[kind].set(identity.sha256, identity.bytes);
  }
  return allowed;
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

export function createNativeAdapters() {
  if (digest(readFileSync(BWRAP)) !== BWRAP_SHA256) throw Error("NATIVE_RUNTIME_MISMATCH");
  const allowed = nativeAuthority(readFileSync("/native-authority.json", "utf8"));
  return {
    pdfExtractor: (raw) => extractNative("pdf", raw, allowed, spawnSync, nativeReceipt),
    docxExtractor: (raw) => extractNative("docx", raw, allowed, spawnSync, nativeReceipt),
  };
}
