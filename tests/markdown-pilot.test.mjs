import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { persistentFixtureView, persistentMarkdownView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { loadCatalog, saveCatalog } from "../tools/internal/markdown-catalog.mjs";
import {
  prepareMarkdownPilot,
  refreshMarkdownPilot,
  resolveMarkdownPilot,
  searchMarkdownPilot,
} from "../tools/markdown-pilot.mjs";

const initial = "Архитектура/Решение 17.md";
const q = (term, predicate = null) => ({ term, predicate, limit: 5 });
function fixture(t) {
  const f = prepareMarkdownPilot();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  return f;
}
function identities(f) {
  return new Map(loadCatalog(f.catalog).map((row) => [row.pathKey, row.id]));
}
function search(f, term, predicate = null) {
  return searchMarkdownPilot(f.root, q(term, predicate));
}
function metadata(f) {
  const view = persistentMarkdownView(f.db, "public");
  try {
    return view.indexedSources();
  } finally {
    view.close();
  }
}
function rowId(f, id) {
  const db = new DatabaseSync(f.db, { readOnly: true });
  try {
    return db.prepare("SELECT rowid FROM evidence WHERE source=?").get(id).rowid;
  } finally {
    db.close();
  }
}

test("ordinary Markdown discovery and Properties search incrementally maintain durable distinct identities", (t) => {
  const f = fixture(t);
  const path = join(f.sources, initial);
  const raw = readFileSync(path);
  const first = identities(f).get(initial);
  const prop = { key: "kind", type: "string", value: "adr" };
  const hit = search(f, "REQ-17", prop).hits[0];
  assert.equal(hit.sourceId, first);
  assert.equal(hit.sourcePath, initial);
  assert.equal(hit.revision, sourceDigest(raw));
  assert.equal(raw.subarray(hit.start, hit.end).toString("utf8"), hit.excerpt);
  const before = metadata(f)[0].generation;
  assert.equal(refreshMarkdownPilot(f.root).changes.unchanged, 1);
  assert.equal(metadata(f)[0].generation, before);
  writeFileSync(join(f.sources, "Копия.md"), raw);
  writeFileSync(join(f.sources, ".obsidian", "excluded.md"), "REQ-17\n");
  writeFileSync(join(f.sources, "ignored.txt"), "REQ-17\n");
  assert.equal(search(f, "REQ-17").hits.length, 1);
  assert.equal(refreshMarkdownPilot(f.root).changes.processed, 1);
  const copy = identities(f).get("Копия.md");
  assert.notEqual(copy, first);
  assert.deepEqual(
    new Set(search(f, "REQ-17", prop).hits.map((x) => x.sourceId)),
    new Set([first, copy]),
  );
  writeFileSync(path, "Новый EDIT-17\n");
  assert.equal(search(f, "REQ-17").hits[0].sourceId, copy);
  assert.equal(search(f, "EDIT-17").hits.length, 0);
  assert.equal(refreshMarkdownPilot(f.root).changes.processed, 1);
  assert.equal(search(f, "EDIT-17").hits[0].sourceId, first);
  rmSync(path);
  assert.equal(search(f, "EDIT-17").hits.length, 0);
  assert.equal(refreshMarkdownPilot(f.root).changes.removed, 1);
  assert(!identities(f).has(initial));
  writeFileSync(path, raw);
  assert.equal(refreshMarkdownPilot(f.root).changes.processed, 1);
  assert.notEqual(identities(f).get(initial), first);
  assert.equal(identities(f).get("Копия.md"), copy);
});

test("explicit move retains evidence and UUID; unannounced move does not infer identity", (t) => {
  const f = fixture(t);
  const id = identities(f).get(initial);
  const row = rowId(f, id);
  const old = metadata(f)[0].generation;
  const moved = "Другая папка/Решение.md";
  mkdirSync(join(f.sources, "Другая папка"));
  renameSync(join(f.sources, initial), join(f.sources, moved));
  assert.equal(search(f, "REQ-17").hits.length, 0);
  assert.deepEqual(refreshMarkdownPilot(f.root, { from: initial, to: moved }).changes, {
    processed: 0,
    unchanged: 0,
    removed: 0,
    moved: 1,
  });
  assert.equal(identities(f).get(moved), id);
  assert.equal(rowId(f, id), row);
  assert.notEqual(metadata(f)[0].generation, old);
  assert.equal(search(f, "REQ-17").hits[0].sourcePath, moved);
  renameSync(join(f.sources, moved), join(f.sources, "New.md"));
  const delta = refreshMarkdownPilot(f.root).changes;
  assert.equal(delta.removed, 1);
  assert.equal(delta.processed, 1);
  assert.notEqual(identities(f).get("New.md"), id);
});

test("catalogue-first interruption is recoverable and a lost derived index rebuilds with retained UUIDs", (t) => {
  const f = fixture(t);
  const id = identities(f).get(initial);
  const row = rowId(f, id);
  const moved = "Recovered.md";
  renameSync(join(f.sources, initial), join(f.sources, moved));
  // Simulate process interruption just after committing the authoritative map.
  saveCatalog(f.catalog, [{ id, pathKey: moved }]);
  assert.equal(search(f, "REQ-17").hits.length, 0);
  assert.equal(refreshMarkdownPilot(f.root).changes.moved, 1);
  assert.equal(rowId(f, id), row);
  assert.equal(search(f, "REQ-17").hits[0].sourceId, id);
  rmSync(f.db);
  assert.throws(() => search(f, "REQ-17"));
  assert.equal(refreshMarkdownPilot(f.root).changes.processed, 1);
  assert.equal(search(f, "REQ-17").hits[0].sourceId, id);
  assert.equal(identities(f).get(moved), id);
  // A retired ID still present in the interrupted derived index is purged.
  saveCatalog(f.catalog, []);
  assert.equal(search(f, "REQ-17").hits.length, 0);
  const changes = refreshMarkdownPilot(f.root).changes;
  assert.equal(changes.removed, 1);
  assert.equal(changes.processed, 1);
  assert.notEqual(identities(f).get(moved), id);
});

test("invalid authority, link, oversized source and non-owner paths fail before refresh publication", (t) => {
  const f = fixture(t);
  const old = readFileSync(f.catalog);
  const before = metadata(f);
  const id = identities(f).get(initial);
  const invalid = [
    "{",
    JSON.stringify({ version: 2, sources: [] }),
    JSON.stringify({ version: 1, sources: [{ id, pathKey: "../private.md" }] }),
    JSON.stringify({
      version: 1,
      sources: [
        { id, pathKey: initial },
        { id, pathKey: "duplicate.md" },
      ],
    }),
  ];
  for (const content of invalid) {
    writeFileSync(f.catalog, content);
    assert.throws(() => refreshMarkdownPilot(f.root));
    assert.throws(() => search(f, "REQ-17"));
    assert.deepEqual(metadata(f), before);
  }
  rmSync(f.catalog);
  assert.throws(() => refreshMarkdownPilot(f.root));
  writeFileSync(f.catalog, old, { mode: 0o600 });
  const bad = join(f.sources, "bad.md");
  for (const create of [
    () => symlinkSync(join(f.sources, initial), bad),
    () => linkSync(join(f.sources, initial), bad),
    () => writeFileSync(bad, Buffer.alloc(65537)),
  ]) {
    create();
    assert.throws(() => refreshMarkdownPilot(f.root));
    assert.deepEqual(readFileSync(f.catalog), old);
    assert.deepEqual(metadata(f), before);
    rmSync(bad);
  }
  assert.throws(
    () => refreshMarkdownPilot(f.root, { from: initial, to: "missing.md" }),
    /invalid-markdown-move/u,
  );
  assert.throws(() => refreshMarkdownPilot("/tmp"), /invalid-pilot-root/u);
  assert.throws(() => searchMarkdownPilot(f.root, q("")), /invalid-query/u);
  assert.deepEqual(readFileSync(f.catalog), old);
});

test("an explicit edited move reprocesses only the changed revision, and depth refusal preserves authority", (t) => {
  const f = fixture(t);
  const id = identities(f).get(initial);
  const target = "Moved and edited.md";
  renameSync(join(f.sources, initial), join(f.sources, target));
  writeFileSync(join(f.sources, target), "Changed REQ-18\n");
  assert.deepEqual(refreshMarkdownPilot(f.root, { from: initial, to: target }).changes, {
    processed: 1,
    unchanged: 0,
    removed: 0,
    moved: 0,
  });
  assert.equal(identities(f).get(target), id);
  assert.equal(search(f, "REQ-17").hits.length, 0);
  assert.equal(search(f, "REQ-18").hits[0].sourceId, id);
  const before = readFileSync(f.catalog);
  const rows = metadata(f);
  let path = f.sources;
  for (let depth = 0; depth < 33; depth++) {
    path = join(path, "d");
    mkdirSync(path);
  }
  assert.throws(() => refreshMarkdownPilot(f.root), /directory-depth-limit/u);
  assert.deepEqual(readFileSync(f.catalog), before);
  assert.deepEqual(metadata(f), rows);
});

test("pilot refuses foreign or fixture index coordinates, and preserves runtime admission on the CLI", (t) => {
  const f = fixture(t);
  const result = spawnSync(process.execPath, ["tools/markdown-pilot.mjs", "--search", f.root], {
    input: JSON.stringify(q("REQ-17")),
    encoding: "utf8",
    timeout: 5000,
  });
  if (supportedRuntime()) {
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), search(f, "REQ-17"));
  } else {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Markdown pilot failed/u);
  }
  const restricted = persistentMarkdownView(f.db, "restricted");
  try {
    restricted.stage("a8d7e87a-7279-43db-a3cf-7e98de0d1cb3", "a".repeat(64), undefined, "other.md");
  } finally {
    restricted.close();
  }
  assert.throws(() => refreshMarkdownPilot(f.root), /invalid-markdown-index/u);
  assert.throws(() => search(f, "REQ-17"), /invalid-markdown-index/u);
  rmSync(f.db);
  const legacy = persistentFixtureView(f.db, "public", { create: true });
  try {
    legacy.stage("g01", "a".repeat(64));
  } finally {
    legacy.close();
  }
  assert.throws(() => refreshMarkdownPilot(f.root), /invalid-markdown-index/u);
});

function evidenceReference({ sourceId, revision, id, start, end }) {
  return { sourceId, revision, id, start, end };
}

test("current original resolution verifies exact byte evidence and normalized editor range", (t) => {
  const f = fixture(t);
  const path = join(f.sources, initial);
  const raw = Buffer.from("---\r\nkind: adr\r\n---\r\n\r\nПривет 😀 KEY\r\n");
  writeFileSync(path, raw);
  refreshMarkdownPilot(f.root);
  const hit = search(f, "KEY").hits[0];
  const ref = evidenceReference(hit);
  assert.deepEqual([hit.start, hit.end, hit.line], [23, 44, 5]);
  assert.equal(raw.subarray(hit.start, hit.end).toString("utf8"), "Привет 😀 KEY");
  const result = resolveMarkdownPilot(f.root, ref);
  assert.deepEqual(result, {
    hit,
    original: {
      path: initial,
      text: raw.toString("utf8").replaceAll("\r\n", "\n"),
      from: { line: 4, ch: 0 },
      to: { line: 4, ch: 13 },
    },
  });
  const { path: relativePath, from, to } = result.original;
  const cli = spawnSync(process.execPath, ["tools/markdown-pilot.mjs", "--resolve", f.root], {
    input: JSON.stringify(ref),
    encoding: "utf8",
    timeout: 5000,
  });
  if (supportedRuntime()) {
    assert.equal(cli.status, 0, cli.stderr);
    assert.deepEqual(JSON.parse(cli.stdout), { hit, target: { path: relativePath, from, to } });
  } else {
    assert.equal(cli.status, 1);
    assert.equal(cli.stdout, "");
    assert.match(cli.stderr, /Markdown pilot failed/u);
  }
  for (const bad of [
    { ...ref, path: "../private.md" },
    { ...ref, excerpt: hit.excerpt },
    { ...ref, sourceId: "g01" },
    { ...ref, start: -1 },
    { ...ref, end: 65537 },
  ])
    assert.throws(() => resolveMarkdownPilot(f.root, bad), /invalid-evidence-reference/u);
  for (const bad of [
    { ...ref, sourceId: "00000000-0000-4000-8000-000000000001" },
    { ...ref, revision: "a".repeat(64) },
    { ...ref, id: "h2" },
    { ...ref, end: ref.end - 1 },
  ])
    assert.throws(() => resolveMarkdownPilot(f.root, bad), /evidence-unavailable/u);
  writeFileSync(path, "changed KEY\n");
  assert.throws(() => resolveMarkdownPilot(f.root, ref), /evidence-unavailable/u);
});

test("resolver follows only reconciled moves and refuses catalogue-only retirement with unchanged bytes", (t) => {
  const f = fixture(t);
  const hit = search(f, "REQ-17").hits[0];
  const ref = evidenceReference(hit);
  const nextPath = "Перемещено.md";
  renameSync(join(f.sources, initial), join(f.sources, nextPath));
  assert.throws(() => resolveMarkdownPilot(f.root, ref), /evidence-unavailable/u);
  saveCatalog(f.catalog, [{ id: ref.sourceId, pathKey: nextPath }]);
  assert.throws(() => resolveMarkdownPilot(f.root, ref), /evidence-unavailable/u);
  refreshMarkdownPilot(f.root);
  const moved = resolveMarkdownPilot(f.root, ref);
  assert.equal(moved.original.path, nextPath);
  assert.deepEqual(moved.hit, { ...hit, sourcePath: nextPath });
  saveCatalog(f.catalog, []);
  assert.throws(() => resolveMarkdownPilot(f.root, ref), /evidence-unavailable/u);
  refreshMarkdownPilot(f.root);
  assert.throws(() => resolveMarkdownPilot(f.root, ref), /evidence-unavailable/u);
  assert.notEqual(search(f, "REQ-17").hits[0].sourceId, ref.sourceId);
  rmSync(f.catalog);
  assert.throws(() => resolveMarkdownPilot(f.root, ref));
});
