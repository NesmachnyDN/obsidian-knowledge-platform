// Source-level canonical IAC witness for the UUID-based public Markdown pilot.
// The separately supplied oracle is the authority; no KMM runtime dependency.
import assert from "node:assert/strict";
import { readFileSync, renameSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { persistentMarkdownView } from "../core/fixture-lifecycle.mjs";
import { MARKDOWN_COORDINATES } from "../core/source-coordinates.mjs";
import { loadCatalog } from "../tools/internal/markdown-catalog.mjs";
import {
  prepareMarkdownPilot,
  refreshMarkdownPilot,
  resolveMarkdownPilot,
  searchMarkdownPilot,
} from "../tools/markdown-pilot.mjs";
import { loadIacOracle } from "./support/p1-iac-oracle.mjs";

const oracle = loadIacOracle(process.argv[2]);
const {
  original_path: originalPath,
  renamed_path: renamedPath,
  revisions: [r1, r2],
  lexical_query: term,
} = oracle.fixture;
const q = { term, predicate: null, limit: 5 };
const f = prepareMarkdownPilot();
const path = (key) => join(f.sources, key);
const search = () => searchMarkdownPilot(f.root, q);
const refresh = (move) => refreshMarkdownPilot(f.root, move);
const resolve = (ref) => resolveMarkdownPilot(f.root, ref);
const catalogue = () => new Map(loadCatalog(f.catalog).map(({ id, pathKey }) => [pathKey, id]));
function receipt(id, message) {
  assert(oracle.cases.some((entry) => entry.id === id));
  console.log(id, message);
}
function reference(sourceId, revision) {
  return {
    sourceId,
    revision: revision.sha256,
    id: "h1",
    start: revision.locator.start,
    end: revision.locator.end,
  };
}
function expected(sourceId, key, revision) {
  return { ...reference(sourceId, revision), sourcePath: key, line: 1, excerpt: revision.excerpt };
}
function verifyOriginal(sourceId, key, revision) {
  assert.deepEqual(resolve(reference(sourceId, revision)), {
    hit: expected(sourceId, key, revision),
    original: {
      path: key,
      text: revision.utf8,
      from: { line: 0, ch: 0 },
      to: { line: 0, ch: revision.excerpt.length },
    },
  });
  assert.deepEqual(readFileSync(path(key)), Buffer.from(revision.utf8));
}
function integrity() {
  const view = persistentMarkdownView(f.db, "public");
  try {
    assert.equal(view.integrity(), true);
  } finally {
    view.close();
  }
}
function discardDerived() {
  // All pilot operations close their connections. Only this owned disposable
  // derived DB and its known sidecars are retired, never the originals/map.
  for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(f.db + suffix, { force: true });
}

try {
  const initial = "Архитектура/Решение 17.md";
  rmSync(path(initial));
  rmdirSync(path("Архитектура"));
  writeFileSync(path(originalPath), r1.utf8, { flag: "wx", mode: 0o600 });
  assert.equal(refresh().changes.processed, 1);
  const id = catalogue().get(originalPath);
  assert(MARKDOWN_COORDINATES.id(id));
  const historical = reference(id, r1);
  const retained = join(f.root, "retained-reference.json");
  const retainedBytes = Buffer.from(JSON.stringify(historical));
  writeFileSync(retained, retainedBytes, { flag: "wx", mode: 0o600 });
  assert.deepEqual(search().hits, [expected(id, originalPath, r1)]);
  verifyOriginal(id, originalPath, r1);
  receipt("IAC-01-01", "PASS exact canonical oracle digest, UUID, original path and locator");
  const baseline = search().summary;
  assert.deepEqual(Object.keys(baseline).sort(), [
    "basis",
    "completeWithinPlan",
    "excluded",
    "freshness",
    "outcomes",
    "planned",
    "unplanned",
  ]);
  assert.equal(baseline.outcomes.complete, 1);
  assert.equal(baseline.freshness.current, 1);
  receipt("IAC-02-03", "PASS extraction coverage only, no knowledge qualification fields");

  renameSync(path(originalPath), path(renamedPath));
  assert.deepEqual(search().hits, []);
  assert.throws(() => resolve(historical), /evidence-unavailable/u);
  assert.equal(refresh({ from: originalPath, to: renamedPath }).changes.moved, 1);
  assert.equal(catalogue().get(renamedPath), id);
  assert.deepEqual(search().hits, [expected(id, renamedPath, r1)]);
  verifyOriginal(id, renamedPath, r1);
  receipt("IAC-01-02", "PASS reconciled rename preserves UUID, revision, unit and locator");

  writeFileSync(path(originalPath), r1.utf8, { flag: "wx", mode: 0o600 });
  assert.equal(refresh().changes.processed, 1);
  const copy = catalogue().get(originalPath);
  assert(MARKDOWN_COORDINATES.id(copy));
  assert.notEqual(copy, id);
  assert.deepEqual(new Set(search().hits.map((hit) => hit.sourceId)), new Set([id, copy]));
  verifyOriginal(copy, originalPath, r1);
  receipt("IAC-01-03", "PASS independent same-byte source has distinct UUID");

  writeFileSync(path(renamedPath), r2.utf8);
  assert.deepEqual(search().hits, [expected(copy, originalPath, r1)]);
  assert.throws(() => resolve(historical), /evidence-unavailable/u);
  assert.equal(refresh().changes.processed, 1);
  const fresh = search().hits;
  assert.equal(fresh.length, 2);
  assert.deepEqual(
    fresh.find((hit) => hit.sourceId === id),
    expected(id, renamedPath, r2),
  );
  verifyOriginal(id, renamedPath, r2);
  assert.throws(() => resolve(historical), /evidence-unavailable/u);
  assert.deepEqual(readFileSync(retained), retainedBytes);
  receipt("IAC-01-04", "PASS edit changes revision; retained r1 reference is not current");

  rmSync(path(originalPath));
  assert.deepEqual(search().hits, [expected(id, renamedPath, r2)]);
  assert.throws(() => resolve(reference(copy, r1)), /evidence-unavailable/u);
  assert.equal(refresh().changes.removed, 1);
  const current = search();
  const authority = readFileSync(f.catalog);
  integrity();
  discardDerived();
  assert.throws(search);
  assert.equal(refresh().changes.processed, 1);
  assert.deepEqual(readFileSync(f.catalog), authority);
  assert.deepEqual(search(), current);
  verifyOriginal(id, renamedPath, r2);
  assert.throws(() => resolve(historical), /evidence-unavailable/u);
  assert.throws(() => resolve(reference(copy, r1)), /evidence-unavailable/u);
  assert.deepEqual(readFileSync(retained), retainedBytes);
  writeFileSync(path(originalPath), r1.utf8, { flag: "wx", mode: 0o600 });
  assert.equal(refresh().changes.processed, 1);
  const recreated = catalogue().get(originalPath);
  assert.notEqual(recreated, copy);
  assert.notEqual(recreated, id);
  assert.throws(() => resolve(reference(copy, r1)), /evidence-unavailable/u);
  verifyOriginal(recreated, originalPath, r1);
  integrity();
  receipt(
    "IAC-01-06",
    "PASS stale/missing originals refused before and after rebuild/recreation; retained reference unchanged, current UUID stable",
  );
  console.log(
    "Six canonical Markdown representation cases PASS; not full IAC or operational acceptance",
  );
} finally {
  rmSync(f.root, { recursive: true, force: true });
}
