// Fixed supplemental witness preparation in the SQLite-capable child.
// The existing opaque binary fixture tests transport, never native parsing.
import { setup } from "./named-mixed-pilot.mjs";

const cleanup = [];
try {
  const f = setup({ after: (close) => cleanup.push(close) });
  f.refresh();
  console.log(JSON.stringify({ root: f.root, sources: f.sources, db: f.db, catalog: f.catalog }));
} catch (error) {
  for (const close of cleanup) close();
  throw error;
}
