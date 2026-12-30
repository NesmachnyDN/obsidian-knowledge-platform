import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { syncBuiltinESMExports } from "node:module";
import fs, { rmSync, statSync, writeFileSync } from "node:fs";
import { openCopiedCorpusReader } from "../tools/internal/copied-corpus.mjs";
import { q } from "./support/markdown-pilot.mjs";
import { context, markdownCopy, withDatabase, walkStatus } from "./support/copied-corpus.mjs";

test("copied restart reuses verified digests but rediscovers membership and restored-mtime edits", async (t) => {
  const { vault, notes } = context(t);
  const count = 128;
  const body = "FIRSTMARK\n" + " ".repeat(256 * 1024);
  for (let i = 0; i < count; i++) writeFileSync(join(notes, i + ".md"), body);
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
  const path = join(notes, "0.md");
  const { atime, mtime } = statSync(path);
  writeFileSync(path, body.replace("FIRSTMARK", "OTHERMARK"));
  fs.utimesSync(path, atime, mtime);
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
