import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { countSourcePhrases } from "../core/storage/phrase-count.mjs";

test("existing FTS positions count overlaps, multiple rows, case and partial extraction without changing the index", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "okp-phrase-count-"));
  const file = join(dir, "index.sqlite");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const writer = new DatabaseSync(file);
  writer.exec(`CREATE TABLE source(id TEXT PRIMARY KEY, outcome TEXT);
    CREATE TABLE evidence(rowid INTEGER PRIMARY KEY, source TEXT, body TEXT);
    CREATE INDEX by_source ON evidence(source);
    CREATE VIRTUAL TABLE lexical USING fts5(body, content='evidence', content_rowid='rowid', tokenize="unicode61 tokenchars '-_.'");
    INSERT INTO source VALUES ('a','complete'),('b','partial'),('excluded','complete');
    INSERT INTO evidence VALUES
      (1,'a','ОКЕАН океан океан океан.'),
      (2,'a','океан океан; café Cafe'),
      (3,'b','океан океан океан'),
      (4,'excluded','океан океан океан океан океан');
    INSERT INTO lexical(lexical) VALUES ('rebuild');`);
  writer.close();
  const before = readFileSync(file);
  const db = new DatabaseSync(file, { readOnly: true });
  const count = (phrases, ids = ["a", "b"], maxRows, maxPostings) =>
    countSourcePhrases(db, phrases, ids, maxRows, maxPostings);
  try {
    assert.deepEqual(
      count(["океан океан"]),
      new Map([
        ["a", { count: 3, complete: true }],
        ["b", { count: 2, complete: false }],
      ]),
    );
    assert.deepEqual(
      count(["океан", "океан."]),
      new Map([
        ["a", { count: 6, complete: true }],
        ["b", { count: 3, complete: false }],
      ]),
    );
    assert.deepEqual(count(["cafe"], ["a"]).get("a"), { count: 2, complete: true });
    assert.deepEqual(count(["океан океан"], ["a"], 1).get("a"), {
      count: 2,
      complete: false,
    });
    const bounded = count(["океан океан"], ["a"], 4096, 1).get("a");
    assert(bounded.count >= 1 && bounded.count <= 3);
    assert.equal(bounded.complete, false);
    assert.deepEqual(count(["excluded"], []), new Map());
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM main.sqlite_schema WHERE name='okp_positions'").get().n,
      0,
    );
  } finally {
    db.close();
  }
  assert.deepEqual(readFileSync(file), before);
});

test("globally capped positional stream reports a defensible lower bound for sparse late page sources", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE source(id TEXT PRIMARY KEY, outcome TEXT);
      CREATE TABLE evidence(rowid INTEGER PRIMARY KEY, source TEXT, body TEXT);
    CREATE INDEX by_source ON evidence(source);
      CREATE VIRTUAL TABLE lexical USING fts5(body, content='evidence', content_rowid='rowid', tokenize="unicode61 tokenchars '-_.'");
      INSERT INTO source VALUES ('crowd','complete'),('late','complete'),('later','partial');
      WITH RECURSIVE rows(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM rows WHERE i<20000)
        INSERT INTO evidence SELECT i,'crowd','common' FROM rows;
      INSERT INTO evidence VALUES (20001,'late','common common rare'),(20002,'later','common');
      INSERT INTO lexical(lexical) VALUES ('rebuild');`);
    const frequent = countSourcePhrases(db, ["common"], ["late", "later"], 4096, 10000);
    assert.deepEqual(frequent.get("late"), { count: 1, complete: false });
    assert.deepEqual(frequent.get("later"), { count: 1, complete: false });
    const exact = countSourcePhrases(db, ["rare"], ["late"]);
    assert.deepEqual(exact.get("late"), { count: 1, complete: true });
    const full = countSourcePhrases(db, ["common"], ["late", "later"], 4096, 100000);
    assert.deepEqual(full.get("late"), { count: 2, complete: true });
    assert.deepEqual(full.get("later"), { count: 1, complete: false });
  } finally {
    db.close();
  }
});
