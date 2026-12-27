import { serveMaintenance } from "./internal/maintenance-worker-entry.mjs";
import {
  executeMarkdownMaintenance,
  executeRestrictedPracticalMaintenance,
} from "./internal/markdown-maintenance-operation.mjs";

// The trusted launcher fixes the profile before IPC; frames cannot select it.
const mode = process.argv[3];
const practical = mode === "ordinary-practical-markdown";
const admitted =
  process.argv.length === 3 || (process.argv.length === 4 && (mode === "ordinary" || practical));
serveMaintenance(
  admitted ? process.argv[2] : undefined,
  practical
    ? (root, request) => executeRestrictedPracticalMaintenance(root, request, true)
    : executeMarkdownMaintenance,
  process.argv.length === 4,
);
