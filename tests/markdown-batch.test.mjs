import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  MAX_MARKDOWN_BATCH,
  persistentMarkdownView,
  persistentFixtureView,
} from "../core/fixture-lifecycle.mjs";
import { MD_PROFILE } from "../core/extraction-profile.mjs";
import { MAX_CORPUS_BYTES, sourceDigest } from "../core/lexical.mjs";

const raw = Buffer.from("---\nkind: adr\n---\nРешение KEY\n");
const revision = sourceDigest(raw);
const updated = Buffer.from("Updated KEY\n");
function coordinate(i) {
  return {
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    revision,
    pathKey: `Note ${i}.md`,
  };
}
function setup(t) {
  const root = mkdtempSync("/tmp/okp-markdown-batch-");
  const db = join(root, "index.sqlite");
  const view = persistentMarkdownView(db, "public", { create: true });
  const peer = persistentMarkdownView(db, "public");
  t.after(() => {
    peer.close();
    view.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { db, view, peer };
}
function claims(view, entries) {
  return view.stageMany(entries).map(({ generation }, i) => ({ id: entries[i].id, generation }));
}
function deny() {
  assert.fail("ineligible claim must not read");
}
function metadata(db) {
  const sql = new DatabaseSync(db, { readOnly: true });
  try {
    return sql.prepare("SELECT id,outcome,detail FROM source ORDER BY id").all();
  } finally {
    sql.close();
  }
}

test("bounded Markdown staging and reservation roll back groups and retain single-source API", (t) => {
  const { view, peer, db } = setup(t);
  const a = coordinate(1),
    b = coordinate(2);
  for (const invalid of [
    [],
    [a, a],
    Array.from({ length: MAX_MARKDOWN_BATCH + 1 }, (_, i) => coordinate(i)),
    [a, { ...b, pathKey: "../bad.md" }],
  ])
    assert.throws(() => view.stageMany(invalid));
  assert.throws(() => view.stageMany([a, { ...b, pathKey: a.pathKey }]), /fixture-path-occupied/u);
  assert.deepEqual(view.indexedSources(), []);
  const batch = claims(view, [a, b]);
  assert.equal(view.replaceMany([batch[0], { ...batch[1], generation: a.id }], deny), false);
  assert(metadata(db).every((row) => row.detail === "{}"));
  for (const invalid of [
    [],
    [batch[0], batch[0]],
    Array.from({ length: MAX_MARKDOWN_BATCH + 1 }, (_, i) => ({
      id: coordinate(i).id,
      generation: a.id,
    })),
  ])
    assert.throws(() => view.replaceMany(invalid, deny), /invalid-markdown-batch/u);
  let reads = 0;
  assert(
    view.replaceMany(batch, (path, max) => {
      assert([a.pathKey, b.pathKey].includes(path));
      assert(raw.length <= max);
      const rows = metadata(db);
      assert(
        rows.every((row) => row.outcome === "pending" && JSON.parse(row.detail).fixtureAdmission),
      );
      assert.notEqual(rows[0].detail, rows[1].detail);
      assert.equal(peer.replace(batch[1].id, batch[1].generation, deny), false);
      assert.equal(peer.replaceMany(batch, deny), false);
      assert.deepEqual(peer.search("KEY"), []);
      reads++;
      return raw;
    }),
  );
  assert.equal(reads, 2);
  assert.equal(view.search("KEY").length, 2);
  assert.equal(view.integrity(), true);
  assert.deepEqual(
    view.stageMany([a, b]),
    batch.map(({ generation }) => ({ generation, outcome: "complete" })),
  );
  const legacy = persistentFixtureView(db.replace("index.sqlite", "fixture.sqlite"), "public", {
    create: true,
  });
  try {
    assert.equal(legacy.stageMany, undefined);
    assert.equal(legacy.replaceMany, undefined);
  } finally {
    legacy.close();
  }
});

test("failed preparation releases exact group claims and leaves no partial evidence", (t) => {
  const { view, db } = setup(t);
  const a = coordinate(1),
    b = coordinate(2);
  const batch = claims(view, [a, b]);
  assert.throws(
    () => view.replaceMany(batch, (path) => (path === a.pathKey ? raw : updated)),
    /revision-mismatch/u,
  );
  assert.deepEqual(view.search("KEY"), []);
  assert(metadata(db).every((row) => row.outcome === "pending" && row.detail === "{}"));
  assert(view.replaceMany(batch, () => raw));
  assert.equal(view.search("KEY").length, 2);
  assert.equal(view.integrity(), true);
});

test("stale first generation during later preparation refuses the whole commit and preserves replacement authority", (t) => {
  const { view, peer, db } = setup(t);
  const a = coordinate(1),
    b = coordinate(2);
  const batch = claims(view, [a, b]);
  let next;
  assert.equal(
    view.replaceMany(batch, (path) => {
      if (path === b.pathKey) next = peer.stage(a.id, sourceDigest(updated));
      return raw;
    }),
    false,
  );
  assert.deepEqual(view.search("KEY"), []);
  assert(metadata(db).every((row) => row.outcome === "pending" && row.detail === "{}"));
  assert.equal(view.replace(batch[0].id, batch[0].generation, deny), false);
  assert(
    view.replaceMany([{ id: a.id, generation: next.generation }, batch[1]], (path) =>
      path === a.pathKey ? updated : raw,
    ),
  );
  assert.equal(view.search("KEY").length, 2);
  assert.equal(view.describe(a.id).revision, sourceDigest(updated));
  assert.equal(view.integrity(), true);
});

test("combined corpus-byte guard rejects the complete batch and can retry within the limit", (t) => {
  const { view, db } = setup(t);
  const a = coordinate(1),
    b = coordinate(2),
    existing = coordinate(3);
  const entry = view.stage(existing.id, revision, undefined, existing.pathKey);
  assert(view.replace(existing.id, entry.generation, () => raw));
  // White-box budget boundary: model an already charged large corpus without
  // materializing it. No claim that this is a representative corpus fixture.
  const sql = new DatabaseSync(db);
  try {
    sql
      .prepare("UPDATE source SET bytes=? WHERE id=?")
      .run(MAX_CORPUS_BYTES - raw.length, existing.id);
  } finally {
    sql.close();
  }
  const batch = claims(view, [a, b]);
  assert.throws(() => view.replaceMany(batch, () => raw), /corpus-byte-limit/u);
  assert.equal(view.search("KEY").length, 1);
  assert(
    metadata(db)
      .filter((row) => row.outcome === "pending")
      .every((row) => row.detail === "{}"),
  );
  assert(view.replaceMany([batch[0]], () => raw));
  assert.throws(() => view.replaceMany([batch[1]], () => raw), /corpus-byte-limit/u);
  assert.equal(view.remove(existing.id, entry.generation), true);
  assert(view.replaceMany([batch[1]], () => raw));
  assert.equal(view.integrity(), true);
});

test("corpus budget rechecks peer commits during extraction and reclaims local staging credit", (t) => {
  const { view, peer, db } = setup(t);
  const a = coordinate(1),
    b = coordinate(2),
    c = coordinate(3),
    d = coordinate(4);
  const [first, second, third, fourth] = claims(view, [a, b, c, d]);
  assert(view.replace(first.id, first.generation, () => raw));
  assert(view.replace(second.id, second.generation, () => raw));
  const sql = new DatabaseSync(db);
  try {
    sql
      .prepare("UPDATE source SET bytes=? WHERE id=?")
      .run(MAX_CORPUS_BYTES - 3 * raw.length, a.id);
    // Warm the new bound with an exact external-version refresh. The peer
    // completes the last available bytes while the next source is prepared.
    assert(view.replace(third.id, third.generation, () => raw));
    const extra = coordinate(5);
    const [fifth] = claims(view, [extra]);
    assert.throws(
      () =>
        view.replace(fourth.id, fourth.generation, () => {
          assert(peer.replace(fifth.id, fifth.generation, () => raw));
          return raw;
        }),
      /corpus-byte-limit/u,
    );
    assert.equal(view.describe(d.id).outcome, "pending");
    assert.equal(
      sql.prepare("SELECT sum(bytes) AS total FROM source").get().total,
      MAX_CORPUS_BYTES,
    );
    const revised = view.stage(b.id, sourceDigest(updated));
    assert.equal(revised.outcome, "pending");
    // A conservative bound must not falsely reject after local restaging.
    assert(view.replace(fourth.id, fourth.generation, () => raw));
    assert.equal(
      sql.prepare("SELECT sum(bytes) AS total FROM source").get().total,
      MAX_CORPUS_BYTES,
    );
    assert(view.remove(a.id, first.generation));
    assert(view.replace(b.id, revised.generation, () => updated));
    assert.equal(
      sql.prepare("SELECT sum(bytes) AS total FROM source").get().total,
      3 * raw.length + updated.length,
    );
    assert(view.integrity());
  } finally {
    sql.close();
  }
});

test("corpus budget refuses an invalid aggregate after a peer commit", (t) => {
  const { view, db } = setup(t);
  const a = coordinate(1),
    b = coordinate(2);
  const [first, second] = claims(view, [a, b]);
  assert(view.replace(first.id, first.generation, () => raw));
  const sql = new DatabaseSync(db);
  try {
    const set = sql.prepare("UPDATE source SET bytes=? WHERE id=?");
    for (const invalid of [-1, 0.5]) {
      set.run(invalid, a.id);
      assert.throws(
        () => view.replace(second.id, second.generation, () => raw),
        /corpus-byte-limit/u,
      );
      assert.equal(view.describe(b.id).outcome, "pending");
    }
    set.run(raw.length, a.id);
    assert(view.replace(second.id, second.generation, () => raw));
    assert(view.integrity());
  } finally {
    sql.close();
  }
});

test("corpus budget does not publish a charge after an interrupted group write", (t) => {
  const { view, db } = setup(t);
  const a = coordinate(1),
    b = coordinate(2),
    c = coordinate(3),
    d = coordinate(4);
  const [first, second, third, fourth] = claims(view, [a, b, c, d]);
  assert(view.replace(first.id, first.generation, () => raw));
  const sql = new DatabaseSync(db);
  try {
    sql
      .prepare("UPDATE source SET bytes=? WHERE id=?")
      .run(MAX_CORPUS_BYTES - 3 * raw.length, a.id);
    // Warm the bound; fail the second evidence insert of the next transaction.
    sql.exec(`CREATE TRIGGER test_abort BEFORE INSERT ON evidence
      WHEN new.source='${d.id}' BEGIN SELECT RAISE(ABORT,'test-group-abort'); END`);
    assert(view.replace(second.id, second.generation, () => raw));
    assert.throws(() => view.replaceMany([third, fourth], () => raw), /test-group-abort/u);
    assert.equal(
      sql.prepare("SELECT sum(bytes) AS total FROM source").get().total,
      MAX_CORPUS_BYTES - 2 * raw.length,
    );
    assert.equal(view.describe(c.id).outcome, "pending");
    assert.equal(view.describe(d.id).outcome, "pending");
    assert.equal(view.search("KEY").length, 2);
    // The trigger does not affect a single-source retry for c. No peer
    // transaction has occurred, so this exercises the existing cached bound.
    assert(view.replace(third.id, third.generation, () => raw));
    sql.exec("DROP TRIGGER test_abort");
    assert(view.replace(fourth.id, fourth.generation, () => raw));
    assert.equal(
      sql.prepare("SELECT sum(bytes) AS total FROM source").get().total,
      MAX_CORPUS_BYTES,
    );
    assert(view.integrity());
  } finally {
    sql.close();
  }
});

test("maximum bounded group commits exact evidence with one read per source", (t) => {
  const { view } = setup(t);
  const entries = Array.from({ length: MAX_MARKDOWN_BATCH }, (_, i) => coordinate(i + 1));
  const batch = claims(view, entries);
  const reads = [];
  assert(
    view.replaceMany(batch, (path) => {
      reads.push(path);
      return raw;
    }),
  );
  assert.deepEqual(
    reads,
    entries.map((entry) => entry.pathKey),
  );
  const report = view.current({
    sources: entries.map((entry) => ({ ...entry, profile: MD_PROFILE })),
    excluded: 0,
  });
  assert.equal(report.summary.freshness.current, MAX_MARKDOWN_BATCH);
  for (const { id, pathKey } of entries) {
    const source = view.describe(id);
    assert.equal(source.sourcePath, pathKey);
    assert.equal(source.revision, revision);
    assert.equal(source.units.length, 1);
    const unit = source.units[0];
    assert.equal(raw.subarray(unit.start, unit.end).toString("utf8"), unit.excerpt);
  }
  assert(view.integrity());
});

test(
  "killed group holder leaves durable individual claims; explicit generation invalidation allows retry",
  { timeout: 5000 },
  async (t) => {
    const { db, view } = setup(t);
    const entries = [coordinate(1), coordinate(2)];
    const batch = claims(view, entries);
    const script = `import {persistentMarkdownView} from './core/fixture-lifecycle.mjs';
    const view=persistentMarkdownView(process.argv[1], 'public');
    view.replaceMany(JSON.parse(process.argv[2]), () => {
      process.stdout.write('READ\\n');
      // Keep the admitted holder alive at the first original read.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0);
    });`;
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", script, db, JSON.stringify(batch)],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    const exited = once(child, "close");
    try {
      const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
      assert.equal((await lines.next()).value, "READ");
      assert(
        metadata(db).every(
          (row) => row.outcome === "pending" && JSON.parse(row.detail).fixtureAdmission,
        ),
      );
      child.kill("SIGKILL");
      assert.deepEqual(await exited, [null, "SIGKILL"]);
      assert.equal(view.replaceMany(batch, deny), false);
      assert.deepEqual(view.search("KEY"), []);
      for (const { id, generation } of batch) assert(view.remove(id, generation));
      const next = claims(view, entries);
      assert(next.every((entry, i) => entry.generation !== batch[i].generation));
      assert(view.replaceMany(next, () => raw));
      assert.equal(view.search("KEY").length, 2);
      assert(view.integrity());
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await exited;
    }
  },
);
