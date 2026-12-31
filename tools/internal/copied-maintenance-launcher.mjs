import { observePhases, phaseLaunch } from "./copied-phases.mjs";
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

function abandon(trial) {
  trial?.invalidate();
  active = false;
}

function beginWindow(trial) {
  trial?.begin("window");
  trial?.begin("portable");
}

function launch(root, ticket, trial) {
  let group;
  try {
    trial?.step("portable", "groupChecks");
    group = admitCopiedMaintenanceHost(root);
    if (checkPortableWorker(ticket, root) !== NODE) throw Error("INCOMPATIBLE");
    if (!group.empty()) throw Error("NATIVE_WRITER_BUSY");
  } catch (error) {
    // No spawn attempt has happened; this reservation is safe to release.
    abandon(trial);
    throw error;
  }
  let child;
  try {
    trial?.end("groupChecks");
    trial?.begin("spawnToDispatch");
    trial?.begin("spawnToExit");
    child = spawn(
      "/usr/bin/bash",
      [ENTRY],
      phaseLaunch(
        {
          cwd: root,
          env: {
            LANG: "C.UTF-8",
            XDG_CACHE_HOME: dirname(dirname(root)),
            TMPDIR: root,
            SQLITE_TMPDIR: root,
          },
          stdio: ["pipe", "pipe", "ignore"],
          shell: false,
        },
        trial,
        "writer",
      ),
    );
  } catch {
    // A synchronous spawn failure has no child. Keep the reservation if
    // the dedicated group cannot be proved empty.
    trial?.invalidate();
    if (group.empty()) active = false;
    throw Error("MAINTENANCE_FAILED");
  }
  const proxy = withNativeRetirement(child, group);
  observePhases(child, trial, "writer");
  proxy.enrolled = () => group.enrolled(child.pid);
  proxy.once("exit", () => trial?.end("spawnToExit"));
  proxy.once("close", () => {
    active = false;
  });
  return proxy;
}

// Trusted local owner only. One invocation owns one window and its exact child.
export async function reconcileCopiedWindow(token, signal, retire, trial) {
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
  beginWindow(trial);
  let root, ticket;
  try {
    root = cacheRoot(COPIED_MAINTENANCE_VAULT);
    ticket = await admitPortableWorker(root, COPIED_MAINTENANCE_VAULT);
    if (signal?.aborted) throw Error("CLOSED");
  } catch {
    abandon(trial);
    throw Error(signal?.aborted ? "CLOSED" : "COPIED_NATIVE_NOT_ADMITTED");
  }

  let proxy;
  try {
    proxy = launch(root, ticket, trial);
  } catch {
    // Only launch can release a reservation after a spawn attempt.
    throw Error("MAINTENANCE_FAILED");
  }
  return await awaitWindow(proxy, request, signal, retire, trial);
}

async function awaitWindow(proxy, request, signal, retire, trial) {
  const owned = ownMaintenanceChild(proxy, request, {
    timeoutMs: RESTRICTED_HARD_DEADLINE_MS,
    cancelled: signal?.aborted,
    enrolled: proxy.enrolled,
    retire,
    trial,
    ordinary: true,
    profile: COPIED_CORPUS_PROFILE,
  });
  const listener = signal && addAbortListener(signal, owned.cancel);
  try {
    const reply = await owned.done;
    trial?.end("window");
    trial?.window();
    return reply;
  } finally {
    listener?.[Symbol.dispose]();
  }
}
