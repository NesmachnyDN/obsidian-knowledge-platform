import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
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
import {
  persistentFixtureView,
  persistentMarkdownView,
  readMarkdownView,
} from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { MD_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { loadCatalog, saveCatalog } from "../tools/internal/markdown-catalog.mjs";
import {
  prepareMarkdownPilot,
  refreshMarkdownPilot,
  resolveMarkdownPilot,
  searchMarkdownPilot,
  searchVerifiedMarkdownCandidates,
} from "../tools/markdown-pilot.mjs";

const initial = "Архитектура/Решение 17.md";
const q = (term, predicate = null) => ({ term, predicate, limit: 5 });
function fixture(t) {
  const f = prepareMarkdownPilot();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  return f;
}
// Only the test's owned disposable derived index, after every connection closes.
function discardDerived(f) {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(f.db + suffix, { force: true });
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
  // Read-only SQLite may retain WAL/SHM. Force a deterministic orphan witness
  // if this SQLite build cleaned them; never treat orphan state as rebuildable.
  if (!existsSync(f.db + "-wal") && !existsSync(f.db + "-shm"))
    writeFileSync(f.db + "-wal", "", { flag: "wx", mode: 0o600 });
  const authority = readFileSync(f.catalog);
  assert.throws(() => search(f, "REQ-17"), /orphan-index-sidecar/u);
  assert.throws(() => refreshMarkdownPilot(f.root), /orphan-index-sidecar/u);
  assert.deepEqual(readFileSync(f.catalog), authority);
  discardDerived(f);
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
  for (const mode of ["--search", "--search-verified"]) {
    const result = spawnSync(process.execPath, ["tools/markdown-pilot.mjs", mode, f.root], {
      input: JSON.stringify(q("REQ-17")),
      encoding: "utf8",
      timeout: 5000,
    });
    if (supportedRuntime()) {
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(
        JSON.parse(result.stdout),
        mode === "--search"
          ? search(f, "REQ-17")
          : searchVerifiedMarkdownCandidates(f.root, q("REQ-17")),
      );
    } else {
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, /Markdown pilot failed/u);
    }
  }
  const restricted = persistentMarkdownView(f.db, "restricted");
  try {
    restricted.stage("a8d7e87a-7279-43db-a3cf-7e98de0d1cb3", "a".repeat(64), undefined, "other.md");
  } finally {
    restricted.close();
  }
  assert.throws(() => refreshMarkdownPilot(f.root), /invalid-markdown-index/u);
  assert.throws(() => search(f, "REQ-17"), /invalid-markdown-index/u);
  discardDerived(f);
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

test("single canonical coverage scan preserves complete reports and current search parity", (t) => {
  const f = fixture(t);
  const partial = "Partial.md",
    empty = "Empty.md",
    stale = "Stale.md",
    missing = "Missing.md";
  writeFileSync(join(f.sources, partial), "---\nvalue: {nested: 2}\n---\nREQ-17\n");
  writeFileSync(join(f.sources, empty), "  \n");
  writeFileSync(join(f.sources, stale), "REQ-17\n");
  writeFileSync(join(f.sources, missing), "REQ-17\n");
  refreshMarkdownPilot(f.root);
  writeFileSync(join(f.sources, stale), "Changed\n");
  rmSync(join(f.sources, missing));
  const unplanned = "00000000-0000-4000-8000-000000000001";
  const view = persistentMarkdownView(f.db, "public");
  try {
    view.stage(unplanned, "a".repeat(64), MD_PROFILE, "Not registered.md");
    const plan = {
      sources: loadCatalog(f.catalog).map((entry) => ({
        ...entry,
        profile: MD_PROFILE,
        revision:
          entry.pathKey === missing
            ? null
            : sourceDigest(readFileSync(join(f.sources, entry.pathKey))),
      })),
      excluded: 1,
    };
    const report = view.current(plan);
    const result = view.current(plan, q("REQ-17"));
    assert.deepEqual(result, search(f, "REQ-17"));
    assert.deepEqual(result.summary, report.summary);
    assert(!Object.hasOwn(result, "sources"));
    assert.deepEqual(report.summary.outcomes, {
      pending: 2,
      complete: 1,
      partial: 1,
      empty: 1,
      failed: 0,
      unsupported: 0,
    });
    assert.deepEqual(report.summary.freshness, { current: 3, stale: 1, unverified: 1 });
    assert.equal(report.summary.unplanned, 1);
    assert.equal(report.sources.length, 5);
    assert.equal(
      report.sources.find((row) => row.pathKey === partial).reason,
      "unsupported-property",
    );
    assert.equal(report.sources.find((row) => row.pathKey === stale).reason, "identity-mismatch");
    assert.equal(
      report.sources.find((row) => row.pathKey === missing).reason,
      "revision-unverified",
    );
    assert.deepEqual(
      new Set(result.hits.map((hit) => hit.sourcePath)),
      new Set([initial, partial]),
    );
    assert(!Object.hasOwn(view.indexedSources()[0], "detail"));
  } finally {
    view.close();
  }
});

test("coverage refuses malformed or foreign unplanned rows even for nonmatching queries and releases its read transaction", (t) => {
  const f = fixture(t);
  const id = "00000000-0000-4000-8000-000000000001";
  const view = persistentMarkdownView(f.db, "public");
  const sql = new DatabaseSync(f.db);
  const reader = readMarkdownView(f.db, "public");
  try {
    view.stage(id, "a".repeat(64), MD_PROFILE, "Unplanned.md");
    const base = sql.prepare("SELECT * FROM source WHERE id=?").get(id);
    const plan = {
      sources: [
        {
          id: identities(f).get(initial),
          pathKey: initial,
          profile: MD_PROFILE,
          revision: sourceDigest(readFileSync(join(f.sources, initial))),
        },
      ],
      excluded: 1,
    };
    const ref = evidenceReference(search(f, "REQ-17").hits[0]);
    for (const [field, invalid] of [
      ["id", "g01"],
      ["path_key", "../bad.md"],
      ["rev", "bad"],
      ["profile", PDF_PROFILE],
      ["generation", "bad"],
      ["scope", "restricted"],
    ]) {
      // Field names are a fixed local test list; this models a corrupted/unplanned index row.
      sql.prepare(`UPDATE source SET ${field}=? WHERE id=?`).run(invalid, id);
      assert.throws(() => view.current(plan, q("NEVER-MATCH")), /invalid-markdown-index/u);
      assert.throws(() => view.current(plan), /invalid-markdown-index/u);
      assert.throws(() => search(f, "NEVER-MATCH"), /invalid-markdown-index/u);
      assert.throws(
        () => searchVerifiedMarkdownCandidates(f.root, q("NEVER-MATCH")),
        /invalid-markdown-index/u,
      );
      assert.throws(() => resolveMarkdownPilot(f.root, ref), /invalid-markdown-index/u);
      assert.throws(
        () => reader.resolve(ref, () => assert.fail("invalid index must not read")),
        /invalid-markdown-index/u,
      );
      sql
        .prepare(`UPDATE source SET ${field}=? WHERE id=?`)
        .run(base[field], field === "id" ? invalid : id);
      assert.equal(view.current(plan, q("REQ-17")).hits.length, 1);
      assert.equal(reader.current(plan, q("REQ-17")).hits.length, 1);
    }
  } finally {
    reader.close();
    sql.close();
    view.close();
  }
});

test("Markdown pilot read capability is SQLite read-only and preserves canonical parity", (t) => {
  const f = fixture(t);
  const raw = readFileSync(join(f.sources, initial));
  const id = identities(f).get(initial);
  const plan = {
    sources: [{ id, pathKey: initial, revision: sourceDigest(raw), profile: MD_PROFILE }],
    excluded: 1,
  };
  const writer = persistentMarkdownView(f.db, "public");
  let report, result;
  try {
    report = writer.current(plan);
    result = writer.current(plan, q("REQ-17"));
  } finally {
    writer.close();
  }
  const dbBefore = sourceDigest(readFileSync(f.db));
  const catalogBefore = sourceDigest(readFileSync(f.catalog));
  // Inspect the actual connection used by the capability. A write attempt is
  // enclosed in a rollback transaction so a regression cannot leave test data.
  let attempts = 0;
  const prepare = DatabaseSync.prototype.prepare;
  const probe = t.mock.method(DatabaseSync.prototype, "prepare", function (sql) {
    if (sql === "PRAGMA journal_mode") {
      this.exec("BEGIN");
      try {
        assert.throws(() => this.exec("CREATE TABLE readonly_probe(x)"), /readonly|read-only/u);
        attempts++;
      } finally {
        this.exec("ROLLBACK");
      }
    }
    return prepare.call(this, sql);
  });
  const view = readMarkdownView(f.db, "public");
  try {
    assert.deepEqual(Object.keys(view).sort(), [
      "close",
      "current",
      "resolve",
      "verifiedCandidates",
    ]);
    assert.deepEqual(view.current(plan), report);
    assert.deepEqual(view.current(plan, q("REQ-17")), result);
    const hit = result.hits[0];
    assert.deepEqual(
      view.resolve(evidenceReference(hit), (path) => {
        assert.equal(path, initial);
        return raw;
      }),
      hit,
    );
    assert.throws(
      () =>
        view.resolve(
          {
            sourceId: id,
            revision: sourceDigest(raw),
            id: "p1l1",
            profile: PDF_PROFILE,
            locator: { page: 1, line: 1 },
          },
          () => assert.fail("non-Markdown read"),
        ),
      /invalid-evidence-reference/u,
    );
    assert.deepEqual(search(f, "REQ-17"), result);
    assert.deepEqual(resolveMarkdownPilot(f.root, evidenceReference(hit)).hit, hit);
    assert.deepEqual(searchVerifiedMarkdownCandidates(f.root, q("REQ-17")).hits, result.hits);
    assert.equal(attempts, 4);
  } finally {
    view.close();
    probe.mock.restore();
  }
  assert.equal(sourceDigest(readFileSync(f.db)), dbBefore);
  assert.equal(sourceDigest(readFileSync(f.catalog)), catalogBefore);
});

test("read capability rejects a bound or non-WAL index and never creates a missing database", (t) => {
  const f = fixture(t);
  const catalogBefore = readFileSync(f.catalog);
  const sql = new DatabaseSync(f.db);
  try {
    sql.exec("CREATE TABLE fixture_binding(singleton INTEGER)");
    assert.throws(() => readMarkdownView(f.db, "public"), /invalid-binding/u);
    assert.throws(() => search(f, "REQ-17"), /invalid-binding/u);
    sql.exec("DROP TABLE fixture_binding");
    assert.equal(sql.prepare("PRAGMA journal_mode=DELETE").get().journal_mode, "delete");
  } finally {
    sql.close();
  }
  assert.throws(() => readMarkdownView(f.db, "public"), /invalid-markdown-index/u);
  assert.throws(() => search(f, "REQ-17"), /invalid-markdown-index/u);
  discardDerived(f);
  assert.throws(() => readMarkdownView(f.db, "public"));
  assert(!existsSync(f.db));
  assert.deepEqual(readFileSync(f.catalog), catalogBefore);
});

test("refresh does not stage verified unchanged rows, but processes pending and changed revisions", (t) => {
  const f = fixture(t);
  const other = "Other.md";
  writeFileSync(join(f.sources, other), "OTHER-17\n");
  refreshMarkdownPilot(f.root);
  const before = metadata(f);
  const id = identities(f).get(initial);
  const originalRow = rowId(f, id);
  const exec = DatabaseSync.prototype.exec;
  let writes = 0;
  const probe = t.mock.method(DatabaseSync.prototype, "exec", function (sql) {
    if (sql === "BEGIN IMMEDIATE") writes++;
    return exec.call(this, sql);
  });
  try {
    const same = refreshMarkdownPilot(f.root);
    assert.deepEqual(same.changes, { processed: 0, unchanged: 2, removed: 0, moved: 0 });
    assert.equal(writes, 0);
    assert.deepEqual(metadata(f), before);
    assert.equal(rowId(f, id), originalRow);
    const raw = Buffer.from("PENDING-17\n");
    writeFileSync(join(f.sources, other), raw);
    const writer = persistentMarkdownView(f.db, "public");
    try {
      const otherId = identities(f).get(other);
      const pending = writer.stage(otherId, sourceDigest(raw), MD_PROFILE, other);
      assert.equal(pending.outcome, "pending");
      assert.equal(search(f, "OTHER-17").hits.length, 0);
      // A matching pending revision with an active claim must not be skipped
      // or stolen. The exact owner can still complete its original claim.
      assert(
        writer.replace(otherId, pending.generation, () => {
          assert.throws(() => refreshMarkdownPilot(f.root), /refresh-not-ready/u);
          assert.equal(search(f, "PENDING-17").hits.length, 0);
          return raw;
        }),
      );
      const next = Buffer.from("RECOVER-17\n");
      writeFileSync(join(f.sources, other), next);
      const vacant = writer.stage(otherId, sourceDigest(next), MD_PROFILE, other);
      writes = 0;
      const recovered = refreshMarkdownPilot(f.root);
      assert.deepEqual(recovered.changes, { processed: 1, unchanged: 1, removed: 0, moved: 0 });
      assert.equal(writes, 3);
      assert.equal(metadata(f).find((row) => row.id === otherId).generation, vacant.generation);
      assert.equal(search(f, "RECOVER-17").hits[0].sourceId, otherId);
    } finally {
      writer.close();
    }
    assert.deepEqual(
      metadata(f).find((row) => row.id === id),
      before.find((row) => row.id === id),
    );
    assert.equal(rowId(f, id), originalRow);
    writes = 0;
    const moved = "Moved.md";
    renameSync(join(f.sources, initial), join(f.sources, moved));
    const renamed = refreshMarkdownPilot(f.root, { from: initial, to: moved });
    assert.deepEqual(renamed.changes, { processed: 0, unchanged: 1, removed: 0, moved: 1 });
    assert.equal(writes, 1);
    assert.equal(rowId(f, id), originalRow);
    assert.equal(search(f, "REQ-17").hits[0].sourcePath, moved);
  } finally {
    probe.mock.restore();
  }
});

test("verified candidates are explicitly non-exhaustive and verify only selected originals", (t) => {
  const f = fixture(t);
  const path = join(f.sources, initial);
  const candidate = (term, predicate = null) =>
    searchVerifiedMarkdownCandidates(f.root, q(term, predicate));
  const prop = { key: "kind", type: "string", value: "adr" };
  const baseline = search(f, "REQ-17", prop).hits;
  assert.deepEqual(candidate("REQ-17", prop), {
    basis: "verified-index-candidates",
    corpusFreshness: "unverified",
    completeWithinPlan: false,
    hits: baseline,
    withheld: 0,
  });
  assert.deepEqual(candidate("REQ-17", { ...prop, value: "other" }).hits, []);
  writeFileSync(join(f.sources, "New.md"), "NEW-17\n");
  const unseen = candidate("NEW-17");
  assert.deepEqual(unseen.hits, []);
  assert.equal(unseen.corpusFreshness, "unverified");
  assert.equal(unseen.completeWithinPlan, false);
  refreshMarkdownPilot(f.root);
  assert.equal(candidate("NEW-17").hits.length, 1);
  // Unrelated unsafe original is not traversed in the bounded candidate mode;
  // it cannot contribute to a current corpus-completeness claim.
  const other = join(f.sources, "New.md");
  rmSync(other);
  symlinkSync(path, other);
  assert.deepEqual(candidate("REQ-17", prop).hits, baseline);
  assert.throws(() => candidate("NEW-17"), /invalid-markdown-entry/u);
  assert.throws(() => search(f, "REQ-17"), /invalid-markdown-entry/u);
  rmSync(other);
  writeFileSync(other, "NEW-17\n");
  const original = readFileSync(path);
  writeFileSync(path, "changed REQ-17\n");
  assert.deepEqual(candidate("REQ-17").hits, []);
  assert.equal(candidate("REQ-17").withheld, 1);
  assert.equal(candidate("changed").completeWithinPlan, false);
  refreshMarkdownPilot(f.root);
  assert.equal(candidate("changed").hits[0].sourceId, baseline[0].sourceId);
  const moved = "Moved.md";
  renameSync(path, join(f.sources, moved));
  assert.equal(candidate("changed").withheld, 1);
  refreshMarkdownPilot(f.root, { from: initial, to: moved });
  assert.equal(candidate("changed").hits[0].sourcePath, moved);
  rmSync(join(f.sources, moved));
  assert.equal(candidate("changed").withheld, 1);
  refreshMarkdownPilot(f.root);
  assert.equal(candidate("changed").withheld, 0);
  writeFileSync(join(f.sources, moved), original);
  refreshMarkdownPilot(f.root);
  assert.notEqual(candidate("REQ-17").hits[0].sourceId, baseline[0].sourceId);
});

test("candidate limit bounds original reads and denies forged coordinates or evidence", (t) => {
  const f = fixture(t);
  const raw = readFileSync(join(f.sources, initial));
  for (const name of ["A.md", "B.md", "C.md"]) writeFileSync(join(f.sources, name), raw);
  refreshMarkdownPilot(f.root);
  const admitted = new Map(loadCatalog(f.catalog).map(({ id, pathKey }) => [id, pathKey]));
  const view = readMarkdownView(f.db, "public");
  const sql = new DatabaseSync(f.db);
  const request = { ...q("REQ-17"), limit: 2 };
  try {
    let reads = 0;
    const result = view.verifiedCandidates(admitted, request, (key) => {
      reads++;
      return readFileSync(join(f.sources, key));
    });
    assert.equal(reads, 2);
    assert.deepEqual(result.hits, searchMarkdownPilot(f.root, request).hits);
    const selected = result.hits[0];
    // Unadmitted catalogue coordinates never grant a physical read.
    const mismatched = new Map([[selected.sourceId, "Unknown.md"]]);
    assert.deepEqual(
      view.verifiedCandidates(mismatched, request, () => assert.fail("unadmitted read")),
      { hits: [], withheld: 0 },
    );
    sql.prepare("UPDATE evidence SET start=start+1 WHERE source=?").run(selected.sourceId);
    const altered = view.verifiedCandidates(admitted, request, (key) =>
      readFileSync(join(f.sources, key)),
    );
    assert.equal(altered.withheld, 1);
    assert(!altered.hits.some((hit) => hit.sourceId === selected.sourceId));
  } finally {
    sql.close();
    view.close();
  }
});

test("candidate reads refuse links and authority replacement before disclosure", (t) => {
  const f = fixture(t);
  const path = join(f.sources, initial);
  const raw = readFileSync(path);
  const candidate = () => searchVerifiedMarkdownCandidates(f.root, q("REQ-17"));
  rmSync(path);
  symlinkSync(join(f.sources, "missing.md"), path);
  assert.throws(candidate, /invalid-markdown-entry/u);
  rmSync(path);
  writeFileSync(path, raw);
  const extra = join(f.sources, "Hard.md");
  linkSync(path, extra);
  assert.throws(candidate, /invalid-fixture-file/u);
  rmSync(extra);
  const parent = join(f.sources, "Архитектура");
  const moved = join(f.sources, "Other");
  renameSync(parent, moved);
  symlinkSync(moved, parent);
  assert.throws(candidate, /invalid-markdown-directory/u);
  rmSync(parent);
  renameSync(moved, parent);
  const prepare = DatabaseSync.prototype.prepare;
  const probe = t.mock.method(DatabaseSync.prototype, "prepare", function (sql) {
    if (sql === "PRAGMA journal_mode") saveCatalog(f.catalog, loadCatalog(f.catalog));
    return prepare.call(this, sql);
  });
  try {
    assert.throws(candidate, /REVOKED/u);
  } finally {
    probe.mock.restore();
  }
  assert.equal(candidate().hits.length, 1);
});
