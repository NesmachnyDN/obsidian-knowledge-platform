import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import fs, { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { discoverCopied } from "../tools/internal/copied-discovery.mjs";
import { restrictedWorkBudget } from "../tools/internal/markdown-maintenance-protocol.mjs";
import { writeCopiedCorpus } from "../tools/internal/candidate-named-mixed.mjs";
import { openCopiedCorpusReader } from "../tools/internal/copied-corpus.mjs";
import { q } from "./support/markdown-pilot.mjs";
import {
  corpus,
  context,
  preparePrivateCopy,
  expireDiscovery,
  measureWindow,
  withDatabase,
} from "./support/copied-corpus.mjs";

test("generation discovery on the 1002-source mixed fixture retains search and processes only changes", async (t) => {
  const { root, notes, run, adapters, calls } = await corpus(t);
  for (let i = 0; i < 1000; i++)
    writeFileSync(join(notes, i + ".md"), (i === 0 ? "---\nflag: true\n---\n" : "") + "WARMTEST");
  const hash = (data) => createHash("sha256").update(data).digest("hex");
  const manifest = readdirSync(notes)
    .sort()
    .map((name) => [name, hash(readFileSync(join(notes, name)))]);
  assert.equal(
    hash(JSON.stringify(manifest)),
    "19f5fde988bcbfee91d0baea22b774d1f139f2759921058c846ff5db82a9fab4",
  );
  const initial = await run();
  const { token } = initial;
  const queries = [
    q("WARMTEST"),
    q("PAGE-TWO-42"),
    q("REPEAT-DOCX-142"),
    q("WARMTEST", { key: "flag", type: "boolean", value: true }),
    q("NOMATCH"),
  ];
  const search = (reader) => queries.map((query) => reader.search(query, "verified", true));
  const plan = (retire) =>
    writeCopiedCorpus(
      root,
      token,
      undefined,
      restrictedWorkBudget(),
      adapters,
      discoverCopied,
      false,
      retire,
    );
  const control = measureWindow(t, root, "unchanged control");
  const expected = await run(token);
  const reader = openCopiedCorpusReader(root, token);
  const before = search(reader);
  control();
  assert.deepEqual(
    before.map((reply) => reply.hits.length),
    [5, 1, 3, 1, 0],
  );
  const generations = () =>
    withDatabase(root, "index.sqlite", true, (db) =>
      db
        .prepare("SELECT id, generation, rev FROM source WHERE path_key <> '0.md' ORDER BY id")
        .all(),
    );
  const unchanged = generations();
  const warm = measureWindow(t, root, "retained unchanged");
  assert.deepEqual(await plan(assert.fail), expected);
  assert.deepEqual(search(reader), before);
  warm();
  const file = join(notes, "0.md");
  const old = statSync(file);
  writeFileSync(file, "---\nflag: true\n---\nEDITTEST");
  fs.utimesSync(file, old.atime, old.mtime);
  const gate = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const pending = plan(async () => {
    entered.resolve();
    await gate.promise;
    reader.close();
  });
  await Promise.race([entered.promise, pending]);
  const active = measureWindow(t, root, "verified search before retirement");
  assert.equal(reader.search(queries[3], "verified", true).withheld, 1);
  assert.deepEqual(reader.search(queries[1], "verified", true), before[1]);
  active();
  gate.resolve();
  const changed = await pending;
  assert.deepEqual(changed.changes, { processed: 1, unchanged: 1001, removed: 0, moved: 0 });
  assert.equal(changed.token, token);
  assert.deepEqual(generations(), unchanged);
  const rebound = openCopiedCorpusReader(root, token);
  assert.equal(rebound.search(q("EDITTEST"), "verified", true).hits.length, 1);
  assert.equal(rebound.search(queries[3], "verified", true).hits.length, 0);
  rebound.close();
  assert.deepEqual(calls, ["pdf", "docx"]);
});

async function markdownGeneration(t) {
  const { vault, notes } = context(t);
  writeFileSync(join(notes, "a.md"), "FIRST");
  const { root, token } = await preparePrivateCopy(vault);
  const adapters = { batchedPdfExtractor: assert.fail, docxExtractor: assert.fail };
  const run = (current, signal, retire) =>
    writeCopiedCorpus(
      root,
      current,
      undefined,
      restrictedWorkBudget(signal),
      adapters,
      discoverCopied,
      false,
      retire,
    );
  const initial = await run(token);
  return { root, notes, run, initial };
}

test("generation discovery rotates membership only after reader retirement", async (t) => {
  const { root, notes, run, initial } = await markdownGeneration(t);
  const reader = openCopiedCorpusReader(root, initial.token);
  const catalogue = join(root, "identity.json");
  const before = readFileSync(catalogue);
  fs.renameSync(join(notes, "a.md"), join(notes, "b.md"));
  const changed = await run(initial.token, undefined, async () => {
    assert.deepEqual(readFileSync(catalogue), before);
    assert.equal(reader.search(q("FIRST"), "verified", true).withheld, 1);
    reader.close();
  });
  assert.notEqual(changed.token, initial.token);
  assert.deepEqual(changed.changes, { processed: 1, unchanged: 0, removed: 1, moved: 0 });
  assert.throws(() => openCopiedCorpusReader(root, initial.token));
  const rebound = openCopiedCorpusReader(root, changed.token);
  assert.equal(rebound.search(q("FIRST"), "verified", true).hits[0].sourcePath, "b.md");
  rebound.close();
});

test("generation discovery resumes a sealed walk through the bounded writer after planning expiry", async (t) => {
  const { run, initial } = await markdownGeneration(t);
  const plan = (current, signal) => run(current, signal, assert.fail);
  const paused = await expireDiscovery(t, plan, initial.token, "unchangedCopiedPlan", 1);
  assert.equal(paused.token, initial.token);
  const retire = t.mock.fn(async () => {});
  const result = await run(initial.token, undefined, retire);
  assert.equal(retire.mock.callCount(), 1);
  assert.deepEqual(result.summary, initial.summary);
  assert.equal(result.changes.unchanged, 1);
});

test("generation barrier rejects lost lease, peer commit, cancellation and original replacement", async (t) => {
  const { root, notes, run, initial } = await markdownGeneration(t);
  const file = join(notes, "a.md");
  const current = initial.token;
  const controller = new AbortController();
  const lease = join(root, "restricted-lease.sqlite");
  const old = statSync(file);
  writeFileSync(file, "OTHER");
  fs.utimesSync(file, old.atime, old.mtime);
  const reader = openCopiedCorpusReader(root, current);
  await assert.rejects(
    run(current, controller.signal, async () => {
      reader.close();
      controller.abort(Error("cancelled"));
    }),
    /cancelled/u,
  );
  await assert.rejects(
    run(current, undefined, async () => {
      fs.renameSync(file, file + ".old");
      fs.symlinkSync(file + ".old", file);
    }),
  );
  fs.unlinkSync(file);
  fs.renameSync(file + ".old", file);
  await assert.rejects(
    run(current, undefined, async () => {
      withDatabase(root, "index.sqlite", false, (db) =>
        db.exec("UPDATE source SET generation='00000000-0000-4000-8000-000000000001'"),
      );
    }),
    /evidence-unavailable/u,
  );
  await assert.rejects(
    run(current, undefined, async () => {
      fs.renameSync(lease, lease + ".old");
      fs.copyFileSync(lease + ".old", lease);
    }),
    /invalid-restricted-lease/u,
  );
  assert.equal(
    withDatabase(
      root,
      "index.sqlite",
      true,
      (db) => db.prepare("SELECT rev FROM source").get().rev,
    ),
    createHash("sha256").update("FIRST").digest("hex"),
  );
});
