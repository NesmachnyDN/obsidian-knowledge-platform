import { rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { persistentMarkdownView } from "../../core/fixture-lifecycle.mjs";
import { loadCatalog } from "../../tools/internal/markdown-catalog.mjs";
import { prepareMarkdownPilot, searchMarkdownPilot } from "../../tools/markdown-pilot.mjs";

export const initial = "Архитектура/Решение 17.md";
export const q = (term, predicate = null) => ({ term, predicate, limit: 5 });
export function fixture(t) {
  const f = prepareMarkdownPilot();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  return f;
}
// Only the test's owned disposable derived index, after every connection closes.
export function discardDerived(f) {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(f.db + suffix, { force: true });
}

export function identities(f) {
  return new Map(loadCatalog(f.catalog).map((row) => [row.pathKey, row.id]));
}
export function search(f, term, predicate = null) {
  return searchMarkdownPilot(f.root, q(term, predicate));
}
export function metadata(f) {
  const view = persistentMarkdownView(f.db, "public");
  try {
    return view.indexedSources();
  } finally {
    view.close();
  }
}
export function rowId(f, id) {
  const db = new DatabaseSync(f.db, { readOnly: true });
  try {
    return db.prepare("SELECT rowid FROM evidence WHERE source=?").get(id).rowid;
  } finally {
    db.close();
  }
}
