import { fileURLToPath } from "node:url";
import { supportedRuntime } from "./fixture-child-protocol.mjs";
import { serveMaintenance } from "./internal/maintenance-worker-entry.mjs";
import {
  checkCopiedMaintenanceScope,
  requireCopiedNativeEnrollment,
} from "./internal/native-host.mjs";
import { validCopiedMaintenanceRequest } from "./internal/markdown-maintenance-protocol.mjs";
import { copiedMaintenanceReply } from "./internal/copied-maintenance-reply.mjs";
import { armCopiedRotation } from "./internal/named-pilot-authority.mjs";
import { createCopiedNativeAdapters, maintainCopiedCorpus } from "./internal/copied-corpus.mjs";

import { workerPhases } from "./internal/copied-phases.mjs";
const mark = workerPhases("writer");

function start() {
  const root = process.cwd();
  const node = fileURLToPath(new URL("../runtime/node", import.meta.url));
  if (
    process.argv.length !== 2 ||
    process.argv[1] !== fileURLToPath(import.meta.url) ||
    process.execPath !== node ||
    !supportedRuntime() ||
    process.env.TMPDIR !== root ||
    process.env.SQLITE_TMPDIR !== root
  )
    throw Error("INCOMPATIBLE");
  checkCopiedMaintenanceScope(root);
  requireCopiedNativeEnrollment("/pilot/Copy/Notes");
  serveMaintenance(root, reconcile, true, true);
}

async function reconcile(root, request, retire, checkFrames) {
  if (!validCopiedMaintenanceRequest(request)) return { error: "BAD_REQUEST" };
  mark?.("request");
  requireCopiedNativeEnrollment("/pilot/Copy/Notes");
  const adapters = createCopiedNativeAdapters(root);
  armCopiedRotation(root, request.token);
  mark?.("adapters");
  const receipt = await maintainCopiedCorpus(
    root,
    request,
    adapters,
    undefined,
    retire,
    checkFrames,
    mark,
  );
  const reply = copiedMaintenanceReply(receipt, request);
  mark?.("reply");
  return reply;
}

try {
  start();
} catch {
  process.exitCode = 1;
}
