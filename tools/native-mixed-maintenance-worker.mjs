import { fileURLToPath } from "node:url";
import { validMarkdownPilotRoot } from "./fixture-child-protocol.mjs";
import { serveMaintenance } from "./internal/maintenance-worker-entry.mjs";
import { executeNamedMixedMaintenance } from "./internal/markdown-maintenance-operation.mjs";
import { requireNativeEnrollment } from "./internal/native-host.mjs";
import { createNativeAdapters } from "./internal/native-converter.mjs";

const root = process.argv[2];
const node = fileURLToPath(new URL("../runtime/node", import.meta.url));
if (process.argv.length !== 3 || process.execPath !== node || !validMarkdownPilotRoot(root))
  throw Error("INCOMPATIBLE");
requireNativeEnrollment();
const adapters = createNativeAdapters();
serveMaintenance(root, (owned, request) => executeNamedMixedMaintenance(owned, request, adapters));
