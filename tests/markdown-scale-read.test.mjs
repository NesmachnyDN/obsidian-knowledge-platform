import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { persistentScaleMarkdownView, readScaleMarkdownView } from "../core/fixture-lifecycle.mjs";
import {
  MD_SCALE_DESCRIPTOR,
  MD_SCALE_PROFILE,
  SCALE_DETAIL_BYTES,
  checkScaleDetail,
} from "../core/extraction-profile.mjs";
import { sourceDigest } from "../core/source-primitives.mjs";
import { checkedMarkdownScale } from "../core/markdown.mjs";
import { SCALE_MARKDOWN_COORDINATES } from "../core/source-coordinates.mjs";
import { bindNamedSources } from "../core/named-sources.mjs";
import { lexicalReader } from "../core/lexical.mjs";
import {
  bindStorage,
  transaction,
  verifyScaleLexicalStorage,
  verifyScaleSourceMetadata,
} from "../core/storage/lexical-storage.mjs";

const ID = "10000000-0000-4000-8000-000000000001";
const OTHER = "10000000-0000-4000-8000-000000000002";
const PATH = "Notes/Проверка.md";
const UNITS = 16_384;
const BYTES = 1_048_576;

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "okp-scale-read-"));
  const file = join(dir, "candidate.sqlite");
  const writer = persistentScaleMarkdownView(file, "public", { create: true });
  const peer = new DatabaseSync(file);
  const reader = readScaleMarkdownView(file, "public");
  const db = new DatabaseSync(file, { readOnly: true });
  t.after(() => {
    db.close();
    reader.close();
    peer.close();
    writer.close();
    rmSync(dir, { recursive: true, force: true });
  });
  function commit(raw, id = ID, path = PATH) {
    const { generation } = writer.stage(id, sourceDigest(raw), MD_SCALE_PROFILE, path);
    assert(
      writer.replace(id, generation, (key, max) => {
        assert.equal(key, path);
        assert.equal(max, BYTES);
        return raw;
      }),
    );
    return generation;
  }
  return { file, writer, peer, reader, db, commit };
}
function snapshotReader(db, storage = bindStorage(db)) {
  const named = bindNamedSources(db, "public", SCALE_MARKDOWN_COORDINATES);
  const read = lexicalReader(
    storage,
    ({ scope }) => scope === "public",
    SCALE_MARKDOWN_COORDINATES,
  );
  return { named, read };
}
function denseProperties() {
  const prefix = 'flag: true\nlarge: "';
  const value = "x".repeat(8192 - prefix.length - 2);
  return { raw: Buffer.from(`---\n${prefix}${value}"\n---\n` + "a\n".repeat(UNITS)), value };
}

test("dense near-limit Properties are read and parsed once per source, including rejecting predicates", (t) => {
  const { db, commit, writer } = fixture(t);
  const { raw, value } = denseProperties();
  assert.equal(raw.length, 40_968);
  commit(raw);
  commit(Buffer.from("---\nflag: false\n---\na\na\n"), OTHER, "other.md");
  const storage = bindStorage(db);
  const { one, scaleRead } = storage;
  const reads = new Map(),
    parses = new Map();
  let hitReads = 0;
  // Observe the actual storage/lexical seam. The detail getter counts each
  // access, including every JSON.parse; the candidate iterator has no detail.
  storage.one = (id) => {
    reads.set(id, (reads.get(id) ?? 0) + 1);
    const { detail, ...source } = one(id);
    return {
      ...source,
      get detail() {
        parses.set(id, (parses.get(id) ?? 0) + 1);
        return detail;
      },
    };
  };
  storage.scaleRead = {
    ...scaleRead,
    *matches(term) {
      for (const candidate of scaleRead.matches(term)) {
        assert.deepEqual(Object.keys(candidate).sort(), ["rowid", "sourceId"]);
        yield candidate;
      }
    },
    describe(id, bytes) {
      const rows = scaleRead.describe(id, bytes);
      assert(rows.every((row) => !Object.hasOwn(row, "detail")));
      return rows;
    },
    hit(rowid) {
      hitReads++;
      return scaleRead.hit(rowid);
    },
  };
  const { named, read } = snapshotReader(db, storage);
  const desc = named.readSnapshot(() => read.describe(ID));
  assert.deepEqual(desc.properties, [
    { key: "flag", type: "boolean", value: true },
    { key: "large", type: "string", value },
  ]);
  assert.equal(desc.units.length, UNITS);
  assert.deepEqual(desc.units.at(-1), {
    id: "h16384",
    start: 40966,
    end: 40967,
    line: 16388,
    excerpt: "a",
  });
  assert.deepEqual([...reads], [[ID, 1]]);
  assert.deepEqual([...parses], [[ID, 1]]);
  reads.clear();
  parses.clear();
  const query = (flag, limit = 20) =>
    named.readSnapshot(() =>
      read.search("a", { key: "flag", type: "boolean", value: flag }, limit),
    );
  const expected = Array.from({ length: UNITS }, (_, i) => `h${i + 1}`)
    .sort()
    .slice(0, 20);
  assert.deepEqual(
    query(true).map(({ id, sourceId }) => [sourceId, id]),
    expected.map((id) => [ID, id]),
  );
  assert.deepEqual([...reads], [[ID, 1]]);
  assert.deepEqual([...parses], [[ID, 1]]);
  assert.equal(hitReads, 20);
  reads.clear();
  parses.clear();
  hitReads = 0;
  assert.deepEqual(
    query(false).map(({ id, sourceId }) => [sourceId, id]),
    [
      [OTHER, "h1"],
      [OTHER, "h2"],
    ],
  );
  assert.deepEqual(
    [...reads],
    [
      [ID, 1],
      [OTHER, 1],
    ],
  );
  assert.deepEqual(
    [...parses],
    [
      [ID, 1],
      [OTHER, 1],
    ],
  );
  assert.equal(hitReads, 2);
  assert.deepEqual(
    writer.search("a", { key: "flag", type: "boolean", value: true }, 1).map(({ id }) => id),
    ["h1"],
  );
});

test("legitimate near-limit escaped scalar and dense typed lists survive the serialized detail bound", (t) => {
  const { commit, reader, peer } = fixture(t);
  // YAML's two-character \L escape expands to a three-byte UTF-8 separator;
  // JSON NUL control escapes expand to six bytes. Preserve both at the limit.
  for (const [escape, decoded] of [
    ["\\L", "\u2028"],
    ["\\0", "\0"],
  ]) {
    const value = escape.repeat(4092);
    const header = `v: "${value}"  \n`;
    assert.equal(Buffer.byteLength(header), 8192);
    commit(Buffer.from(`---\n${header}---\na`));
    assert.deepEqual(reader.describe(ID).properties, [
      { key: "v", type: "string", value: decoded.repeat(4092) },
    ]);
    assert(
      peer.prepare("SELECT octet_length(detail) AS size FROM source WHERE id=?").get(ID).size <=
        SCALE_DETAIL_BYTES,
    );
  }
  const lists = Array.from(
    { length: 64 },
    (_, i) => `p${i}: [${Array(60).fill("0").join(",")}]\n`,
  ).join("");
  assert(Buffer.byteLength(lists) <= 8192);
  commit(Buffer.from(`---\n${lists}---\na`));
  const props = reader.describe(ID).properties;
  assert.equal(props.length, 64);
  assert(
    props.every(
      ({ type, value }) => type === "list" && value.length === 60 && value.every((n) => n === 0),
    ),
  );
  assert.throws(
    () =>
      checkScaleDetail(
        "complete",
        { properties: [{ key: "huge", type: "string", value: "x".repeat(1_000_000) }] },
        1,
      ),
    /invalid-scale-detail/u,
  );
  const individuallyBounded = Array.from({ length: 64 }, (_, i) => ({
    key: `p${i}`,
    type: "string",
    value: "\0".repeat(8192),
  }));
  assert.throws(
    () => checkScaleDetail("complete", { properties: individuallyBounded }, 1),
    /invalid-scale-detail/u,
  );
});

// Real peer writes, plus a bounded observer of actual SQLite projections to
// assert that oversized values are refused before transferring their payload.
function observeStatement(db, find, method, inspect) {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    prepare(sql) {
      const statement = db.prepare(sql);
      if (!find(sql)) return statement;
      return {
        [method](...args) {
          const result = statement[method](...args);
          calls++;
          inspect(result);
          return result;
        },
      };
    },
  };
}

test("oversized registry, detail, excerpt, locator, cardinality and aggregate evidence refuse before disclosure", (t) => {
  const { writer, reader, db, peer, commit } = fixture(t);
  const raw = Buffer.from("aaaa\nbbbb");
  commit(raw);
  const invalidRegistry = observeStatement(
    db,
    (sql) => sql.includes("FROM extraction_profile LIMIT"),
    "all",
    (rows) => {
      assert(rows.length <= 2);
      assert(
        rows.some((row) => row.contract === null || row.profile === null) || rows.length === 2,
      );
    },
  );
  peer.exec("UPDATE extraction_profile SET contract=CAST(zeroblob(1000000) AS TEXT)");
  assert.throws(() => verifyScaleLexicalStorage(invalidRegistry), /invalid-profile-registry/u);
  assert.throws(() => reader.search("aaaa"), /invalid-profile-registry/u);
  peer.prepare("UPDATE extraction_profile SET contract=?").run(MD_SCALE_DESCRIPTOR.contract);
  peer.exec(
    "INSERT INTO extraction_profile VALUES(CAST(zeroblob(1000000) AS TEXT),'x'),('extra','y')",
  );
  assert.throws(() => verifyScaleLexicalStorage(invalidRegistry), /invalid-profile-registry/u);
  assert.equal(invalidRegistry.calls, 2);
  peer.prepare("DELETE FROM extraction_profile WHERE profile<>?").run(MD_SCALE_PROFILE);
  const tooLarge = JSON.stringify({
    properties: [{ key: "huge", type: "string", value: "a".repeat(1_000_000) }],
  });
  peer.prepare("UPDATE source SET detail=?").run(tooLarge);
  const sourceProjection = observeStatement(
    db,
    (sql) => sql.includes("AS detail,bytes FROM source WHERE id"),
    "get",
    (row) => assert.equal(row.detail, null),
  );
  assert.throws(() => bindStorage(sourceProjection, true).one(ID), /invalid-scale-index/u);
  assert.throws(() => reader.describe(ID), /invalid-scale-index/u);
  assert.equal(sourceProjection.calls, 1);
  peer.exec("UPDATE source SET detail='{\"properties\":[]}'");
  const bodyProjection = observeStatement(
    db,
    (sql) => sql.includes("FROM evidence WHERE source=? AND unit=?"),
    "get",
    (row) => assert.equal(row.excerpt, null),
  );
  for (const sql of [
    "UPDATE evidence SET body=CAST(zeroblob(1048577) AS TEXT) WHERE unit='h1'",
    "UPDATE evidence SET start=NULL,end=NULL,line=NULL,locator=CAST(zeroblob(1000000) AS TEXT) WHERE unit='h1'",
  ]) {
    peer.exec(sql);
    assert.throws(
      () => bindStorage(bodyProjection, true).scaleRead.selected(ID, "h1"),
      /invalid-scale-evidence/u,
    );
    for (const operation of [
      () => reader.describe(ID),
      () => reader.search("aaaa"),
      () => reader.selected(ID, "h1"),
    ])
      assert.throws(operation, /invalid-scale-evidence/u);
    peer.exec("UPDATE evidence SET start=0,end=4,line=1,body='aaaa',locator=NULL WHERE unit='h1'");
  }
  assert.equal(bodyProjection.calls, 2);
  let guarded = 0;
  const noMaterialization = {
    prepare(sql) {
      if (sql.includes("FROM evidence WHERE source=? ORDER BY rowid")) {
        guarded++;
        return { all: () => assert.fail("oversized evidence materialization") };
      }
      return db.prepare(sql);
    },
  };
  // Two individually valid ranges whose bytes exceed the source budget.
  peer.exec(
    "UPDATE source SET bytes=4; UPDATE evidence SET start=1,end=4,line=2,body='bbb' WHERE unit='h2'",
  );
  assert.throws(
    () => bindStorage(noMaterialization, true).scaleRead.describe(ID, 4),
    /invalid-scale-evidence/u,
  );
  assert.throws(() => reader.describe(ID), /invalid-scale-evidence/u);
  peer.exec(
    "UPDATE source SET bytes=1048576; UPDATE evidence SET start=5,end=9,line=2,body='bbbb' WHERE unit='h2'",
  );
  const insert = peer.prepare(
    "INSERT INTO evidence(source,unit,start,end,line,body) VALUES(?,?,?, ?,?, 'a')",
  );
  peer.exec("BEGIN IMMEDIATE");
  for (let i = 3; i <= UNITS + 1; i++) insert.run(ID, `h${i}`, i * 2, i * 2 + 1, i);
  peer.exec("COMMIT");
  assert.throws(
    () => bindStorage(noMaterialization, true).scaleRead.describe(ID, BYTES),
    /invalid-scale-evidence/u,
  );
  assert.throws(() => reader.describe(ID), /invalid-scale-evidence/u);
  assert.throws(() => writer.indexedSources(), /invalid-scale-evidence/u);
  assert.equal(guarded, 2);
});

test("peer lossy path and unit bytes refuse inventory, search, describe, selected, reopen and lifecycle", (t) => {
  const { file, writer, reader, peer, commit } = fixture(t);
  const raw = Buffer.from("trusted");
  const generation = commit(raw);
  assert.equal(reader.search("trusted")[0].sourcePath, PATH);
  const revision = sourceDigest(raw);
  peer.exec("PRAGMA foreign_keys=OFF");
  const faults = [
    [
      "UPDATE source SET path_key=CAST(X'FF2E6D64' AS TEXT)",
      "SELECT hex(path_key) AS bytes FROM source",
      "FF2E6D64",
      () => peer.prepare("UPDATE source SET path_key=?").run(PATH),
    ],
    [
      "UPDATE evidence SET unit='h1'||char(0)||'suffix'",
      "SELECT hex(unit) AS bytes FROM evidence",
      "683100737566666978",
      () => peer.exec("UPDATE evidence SET unit='h1'"),
    ],
    [
      "UPDATE evidence SET unit=CAST(X'6831FF' AS TEXT)",
      "SELECT hex(unit) AS bytes FROM evidence",
      "6831FF",
      () => peer.exec("UPDATE evidence SET unit='h1'"),
    ],
    [
      "UPDATE source SET generation=substr(generation,1,35)||char(0)",
      "SELECT hex(substr(CAST(generation AS BLOB),36)) AS bytes FROM source",
      "00",
      () => peer.prepare("UPDATE source SET generation=?").run(generation),
    ],
    [
      "UPDATE source SET rev=CAST(substr(rev,1,63)||X'FF' AS TEXT)",
      "SELECT hex(substr(CAST(rev AS BLOB),64)) AS bytes FROM source",
      "FF",
      () => peer.prepare("UPDATE source SET rev=?").run(revision),
    ],
    [
      "UPDATE source SET id=CAST(substr(id,1,35)||X'FF' AS TEXT); UPDATE evidence SET source=CAST(substr(source,1,35)||X'FF' AS TEXT)",
      "SELECT hex(substr(CAST(id AS BLOB),36)) AS bytes FROM source",
      "FF",
      () => {
        peer.prepare("UPDATE source SET id=?").run(ID);
        peer.prepare("UPDATE evidence SET source=?").run(ID);
      },
    ],
    [
      "UPDATE source SET scope='publi'||char(0)",
      "SELECT hex(scope) AS bytes FROM source",
      "7075626C6900",
      () => peer.exec("UPDATE source SET scope='public'"),
    ],
    [
      "UPDATE source SET profile=CAST(substr(profile,1,length(profile)-1)||X'FF' AS TEXT)",
      "SELECT hex(substr(CAST(profile AS BLOB),-1)) AS bytes FROM source",
      "FF",
      () => peer.prepare("UPDATE source SET profile=?").run(MD_SCALE_PROFILE),
    ],
    [
      "UPDATE source SET outcome=CAST(X'636F6D706C6574FF' AS TEXT)",
      "SELECT hex(outcome) AS bytes FROM source",
      "636F6D706C6574FF",
      () => peer.exec("UPDATE source SET outcome='complete'"),
    ],
  ];
  for (const [tamper, bytes, expected, restore] of faults) {
    peer.exec(tamper);
    assert.equal(peer.prepare(bytes).get().bytes, expected);
    const error = /invalid-(?:scale-(?:index|evidence)|markdown-index)/u;
    for (const operation of [
      () => verifyScaleSourceMetadata(peer),
      () => writer.indexedSources(),
      () => reader.search("absent"),
      () => reader.search("trusted"),
      () => reader.describe(ID),
      () => reader.selected(ID, "h1"),
      () => readScaleMarkdownView(file, "public"),
      () => writer.stage(OTHER, sourceDigest(raw), MD_SCALE_PROFILE, "other.md"),
      () => writer.replace(ID, generation, () => assert.fail("malformed identity read")),
      () => writer.rename(ID, generation, "moved.md", () => assert.fail("malformed identity read")),
      () => writer.remove(ID, generation),
    ])
      assert.throws(operation, error);
    restore();
    assert.equal(reader.search("trusted")[0].id, "h1");
    assert.equal(reader.selected(ID, "h1").sourcePath, PATH);
  }
  const replacement = "valid-�.md";
  assert(writer.rename(ID, generation, replacement, () => raw));
  assert.equal(reader.search("trusted")[0].sourcePath, replacement);
});

test("a peer commits incompatible source metadata inside an active cached WAL read snapshot", (t) => {
  const { db, peer, commit } = fixture(t);
  commit(Buffer.from("trusted"));
  const { named, read } = snapshotReader(db);
  const getPath = () => read.search("trusted")[0].sourcePath;
  assert.equal(named.readSnapshot(getPath), PATH); // warm the metadata proof
  const before = db.prepare("PRAGMA data_version").get().data_version;
  assert.throws(
    () =>
      named.readSnapshot(() => {
        assert(db.isTransaction);
        assert.equal(getPath(), PATH);
        peer.exec("UPDATE source SET path_key=CAST(X'FF2E6D64' AS TEXT)");
        assert.equal(
          peer.prepare("SELECT hex(path_key) AS bytes FROM source").get().bytes,
          "FF2E6D64",
        );
        assert.equal(getPath(), PATH); // genuine old WAL snapshot remains visible
        return getPath();
      }),
    /evidence-unavailable/u,
  );
  assert(!db.isTransaction);
  assert.notEqual(db.prepare("PRAGMA data_version").get().data_version, before);
  assert.throws(
    () => named.readSnapshot(() => assert.fail("incompatible proof reused")),
    /invalid-scale-index/u,
  );
  assert.throws(() => named.indexed(), /invalid-scale-index/u);
  peer.prepare("UPDATE source SET path_key=?").run(PATH);
  assert.equal(named.readSnapshot(getPath), PATH);
  assert.equal(named.indexed()[0].pathKey, PATH);
});

test("shared v7 proof refuses cross-unit contradictions before any committed disclosure", (t) => {
  const { writer, reader, peer, commit } = fixture(t);
  function refuse() {
    for (const operation of [
      () => verifyScaleSourceMetadata(peer),
      () => reader.search("bbbb"),
      () => reader.search("absent"),
      () => reader.selected(ID, "h1"),
      () => reader.selected(ID, "h2"),
      () => reader.describe(ID),
      () => writer.indexedSources(),
    ])
      assert.throws(operation, /invalid-scale-evidence/u);
  }
  const raw = Buffer.from("aaaa\nbbbb");
  commit(raw);
  assert.deepEqual(reader.describe(ID).units, [
    { id: "h1", start: 0, end: 4, line: 1, excerpt: "aaaa" },
    { id: "h2", start: 5, end: 9, line: 2, excerpt: "bbbb" },
  ]);
  assert.equal(raw.subarray(1, 5).toString(), "aaa\n");
  // Widths, unit IDs, row count and aggregate byte budget are all valid.
  for (const start of [1, 4]) {
    peer.prepare("UPDATE evidence SET start=?,end=? WHERE unit='h2'").run(start, start + 4);
    refuse();
    peer.exec("UPDATE evidence SET start=5,end=9 WHERE unit='h2'");
    assert.equal(reader.search("bbbb")[0].start, 5);
    assert.equal(reader.selected(ID, "h2").units[0].end, 9);
    assert.equal(writer.indexedSources().length, 1);
  }
  // Nonconsecutive physical source lines are canonical; monotonicity, not
  // adjacency, is required. Each corrupted line still passes its row bounds.
  commit(Buffer.from("\n\naaaa\n\nbbbb"));
  const expected = [
    { id: "h1", start: 2, end: 6, line: 3, excerpt: "aaaa" },
    { id: "h2", start: 8, end: 12, line: 5, excerpt: "bbbb" },
  ];
  assert.deepEqual(reader.describe(ID).units, expected);
  for (const line of [3, 2]) {
    peer.prepare("UPDATE evidence SET line=? WHERE unit='h2'").run(line);
    refuse();
    peer.exec("UPDATE evidence SET line=5 WHERE unit='h2'");
    assert.equal(reader.search("bbbb")[0].line, 5);
    assert.deepEqual(reader.selected(ID, "h2").units, [expected[1]]);
  }
  peer.exec("UPDATE evidence SET unit='h3' WHERE unit='h2'");
  refuse();
  peer.exec("UPDATE evidence SET unit='h2' WHERE unit='h3'");
  const rowid = peer.prepare("SELECT rowid FROM evidence WHERE unit='h2'").get().rowid;
  peer.exec("UPDATE evidence SET rowid=-1 WHERE unit='h2'");
  refuse();
  peer.prepare("UPDATE evidence SET rowid=? WHERE unit='h2'").run(rowid);
  assert.deepEqual(reader.describe(ID).units, expected);
  assert.equal(writer.indexedSources()[0].pathKey, PATH);
});

test("v7 rename rechecks the exact verified source before moving or minting a generation", (t) => {
  const { file, writer, reader, peer, commit } = fixture(t);
  const raw = Buffer.from("verified original");
  const revision = sourceDigest(raw);
  const generation = commit(raw);
  const target = "target.md";
  const otherRevision = sourceDigest(Buffer.from("different peer bytes"));
  const row = () => peer.prepare("SELECT * FROM source WHERE id=?").get(ID);
  const before = row();
  for (const [tamper, restore] of [
    [
      () => peer.prepare("UPDATE source SET rev=? WHERE id=?").run(otherRevision, ID),
      () => peer.prepare("UPDATE source SET rev=? WHERE id=?").run(revision, ID),
    ],
    [
      () => peer.prepare("UPDATE source SET path_key=? WHERE id=?").run("peer.md", ID),
      () => peer.prepare("UPDATE source SET path_key=? WHERE id=?").run(PATH, ID),
    ],
    [
      () =>
        peer
          .prepare("UPDATE source SET outcome='partial',detail=? WHERE id=?")
          .run(JSON.stringify({ properties: [], reason: "malformed-frontmatter" }), ID),
      () =>
        peer
          .prepare("UPDATE source SET outcome='complete',detail=? WHERE id=?")
          .run(before.detail, ID),
    ],
  ]) {
    let changed;
    assert.equal(
      writer.rename(ID, generation, target, (key, max, profile) => {
        assert.equal(key, target);
        assert.equal(max, BYTES);
        assert.equal(profile, MD_SCALE_PROFILE);
        tamper();
        changed = row();
        return raw;
      }),
      false,
    );
    assert.deepEqual(row(), changed);
    assert.equal(row().generation, generation);
    assert.equal(peer.prepare("SELECT 1 FROM source WHERE path_key=?").get(target), undefined);
    restore();
    assert.deepEqual(row(), before);
    assert.equal(reader.search("verified")[0].sourcePath, PATH);
  }
  // Ordinary supersession is still a harmless refusal, using a real second writer.
  const second = persistentScaleMarkdownView(file, "public");
  try {
    const next = Buffer.from("newer source");
    let newer;
    assert.equal(
      writer.rename(ID, generation, target, () => {
        newer = second.stage(ID, sourceDigest(next), MD_SCALE_PROFILE, PATH);
        return raw;
      }),
      false,
    );
    assert.equal(row().generation, newer.generation);
    assert.notEqual(newer.generation, generation);
    assert.equal(row().path_key, PATH);
    assert.equal(row().outcome, "pending");
    assert.equal(peer.prepare("SELECT 1 FROM source WHERE path_key=?").get(target), undefined);
    assert(second.replace(ID, newer.generation, () => next));
    const moved = writer.rename(ID, newer.generation, target, () => next);
    assert.notEqual(moved.generation, newer.generation);
    assert.equal(reader.search("newer")[0].sourcePath, target);
  } finally {
    second.close();
  }
});

test("v7 incompatible claims retain their token until exact-generation recovery", (t) => {
  const { writer, reader, peer, commit } = fixture(t);
  const raw = Buffer.from("original");
  const revision = sourceDigest(raw);
  peer.exec("PRAGMA foreign_keys=OFF"); // deliberately corrupt only the disposable owned store
  for (const [field, value] of [
    ["rev", sourceDigest(Buffer.from("different peer bytes"))],
    ["path_key", "peer.md"],
    ["id", OTHER],
    ["scope", "restricted"],
    ["profile", "incompatible-profile"],
    ["outcome", "empty"],
    ["generation", OTHER],
  ]) {
    const { generation } = writer.stage(ID, revision, MD_SCALE_PROFILE, PATH);
    let token, changed;
    const claimRow = () => peer.prepare("SELECT * FROM source WHERE detail=?").get(token);
    assert.throws(
      () =>
        writer.replace(ID, generation, (key, max) => {
          assert.equal(key, PATH);
          assert.equal(max, BYTES);
          token = peer
            .prepare("SELECT detail FROM source WHERE generation=?")
            .get(generation).detail;
          assert.notEqual(token, "{}");
          peer.prepare(`UPDATE source SET ${field}=? WHERE generation=?`).run(value, generation);
          changed = claimRow();
          return raw;
        }),
      { code: "FIXTURE_ADMISSION_RECOVERY_REQUIRED", generation },
    );
    assert.deepEqual(claimRow(), changed);
    assert.equal(claimRow().detail, token);
    assert.equal(peer.prepare("SELECT count(*) AS total FROM evidence").get().total, 0);
    // Restore incompatible authorization fields before deliberately recovering.
    if (field === "profile")
      peer
        .prepare("UPDATE source SET profile=? WHERE generation=?")
        .run(MD_SCALE_PROFILE, generation);
    if (field === "scope")
      peer.prepare("UPDATE source SET scope='public' WHERE generation=?").run(generation);
    const [{ id: currentId, generation: currentGeneration }] = writer.indexedSources();
    assert.equal(currentGeneration, field === "generation" ? value : generation);
    assert.equal(
      writer.replace(currentId, currentGeneration, () => assert.fail("claim token was released")),
      false,
    );
    assert.equal(writer.remove(currentId, field === "generation" ? generation : OTHER), false);
    assert.equal(claimRow().detail, token);
    assert.equal(writer.remove(currentId, currentGeneration), true);
    assert.equal(claimRow(), undefined);
    const recovered = commit(raw);
    assert.notEqual(recovered, currentGeneration);
    assert.notEqual(recovered, generation);
    assert.equal(reader.search("original")[0].sourceId, ID);
    assert(writer.remove(ID, recovered));
  }
});

test("v7 guarded cleanup leaves superseding or completed rows and other tokens alone", (t) => {
  const { file, writer, reader, peer } = fixture(t);
  const raw = Buffer.from("initial");
  const revision = sourceDigest(raw);
  let { generation } = writer.stage(ID, revision, MD_SCALE_PROFILE, PATH);
  const otherToken = JSON.stringify({ fixtureAdmission: OTHER });
  assert.equal(
    writer.replace(ID, generation, () => {
      peer.prepare("UPDATE source SET detail=? WHERE id=?").run(otherToken, ID);
      return raw;
    }),
    false,
  );
  const current = () => peer.prepare("SELECT * FROM source WHERE id=?").get(ID);
  assert.equal(current().detail, otherToken);
  assert.equal(current().generation, generation);
  assert(writer.remove(ID, generation));
  // Simulate an already completed revision through canonical storage and FTS.
  ({ generation } = writer.stage(ID, revision, MD_SCALE_PROFILE, PATH));
  assert.equal(
    writer.replace(ID, generation, () => {
      transaction(peer, () =>
        bindStorage(peer).complete(
          ID,
          revision,
          "public",
          generation,
          raw.length,
          checkedMarkdownScale(raw),
          MD_SCALE_PROFILE,
          PATH,
        ),
      );
      return raw;
    }),
    false,
  );
  assert.equal(current().detail, '{"properties":[]}');
  assert.equal(current().generation, generation);
  assert.equal(reader.search("initial")[0].sourceId, ID);
  assert(writer.remove(ID, generation));
  ({ generation } = writer.stage(ID, revision, MD_SCALE_PROFILE, PATH));
  const second = persistentScaleMarkdownView(file, "public");
  try {
    const next = Buffer.from("superseding");
    let replacement;
    assert.equal(
      writer.replace(ID, generation, () => {
        replacement = second.stage(ID, sourceDigest(next), MD_SCALE_PROFILE, PATH);
        return raw;
      }),
      false,
    );
    assert.equal(current().generation, replacement.generation);
    assert.equal(current().detail, "{}");
    assert(second.replace(ID, replacement.generation, () => next));
    assert.equal(reader.search("superseding")[0].sourceId, ID);
  } finally {
    second.close();
  }
});

test("inventory reuses the snapshot proof and revalidates exactly once after a peer commit", (t) => {
  const { db, peer, commit, writer } = fixture(t);
  commit(Buffer.from("a\n".repeat(UNITS)));
  commit(Buffer.from("b\n".repeat(UNITS)), OTHER, "other.md");
  const counts = { ranges: 0, aggregate: 0, projection: 0 };
  const observed = {
    exec: (sql) => db.exec(sql),
    prepare(sql) {
      const statement = db.prepare(sql);
      if (sql.includes("FROM evidence e LEFT JOIN source"))
        return {
          get(...args) {
            counts.ranges++;
            return statement.get(...args);
          },
        };
      if (sql.includes("GROUP BY e.source HAVING"))
        return {
          get(...args) {
            counts.aggregate++;
            return statement.get(...args);
          },
        };
      if (sql.includes("FROM source WHERE (? IS NULL OR scope=?)"))
        return {
          iterate(...args) {
            counts.projection++;
            return statement.iterate(...args);
          },
        };
      return statement;
    },
  };
  const named = bindNamedSources(observed, "public", SCALE_MARKDOWN_COORDINATES);
  const times = [];
  function inventory(expectedCounts) {
    const start = performance.now();
    const result = named.indexed();
    times.push((performance.now() - start).toFixed(2));
    assert.deepEqual(counts, expectedCounts);
    return result;
  }
  const initial = inventory({ ranges: 1, aggregate: 1, projection: 2 });
  assert.equal(initial.length, 2);
  assert.deepEqual(inventory({ ranges: 1, aggregate: 1, projection: 3 }), initial);
  assert.deepEqual(inventory({ ranges: 1, aggregate: 1, projection: 4 }), initial);
  peer.prepare("UPDATE source SET path_key='peer.md' WHERE id=?").run(OTHER);
  const changed = inventory({ ranges: 2, aggregate: 2, projection: 6 });
  assert.equal(changed[1].pathKey, "peer.md");
  assert.deepEqual(inventory({ ranges: 2, aggregate: 2, projection: 7 }), changed);
  peer.prepare("UPDATE evidence SET start=0,end=1 WHERE source=? AND unit='h2'").run(ID);
  assert.throws(() => named.indexed(), /invalid-scale-evidence/u);
  assert.deepEqual(counts, { ranges: 3, aggregate: 2, projection: 7 });
  assert.throws(() => named.indexed(), /invalid-scale-evidence/u);
  assert.deepEqual(counts, { ranges: 4, aggregate: 2, projection: 7 });
  peer.prepare("UPDATE evidence SET start=2,end=3 WHERE source=? AND unit='h2'").run(ID);
  assert.deepEqual(inventory({ ranges: 5, aggregate: 3, projection: 9 }), changed);
  assert.deepEqual(inventory({ ranges: 5, aggregate: 3, projection: 10 }), changed);
  assert.deepEqual(writer.indexedSources(), changed);
  t.diagnostic(
    `32,768 evidence rows; inventory proof counts ${JSON.stringify(counts)}; successful inventory wall ms [first, unchanged, unchanged, peer, unchanged, restored, unchanged]: ${times.join(", ")}`,
  );
});
