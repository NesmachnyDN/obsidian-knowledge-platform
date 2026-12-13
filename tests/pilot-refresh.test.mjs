import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { preparePilot, refreshPilot } from "../tools/pilot-stage.mjs";
import { cli, session } from "./support/observed-session.mjs";

function fixture(t) {
  const f = preparePilot();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  return f;
}

function generation(f, id, revision) {
  const view = persistentFixtureView(f.db, "public");
  try {
    assert.equal(view.describe(id).revision, revision);
    return view.stage(id, revision).generation;
  } finally {
    view.close();
  }
}

test("refresh edits and deletions in the one existing index without reprocessing unchanged revisions", async (t) => {
  const f = fixture(t);
  const path = join(f.sources, "g18.md");
  const original = readFileSync(path);
  const before = generation(f, "g18", sourceDigest(original));
  const other = sourceDigest(readFileSync(join(f.sources, "g01.md")));
  const unchanged = generation(f, "g01", other);
  assert.deepEqual(refreshPilot(f.root).changes, {
    processed: 0,
    removed: 0,
    unchanged: 4,
    absent: 0,
  });
  const c = session(t, f.root);
  await c.ready;
  const q = { term: "UTF8-ANCHOR", predicate: null, limit: 5 };
  assert.equal((await c.search(q)).hits[0].sourceId, "g18");
  const edited = Buffer.from("REFRESH-TOKEN\n");
  writeFileSync(path, edited);
  writeFileSync(join(f.sources, "g03.md"), "REFRESH-TOKEN\n");
  assert.equal((await c.search(q)).hits.length, 0);
  const edit = refreshPilot(f.root);
  assert.deepEqual(edit.changes, { processed: 1, removed: 0, unchanged: 3, absent: 0 });
  const query = { ...q, term: "REFRESH-TOKEN" };
  const result = await c.search(query);
  assert.deepEqual(result.hits, cli(f, "public", query).hits);
  assert.deepEqual(
    result.hits.map((hit) => hit.sourceId),
    ["g18"],
  );
  const updated = generation(f, "g18", sourceDigest(edited));
  assert.notEqual(updated, before);
  assert.equal(generation(f, "g01", other), unchanged);
  assert.equal(refreshPilot(f.root).changes.processed, 0);
  assert.equal(generation(f, "g18", sourceDigest(edited)), updated);
  rmSync(path);
  const deletion = refreshPilot(f.root);
  assert.deepEqual(deletion.changes, { processed: 0, removed: 1, unchanged: 3, absent: 0 });
  assert.equal(deletion.summary.freshness.unverified, 1);
  assert.equal((await c.search(query)).hits.length, 0);
  const view = persistentFixtureView(f.db, "public");
  try {
    assert.equal(view.describe("g18"), null);
    assert.deepEqual(view.search(query.term), []);
  } finally {
    view.close();
  }
  assert.equal(refreshPilot(f.root).changes.absent, 1);
  writeFileSync(path, original);
  assert.equal(refreshPilot(f.root).changes.processed, 1);
  assert.notEqual(generation(f, "g18", sourceDigest(original)), before);
  assert.deepEqual((await c.search(q)).hits, cli(f, "public", q).hits);
  await c.close();
});

test("refresh resumes a pending revision and rejects a different catalog before mutation", (t) => {
  const f = fixture(t);
  const path = join(f.sources, "g18.md");
  const edited = Buffer.from("PENDING-REFRESH\n");
  writeFileSync(path, edited);
  const revision = sourceDigest(edited);
  const view = persistentFixtureView(f.db, "public");
  let pending;
  try {
    pending = view.stage("g18", revision).generation;
  } finally {
    view.close();
  }
  const manifest = join(f.root, "catalog.json");
  const raw = readFileSync(manifest);
  writeFileSync(manifest, JSON.stringify({ catalog: f.catalog.slice(1) }));
  assert.throws(() => refreshPilot(f.root), /BAD_REQUEST/u);
  assert.equal(generation(f, "g18", revision), pending);
  writeFileSync(manifest, raw);
  assert.equal(refreshPilot(f.root).changes.processed, 1);
  assert.equal(generation(f, "g18", revision), pending);
  assert.throws(() => refreshPilot("/not-a-fixture"), /BAD_REQUEST/u);
});

test("refresh refuses unplanned index entries and a changed source path", (t) => {
  const f = fixture(t);
  const path = join(f.sources, "g18.md");
  const original = readFileSync(path);
  const revision = sourceDigest(original);
  const view = persistentFixtureView(f.db, "public");
  try {
    const other = view.stage("g20", revision);
    assert.throws(() => refreshPilot(f.root), /BAD_REQUEST/u);
    assert.equal(view.remove("g20", other.generation), true);
    const current = view.stage("g18", revision);
    assert.ok(view.rename("g18", current.generation, "g21", () => original));
    assert.throws(() => refreshPilot(f.root), /fixture-path-mismatch/u);
    assert.equal(view.describe("g18").sourcePath, "g21");
    rmSync(path);
    assert.throws(() => refreshPilot(f.root), /fixture-path-mismatch/u);
    assert.equal(view.describe("g18").sourcePath, "g21");
  } finally {
    view.close();
  }
});

test("pilot refresh CLI preserves the pinned runtime admission", (t) => {
  const f = fixture(t);
  const result = spawnSync(process.execPath, ["tools/pilot-stage.mjs", "--refresh", f.root], {
    encoding: "utf8",
    timeout: 5000,
  });
  if (supportedRuntime()) {
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).changes.unchanged, 4);
  } else {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Pilot refresh failed/u);
  }
});
