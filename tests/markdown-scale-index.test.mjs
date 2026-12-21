import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import {
  persistentScaleMarkdownView,
  readScaleMarkdownView,
  persistentMarkdownView,
  persistentCandidateMixedView,
} from "../core/fixture-lifecycle.mjs";
import {
  MD_PROFILE,
  MD_SCALE_DESCRIPTOR,
  V7_PROFILES,
  checkedScaleUnit,
  checkScaleDetail,
} from "../core/extraction-profile.mjs";
import { MD_SCALE_PROFILE } from "../core/markdown.mjs";
import { sourceDigest } from "../core/source-primitives.mjs";

const ID = "10000000-0000-4000-8000-000000000001";
const OTHER = "10000000-0000-4000-8000-000000000002";
const PATH = "Notes/Синтетика.md";
const BYTES = 1_048_576;
const UNITS = 16_384;

const connections = new WeakMap();
function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "okp-md-scale-index-"));
  const owned = [];
  connections.set(t, owned);
  t.after(() => {
    for (const resource of owned.reverse()) resource.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return join(dir, "candidate.sqlite");
}
function writer(t, file, create = true) {
  const view = persistentScaleMarkdownView(file, "public", { create });
  connections.get(t).push(view);
  return view;
}
function peer(t, file) {
  const db = new DatabaseSync(file);
  connections.get(t).push(db);
  return db;
}
function admit(view, raw, id = ID, path = PATH) {
  return view.stage(id, sourceDigest(raw), MD_SCALE_PROFILE, path).generation;
}
function read(raw, path = PATH) {
  return (key, max) => {
    assert.equal(key, path);
    assert.equal(max, BYTES);
    return raw;
  };
}
function commit(view, raw, id = ID, path = PATH) {
  const generation = admit(view, raw, id, path);
  assert.equal(view.replace(id, generation, read(raw, path)), true);
  return generation;
}
function noRead() {
  assert.fail("original must not be read");
}

// Independently positioned LF-only oracle. All three target words occur late,
// twice, with a large preceding byte range and more than 128 nonempty lines.
test("v7 committed FTS and selected locators retain late repeated RU/EN and identifiers with typed Properties", (t) => {
  const file = scratch(t);
  const view = writer(t, file);
  const header = "---\nflag: true\ncount: 9\ndate: 2026-12-21\ntags: [ru, en]\n---\n";
  const filler = ("x".repeat(511) + "\n").repeat(150);
  const excerpt = "  Поздний token REQ-17.v2 😀  ";
  const raw = Buffer.from(header + filler + excerpt + "\n\n" + excerpt);
  const generation = commit(view, raw);
  const revision = sourceDigest(raw);
  const start = Buffer.byteLength(header + filler);
  const length = Buffer.byteLength(excerpt);
  const expected = [
    { id: "h151", start, end: start + length, line: 157, excerpt },
    { id: "h152", start: start + length + 2, end: start + 2 * length + 2, line: 159, excerpt },
  ];
  const hit = (unit) => ({
    sourceId: ID,
    sourcePath: PATH,
    revision,
    profile: MD_SCALE_PROFILE,
    ...unit,
  });
  const reader = readScaleMarkdownView(file, "public");
  connections.get(t).push(reader);
  for (const term of ["поздний", "TOKEN", "REQ-17.v2"])
    assert.deepEqual(reader.search(term), expected.map(hit));
  for (const term of ["Позд", "REQ-17", "REQ-17.v3", "token absent"])
    assert.deepEqual(reader.search(term), []);
  assert.deepEqual(
    reader.search("token", { key: "tags", type: "list", value: "ru" }),
    expected.map(hit),
  );
  assert.deepEqual(reader.search("token", { key: "count", type: "string", value: "9" }), []);
  assert.deepEqual(reader.describe(ID).properties, [
    { key: "flag", type: "boolean", value: true },
    { key: "count", type: "number", value: 9 },
    { key: "date", type: "date", value: "2026-12-21" },
    { key: "tags", type: "list", value: ["ru", "en"] },
  ]);
  for (const unit of expected) {
    assert.equal(raw.subarray(unit.start, unit.end).toString(), unit.excerpt);
    assert.deepEqual(reader.selected(ID, unit.id), {
      revision,
      sourcePath: PATH,
      outcome: "complete",
      profile: MD_SCALE_PROFILE,
      units: [unit],
    });
  }
  assert.equal(reader.selected(ID, "h153"), null);
  assert.equal(reader.current, undefined);
  assert.equal(reader.resolve, undefined);
  assert.equal(reader.replace, undefined);
  assert.equal(view.replaceMany, undefined);
  assert.equal(view.stageMixedMany, undefined);
  assert.equal(view.stageMany, undefined);
  assert.equal(view.replaceMarkdownMany, undefined);
  assert.equal(view.replace(ID, generation, noRead), false);
  assert.equal(view.integrity(), true);
});

test("exact byte and unit caps commit without truncation; source and density excess refuse or fail explicitly", (t) => {
  const view = writer(t, scratch(t));
  const prefix = "начало ",
    suffix = " late-long END-42";
  const long = Buffer.from(
    prefix + "x".repeat(BYTES - Buffer.byteLength(prefix + suffix)) + suffix,
  );
  assert.equal(long.length, BYTES);
  commit(view, long);
  assert.deepEqual(view.search("END-42"), [
    {
      sourceId: ID,
      sourcePath: PATH,
      revision: sourceDigest(long),
      profile: MD_SCALE_PROFILE,
      id: "h1",
      start: 0,
      end: BYTES,
      line: 1,
      excerpt: long.toString(),
    },
  ]);
  const line = "Поиск EN " + "x".repeat(49);
  const dense = Buffer.from(
    (line + "\n").repeat(UNITS - 1) + "late-dense " + "y".repeat(52) + "\n",
  );
  assert.equal(dense.length, BYTES);
  commit(view, dense);
  assert.deepEqual(view.search("END-42"), []);
  const description = view.describe(ID);
  assert.equal(description.units.length, UNITS);
  for (let i = 0; i < UNITS; i++) {
    const expected = i === UNITS - 1 ? "late-dense " + "y".repeat(52) : line;
    assert.deepEqual(description.units[i], {
      id: `h${i + 1}`,
      start: 64 * i,
      end: 64 * i + 63,
      line: i + 1,
      excerpt: expected,
    });
  }
  assert.equal(view.search("late-dense")[0].id, "h16384");
  assert.deepEqual(view.selected(ID, "h16384").units, [description.units.at(-1)]);
  const over = Buffer.alloc(BYTES + 1, 65);
  const pending = admit(view, over);
  assert.throws(() => view.replace(ID, pending, read(over)), /source-limit/u);
  assert.equal(view.describe(ID).outcome, "pending");
  assert.deepEqual(view.search("late-dense"), []);
  assert.throws(() => view.replace(ID, pending, read(over)), /source-limit/u);
  const unitOver = Buffer.from("---\nkey: yes\n---\n" + "excess\n".repeat(UNITS + 1));
  commit(view, unitOver);
  assert.deepEqual(view.describe(ID), {
    sourcePath: PATH,
    revision: sourceDigest(unitOver),
    outcome: "failed",
    profile: MD_SCALE_PROFILE,
    reason: "unit-limit",
    properties: [],
    units: [],
  });
  assert.deepEqual(view.search("excess"), []);
  assert.equal(view.integrity(), true);
});

test("closed oversized header preserves exact body, invalid UTF-8 and unclosed header publish no evidence", (t) => {
  const view = writer(t, scratch(t));
  const header = "---\nkey: " + "a".repeat(8192) + "\n---\n";
  const raw = Buffer.from(header + "partial-only");
  commit(view, raw);
  const desc = view.describe(ID);
  assert.equal(desc.outcome, "partial");
  assert.equal(desc.reason, "frontmatter-limit");
  assert.deepEqual(desc.properties, []);
  assert.deepEqual(desc.units, [
    {
      id: "h1",
      start: Buffer.byteLength(header),
      end: raw.length,
      line: 4,
      excerpt: "partial-only",
    },
  ]);
  assert.equal(view.search("partial-only").length, 1);
  for (const [input, outcome, reason] of [
    [Buffer.from([65, 255]), "failed", "invalid-utf8"],
    [Buffer.from("---\nkey: forbidden\npartial-only"), "partial", "unclosed-frontmatter"],
    [Buffer.from("---\nkey: [\n---\npartial-only"), "partial", "malformed-frontmatter"],
    [Buffer.from("\n \n"), "empty", undefined],
  ]) {
    commit(view, input);
    const result = view.describe(ID);
    assert.equal(result.outcome, outcome);
    assert.equal(result.reason, reason);
    assert.deepEqual(result.properties, []);
    assert.equal(result.units.length, reason === "malformed-frontmatter" ? 1 : 0);
  }
  const onlyProperties = Buffer.from("---\nkey: yes\n---\n");
  commit(view, onlyProperties);
  assert.equal(view.describe(ID).outcome, "complete");
  assert.deepEqual(view.describe(ID).units, []);
  assert.deepEqual(view.describe(ID).properties, [{ key: "key", type: "string", value: "yes" }]);
});

test("registry is fixed, FK enforces membership, incompatible formats and owned files refuse without replacement", (t) => {
  const file = scratch(t);
  const view = writer(t, file);
  const db = peer(t, file);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 7);
  assert.deepEqual(
    db
      .prepare("SELECT profile,contract FROM extraction_profile")
      .all()
      .map((row) => ({ ...row })),
    [{ profile: MD_SCALE_PROFILE, contract: MD_SCALE_DESCRIPTOR.contract }],
  );
  assert(Object.isFrozen(MD_SCALE_DESCRIPTOR));
  assert(Object.isFrozen(V7_PROFILES));
  const raw = Buffer.from("canonical");
  assert.throws(
    () => view.stage(ID, sourceDigest(raw), MD_PROFILE, PATH),
    /unavailable-extraction-profile/u,
  );
  assert.throws(
    () => view.stage(ID, sourceDigest(raw), MD_SCALE_PROFILE, "bad.pdf"),
    /invalid-source-id/u,
  );
  assert.throws(
    () => view.stage(ID, sourceDigest(raw), MD_SCALE_PROFILE, "../bad.md"),
    /invalid-source-id/u,
  );
  assert.throws(
    () =>
      db
        .prepare("INSERT INTO source VALUES(?,?,?,?,?,0,'pending','{}',?)")
        .run(ID, PATH, sourceDigest(raw), "public", ID, MD_PROFILE),
    /FOREIGN KEY/u,
  );
  commit(view, raw);
  assert.throws(
    () => persistentScaleMarkdownView(file, "public", { create: true }),
    /EEXIST|candidate-sidecar-exists/u,
  );
  assert.throws(() => persistentMarkdownView(file, "public"), /unrecognized-index/u);
  assert.throws(() => persistentCandidateMixedView(file, "public"), /unrecognized-index/u);
  assert.throws(() => readScaleMarkdownView(file, "restricted"), /invalid-markdown-index/u);
  assert.equal(view.search("canonical").length, 1);
  for (const [i, opener] of [persistentMarkdownView, persistentCandidateMixedView].entries()) {
    const old = file + i + ".sqlite";
    opener(old, "public", { create: true }).close();
    const before = readFileSync(old);
    assert.throws(() => persistentScaleMarkdownView(old, "public"), /unrecognized-index/u);
    assert.throws(() => persistentScaleMarkdownView(old, "public", { create: true }), /EEXIST/u);
    assert.deepEqual(readFileSync(old), before);
  }
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const absent = file + suffix + ".sqlite";
    writeFileSync(absent + suffix, "sentinel");
    assert.throws(
      () => persistentScaleMarkdownView(absent, "public", { create: true }),
      /candidate-sidecar-exists/u,
    );
    assert.equal(existsSync(absent), false);
    assert.equal(readFileSync(absent + suffix, "utf8"), "sentinel");
  }
});

test("both existing connections and reopen refuse registry and source/profile tampering", (t) => {
  const file = scratch(t);
  const view = writer(t, file);
  const reader = readScaleMarkdownView(file, "public");
  connections.get(t).push(reader);
  const db = peer(t, file);
  const raw = Buffer.from("trusted");
  const generation = commit(view, raw);
  assert.equal(reader.search("trusted").length, 1);
  const profile = MD_SCALE_PROFILE,
    contract = MD_SCALE_DESCRIPTOR.contract;
  const setContract = db.prepare("UPDATE extraction_profile SET contract=? WHERE profile=?");
  const setSource = (column, value) =>
    db.prepare(`UPDATE source SET ${column}=? WHERE id=?`).run(value, ID);
  db.exec("PRAGMA foreign_keys=OFF");
  const faults = [
    [
      () => setContract.run(contract + "\0bogus", profile),
      () => setContract.run(contract, profile),
    ],
    [
      () => db.prepare("INSERT INTO extraction_profile VALUES(?,?)").run("other", contract),
      () => db.exec("DELETE FROM extraction_profile WHERE profile='other'"),
    ],
    [
      () => db.exec("DELETE FROM extraction_profile"),
      () => db.prepare("INSERT INTO extraction_profile VALUES(?,?)").run(profile, contract),
    ],
    [() => setSource("profile", MD_PROFILE), () => setSource("profile", profile)],
    [() => setSource("path_key", "Wrong.pdf"), () => setSource("path_key", PATH)],
    [() => setSource("path_key", PATH + "\0fake"), () => setSource("path_key", PATH)],
    [() => setSource("scope", "restricted"), () => setSource("scope", "public")],
    [() => setSource("bytes", BYTES + 1), () => setSource("bytes", raw.length)],
  ];
  for (const [tamper, restore] of faults) {
    tamper();
    const error = /invalid-(?:profile-registry|scale-index|markdown-index)/u;
    assert.throws(() => reader.search("absent"), error);
    assert.throws(() => reader.describe(ID), error);
    assert.throws(() => reader.selected(ID, "h1"), error);
    assert.throws(() => view.search("trusted"), error);
    assert.throws(() => view.stage(OTHER, sourceDigest(raw), profile, "another.md"), error);
    assert.throws(() => view.replace(ID, generation, noRead), error);
    assert.throws(() => view.remove(ID, generation), error);
    assert.throws(() => view.rename(ID, generation, "renamed.md", noRead), error);
    assert.throws(() => view.repair(), error);
    assert.throws(() => view.integrity(), error);
    assert.throws(() => persistentScaleMarkdownView(file, "public"), error);
    assert.throws(() => readScaleMarkdownView(file, "public"), error);
    restore();
    assert.equal(reader.search("trusted").length, 1);
    assert.equal(view.indexedSources()[0].generation, generation);
  }
  db.prepare("UPDATE source SET detail=? WHERE id=?").run(
    JSON.stringify({ properties: [{ key: "num", type: "number", value: "not numeric" }] }),
    ID,
  );
  assert.throws(() => reader.search("trusted"), /invalid-scale-detail/u);
  assert.throws(() => reader.describe(ID), /invalid-scale-detail/u);
  assert.throws(() => reader.selected(ID, "h1"), /invalid-scale-detail/u);
  db.exec("UPDATE source SET detail='{\"properties\":[]}'");
  db.exec("UPDATE evidence SET end=end+1");
  assert.throws(() => reader.selected(ID, "h1"), /invalid-scale-evidence/u);
  assert.throws(() => reader.describe(ID), /invalid-scale-evidence/u);
});

test("exact claims, peer updates, rollback, rename, delete and reopen preserve identities and current evidence", (t) => {
  const file = scratch(t);
  const view = writer(t, file);
  const second = writer(t, file, false);
  const db = peer(t, file);
  const original = Buffer.from("first\nold-text");
  const generation = admit(view, original);
  assert.equal(
    view.replace(ID, generation, (path, max) => {
      assert.equal(second.replace(ID, generation, noRead), false);
      assert.deepEqual(second.search("old-text"), []);
      return read(original)(path, max);
    }),
    true,
  );
  const rows = () =>
    db.prepare("SELECT rowid,source,unit,start,end,line,body FROM evidence ORDER BY rowid").all();
  const before = rows();
  const target = "Moved/Решение.md";
  assert.throws(
    () => view.rename(ID, generation, target, read(Buffer.from("bad"), target)),
    /revision-mismatch/u,
  );
  const renamed = view.rename(ID, generation, target, read(original, target));
  assert.deepEqual(rows(), before);
  assert.notEqual(renamed.generation, generation);
  assert.equal(second.remove(ID, generation), false);
  assert.equal(second.search("old-text")[0].sourcePath, target);
  const newer = Buffer.from("new-text\nsecond");
  const next = admit(view, newer, ID, target);
  assert.deepEqual(second.search("old-text"), []);
  assert.equal(second.describe(ID).outcome, "pending");
  assert.equal(second.selected(ID, "h1"), null);
  assert.throws(() => view.replace(ID, next, read(original, target)), /revision-mismatch/u);
  db.exec(
    "CREATE TRIGGER reject_second BEFORE INSERT ON evidence WHEN new.unit='h2' BEGIN SELECT RAISE(ABORT,'synthetic rollback'); END",
  );
  assert.throws(() => view.replace(ID, next, read(newer, target)), /synthetic rollback/u);
  assert.deepEqual(rows(), []);
  assert.deepEqual(second.search("new-text"), []);
  assert.equal(second.indexedSources()[0].generation, next);
  db.exec("DROP TRIGGER reject_second");
  const reopened = writer(t, file, false);
  assert.equal(reopened.replace(ID, next, read(newer, target)), true);
  assert.equal(second.search("new-text")[0].revision, sourceDigest(newer));
  const bad = Buffer.from("stale");
  const stale = admit(view, bad, ID, target);
  const fresh = Buffer.from("latest");
  let current;
  assert.equal(
    view.replace(ID, stale, () => {
      current = admit(second, fresh, ID, target);
      return bad;
    }),
    false,
  );
  assert.equal(view.replace(ID, stale, noRead), false);
  assert.equal(view.replace(ID, current, read(fresh, target)), true);
  assert.deepEqual(second.search("stale"), []);
  assert.equal(view.repair(), true);
  assert.equal(second.search("latest").length, 1);
  assert.equal(view.remove(ID, current), true);
  assert.equal(second.describe(ID), null);
  assert.deepEqual(second.search("latest"), []);
  const recreate = admit(view, fresh, ID, target);
  assert.notEqual(recreate, current);
  assert.equal(second.replace(ID, current, noRead), false);
  assert.equal(second.replace(ID, recreate, read(fresh, target)), true);
  assert.equal(view.integrity(), true);
});

test("scale validators reject invalid metadata and locator shapes", () => {
  const unit = { id: "h1", start: 0, end: 3, line: 1, excerpt: "abc" };
  assert.deepEqual(checkedScaleUnit(unit, 3), unit);
  for (const patch of [
    { id: "h0" },
    { id: "h16385" },
    { id: "h2" },
    { start: -1 },
    { end: 4 },
    { line: 2 },
    { excerpt: "a\nb" },
    { excerpt: "   " },
    { excerpt: "я" },
    { locator: {} },
  ]) {
    assert.throws(() => checkedScaleUnit({ ...unit, ...patch }, 3), /invalid-scale-evidence/u);
  }
  for (const [outcome, detail, count] of [
    ["complete", { properties: [] }, 0],
    ["failed", { properties: [], reason: "unit-limit" }, 1],
    ["partial", { properties: [], reason: "unclosed-frontmatter" }, 1],
    ["partial", { properties: [], reason: "unknown" }, 1],
    ["empty", { properties: [], reason: "unknown" }, 0],
    ["complete", { properties: [{ key: "a", type: "date", value: "2026-02-31" }] }, 1],
  ])
    assert.throws(
      () => checkScaleDetail(outcome, detail, count),
      /invalid-scale-(?:outcome|detail)/u,
    );
});

test("corpus admission uses the ordinary inclusive byte and source-count limits", (t) => {
  const file = scratch(t);
  const view = writer(t, file);
  const raw = Buffer.alloc(BYTES, 32);
  const idAt = (i) => `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
  for (let i = 1; i <= 32; i++) commit(view, raw, idAt(i), `${i}.md`);
  const over = Buffer.from("x");
  const pending = admit(view, over, idAt(33), "33.md");
  assert.throws(() => view.replace(idAt(33), pending, read(over, "33.md")), /corpus-byte-limit/u);
  assert.equal(view.describe(idAt(33)).outcome, "pending");
  const db = peer(t, file);
  assert.equal(db.prepare("SELECT sum(bytes) AS total FROM source").get().total, 32 * BYTES);
  assert.equal(view.remove(idAt(1), view.indexedSources()[0].generation), true);
  assert.equal(view.replace(idAt(33), pending, read(over, "33.md")), true);
  assert.equal(view.search("x")[0].sourceId, idAt(33));
  // Fill the remaining catalogue with valid pending metadata; no original reads.
  const insert = db.prepare("INSERT INTO source VALUES(?,?,?,?,?,0,'pending','{}',?)");
  const pendingRevision = sourceDigest(raw);
  db.exec("BEGIN IMMEDIATE");
  for (let i = 34; i <= 10001; i++)
    insert.run(idAt(i), `${i}.md`, pendingRevision, "public", idAt(i), MD_SCALE_PROFILE);
  db.exec("COMMIT");
  assert.equal(view.indexedSources().length, 10_000);
  assert.throws(() => admit(view, over, idAt(10002), "10002.md"), /source-count-limit/u);
  assert.equal(
    view.stage(idAt(33), sourceDigest(over), MD_SCALE_PROFILE, "33.md").outcome,
    "complete",
  );
  // A peer bypassing admission must also be refused by the persisted-data proof.
  insert.run(idAt(10002), "10002.md", pendingRevision, "public", idAt(10002), MD_SCALE_PROFILE);
  assert.throws(() => readScaleMarkdownView(file, "public"), /invalid-scale-index/u);
  assert.throws(() => view.search("x"), /invalid-scale-index/u);
  db.prepare("DELETE FROM source WHERE id=?").run(idAt(10002));
  db.prepare("UPDATE source SET bytes=?,outcome='empty' WHERE id IN (?,?)").run(
    BYTES,
    idAt(34),
    idAt(35),
  );
  assert.throws(() => view.search("x"), /invalid-scale-index/u);
  db.prepare("UPDATE source SET bytes=0,outcome='pending' WHERE id IN (?,?)").run(
    idAt(34),
    idAt(35),
  );
  assert.equal(view.search("x")[0].sourceId, idAt(33));
});

test("closed clean reopen retains exact source, revision, generation and rowid; claim tampering fails fenced", (t) => {
  const file = scratch(t);
  const raw = Buffer.from("original\0token\nПоздний");
  const first = persistentScaleMarkdownView(file, "public", { create: true });
  const generation = commit(first, raw);
  const metadata = first.indexedSources();
  const desc = first.describe(ID);
  first.close();
  const view = writer(t, file, false);
  const db = peer(t, file);
  const saved = db.prepare("SELECT rowid,source,unit FROM evidence ORDER BY rowid").all();
  assert.deepEqual(view.indexedSources(), metadata);
  assert.deepEqual(view.describe(ID), desc);
  assert.equal(view.replace(ID, generation, noRead), false);
  const moved = view.rename(ID, generation, "renamed.md", read(raw, "renamed.md"));
  assert.deepEqual(
    db.prepare("SELECT rowid,source,unit FROM evidence ORDER BY rowid").all(),
    saved,
  );
  const next = Buffer.from("must-not-publish");
  const claimed = admit(view, next, ID, "renamed.md");
  assert.throws(
    () =>
      view.replace(ID, claimed, () => {
        db.exec("UPDATE extraction_profile SET contract='tampered'");
        return next;
      }),
    { code: "FIXTURE_ADMISSION_RECOVERY_REQUIRED" },
  );
  db.prepare("UPDATE extraction_profile SET contract=?").run(MD_SCALE_DESCRIPTOR.contract);
  assert.equal(view.describe(ID).outcome, "pending");
  assert.deepEqual(view.search("must-not-publish"), []);
  assert.equal(view.replace(ID, claimed, noRead), false);
  assert.equal(view.remove(ID, moved.generation), false);
  assert.equal(view.remove(ID, claimed), true);
  assert.equal(view.replace(ID, claimed, noRead), false);
  commit(view, next, ID, "renamed.md");
  assert.equal(view.search("must-not-publish").length, 1);
});

test("v7 markers alone cannot substitute a legacy CHECK schema for the registry FK", (t) => {
  const file = scratch(t);
  persistentMarkdownView(file, "public", { create: true }).close();
  const db = peer(t, file);
  db.exec(
    "PRAGMA user_version=7; CREATE TABLE extraction_profile(profile TEXT PRIMARY KEY NOT NULL, contract TEXT NOT NULL)",
  );
  db.prepare("INSERT INTO extraction_profile VALUES(?,?)").run(
    MD_SCALE_PROFILE,
    MD_SCALE_DESCRIPTOR.contract,
  );
  assert.throws(() => persistentScaleMarkdownView(file, "public"), /invalid-profile-registry/u);
  assert.throws(() => readScaleMarkdownView(file, "public"), /invalid-profile-registry/u);
});
