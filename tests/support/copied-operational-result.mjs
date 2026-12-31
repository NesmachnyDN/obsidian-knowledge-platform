import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const require = createRequire(import.meta.url);
export function load(name, replacements) {
  const path = require.resolve(`../../plugin/desktop/${name}.cjs`);
  const local = createRequire(path);
  const module = { exports: {} };
  runInNewContext(readFileSync(path, "utf8"), {
    module,
    structuredClone,
    require: (id) => (Object.hasOwn(replacements, id) ? replacements[id] : local(id)),
  });
  return module.exports;
}

export const reconciled = {
  status: "reconciled",
  planned: 1,
  excluded: 0,
  oversized: 0,
  unsupported: 0,
  outcomes: { pending: 0, complete: 1, partial: 0, empty: 0, failed: 0, unsupported: 0 },
  changes: { processed: 1, unchanged: 0, removed: 0, moved: 0 },
  completeWithinPlan: true,
};
