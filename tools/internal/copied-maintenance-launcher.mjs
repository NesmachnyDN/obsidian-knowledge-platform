import { spawn } from "node:child_process";
import { addAbortListener } from "node:events";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { COPIED_CORPUS_PROFILE } from "../../core/source-coordinates.mjs";
import { cacheRoot } from "./ordinary-grant.mjs";
import { admitPortableWorker, checkPortableWorker } from "./portable-worker.mjs";
import { admitCopiedMaintenanceHost, COPIED_MAINTENANCE_VAULT } from "./native-host.mjs";
import { withNativeRetirement } from "./native-writer-retirement.mjs";
import { ownMaintenanceChild } from "./markdown-maintenance-child.mjs";
import {
  RESTRICTED_HARD_DEADLINE_MS,
  validCopiedMaintenanceRequest,
} from "./markdown-maintenance-protocol.mjs";

const NODE = fileURLToPath(new URL("../../runtime/node", import.meta.url));
const ENTRY = fileURLToPath(new URL("../copied-maintenance-worker-entry.sh", import.meta.url));
let active = false;

function launch(root, ticket, measure) {
  let group;
  try {
    group = admitCopiedMaintenanceHost(root);
    if (checkPortableWorker(ticket, root) !== NODE) throw Error("INCOMPATIBLE");
    if (!group.empty()) throw Error("NATIVE_WRITER_BUSY");
  } catch (error) {
    // No spawn attempt has happened; this reservation is safe to release.
    active = false;
    throw error;
  }
  let child;
  try {
    child = spawn("/usr/bin/bash", [ENTRY], {
      cwd: root,
      env: {
        LANG: "C.UTF-8",
        ...(measure && { OKP_WRITER_PHASES: "1" }),
        XDG_CACHE_HOME: dirname(dirname(root)),
        TMPDIR: root,
        SQLITE_TMPDIR: root,
      },
      stdio: ["pipe", "pipe", "ignore"],
      shell: false,
    });
  } catch {
    // A synchronous spawn failure has no child. Keep the reservation if
    // the dedicated group cannot be proved empty.
    if (group.empty()) active = false;
    throw Error("MAINTENANCE_FAILED");
  }
  const proxy = withNativeRetirement(child, group);
  proxy.enrolled = () => group.enrolled(child.pid);
  proxy.once("close", () => {
    active = false;
  });
  return proxy;
}

// Trusted local owner only. One invocation owns one window and its exact child.
export async function reconcileCopiedWindow(token, signal, retire, measure) {
  const request = { op: "reconcile", token };
  if (
    !validCopiedMaintenanceRequest(request) ||
    (retire !== undefined && typeof retire !== "function") ||
    (signal !== undefined && !(signal instanceof AbortSignal))
  )
    throw Error("BAD_REQUEST");
  if (signal?.aborted) throw Error("CLOSED");
  if (active) throw Error("NATIVE_WRITER_BUSY");
  active = true;
  let root, ticket;
  try {
    root = cacheRoot(COPIED_MAINTENANCE_VAULT);
    ticket = await admitPortableWorker(root, COPIED_MAINTENANCE_VAULT);
    if (signal?.aborted) throw Error("CLOSED");
  } catch {
    active = false;
    throw Error(signal?.aborted ? "CLOSED" : "COPIED_NATIVE_NOT_ADMITTED");
  }

  let proxy;
  try {
    proxy = launch(root, ticket, typeof measure === "function");
  } catch {
    // Only launch can release a reservation after a spawn attempt.
    throw Error("MAINTENANCE_FAILED");
  }
  return await awaitWindow(proxy, request, signal, retire, measure);
}

async function awaitWindow(proxy, request, signal, retire, measure) {
  const owned = ownMaintenanceChild(proxy, request, {
    timeoutMs: RESTRICTED_HARD_DEADLINE_MS,
    cancelled: signal?.aborted,
    enrolled: proxy.enrolled,
    retire,
    measure,
    ordinary: true,
    profile: COPIED_CORPUS_PROFILE,
  });
  const listener = signal && addAbortListener(signal, owned.cancel);
  try {
    return await owned.done;
  } finally {
    listener?.[Symbol.dispose]();
  }
}
