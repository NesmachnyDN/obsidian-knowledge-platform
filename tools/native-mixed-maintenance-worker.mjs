import { PERF_STORAGE_ENVELOPE } from "../core/source-coordinates.mjs";
import { fileURLToPath } from "node:url";
import { supportedRuntime, validMarkdownPilotRoot } from "./fixture-child-protocol.mjs";
import { serveMaintenance } from "./internal/maintenance-worker-entry.mjs";
import { requireNativeEnrollment } from "./internal/native-host.mjs";
import {
  createPracticalNativeAdapters,
  createNativeAdapters,
  createCandidateNativeAdapters,
} from "./internal/native-converter.mjs";

const root = process.argv[2];
const node = fileURLToPath(new URL("../runtime/node", import.meta.url));
const measurement = process.argv[3] === PERF_STORAGE_ENVELOPE;
const practical = measurement || process.argv[3] === "candidate-v8";
const candidate = process.argv[3] === "candidate-v6";
if (
  (process.argv.length !== 3 && !(process.argv.length === 4 && (candidate || practical))) ||
  process.execPath !== node ||
  !supportedRuntime() ||
  !validMarkdownPilotRoot(root)
)
  throw Error("INCOMPATIBLE");
requireNativeEnrollment();
const {
  executePracticalMixedMaintenance,
  executeNamedMixedMaintenance,
  executeCandidateMixedMaintenance,
} = await import("./internal/markdown-maintenance-operation.mjs");

const adapters = practical
  ? createPracticalNativeAdapters()
  : candidate
    ? createCandidateNativeAdapters()
    : createNativeAdapters();
const execute = practical
  ? executePracticalMixedMaintenance
  : candidate
    ? executeCandidateMixedMaintenance
    : executeNamedMixedMaintenance;
serveMaintenance(root, (owned, request) =>
  execute(owned, request, adapters, undefined, measurement ? PERF_STORAGE_ENVELOPE : undefined),
);
