// Disposable synthetic copied-corpus setup and local evidence-state assertions.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { maintainCopiedCorpus, prepareCopiedCorpus } from "../../tools/internal/copied-corpus.mjs";

export function context(t) {
  const cache = mkdtempSync("/tmp/okp-copy-");
  const old = process.env.XDG_CACHE_HOME;
  const previous = { TMPDIR: process.env.TMPDIR, SQLITE_TMPDIR: process.env.SQLITE_TMPDIR };
  process.env.XDG_CACHE_HOME = cache;
  t.after(() => {
    if (old === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = old;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(cache, { recursive: true, force: true });
  });
  const vault = join(cache, "Copy");
  const notes = join(vault, "Notes");
  mkdirSync(notes, { recursive: true, mode: 0o700 });
  return { vault, notes };
}
export async function preparePrivateCopy(vault) {
  const copy = await prepareCopiedCorpus(vault, "Notes");
  process.env.TMPDIR = process.env.SQLITE_TMPDIR = copy.root;
  return copy;
}
export async function markdownCopy(vault) {
  const { root, token } = await preparePrivateCopy(vault);
  const adapters = { batchedPdfExtractor: assert.fail, docxExtractor: assert.fail };
  const run = (current, signal) =>
    maintainCopiedCorpus(root, { op: "reconcile", token: current }, adapters, signal);
  return { root, token, run };
}
export function withDatabase(root, name, readOnly, work) {
  const db = new DatabaseSync(join(root, name), { readOnly });
  try {
    return work(db);
  } finally {
    db.close();
  }
}
export function captureAdmissionState(root) {
  const catalogue = join(root, "identity.json");
  const before = readFileSync(catalogue);
  const generations = () =>
    withDatabase(root, "index.sqlite", true, (db) =>
      db.prepare("SELECT id,generation FROM source ORDER BY id").all(),
    );
  const initial = generations();
  return () => {
    assert.deepEqual(readFileSync(catalogue), before);
    assert.deepEqual(generations(), initial);
  };
}
