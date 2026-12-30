import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { syncBuiltinESMExports } from "node:module";
import fs, { rmSync, statSync, writeFileSync } from "node:fs";
import { openCopiedCorpusReader } from "../tools/internal/copied-corpus.mjs";
import { q } from "./support/markdown-pilot.mjs";
import {
  context,
  corpus,
  currentToken,
  expireDiscovery,
  markdownCopy,
  withDatabase,
  walkStatus,
} from "./support/copied-corpus.mjs";

test("warm mixed discovery bounds durable commits without re-extraction", async (t) => {
  const { root, notes, run, calls } = await corpus(t);
  for (let i = 0; i < 128; i++) writeFileSync(join(notes, i + ".md"), "WARMTEST");
  const first = await run();
  const exec = DatabaseSync.prototype.exec;
  let commits = 0;
  t.mock.method(DatabaseSync.prototype, "exec", function (sql) {
    if (sql === "COMMIT" && this.location() === join(root, "restricted-discovery.sqlite"))
      commits++;
    return exec.call(this, sql);
  });
  const start = performance.now();
  const cpu = process.cpuUsage();
  const result = await run(first.token);
  const { user, system } = process.cpuUsage(cpu);
  t.diagnostic(
    JSON.stringify({ commits, wallMs: performance.now() - start, cpuMs: (user + system) / 1000 }),
  );
  assert.equal(result.changes.unchanged, 130);
  assert.deepEqual(calls, ["pdf", "docx"]);
  assert.equal(walkStatus(root).state, undefined);
  assert.ok(commits > 0 && commits <= 20, String(commits));
  const paused = await expireDiscovery(t, run, result.token, "summary", 20);
  assert.equal(walkStatus(root).state.coverage.planned, 16);
  const resumed = await run(paused.token);
  assert.deepEqual(resumed.summary, result.summary);
  assert.deepEqual(calls, ["pdf", "docx"]);
});

test("copied restart reuses verified digests but rediscovers membership and restored-mtime edits", async (t) => {
  const { vault, notes } = context(t);
  const count = 128;
  const body = "FIRSTMARK\n" + " ".repeat(256 * 1024);
  for (let i = 0; i < count; i++) writeFileSync(join(notes, i + ".md"), body);
  const path = join(notes, "0.md");
  const before = stamp(path);
  const { root, run, token } = await markdownCopy(vault);
  const read = fs.readSync;
  let bytes = 0;
  t.mock.method(fs, "readSync", (...args) => {
    const n = read(...args);
    if (new Error().stack.includes("observeOriginal")) bytes += n;
    return n;
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  async function measure(label, current) {
    bytes = 0;
    const start = performance.now();
    const cpu = process.cpuUsage();
    const result = await run(current);
    const { user, system } = process.cpuUsage(cpu);
    t.diagnostic(
      JSON.stringify({
        label,
        bytes,
        wallMs: performance.now() - start,
        cpuMs: (user + system) / 1000,
      }),
    );
    return result;
  }
  const first = await measure("initial", token);
  assert.equal(bytes, count * body.length);
  const restart = await measure("restart", first.token);
  assert.equal(restart.changes.unchanged, count);
  assert.equal(bytes, 0);
  assert.equal(walkStatus(root).state, undefined);
  writeFileSync(path, body.replace("FIRSTMARK", "OTHERMARK"));
  assertEdit(path, before, false);
  fs.renameSync(join(notes, "1.md"), join(notes, "renamed.md"));
  rmSync(join(notes, "2.md"));
  writeFileSync(join(notes, "new.md"), "NEWMARK");
  const changed = await measure("incremental", restart.token);
  assert.equal(bytes, 2 * body.length + 7);
  const reader = openCopiedCorpusReader(root, changed.token);
  try {
    assert.equal(reader.search(q("OTHERMARK")).hits[0].sourcePath, "0.md");
    assert.equal(reader.search(q("NEWMARK")).hits[0].sourcePath, "new.md");
  } finally {
    reader.close();
  }
  withDatabase(root, "restricted-discovery.sqlite", false, (db) => {
    assert.equal(db.prepare("SELECT count(*) AS n FROM observation").get().n, count);
    db.exec("UPDATE observation SET proof='' WHERE path_key='0.md'");
  });
  await assert.rejects(run(changed.token), /invalid-discovery-checkpoint/u);
});

const epoch = 1700000000;
function stamp(path) {
  fs.utimesSync(path, epoch, epoch);
  const stat = statSync(path, { bigint: true });
  assert.equal(stat.mtimeNs, BigInt(epoch) * 1000000000n);
  return stat;
}

function assertEdit(path, before, replaced) {
  const after = stamp(path);
  assert.equal(after.size, before.size);
  assert.equal(after.mtimeNs, before.mtimeNs);
  assert.equal(after.ino !== before.ino, replaced);
  assert.notEqual(after.ctimeNs, before.ctimeNs);
  for (const key of ["dev", "mode", "nlink"]) assert.equal(after[key], before[key]);
}

function search(root, token, term) {
  const reader = openCopiedCorpusReader(root, token);
  try {
    return reader.search(q(term));
  } finally {
    reader.close();
  }
}

test("cached groups and retirement roll back across reopened copied writers", async (t) => {
  const { vault, notes } = context(t);
  const keys = Array.from({ length: 19 }, (_, i) => `note${i + 10}.md`);
  for (const key of keys) writeFileSync(join(notes, key), key.slice(0, -3));
  const { root, run, token } = await markdownCopy(vault);
  const first = await run(token);
  const removed = keys.pop();
  rmSync(join(notes, removed));
  writeFileSync(join(notes, keys[16]), "BOUNDARY");
  // Directory, 16 cached files, then the miss and one cached tail member.
  const paused = await expireDiscovery(t, run, first.token, "discoverCopied", 19);
  const walk = walkStatus(root);
  assert.deepEqual(walk.observed, keys.slice(0, 16));
  assert.equal(walk.state.count, 16);
  assert.equal(walk.state.members.files, keys.length);
  const observations = () =>
    withDatabase(root, "restricted-discovery.sqlite", true, (db) =>
      db.prepare("SELECT path_key, revision FROM observation ORDER BY path_key").all(),
    );
  const original = observations();
  const exec = DatabaseSync.prototype.exec;
  const mock = t.mock.method(DatabaseSync.prototype, "exec", function (sql) {
    exec.call(this, sql);
    if (sql.startsWith("DELETE FROM observation WHERE")) throw Error("interrupted retirement");
  });
  try {
    await assert.rejects(run(paused.token), /interrupted retirement/u);
  } finally {
    mock.mock.restore();
  }
  assert.deepEqual(walkStatus(root).observed, keys);
  assert.equal(walkStatus(root).state.count, keys.length);
  const retained = observations();
  assert.deepEqual(
    retained.map((row) => row.path_key),
    [...keys, removed],
  );
  assert.notEqual(retained[16].revision, original[16].revision);
  const result = await run(currentToken(root));
  assert.equal(result.summary.planned, keys.length);
  assert.equal(result.summary.freshness.current, keys.length);
  assert.equal(result.summary.completeWithinPlan, true);
  assert.equal(walkStatus(root).state, undefined);
  assert.deepEqual(observations(), retained.slice(0, -1));
  for (const [i, key] of keys.entries()) {
    const term = i === 16 ? "BOUNDARY" : key.slice(0, -3);
    assert.deepEqual(
      search(root, result.token, term).hits.map((hit) => hit.sourcePath),
      [key],
    );
  }
  for (const term of ["note26", "note28"])
    assert.deepEqual(search(root, result.token, term).hits, []);
});

test("restored mtime replacement and cached selection race withhold stale evidence", async (t) => {
  const { vault, notes } = context(t);
  const path = join(notes, "a.md");
  writeFileSync(path, "FIRSTMARK");
  const before = stamp(path);
  const { root, run, token } = await markdownCopy(vault);
  const first = await run(token);
  const replacement = join(notes, "replacement");
  writeFileSync(replacement, "OTHERMARK");
  fs.renameSync(replacement, path);
  assertEdit(path, before, true);
  assert.deepEqual(search(root, first.token, "FIRSTMARK").hits, []);
  const second = await run(first.token);
  assert.equal(search(root, second.token, "OTHERMARK").hits[0].sourcePath, "a.md");
  const live = statSync(path, { bigint: true });
  const lstat = fs.lstatSync;
  let changed = false;
  const mock = t.mock.method(fs, "lstatSync", (...args) => {
    if (
      !changed &&
      String(args[0]).endsWith("/a.md") &&
      new Error().stack.includes("checkedInventoryFile") &&
      !new Error().stack.includes("at inventoryFile (") &&
      !new Error().stack.includes("finishInventoryFile") &&
      new Error().stack.includes("digestInventoryFile")
    ) {
      changed = true;
      writeFileSync(path, "FINALMARK");
      assertEdit(path, live, false);
    }
    return lstat(...args);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(run(second.token), /fixture-inventory-changed/u);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
  assert.ok(changed);
  assert.deepEqual(search(root, second.token, "OTHERMARK").hits, []);
  const recovered = await run(second.token);
  assert.equal(search(root, recovered.token, "FINALMARK").hits[0].sourcePath, "a.md");
  assert.deepEqual(search(root, recovered.token, "OTHERMARK").hits, []);
});
