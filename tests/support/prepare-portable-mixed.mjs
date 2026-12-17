// Fixed supplemental witness preparation in the SQLite-capable child.
// The existing opaque binary fixture tests transport, never native parsing.
import { setup, editedPdf, editedDocx } from "./named-mixed-pilot.mjs";

const cleanup = [];
try {
  const f = setup({ after: (close) => cleanup.push(close) });
  f.refresh();
  console.log(
    JSON.stringify({
      root: f.root,
      sources: f.sources,
      db: f.db,
      catalog: f.catalog,
      editedPdf: editedPdf.toString("base64"),
      editedDocx: editedDocx.toString("base64"),
    }),
  );
} catch (error) {
  for (const close of cleanup) close();
  throw error;
}
