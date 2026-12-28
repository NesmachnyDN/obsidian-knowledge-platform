import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { syncBuiltinESMExports } from "node:module";
import fs from "node:fs";
import {
  mkdirSync,
  readFileSync,
  statSync,
  readdirSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { invalidEvidencePage } from "../core/storage/practical-proof.mjs";
import { MD_SCALE_PROFILE } from "../core/extraction-profile.mjs";
import { evidenceReference } from "../core/original-reference.mjs";
import { enableOrdinary } from "../tools/internal/ordinary-grant.mjs";
import { writeCopiedCorpus } from "../tools/internal/candidate-named-mixed.mjs";
import { openCopiedCorpusReader, prepareCopiedCorpus } from "../tools/internal/copied-corpus.mjs";
import { frozen } from "./check_docx_scale_peer.mjs";
import { pdfUnits, publishWire } from "./support/practical-pdf.mjs";
import { q } from "./support/markdown-pilot.mjs";
import {
  context,
  maintainSyntheticCopiedCorpus,
  corpus,
  preparePrivateCopy,
  markdownCopy,
  withDatabase,
  captureAdmissionState,
  completeScaleWindows,
  walkStatus,
  expireDiscovery,
  expireDuringProof,
  validationCursor,
  currentToken,
  cumulativePublicationClock,
  checkApplicationPressure,
  liveSweepPhase,
  measureWindow,
  retainIndexWal,
} from "./support/copied-corpus.mjs";
import navigation from "../plugin/synthetic/native-file-handoff.cjs";

test("copied proof reports repeated stalls before and after cursor progress", async (t) => {
  const { root, run, calls } = await corpus(t);
  const { token } = await run();
  const stall = () => expireDuringProof(t, run, token, 1);
  for (const cursor of ["", "advanced"]) {
    if (cursor) await expireDuringProof(t, run, token, 2);
    const expected = cursor ? validationCursor(root) : "";
    assert.equal(Boolean(expected), Boolean(cursor));
    await stall();
    assert.equal(validationCursor(root), expected);
    await assert.rejects(stall(), /discovery-window-pressure/u);
  }
  assert.equal((await run(token)).changes.unchanged, 2);
  assert.deepEqual(calls, ["pdf", "docx"]);
});
test("copied initial proof advances across closed owners and rejects a changed prefix", async (t) => {
  const { root, run, calls, notes } = await corpus(t);
  writeFileSync(join(notes, "a.md"), "PROOF\n");
  const { token } = await run();
  await expireDuringProof(t, run, token, 2);
  const first = validationCursor(root);
  await expireDuringProof(t, run, token, 2);
  assert.ok(validationCursor(root) > first);
  const result = await run(token);
  assert.equal(result.changes.unchanged, 3);
  assert.deepEqual(calls, ["pdf", "docx"]);
  await expireDuringProof(t, run, token, 2);
  const id = validationCursor(root);
  withDatabase(root, "index.sqlite", false, (db) => {
    assert.equal(db.prepare("UPDATE source SET detail='{}' WHERE id=?").run(id).changes, 1);
  });
  await assert.rejects(run(token), /invalid-practical-evidence|invalid-scale-detail/u);
  assert.deepEqual(calls, ["pdf", "docx"]);
});
test("copied proof reports pressure with retained WAL and recovers", async (t) => {
  const { root, run, calls } = await corpus(t);
  const { token, summary } = await run();
  const unchanged = captureAdmissionState(root);
  const release = retainIndexWal(root);
  try {
    const expire = () => expireDuringProof(t, run, token, 1);
    await expire();
    assert.ok(statSync(join(root, "index.sqlite-wal")).size > 0);
    await assert.rejects(expire(), /discovery-window-pressure/u);
    assert.ok(statSync(join(root, "index.sqlite-wal")).size > 0);
    unchanged();
    assert.deepEqual((await run(token)).summary, summary);
    await expire();
  } finally {
    release();
  }
  assert.deepEqual((await run(token)).summary, summary);
  unchanged();
  assert.deepEqual(calls, ["pdf", "docx"]);
});

test("dense PDF proof interrupts inside one source and retains only a verified prefix", async (t) => {
  const { root, run, adapters, calls } = await corpus(t);
  const first = pdfUnits[0];
  const units = Array.from({ length: 1024 }, (_, i) => ({
    ...first,
    id: `p1l${i + 1}`,
    locator: { ...first.locator, page: 1, line: i + 1 },
  }));
  adapters.batchedPdfExtractor = (_path, revision, sink) => publishWire(revision, sink, units);
  const { token, summary } = await run();
  const unchanged = captureAdmissionState(root);
  const prefix = withDatabase(root, "index.sqlite", true, (db) => {
    const rows = db.prepare("SELECT id,path_key FROM source ORDER BY id").all();
    const pdf = rows.findIndex((row) => row.path_key === "columns.pdf");
    const count = db.prepare("SELECT count(*) AS n FROM evidence WHERE source=?");
    assert.equal(count.get(rows[pdf].id).n, 1024);
    return rows[pdf - 1]?.id ?? "";
  });
  const controller = new AbortController();
  t.mock.method(controller.signal, "throwIfAborted", () => {
    if (new Error().stack.includes("checkPdf")) controller.abort(Error("cancel-dense-proof"));
    if (controller.signal.aborted) throw controller.signal.reason;
  });
  await assert.rejects(run(token, controller.signal), /cancel-dense-proof/u);
  await expireDiscovery(t, run, token, "checkPdf", 2);
  assert.equal(validationCursor(root), prefix);
  unchanged();
  assert.deepEqual((await run(token)).summary, summary);
  unchanged();
  assert.deepEqual(calls, ["docx"]);
});
test("dense evidence admission pauses between pages and reports repeated pressure", async (t) => {
  const { vault, notes } = context(t);
  writeFileSync(join(notes, "dense.md"), "DENSE\n".repeat(4096));
  const { root, token, run } = await markdownCopy(vault);
  const initial = await run(token);
  const unchanged = captureAdmissionState(root);
  const expire = () => expireDiscovery(t, run, initial.token, "invalidEvidencePage", 3);
  assert.deepEqual(await expire(), { token: initial.token, paused: true });
  await assert.rejects(expire(), /discovery-window-pressure/u);
  unchanged();
  assert.deepEqual((await run(initial.token)).summary, initial.summary);
  unchanged();
  withDatabase(root, "index.sqlite", false, (db) => {
    assert.equal(db.prepare("SELECT count(*) AS n FROM evidence").get().n, 4096);
    // Damage after the first page must not be hidden by a prior pressure or proof.
    db.exec("UPDATE evidence SET label='bad' WHERE rowid=(SELECT max(rowid) FROM evidence)");
  });
  await assert.rejects(run(initial.token), /invalid-scale-evidence/u);
  withDatabase(root, "index.sqlite", false, (db) => {
    db.exec(
      "PRAGMA foreign_keys=OFF; UPDATE evidence SET label=NULL,source='orphan' WHERE rowid=(SELECT max(rowid) FROM evidence)",
    );
  });
  await assert.rejects(run(initial.token), /invalid-scale-evidence/u);
});
test("evidence range proof includes sparse signed SQLite endpoints", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE evidence(rowid INTEGER PRIMARY KEY, bad INTEGER NOT NULL)");
    const insert = db.prepare("INSERT INTO evidence VALUES (?,?)");
    const min = -(1n << 63n),
      max = (1n << 63n) - 1n;
    insert.run(min, 0);
    for (let i = 0; i < 256; i++) insert.run(i * 1000, 0);
    insert.run(max, 1);
    const bad = db.prepare("SELECT 1 FROM evidence WHERE rowid BETWEEN ? AND ? AND bad=1 LIMIT 1");
    assert.equal(invalidEvidencePage(db, undefined, bad), true);
    db.prepare("UPDATE evidence SET bad=0 WHERE rowid=?").run(max);
    assert.equal(invalidEvidencePage(db, undefined, bad), false);
    db.prepare("UPDATE evidence SET bad=1 WHERE rowid=?").run(min);
    assert.equal(invalidEvidencePage(db, undefined, bad), true);
  } finally {
    db.close();
  }
});
for (const count of [16, 17]) {
  test(`copied application reports repeated expiry with ${count} sources`, async (t) => {
    await checkApplicationPressure(t, count);
  });
}
test("copied publication expiry releases exact claim and resumes", async (t) => {
  const { vault, notes } = context(t);
  writeFileSync(join(notes, "only.md"), "CLEANUPMARK\n");
  const { root, token, run } = await markdownCopy(vault);
  const paused = await expireDiscovery(t, run, token, "eligible", 1);
  withDatabase(root, "index.sqlite", true, (db) => {
    const pending = db.prepare("SELECT outcome,detail FROM source").get();
    assert.equal(pending.outcome, "pending");
    assert.equal(pending.detail, "{}");
    assert.equal(db.prepare("SELECT count(*) AS n FROM evidence").get().n, 0);
  });
  const complete = await run(paused.token);
  assert.equal(complete.summary.outcomes.complete, 1);
  const reader = openCopiedCorpusReader(root, complete.token);
  t.after(reader.close);
  assert.equal(reader.search(q("CLEANUPMARK")).hits[0].excerpt, "CLEANUPMARK");
});
test("fresh copied discovery advances directory, identity and verification work", async (t) => {
  const { root, run, calls, notes, token } = await corpus(t);
  const names = ["a", "b", "c"];
  for (const name of names) {
    mkdirSync(join(notes, name));
    writeFileSync(join(notes, name, "note.md"), "FRESH " + name);
  }
  writeFileSync(join(notes, ".hidden.md"), "hidden");
  const catalogue = join(root, "identity.json");
  const before = readFileSync(catalogue);
  const opened = [];
  const open = fs.opendirSync;
  const measure = measureWindow(t, root, "fresh-restarts");
  const mock = t.mock.method(fs, "opendirSync", (path, options) => {
    opened.push(fs.realpathSync(path));
    return open(path, options);
  });
  syncBuiltinESMExports();
  try {
    for (let i = 1; i <= 3; i++) {
      const paused = await expireDiscovery(t, run, token, "walkEntries", i === 1 ? 8 : 3);
      assert.equal(paused.token, token);
      assert.deepEqual(walkStatus(root).directories, ["", ...names.slice(0, i - 1)]);
    }
    const keys = ["a/note.md", "b/note.md", "c/note.md", "columns.pdf", "small.docx"];
    for (let i = 1; i <= 3; i++) {
      await expireDiscovery(t, run, token, "discoverCopied", i === 1 ? 3 : 2);
      assert.deepEqual(walkStatus(root).observed, keys.slice(0, i));
    }
    for (const key of keys.slice(0, 2)) {
      await expireDiscovery(t, run, token, "verifyPages", key === keys[0] ? 5 : 2);
      assert.equal(walkStatus(root).state.cursor, key);
    }
    const expected = [notes, ...names.flatMap((name) => [join(notes, name), join(notes, name)])];
    assert.deepEqual(opened, expected);
    assert.deepEqual(readFileSync(catalogue), before);
    assert.deepEqual(calls, []);
    const result = await run();
    measure();
    assert.equal(result.summary.planned, keys.length);
    assert.equal(result.summary.excluded, 1);
    assert.equal(result.changes.processed, keys.length);
    assert.deepEqual(opened, expected);
    assert.deepEqual(calls, ["pdf", "docx"]);
    const db = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
    t.after(() => db.close());
    const rows = db.prepare("SELECT path_key,id,rev,generation FROM source ORDER BY path_key");
    const first = rows.all();
    assert.deepEqual(
      first.map(({ path_key }) => path_key),
      keys,
    );
    assert.equal((await run(result.token)).changes.unchanged, keys.length);
    assert.deepEqual(rows.all(), first);
    writeFileSync(join(notes, keys[0]), "REVISED");
    const revised = await run(result.token);
    assert.equal(revised.changes.processed, 1);
    const updated = rows.all();
    assert.equal(updated[0].id, first[0].id);
    assert.notEqual(updated[0].rev, first[0].rev);
    assert.notEqual(updated[0].generation, first[0].generation);
    assert.deepEqual(updated.slice(1), first.slice(1));
    assert.deepEqual(calls, ["pdf", "docx"]);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
});
for (const mutation of ["revision", "membership"]) {
  test("copied publication rejects a changed verified prefix on " + mutation, async (t) => {
    const { root, run, token, notes, calls } = await corpus(t);
    const file = join(notes, "a.md");
    writeFileSync(file, "ORIGINAL");
    const catalogue = join(root, "identity.json");
    const before = readFileSync(catalogue);
    await expireDiscovery(t, run, token, "verifyPages", 2);
    assert.equal(walkStatus(root).state.cursor, "a.md");
    if (mutation === "revision") writeFileSync(file, "REVISED CONTENT");
    else writeFileSync(join(notes, "b.md"), "ADDED");
    await assert.rejects(run(), /fixture-inventory-changed/u);
    assert.deepEqual(readFileSync(catalogue), before);
    assert.deepEqual(calls, []);
    const result = await run();
    assert.equal(result.summary.planned, mutation === "revision" ? 3 : 4);
    assert.deepEqual(calls, ["pdf", "docx"]);
  });
}
test("copied restart rejects a missing queued child before catalogue publication", async (t) => {
  const { root, run, token, notes, calls } = await corpus(t);
  writeFileSync(join(notes, "z.md"), "QUEUED");
  const catalogue = join(root, "identity.json");
  const before = readFileSync(catalogue);
  await expireDiscovery(t, run, token, "discoverCopied", 2);
  withDatabase(root, "restricted-discovery.sqlite", false, (db) => {
    const remove = db.prepare("DELETE FROM walk WHERE kind='file' AND path_key='z.md'");
    assert.equal(remove.run().changes, 1);
  });
  await assert.rejects(run(token), /invalid-discovery-checkpoint/u);
  assert.deepEqual(readFileSync(catalogue), before);
  assert.deepEqual(calls, []);
  const recovered = await run(token);
  assert.equal(recovered.summary.planned, 3);
  assert.equal(recovered.changes.processed, 3);
  const reader = openCopiedCorpusReader(root, recovered.token);
  t.after(reader.close);
  assert.equal(reader.search(q("QUEUED")).hits[0].sourcePath, "z.md");
});

for (const boundary of [
  "bindRestrictedAuthority",
  "loadRestrictedCatalogRows",
  "bindRestrictedOwner",
  "checkedRestrictedOwner",
  "verifyCatalogue",
  "verifyPrior",
]) {
  test("copied catalogue pressure and recovery during " + boundary, async (t) => {
    const { root, run, calls, notes } = await corpus(t);
    for (let i = 0; i < 17; i++) writeFileSync(join(notes, `${i}.md`), "CATALOGUE");
    const { token, summary } = await run();
    const assertUnchanged = captureAdmissionState(root);
    const limit = boundary === "loadRestrictedCatalogRows" ? 4 : 2;
    const expire = () => expireDiscovery(t, run, token, boundary, limit);
    assert.deepEqual(await expire(), { token, paused: true });
    await assert.rejects(expire(), /discovery-window-pressure/u);
    assertUnchanged();
    assert.deepEqual(calls, ["pdf", "docx"]);
    const recovered = await run(token);
    assert.equal(recovered.token, token);
    assert.deepEqual(recovered.summary, summary);
    assert.equal(recovered.changes.unchanged, 19);
    assertUnchanged();
    assert.deepEqual(calls, ["pdf", "docx"]);
    assert.deepEqual(await expire(), { token, paused: true });
    await assert.rejects(run("0".repeat(64)), /REVOKED/u);
    assert.deepEqual((await run(token)).summary, summary);
  });
}
test("copied admission expiry preserves outstanding identity pressure across retries", async (t) => {
  const { root, run, calls } = await corpus(t);
  const { token, summary } = await run();
  const assertUnchanged = captureAdmissionState(root);
  const project = () => expireDiscovery(t, run, token, "projectScaleIdentityRows", 2);
  const admit = () => expireDiscovery(t, run, token, "bindRestrictedAuthority", 2);
  for (const [first, second, rejected] of [
    [project, admit, project],
    [admit, null, admit],
  ]) {
    assert.deepEqual(await first(), { token, paused: true });
    if (second) assert.deepEqual(await second(), { token, paused: true });
    await assert.rejects(rejected(), /discovery-window-pressure/u);
    assertUnchanged();
    assert.deepEqual(calls, ["pdf", "docx"]);
  }
  const recovered = await run(token);
  assert.equal(recovered.token, token);
  assert.deepEqual(recovered.summary, summary);
  assert.equal(recovered.changes.unchanged, 2);
  assertUnchanged();
  assert.deepEqual(calls, ["pdf", "docx"]);
});
test("copied identity projection reports repeated expiry and recovers", async (t) => {
  const { run, calls } = await corpus(t);
  const { token } = await run();
  const pause = await expireDiscovery(t, run, token, "projectScaleIdentityRows", 2);
  assert.deepEqual(pause, { token, paused: true });
  await assert.rejects(
    expireDiscovery(t, run, token, "projectScaleIdentityRows", 2),
    /discovery-window-pressure/u,
  );
  assert.equal((await run(token)).changes.unchanged, 2);
  await expireDiscovery(t, run, token, "projectScaleIdentityRows", 2);
  assert.equal((await run(token)).summary.planned, 2);
  assert.deepEqual(calls, ["pdf", "docx"]);
});
for (const boundary of ["saveRestrictedCatalog", "reconcileRestricted"]) {
  test("copied pressure and recovery during " + boundary, async (t) => {
    const { root, run, token, calls } = await corpus(t);
    const catalogue = join(root, "identity.json");
    const before = readFileSync(catalogue);
    const sweep = boundary === "reconcileRestricted";
    const expire = (current) =>
      expireDiscovery(t, run, current, sweep ? "reconcileRestricted" : boundary, 2, sweep);
    const paused = await expire(token);
    const published = readFileSync(catalogue);
    assert.equal(paused.token !== token, sweep);
    assert.equal(published.equals(before), !sweep);
    await assert.rejects(expire(paused.token), /discovery-window-pressure/u);
    assert.deepEqual(readFileSync(catalogue), published);
    assert.deepEqual(calls, sweep ? ["pdf", "docx"] : []);
    const result = await run(paused.token);
    assert.equal(result.summary.planned, 2);
    assert.equal(result.changes.processed, sweep ? 0 : 2);
    assert.deepEqual(calls, ["pdf", "docx"]);
  });
}
test("copied rotation returns the exact new token when rebinding expires", async (t) => {
  const { root, run, token, calls } = await corpus(t);
  const paused = await expireDiscovery(t, run, token, "bindRestrictedAuthority", 7);
  assert.notEqual(paused.token, token);
  assert.deepEqual(calls, []);
  assert.throws(() => openCopiedCorpusReader(root, token), /REVOKED/u);
  const result = await run(paused.token);
  assert.equal(result.token, paused.token);
  assert.equal(result.changes.processed, 2);
  assert.deepEqual(calls, ["pdf", "docx"]);
});
for (const priorPressure of [false, true]) {
  test(
    "copied rotation retains publication pressure across full readmission, prior=" + priorPressure,
    async (t) => {
      const { root, run, token, calls } = await corpus(t);
      if (priorPressure) {
        await expireDiscovery(t, run, token, "saveRestrictedCatalog", 2);
        assert.equal(walkStatus(root).state.pressure, "publication");
        assert.equal(currentToken(root), token);
      }
      const { signal, phases, beginReadmission, restore } = cumulativePublicationClock(t);
      let paused;
      try {
        paused = await run(token, signal);
        assert.deepEqual([...phases], ["publication", "binding"]);
        assert.deepEqual(paused, { token: currentToken(root), paused: true });
        assert.notEqual(paused.token, token);
        const walk = walkStatus(root);
        assert.equal(walk.state.token, paused.token);
        assert.equal(walk.state.pressure, "publication");
        const unchanged = captureAdmissionState(root);
        beginReadmission();
        await assert.rejects(run(paused.token, signal), /discovery-window-pressure/u);
        assert.deepEqual([...phases], ["binding", "publication"]);
        assert.deepEqual(walkStatus(root), walk);
        unchanged();
        assert.deepEqual(calls, []);
      } finally {
        restore();
      }
      const recovered = await run(paused.token);
      assert.equal(recovered.token, paused.token);
      assert.equal(recovered.changes.processed, 2);
      assert.deepEqual(calls, ["pdf", "docx"]);
    },
  );
}

test("copied discovery reports pressure on repeated directory expiry", async (t) => {
  const { root, run, token, calls } = await corpus(t);
  await expireDiscovery(t, run, token, "walkEntries", 2);
  assert.deepEqual(walkStatus(root).directories, []);
  await assert.rejects(
    expireDiscovery(t, run, token, "walkEntries", 2),
    /discovery-window-pressure/u,
  );
  assert.deepEqual(calls, []);
  assert.equal((await run()).summary.planned, 2);
});

test("copied preliminary sweep reports repeated expiry on an unchanged catalogue", async (t) => {
  const { root, run, calls } = await corpus(t);
  const { token, summary } = await run();
  const unchanged = captureAdmissionState(root);
  const expire = () => expireDiscovery(t, run, token, "verifyPrior", 2, true);
  assert.deepEqual(await expire(), { token, paused: true });
  assert.equal(walkStatus(root).state.pressure, "publication");
  unchanged();
  await assert.rejects(expire(), /discovery-window-pressure/u);
  unchanged();
  assert.deepEqual(calls, ["pdf", "docx"]);
  const recovered = await run(token);
  assert.equal(recovered.token, token);
  assert.deepEqual(recovered.summary, summary);
  assert.equal(recovered.changes.unchanged, 2);
  assert.equal(recovered.changes.processed, 0);
  unchanged();
  assert.deepEqual(calls, ["pdf", "docx"]);
});

test("copied completion retry fits one live sweep and rejects a changed prefix", async (t) => {
  const { root, run, calls, notes } = await corpus(t);
  const file = join(notes, "a.md");
  writeFileSync(file, "ORIGINAL");
  const { token, summary } = await run();
  const assertUnchanged = captureAdmissionState(root);
  const signal = new AbortController().signal;
  const sweeps = new Set();
  t.mock.method(performance, "now", () => sweeps.size * 120_000);
  // Charge each live sweep once, including publication.
  t.mock.method(signal, "throwIfAborted", () => {
    const stack = new Error().stack;
    const phase = liveSweepPhase(stack);
    if (phase) sweeps.add(phase);
  });
  const retry = () => (sweeps.clear(), run(token, signal));
  for (const changed of [false, true]) {
    assert.deepEqual(await retry(), { token, paused: true });
    assert.equal(walkStatus(root).state.pressure, "completion");
    if (changed) {
      writeFileSync(file, "REVISED CONTENT");
      await assert.rejects(retry(), /fixture-inventory-changed/u);
    } else {
      const result = await retry();
      assert.deepEqual(result.summary, summary);
      assert.equal(result.changes.processed, 0);
    }
    assertUnchanged();
    assert.deepEqual(calls, ["pdf", "docx"]);
  }
});
test("copied completion retry clears a missing original and reconciles removal", async (t) => {
  const { root, run, calls, pdf } = await corpus(t);
  const { token } = await run();
  await expireDiscovery(t, run, token, "reconcileRestricted", 2, true);
  assert.equal(walkStatus(root).state.pressure, "completion");
  let deleted = false;
  const original = fs.lstatSync;
  const stackLimit = Error.stackTraceLimit;
  Error.stackTraceLimit = 40;
  const stat = t.mock.method(fs, "lstatSync", (path, ...args) => {
    // Delete after descriptor ancestry has been checked, immediately before
    // the final stamp read for this original (not before checking the root).
    if (
      !deleted &&
      String(path).endsWith("/columns.pdf") &&
      liveSweepPhase(new Error().stack) === "completion"
    ) {
      deleted = true;
      rmSync(pdf);
    }
    return original(path, ...args);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(run(token), { code: "ENOENT" });
  } finally {
    stat.mock.restore();
    syncBuiltinESMExports();
    Error.stackTraceLimit = stackLimit;
  }
  assert.equal(deleted, true);
  assert.equal(walkStatus(root).state, undefined);
  const recovered = await run(token);
  assert.equal(recovered.changes.removed, 1);
  assert.equal(recovered.summary.planned, 1);
  assert.deepEqual(calls, ["pdf", "docx"]);
  const reader = openCopiedCorpusReader(root, recovered.token);
  t.after(reader.close);
  assert.deepEqual(reader.search(q("PAGE-TWO-42")).hits, []);
});

test("copied completion rechecks the live tree after coverage starts", async (t) => {
  const { root, run, token, notes, calls } = await corpus(t);
  const file = join(notes, "a.md");
  writeFileSync(file, "ORIGINAL");
  const signal = new AbortController().signal;
  let changed = false;
  t.mock.method(signal, "throwIfAborted", () => {
    if (!changed && new Error().stack.includes("summary")) {
      changed = true;
      writeFileSync(file, "DIFFERENT");
    }
  });
  await assert.rejects(run(token, signal), /fixture-inventory-changed/u);
  assert.equal(changed, true);
  assert.deepEqual(calls, ["pdf", "docx"]);
  const result = await run(currentToken(root));
  assert.equal(result.changes.processed, 1);
  assert.deepEqual(calls, ["pdf", "docx"]);
});
test("copied restart refuses a damaged walk row and a revoked grant", async (t) => {
  const { root, run, token, calls } = await corpus(t);
  await expireDiscovery(t, run, token, "verifyPages", 2);
  withDatabase(root, "restricted-discovery.sqlite", false, (db) => {
    assert.equal(
      db
        .prepare("UPDATE walk SET proof='damaged' WHERE kind='observed' AND path_key='small.docx'")
        .run().changes,
      1,
    );
  });
  await assert.rejects(run(), /invalid-discovery-checkpoint/u);
  rmSync(join(root, "grant.json"));
  await assert.rejects(run());
  assert.deepEqual(calls, []);
});
test("copied retry reuses committed batches and resumes coverage", async (t) => {
  const { root, run, token, notes, calls } = await corpus(t);
  for (let i = 0; i < 36; i++) writeFileSync(join(notes, "z" + i + ".md"), "BATCH " + i);
  const first = await expireDiscovery(t, run, token, "summary", 34);
  assert.notEqual(first.token, token);
  assert.equal(walkStatus(root).state.applied, "z9.md");
  assert.deepEqual(calls, ["pdf", "docx"]);
  const second = await expireDiscovery(t, run, first.token, "summary", 34);
  assert.equal(walkStatus(root).state.coverage.planned, 16);
  await expireDiscovery(t, run, second.token, "summary", 34);
  assert.equal(walkStatus(root).state.coverage.planned, 32);
  const result = await run(second.token);
  assert.equal(result.summary.planned, 38);
  assert.equal(result.changes.processed, 0);
  assert.deepEqual(calls, ["pdf", "docx"]);
});

test(
  "copied reconciliation exceeds both former aggregate limits and reuses committed evidence",
  { skip: process.env.OKP_COPIED_SCALE !== "1" },
  async (t) => {
    const { vault, notes } = context(t);
    const count = 10_001;
    const body = Buffer.alloc(27 * 1024, 32);
    body.write("SCALEMARK\n");
    for (let i = 0; i < count; i++) writeFileSync(join(notes, `${i}.md`), body);
    const { root, token, run } = await markdownCopy(vault);
    const result = await completeScaleWindows(t, root, run, token, "initial");
    assert.equal(result.summary.planned, count);
    assert.equal(result.summary.outcomes.complete, count);
    assert.equal(result.summary.freshness.current, count);
    assert.equal(result.summary.completeWithinPlan, true);
    const generations = withDatabase(root, "index.sqlite", true, (db) => {
      const totals = db.prepare("SELECT count(*) AS n,sum(bytes) AS bytes FROM source").get();
      assert.equal(totals.n, count);
      assert.equal(totals.bytes, count * body.length);
      assert.ok(totals.bytes > 256 * 1024 ** 2);
      return db.prepare("SELECT id,generation FROM source ORDER BY id").all();
    });
    const pause = measureWindow(t, root, "proof-pause");
    await expireDuringProof(t, run, result.token, 128);
    pause();
    const replay = await completeScaleWindows(t, root, run, result.token, "restart", true);
    assert.equal(replay.changes.processed, 0);
    assert.equal(replay.changes.removed, 0);
    assert.equal(replay.changes.moved, 0);
    assert.ok(Number.isSafeInteger(replay.changes.unchanged));
    assert.ok(replay.changes.unchanged >= 0 && replay.changes.unchanged <= count);
    assert.deepEqual(replay.summary, result.summary);
    withDatabase(root, "index.sqlite", true, (reopened) => {
      assert.deepEqual(
        reopened.prepare("SELECT id,generation FROM source ORDER BY id").all(),
        generations,
      );
    });
    const reader = openCopiedCorpusReader(root, replay.token);
    t.after(reader.close);
    assert.equal(reader.search(q("SCALEMARK")).hits[0].excerpt, "SCALEMARK");
  },
);

test("copied corpus publishes once and resolves structural and page evidence", async (t) => {
  const { root, vault, notes, run, calls, token, pdf } = await corpus(t);
  writeFileSync(join(notes, "a.md"), "---\nflag: true\n---\nMARKER\n");
  writeFileSync(join(notes, "ignored.txt"), "MARKER");
  writeFileSync(join(notes, "empty.docx"), "");
  const oversized = join(notes, "too.pdf");
  writeFileSync(oversized, "");
  truncateSync(oversized, 64 * 1024 ** 2 + 1);
  const first = run();
  await assert.rejects(run(), /candidate-writer-busy/u);
  const result = await first;
  assert.equal(result.changes.processed, 3);
  assert.equal(result.summary.outcomes.partial, 2);
  assert.equal(result.summary.completeWithinPlan, false);
  assert.equal(result.unsupported, 2);
  assert.equal(result.oversized, 1);
  assert.throws(() => openCopiedCorpusReader(root, token), /REVOKED/u);
  assert.equal((await run(result.token)).changes.unchanged, 3);
  assert.deepEqual(calls, ["pdf", "docx"]);
  const reader = openCopiedCorpusReader(root, result.token);
  t.after(reader.close);
  const [note] = reader.search(q("MARKER", { key: "flag", type: "boolean", value: true })).hits;
  assert.equal(note.line, 4);
  const [page] = reader.search(q("PAGE-TWO-42")).hits;
  assert.deepEqual(page.locator, pdfUnits.at(-1).locator);
  const hits = reader.search(q("REPEAT-DOCX-142")).hits;
  assert.equal(hits.length, frozen.small.repeat_occurrences);
  const [struct] = hits;
  const { original } = reader.resolve(evidenceReference(struct));
  assert.deepEqual(original.locator, struct.locator);
  assert.equal(original.excerpt, struct.excerpt);
  assert.equal(original.path, "Notes/small.docx");
  assert.equal(original.label, struct.label);
  assert.throws(() => reader.search(q("MARKER"), "strict"), /invalid-query/u);
  const [inner] = reader.search(q("INNER-142")).hits;
  assert.deepEqual(inner.locator.path, frozen.small.inner_path);
  assert.deepEqual(reader.resolve(evidenceReference(inner)).original.locator, inner.locator);
  const links = [];
  for (const hit of [page, struct]) {
    const target = reader.resolve(evidenceReference(hit)).original;
    const file = { path: target.path, extension: target.path.split(".").at(-1) };
    const app = {
      vault: { getFileByPath: () => file },
      metadataCache: { getFirstLinkpathDest: () => file },
      workspace: { openLinkText: (link) => links.push(link) },
    };
    const host = {
      vault,
      current: () => true,
      open: (original, verify, signal) =>
        navigation.nativeMixedHandoff(app, original, host.current, verify, signal),
    };
    const signal = new AbortController().signal;
    await assert.rejects(reader.handoff(hit, { ...host, vault: root }, signal), /REVOKED/u);
    await assert.rejects(reader.handoff({ ...hit, excerpt: "forged" }, host, signal));
    await reader.handoff(hit, host, signal);
  }
  assert.deepEqual(links, ["Notes/columns.pdf#page=2", "Notes/small.docx"]);
  writeFileSync(pdf, "changed");
  assert.equal(reader.search(q("PAGE-TWO-42")).withheld, 1);
  assert.throws(() => reader.resolve(evidenceReference(page)), /evidence-unavailable/u);
  rmSync(pdf);
  const updated = await run(result.token);
  assert.equal(updated.changes.removed, 1);
  assert.equal(updated.changes.unchanged, 2);
  const reopened = openCopiedCorpusReader(root, updated.token);
  t.after(reopened.close);
  assert.deepEqual(reopened.search(q("PAGE-TWO-42")).hits, []);
});
test("copied writer refuses missing discovery before opening the owner", async (t) => {
  const { root, token, adapters, calls } = await corpus(t);
  await assert.rejects(
    writeCopiedCorpus(root, token, undefined, undefined, adapters),
    /invalid-restricted-owner/u,
  );
  assert.deepEqual(calls, []);
  assert.equal(readdirSync(root).includes("restricted-lease.sqlite"), false);
});
test("copied grant rejects other profiles, unbound hints and linked originals", async (t) => {
  const { vault, notes } = context(t);
  const root = await enableOrdinary(vault, "Notes", MD_SCALE_PROFILE);
  assert.throws(() => openCopiedCorpusReader(root, "0".repeat(64)), /REVOKED/u);
  await assert.rejects(prepareCopiedCorpus(vault, "../Notes"), /INVALID_SELECTION/u);
  const copy = join(vault, "Copy");
  mkdirSync(join(copy, "Notes"), { recursive: true });
  const granted = await preparePrivateCopy(copy);
  const adapters = { batchedPdfExtractor: assert.fail, docxExtractor: assert.fail };
  const full = { op: "reconcile", token: granted.token };
  const grant = join(granted.root, "grant.json");
  const original = readFileSync(grant);
  writeFileSync(grant, original.toString().replace("{", '{"profile":"other",'));
  assert.throws(() => openCopiedCorpusReader(granted.root, granted.token), /INVALID_GRANT/u);
  writeFileSync(grant, original);
  full.token = currentToken(granted.root);
  const request = { op: "selected", token: granted.token, paths: ["../other.docx"] };
  assert.throws(
    () => maintainSyntheticCopiedCorpus(granted.root, request, adapters),
    /BAD_REQUEST/u,
  );
  symlinkSync(join(notes, "missing"), join(copy, "Notes", "other.docx"));
  await assert.rejects(
    maintainSyntheticCopiedCorpus(granted.root, full, {}),
    /unavailable-extraction/u,
  );
  await assert.rejects(
    maintainSyntheticCopiedCorpus(granted.root, full, adapters),
    /invalid-markdown-entry/u,
  );
});
test("selected binary refresh rejects stale producer identity", async (t) => {
  const { root, doc, adapters, run, calls } = await corpus(t);
  const { token } = await run();
  const request = { op: "selected", token, paths: ["small.docx"] };
  const unchanged = await maintainSyntheticCopiedCorpus(root, request, adapters);
  assert.equal(unchanged.changes.unchanged, 1);
  assert.equal(calls.length, 2);
  writeFileSync(doc, "different");
  adapters.docxExtractor = () => ({
    revision: frozen.small.sha256,
    profile: MD_SCALE_PROFILE,
    outcome: "complete",
    units: [],
    properties: [],
    reasons: [],
  });
  await assert.rejects(maintainSyntheticCopiedCorpus(root, request, adapters));
  const reader = openCopiedCorpusReader(root, token);
  t.after(reader.close);
  assert.deepEqual(reader.search(q("REPEAT-DOCX-142")).hits, []);
});
for (const failure of ["cancel", "revoke", "revision", "incomplete"]) {
  test("copied PDF rolls back provisional rows on " + failure, async (t) => {
    const { root, pdf, adapters, run, token } = await corpus(t);
    const controller = new AbortController();
    adapters.batchedPdfExtractor = (_path, revision, sink) =>
      publishWire(revision, sink, pdfUnits, failure, () => {
        if (failure === "cancel") controller.abort();
        if (failure === "revoke") rmSync(join(root, "grant.json"));
        if (failure === "revision") writeFileSync(pdf, "changed");
      });
    await assert.rejects(run(token, controller.signal));
    const db = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
    t.after(() => db.close());
    assert.equal(db.prepare("SELECT count(*) AS n FROM evidence").get().n, 0);
    if (failure === "revoke") {
      assert.throws(() => openCopiedCorpusReader(root, token));
      return;
    }
    const current = currentToken(root);
    if (failure === "revision") return;
    adapters.batchedPdfExtractor = (_path, revision, sink) => publishWire(revision, sink, pdfUnits);
    assert.equal((await run(current)).changes.processed, 2);
  });
}
