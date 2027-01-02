import { PassThrough } from "node:stream";
import { serveMaintenance } from "../tools/internal/maintenance-worker-entry.mjs";
import { encodeFrame } from "../tools/internal/fixture-stdio-frames.mjs";
import { MAX_REQUEST_BYTES } from "../tools/fixture-child-protocol.mjs";
import { copiedMaintenanceReply } from "../tools/internal/copied-maintenance-reply.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import fs, { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, StatementSync } from "node:sqlite";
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
  walkStatus,
  retainIndexWal,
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
  const run = (current, signal, retire, checkFrames) =>
    writeCopiedCorpus(
      root,
      current,
      undefined,
      restrictedWorkBudget(signal),
      adapters,
      discoverCopied,
      false,
      retire,
      checkFrames,
    );
  const initial = await run(token);
  return { root, notes, run, initial };
}

const truncate = "PRAGMA main.wal_checkpoint(TRUNCATE)";

test("changed generation cannot publish through a busy WAL and resumes committed evidence", async (t) => {
  const { root, notes, run, initial } = await markdownGeneration(t);
  const release = retainIndexWal(root);
  const retire = t.mock.fn(async () => {});
  try {
    writeFileSync(join(notes, "a.md"), "SECOND");
    await assert.rejects(run(initial.token, undefined, retire), /evidence-unavailable/u);
    assert.equal(retire.mock.callCount(), 1);
    assert.ok(statSync(join(root, "index.sqlite-wal")).size > 0);
  } finally {
    release();
  }
  const recovered = await run(initial.token);
  assert.equal(recovered.changes.unchanged, 1);
  const reader = openCopiedCorpusReader(root, recovered.token);
  t.after(reader.close);
  assert.equal(reader.search(q("SECOND"), "verified", true).hits.length, 1);
  assert.equal(reader.search(q("FIRST"), "verified", true).hits.length, 0);
});

test("copied handoff rejects unknown checkpoint results and cancellation before publication", async (t) => {
  const { notes, run, initial } = await markdownGeneration(t);
  const controller = new AbortController();
  const get = StatementSync.prototype.get;
  let attempts = 0;
  t.mock.method(StatementSync.prototype, "get", function (...args) {
    if (this.sourceSQL !== truncate) return get.apply(this, args);
    if (++attempts === 1) return { busy: 0, log: 0, checkpointed: -1 };
    if (attempts === 2) return { busy: 0, log: 0, checkpointed: 0 };
    const result = get.apply(this, args);
    controller.abort(Error("interrupted"));
    return result;
  });
  writeFileSync(join(notes, "a.md"), "SECOND");
  await assert.rejects(run(initial.token), /evidence-unavailable/u);
  writeFileSync(join(notes, "a.md"), "THIRD");
  await assert.rejects(run(initial.token), /evidence-unavailable/u);
  writeFileSync(join(notes, "a.md"), "FOURTH");
  await assert.rejects(run(initial.token, controller.signal), /interrupted/u);
  assert.equal(attempts, 3);
  assert.equal((await run(initial.token)).changes.unchanged, 1);
});

for (const suffix of ["-wal", "-shm"]) {
  test("copied handoff rejects replacement of index.sqlite" + suffix, async (t) => {
    const { root, notes, run, initial } = await markdownGeneration(t);
    const file = join(root, "index.sqlite" + suffix);
    writeFileSync(join(notes, "a.md"), "SECOND");
    const replace = t.mock.fn(() => {
      fs.renameSync(file, file + ".old");
      fs.copyFileSync(file + ".old", file);
    });
    await assert.rejects(run(initial.token, undefined, undefined, replace), /REVOKED/u);
    assert.equal(replace.mock.callCount(), 1);
  });
}

for (const name of ["restricted-lease.sqlite", "index.sqlite-wal"]) {
  test("copied handoff rejects late replacement of " + name, async (t) => {
    const { root, run, initial } = await markdownGeneration(t);
    const path = join(root, name);
    const index = join(root, "index.sqlite");
    const close = DatabaseSync.prototype.close;
    t.mock.method(DatabaseSync.prototype, "close", function () {
      const canonical = this.location("main") === index;
      close.call(this);
      if (canonical) {
        if (name === "index.sqlite-wal") writeFileSync(path, "late", { mode: 0o600 });
        else {
          fs.renameSync(path, path + ".old");
          fs.copyFileSync(path + ".old", path);
        }
      }
    });
    const failure =
      name === "index.sqlite-wal" ? /evidence-unavailable|REVOKED/u : /invalid-restricted-lease/u;
    await assert.rejects(run(initial.token), failure);
  });
}

function serveChild(child, root, execute) {
  const input = Object.getOwnPropertyDescriptor(process, "stdin");
  const output = Object.getOwnPropertyDescriptor(process, "stdout");
  try {
    Object.defineProperty(process, "stdin", { value: child.stdin, configurable: true });
    Object.defineProperty(process, "stdout", { value: child.stdout, configurable: true });
    serveMaintenance(root, execute, true, true);
  } finally {
    Object.defineProperty(process, "stdin", input);
    Object.defineProperty(process, "stdout", output);
  }
}

for (const eof of [false, true]) {
  test(`worker rejects split trailing bytes before walk retirement, EOF=${eof}`, async (t) => {
    const { root, initial } = await markdownGeneration(t);
    const child = { stdin: new PassThrough(), stdout: new PassThrough() };
    const adapters = { batchedPdfExtractor: assert.fail, docxExtractor: assert.fail };
    const done = Promise.withResolvers();
    serveChild(child, root, async (_, request, retire, checkFrames) => {
      try {
        await new Promise(setImmediate);
        const result = await writeCopiedCorpus(
          root,
          request.token,
          undefined,
          restrictedWorkBudget(),
          adapters,
          discoverCopied,
          false,
          retire,
          checkFrames,
        );
        return copiedMaintenanceReply(result, request);
      } finally {
        done.resolve();
      }
    });
    const chunks = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    const first = encodeFrame({ op: "discover", token: initial.token }, MAX_REQUEST_BYTES);
    const tail = encodeFrame({ op: "write", token: initial.token }, MAX_REQUEST_BYTES);
    child.stdin.write(first.subarray(0, 3));
    child.stdin.write(first.subarray(3));
    child.stdin.write(tail.subarray(0, 2));
    child.stdin.write(tail.subarray(2, 7));
    if (eof) child.stdin.end();
    await done.promise;
    await new Promise(setImmediate);
    assert.equal(walkStatus(root).state?.phase, "ready");
    assert.deepEqual(JSON.parse(Buffer.concat(chunks).subarray(4)), { error: "BAD_REQUEST" });
  });
}

test("unchanged generation reports pressure on consecutive live sweep expiries", async (t) => {
  const { root, run, initial } = await markdownGeneration(t);
  const retire = t.mock.fn(async () => {});
  const expire = () =>
    expireDiscovery(
      t,
      (token, signal) => run(token, signal, retire),
      initial.token,
      "boundedUnit",
      2,
      true,
    );
  await expire();
  assert.equal(retire.mock.callCount(), 0);
  assert.equal(walkStatus(root).state.pressure, "completion");
  await assert.rejects(expire(), /discovery-window-pressure/u);
  assert.equal(retire.mock.callCount(), 1);
  assert.deepEqual((await run(initial.token, undefined, retire)).summary, initial.summary);
});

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
