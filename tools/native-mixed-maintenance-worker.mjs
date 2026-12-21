import { fileURLToPath } from "node:url";
import { validMarkdownPilotRoot } from "./fixture-child-protocol.mjs";
import { serveMaintenance } from "./internal/maintenance-worker-entry.mjs";
import {
  executeNamedMixedMaintenance,
  executeCandidateMixedMaintenance,
} from "./internal/markdown-maintenance-operation.mjs";
import { requireNativeEnrollment } from "./internal/native-host.mjs";
import {
  createNativeAdapters,
  createCandidateNativeAdapters,
} from "./internal/native-converter.mjs";

const root = process.argv[2];
const node = fileURLToPath(new URL("../runtime/node", import.meta.url));
const candidate = process.argv[3] === "candidate-v6";
if (
  (process.argv.length !== 3 && !(process.argv.length === 4 && candidate)) ||
  process.execPath !== node ||
  !validMarkdownPilotRoot(root)
)
  throw Error("INCOMPATIBLE");
requireNativeEnrollment();
const adapters = candidate ? createCandidateNativeAdapters() : createNativeAdapters();
const execute = candidate ? executeCandidateMixedMaintenance : executeNamedMixedMaintenance;
serveMaintenance(root, (owned, request) => execute(owned, request, adapters));
