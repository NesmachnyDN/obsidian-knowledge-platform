import { fileURLToPath } from "node:url";
import { supportedRuntime } from "./fixture-child-protocol.mjs";
import { serveMaintenance } from "./internal/maintenance-worker-entry.mjs";
import {
  checkCopiedMaintenanceScope,
  requireCopiedNativeEnrollment,
} from "./internal/native-host.mjs";
import { validCopiedMaintenanceRequest } from "./internal/markdown-maintenance-protocol.mjs";
import { copiedMaintenanceReply, writerPhases } from "./internal/copied-maintenance-reply.mjs";
import { armCopiedRotation } from "./internal/named-pilot-authority.mjs";
import { createCopiedNativeAdapters, maintainCopiedCorpus } from "./internal/copied-corpus.mjs";

const phases = process.env.OKP_WRITER_PHASES === "1" ? writerPhases() : undefined;
delete process.env.OKP_WRITER_PHASES;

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
  serveMaintenance(root, reconcile, true, true, phases?.project);
}

async function reconcile(root, request, retire, checkFrames) {
  if (!validCopiedMaintenanceRequest(request)) return { error: "BAD_REQUEST" };
  phases?.mark();
  requireCopiedNativeEnrollment("/pilot/Copy/Notes");
  const adapters = createCopiedNativeAdapters(root);
  armCopiedRotation(root, request.token);
  phases?.mark();
  const receipt = await maintainCopiedCorpus(
    root,
    request,
    adapters,
    undefined,
    retire,
    checkFrames,
    phases?.mark,
  );
  return copiedMaintenanceReply(receipt, request);
}

try {
  start();
} catch {
  process.exitCode = 1;
}
