import { serveMaintenance } from "./internal/maintenance-worker-entry.mjs";
import { executeMarkdownMaintenance } from "./internal/markdown-maintenance-operation.mjs";

// The standalone executable admits Markdown only. The IPC frame cannot select a mode.
serveMaintenance(
  process.argv.length === 3 || (process.argv.length === 4 && process.argv[3] === "ordinary")
    ? process.argv[2]
    : undefined,
  executeMarkdownMaintenance,
  process.argv.length === 4,
);
