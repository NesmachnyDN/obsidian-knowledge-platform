import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { bindCurrentCoverage } from "../core/current-coverage.mjs";
import { MD_PROFILE } from "../core/extraction-profile.mjs";
import { bindNamedSources } from "../core/named-sources.mjs";
import { MIXED_COORDINATES } from "../core/source-coordinates.mjs";

test("coverage refuses an early malformed row before reading oversized trailing details", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(
      readFileSync(new URL("../core/storage/schema/0005-index.sql", import.meta.url), "utf8"),
    );
    const insert = db.prepare(
      "INSERT INTO source(id,path_key,rev,scope,generation,profile,bytes,outcome,detail) VALUES(?,?,?,?,?,?,0,'pending',?)",
    );
    const revision = "a".repeat(64);
    const generation = "00000000-0000-4000-8000-000000000001";
    const id = (i) => "ffffffff-ffff-4fff-8fff-" + String(i).padStart(12, "0");
    insert.run("invalid-id", "bad.md", revision, "public", generation, MD_PROFILE, "{}");
    const large = "x".repeat(1024 * 1024);
    for (let i = 1; i <= 3; i++)
      insert.run(id(i), "extra-" + i + ".md", revision, "public", generation, MD_PROFILE, large);

    // Observe actual SQLite projection evaluation, rather than unstable RSS or a mocked iterator.
    let detailBytes = 0;
    db.function("observe_detail", (detail) => {
      detailBytes += Buffer.byteLength(detail);
      return detail;
    });
    db.exec(`CREATE TEMP VIEW source AS
      SELECT id,path_key,rev,scope,generation,profile,bytes,outcome,observe_detail(detail) AS detail
      FROM main.source`);
    assert.equal(
      db.prepare("SELECT id FROM source WHERE scope=? LIMIT 1").get("public").id,
      "invalid-id",
    );
    const named = bindNamedSources(db, "public", MIXED_COORDINATES);
    const current = bindCurrentCoverage(
      db,
      null,
      "public",
      undefined,
      MIXED_COORDINATES,
      named.coverage,
    );
    const plan = { sources: [], excluded: 0 };
    assert.throws(() => current(plan), /invalid-markdown-index/u);
    assert.equal(
      detailBytes,
      2,
      "trailing rows must not be evaluated before malformed-row refusal",
    );

    // A successful write and read after refusal also prove release of the read transaction.
    db.prepare("UPDATE main.source SET id=? WHERE id='invalid-id'").run(id(0));
    db.exec("UPDATE main.source SET detail='{}'");
    detailBytes = 0;
    assert.equal(current(plan).summary.unplanned, 4);
    assert.equal(detailBytes, 8);
  } finally {
    db.close();
  }
});

test("verified eligibility bounds bulk metadata and retains valid multibyte coordinates", () => {
  for (const encoding of ["UTF-8", "UTF-16le"]) {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec(`PRAGMA encoding='${encoding}'`);
      db.exec(
        readFileSync(new URL("../core/storage/schema/0005-index.sql", import.meta.url), "utf8"),
      );
      const path = [
        "é".repeat(127),
        "b".repeat(255),
        "c".repeat(255),
        "d".repeat(252),
        "x.md",
      ].join("/");
      assert.equal(Buffer.byteLength(path), 1024);
      const selected = "00000000-0000-4000-8000-000000000001";
      const other = "00000000-0000-4000-8000-000000000002";
      const revision = "a".repeat(64);
      const generation = selected;
      const insert = db.prepare(
        "INSERT INTO source(id,path_key,rev,scope,generation,profile,bytes,outcome,detail) VALUES(?,?,?,'public',?,?,0,'complete','{}')",
      );
      insert.run(selected, path, revision, generation, MD_PROFILE);
      insert.run(other, "Other.md", revision, generation, MD_PROFILE);
      const named = bindNamedSources(db, "public", MIXED_COORDINATES);
      const admitted = new Map([[selected, path]]);
      assert.deepEqual(named.eligibleIds(admitted), new Set([selected]));

      // Even outside the admitted subset, malformed metadata must refuse the
      // query. Restoring it must make the next scan usable on the same connection.
      const oversized = "x".repeat(256 * 1024);
      for (const [column, value] of [
        ["id", other],
        ["path_key", "Other.md"],
        ["rev", revision],
        ["generation", generation],
      ]) {
        const update = db.prepare(`UPDATE source SET ${column}=? WHERE rowid=2`);
        update.run(oversized);
        assert.throws(() => named.eligibleIds(admitted), /invalid-markdown-index/u);
        update.run(value);
        assert.deepEqual(named.eligibleIds(admitted), new Set([selected]));
      }
      db.prepare("UPDATE source SET outcome=? WHERE id=?").run(oversized, selected);
      assert.deepEqual(named.eligibleIds(admitted), new Set());
    } finally {
      db.close();
    }
  }
});
