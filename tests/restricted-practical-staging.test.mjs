import assert from "node:assert/strict";
import fs, {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { MD_SCALE_PROFILE, MD_SCALE_DESCRIPTOR } from "../core/extraction-profile.mjs";
import { MAX_SOURCES, MAX_CORPUS_BYTES } from "../core/source-primitives.mjs";
import { persistentPracticalView, readPracticalNamedView } from "../core/fixture-lifecycle.mjs";
import {
  bindNamedPilotAuthority,
  bindRestrictedAuthorityAsync,
} from "../tools/internal/named-pilot-authority.mjs";
import { spawnOwnedWorker } from "../tools/internal/owned-reader-launch.mjs";
import { ownMaintenanceChild } from "../tools/internal/markdown-maintenance-child.mjs";
import {
  validMaintenanceReply,
  validMaintenanceOversized,
} from "../tools/internal/markdown-maintenance-protocol.mjs";
import { bindNamedMixedObservedChild } from "../tools/internal/markdown-observed-session.mjs";
import { RESTRICTED_PRACTICAL_MODE } from "../tools/internal/mixed-pilot-mode.mjs";
import { PRACTICAL_COORDINATES } from "../core/source-coordinates.mjs";
import { enableOrdinary } from "../tools/internal/ordinary-grant.mjs";
import {
  maintainRestrictedMarkdown,
  openRestrictedPracticalMarkdownReader,
  refreshRestrictedPracticalMarkdown,
  refreshSelectedRestrictedPracticalMarkdown,
} from "../tools/internal/candidate-named-mixed.mjs";

for (const selected of [false, true]) {
  test(`restricted ${selected ? "selected" : "full"} staging rolls back on actual late grant removal`, async (t) => {
    const { vault, notes } = context(t);
    const keys = ["First.md", "Second.md"];
    const put = (text) => keys.forEach((key, i) => writeFileSync(join(notes, key), text + i));
    if (selected) put("OLDMARKER");
    const root = await enableOrdinary(vault, "Notes", MD_SCALE_PROFILE);
    let token = practicalToken(root);
    if (selected) token = (await refreshRestrictedPracticalMarkdown(root, token)).token;
    put("NEWMARKER");
    const peer = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
    try {
      const sources = peer.prepare("SELECT id,rev,outcome FROM source ORDER BY id");
      const evidence = peer.prepare("SELECT source,body FROM evidence ORDER BY source,unit");
      const before = [sources.all(), evidence.all()];
      const statements = Object.getPrototypeOf(sources);
      const run = statements.run;
      let writes = 0;
      t.mock.method(statements, "run", function (...args) {
        const result = run.apply(this, args);
        if (/\bINSERT\s+INTO\s+source\b/iu.test(this.sourceSQL) && ++writes === 2) {
          assert.deepEqual([sources.all(), evidence.all()], before);
          rmSync(join(root, "grant.json"));
        }
        return result;
      });
      const work = selected
        ? refreshSelectedRestrictedPracticalMarkdown(root, keys, token)
        : refreshRestrictedPracticalMarkdown(root, token);
      await assert.rejects(work);
      assert.equal(writes, 2);
      assert.deepEqual([sources.all(), evidence.all()], before);
      assert.throws(() => openRestrictedPracticalMarkdownReader(root, token));
    } finally {
      peer.close();
    }
  });
}

function context(t) {
  const cache = mkdtempSync("/tmp/okp-stage-");
  t.after(() => rmSync(cache, { force: true, recursive: true }));
  const old = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = cache;
  t.after(() => {
    if (old === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = old;
  });
  const vault = join(cache, "Vault");
  const notes = join(vault, "Notes");
  mkdirSync(notes, { recursive: true, mode: 0o700 });
  return { vault, notes };
}

function practicalToken(root) {
  const authority = bindNamedPilotAuthority(
    root,
    undefined,
    PRACTICAL_COORDINATES,
    undefined,
    undefined,
    MD_SCALE_PROFILE,
  );
  const token = authority.token;
  authority.close();
  return token;
}

test("restricted reconciliation pauses under disk pressure and reuses committed generations", async (t) => {
  const { vault, notes: source } = context(t);
  const query = { term: "TOKEN", predicate: null, limit: 5 };
  for (let i = 0; i < 35; i++)
    writeFileSync(join(source, `${i}.md`), `---\nrank: ${i}\n---\nTOKEN\n`);
  const root = await enableOrdinary(vault, "Notes", MD_SCALE_PROFILE);
  const initial = practicalToken(root);
  const peer = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
  t.after(() => peer.close());
  const committed = peer.prepare(
    "SELECT id,generation FROM source WHERE outcome='complete' ORDER BY id",
  );
  const statements = Object.getPrototypeOf(committed);
  const all = statements.all;
  const pages = [];
  t.mock.method(statements, "all", function (...args) {
    const rows = all.apply(this, args);
    if (this.sourceSQL.includes("id>? ORDER BY id LIMIT")) pages.push(rows.length);
    return rows;
  });
  const statfs = fs.statfsSync;
  const run = statements.run;
  let inserted = 0;
  t.mock.method(statements, "run", function (...args) {
    const result = run.apply(this, args);
    if (/\bINSERT\s+INTO\s+evidence\b/iu.test(this.sourceSQL)) inserted++;
    return result;
  });
  t.mock.method(fs, "statfsSync", (path, options) => {
    const stat = statfs(path, options);
    if (inserted === 18) stat.bavail = 0n;
    return stat;
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(
      refreshRestrictedPracticalMarkdown(root, initial),
      /index-storage-pressure/u,
    );
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  const checkpoint = committed.all();
  assert.equal(inserted, 18);
  assert.equal(peer.prepare("SELECT count(*) AS n FROM evidence").get().n, 17);
  assert.equal(checkpoint.length, 17);
  assert.deepEqual(pages, [0, 16, 16]);
  const token = practicalToken(root);
  const receipt = await refreshRestrictedPracticalMarkdown(root, token);
  assert.deepEqual(receipt.changes, { processed: 18, unchanged: 17, removed: 0, moved: 0 });
  assert.deepEqual(committed.all().slice(0, 17), checkpoint);
  assert.equal(receipt.summary.completeWithinPlan, true);
  const reader = openRestrictedPracticalMarkdownReader(root, token);
  try {
    const predicate = { key: "rank", type: "number", value: 34 };
    const { hits } = reader.search({ ...query, predicate });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].sourcePath, "34.md");
    assert.equal(hits[0].line, 4);
    assert.equal(hits[0].excerpt, "TOKEN");
    rmSync(join(source, "34.md"));
    assert.equal(reader.search({ ...query, predicate }).withheld, 1);
  } finally {
    reader.close();
  }
  const next = await refreshRestrictedPracticalMarkdown(root, token);
  assert.equal(next.changes.removed, 1);
  assert.equal(next.summary.planned, 34);
});

test("restricted coverage refuses a peer commit between pages", async (t) => {
  const { vault, notes } = context(t);
  for (let i = 0; i < 17; i++) writeFileSync(join(notes, i + ".md"), "TOKEN");
  const root = await enableOrdinary(vault, "Notes", MD_SCALE_PROFILE);
  await refreshRestrictedPracticalMarkdown(root, practicalToken(root));
  const db = join(root, "index.sqlite");
  const view = persistentPracticalView(db, "restricted");
  const peer = new DatabaseSync(db);
  try {
    const ids = view.indexedSources().map(({ id }) => id);
    assert.throws(() => view.indexedBatch(ids), /invalid-markdown-batch/u);
    assert.deepEqual(
      view.indexedPage("").map(({ id }) => id),
      ids.slice(0, 16),
    );
    let visited = 0;
    assert.throws(
      () =>
        view.visitIndexed(() => {
          if (++visited === 16)
            peer.prepare("UPDATE source SET rev=? WHERE id=?").run("0".repeat(64), ids[16]);
        }),
      /evidence-unavailable/u,
    );
    assert.equal(visited, 17);
    assert.equal(view.indexedBatch([ids[16]])[0].revision, "0".repeat(64));
  } finally {
    peer.close();
    view.close();
  }
});

const mode = "ordinary-practical-markdown";
const scratch = (root) => ({ TMPDIR: root, SQLITE_TMPDIR: root });

function worker(root, script, args) {
  const path = fileURLToPath(new URL("../tools/" + script, import.meta.url));
  return spawnOwnedWorker(process.execPath, path, root, args, scratch(root));
}

function maintain(root, request) {
  const child = worker(root, "markdown-maintenance-worker.mjs", [mode]);
  return ownMaintenanceChild(child, request, {
    ordinary: true,
    profile: MD_SCALE_PROFILE,
    timeoutMs: 240_000,
  }).done;
}

async function searchWorker(root, token, query) {
  const binding = await bindRestrictedAuthorityAsync(root, token);
  const child = worker(root, "markdown-read-worker.mjs", [RESTRICTED_PRACTICAL_MODE, token, mode]);
  const session = bindNamedMixedObservedChild(
    child,
    binding,
    undefined,
    true,
    "verified",
    RESTRICTED_PRACTICAL_MODE,
  );
  try {
    await session.ready;
    const result = await session.search(query);
    assert.equal(result.completeWithinPlan, false);
    assert.equal(result.corpusFreshness, "unverified");
    if (result.hits.length) {
      const [hit] = result.hits;
      const original = await session.original(hit);
      assert.equal(original.path, hit.sourcePath);
      await assert.rejects(binding.verifyHits([{ ...hit, sourcePath: "forged.md" }]), /REVOKED/u);
    }
    return result.hits;
  } finally {
    await session.close();
    binding.close();
  }
}

test("fixed workers reconcile and search beyond both synthetic ceilings", async (t) => {
  const { vault, notes } = context(t);
  const root = await enableOrdinary(vault, "Notes", MD_SCALE_PROFILE);
  const initial = practicalToken(root);
  const text = "Привет API_v2.17";
  const path = "nested/точный.md";
  mkdirSync(join(notes, "nested"));
  writeFileSync(join(notes, path), "---\nrank: 17\n---\n" + text);
  for (let i = 0; i < MAX_SOURCES; i++) writeFileSync(join(notes, i + ".md"), "API_v2.17");
  const large = ("x".repeat(127) + " ".repeat(896) + "\n").repeat(1024);
  assert.equal(large.length, MD_SCALE_DESCRIPTOR.maxBytes);
  for (let i = 0; i < 33; i++) writeFileSync(join(notes, "large" + i + ".md"), large);
  writeFileSync(join(notes, "over.md"), Buffer.alloc(large.length + 1));
  writeFileSync(join(notes, "ignored.pdf"), text);
  const request = { op: "reconcile", token: initial };
  const first = await maintain(root, request);
  const count = MAX_SOURCES + 34;
  assert.equal(first.result.outcomes.complete, count);
  assert.equal(first.result.oversized, 1);
  assert.equal(first.result.unsupported, 1);
  assert.equal(validMaintenanceReply(first, request, true), false);
  assert(validMaintenanceReply(first, request, true, MD_SCALE_PROFILE));
  assert.equal(validMaintenanceOversized(1, Number.MAX_SAFE_INTEGER, MD_SCALE_PROFILE), false);
  const db = join(root, "index.sqlite");
  assert.throws(() => readPracticalNamedView(db, "restricted"), /invalid-scale-index/u);
  assert.throws(() => persistentPracticalView(db, "restricted"), /invalid-scale-index/u);
  const peer = new DatabaseSync(db, { readOnly: true });
  t.after(() => peer.close());
  assert(peer.prepare("SELECT sum(bytes) AS n FROM source").get().n > MAX_CORPUS_BYTES);
  const source = peer.prepare("SELECT id,generation FROM source WHERE path_key=?");
  const unchanged = source.get("0.md");
  const original = source.get(path);
  const predicate = { key: "rank", type: "number", value: 17 };
  const query = { term: "API_v2.17", predicate, limit: 5 };
  const hits = await searchWorker(root, first.token, query);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].sourceId, original.id);
  assert.equal(hits[0].sourcePath, path);
  assert.equal(hits[0].line, 4);
  assert.equal(hits[0].excerpt, text);
  assert.equal(hits[0].end - hits[0].start, Buffer.byteLength(text));
  writeFileSync(join(notes, path), "Привет UPDATED-18");
  const selected = await maintain(root, { op: "selected", token: first.token, paths: [path] });
  assert.equal(selected.result.changes.processed, 1);
  assert.equal(source.get(path).id, original.id);
  assert.notEqual(source.get(path).generation, original.generation);
  const updated = await searchWorker(root, first.token, {
    ...query,
    term: "Привет",
    predicate: null,
  });
  assert.equal(updated[0].excerpt, "Привет UPDATED-18");
  rmSync(join(notes, path));
  const next = await maintain(root, { op: "reconcile", token: first.token });
  assert.equal(next.result.outcomes.complete, count - 1);
  assert.equal(source.get(path), undefined);
  assert.deepEqual(source.get("0.md"), unchanged);
  await assert.rejects(maintain(root, request), /MAINTENANCE_FAILED/u);
  assert.deepEqual(await searchWorker(root, next.token, query), []);
});

function bindScratch(t, root) {
  const previous = { TMPDIR: process.env.TMPDIR, SQLITE_TMPDIR: process.env.SQLITE_TMPDIR };
  Object.assign(process.env, scratch(root));
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test("operational snapshot fails closed and resumes committed generations", async (t) => {
  const { vault, notes } = context(t);
  const root = await enableOrdinary(vault, "Notes", MD_SCALE_PROFILE);
  bindScratch(t, root);
  const token = practicalToken(root);
  const catalog = join(root, "identity.json");
  const initial = readFileSync(catalog);
  for (let i = 0; i < 19; i++) writeFileSync(join(notes, i + ".md"), "TOKEN");
  const statfs = fs.statfsSync;
  t.mock.method(fs, "statfsSync", (path, options) => ({
    ...statfs(path, options),
    bavail: 0n,
  }));
  syncBuiltinESMExports();
  try {
    await assert.rejects(maintainRestrictedMarkdown(root, token), /index-storage-pressure/u);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.deepEqual(readFileSync(catalog), initial);
  process.env.SQLITE_TMPDIR = notes;
  await assert.rejects(maintainRestrictedMarkdown(root, token), /invalid-catalog-scratch/u);
  process.env.SQLITE_TMPDIR = root;
  const escape = join(notes, "escape.md");
  symlinkSync(join(vault, "outside.md"), escape);
  await assert.rejects(maintainRestrictedMarkdown(root, token), /invalid-markdown-entry/u);
  rmSync(escape);
  assert.deepEqual(readFileSync(catalog), initial);
  const controller = new AbortController();
  const peer = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
  t.after(() => peer.close());
  const committed = peer.prepare(
    "SELECT id,generation FROM source WHERE outcome='complete' ORDER BY id",
  );
  const statements = Object.getPrototypeOf(committed);
  const run = statements.run;
  const all = statements.all;
  const pages = [];
  t.mock.method(statements, "all", function (...args) {
    const rows = all.apply(this, args);
    if (this.sourceSQL.includes("ORDER BY") && this.sourceSQL.includes("LIMIT ?"))
      pages.push(rows.length);
    return rows;
  });
  let inserted = 0;
  t.mock.method(statements, "run", function (...args) {
    const result = run.apply(this, args);
    if (this.sourceSQL.includes("INSERT INTO evidence") && ++inserted === 3)
      controller.abort(Error("interrupted"));
    return result;
  });
  try {
    await assert.rejects(maintainRestrictedMarkdown(root, token, undefined, controller.signal));
  } finally {
    t.mock.restoreAll();
  }
  assert(pages.includes(16));
  assert(pages.every((length) => length <= 16));
  const checkpoint = committed.all();
  assert.equal(checkpoint.length, 2);
  const current = practicalToken(root);
  const resumed = await maintainRestrictedMarkdown(root, current);
  assert.equal(resumed.changes.unchanged, 2);
  assert.equal(resumed.changes.processed, 17);
  assert.deepEqual(committed.all().slice(0, 2), checkpoint);
  assert.equal(resumed.token, current);
  assert.equal(resumed.summary.completeWithinPlan, true);
  writeFileSync(join(notes, "bad.md"), Buffer.from([255]));
  writeFileSync(join(notes, "unknown.pdf"), "TOKEN");
  const incomplete = await maintainRestrictedMarkdown(root, current);
  assert.equal(incomplete.summary.outcomes.failed, 1);
  assert.equal(incomplete.unsupported, 1);
  assert.equal(incomplete.summary.completeWithinPlan, false);
  rmSync(join(root, "grant.json"));
  await assert.rejects(maintainRestrictedMarkdown(root, incomplete.token));
  assert.throws(() => openRestrictedPracticalMarkdownReader(root, incomplete.token, true));
});
