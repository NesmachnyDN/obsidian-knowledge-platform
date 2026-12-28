import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { countSourcePhrases } from "../core/storage/phrase-count.mjs";

const filter = `FROM lexical JOIN evidence ON evidence.rowid=lexical.rowid
JOIN source ON source.id=evidence.source WHERE lexical MATCH ?`;

test("existing FTS positions count overlaps, multiple rows, case and partial extraction without changing the index", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "okp-phrase-count-"));
  const file = join(dir, "index.sqlite");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const writer = new DatabaseSync(file);
  writer.exec(`CREATE TABLE source(id TEXT PRIMARY KEY, outcome TEXT);
    CREATE TABLE evidence(rowid INTEGER PRIMARY KEY, source TEXT, body TEXT);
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
  const count = (expression, phrases, ids = ["a", "b"], maxRows, maxPostings) =>
    countSourcePhrases(db, filter, expression, phrases, ids, maxRows, maxPostings);
  try {
    assert.deepEqual(
      count('"океан океан"', ["океан океан"]),
      new Map([
        ["a", { count: 3, complete: true }],
        ["b", { count: 2, complete: false }],
      ]),
    );
    assert.deepEqual(
      count('("океан" OR "океан.")', ["океан", "океан."]),
      new Map([
        ["a", { count: 6, complete: true }],
        ["b", { count: 3, complete: false }],
      ]),
    );
    assert.deepEqual(count('"cafe"', ["cafe"], ["a"]).get("a"), { count: 2, complete: true });
    assert.deepEqual(count('"океан океан"', ["океан океан"], ["a"], 1).get("a"), {
      count: 2,
      complete: false,
    });
    const bounded = count('"океан океан"', ["океан океан"], ["a"], 4096, 1).get("a");
    assert(bounded.count >= 1 && bounded.count <= 3);
    assert.equal(bounded.complete, false);
    assert.deepEqual(count('"excluded"', ["excluded"], []), new Map());
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM main.sqlite_schema WHERE name='okp_positions'").get().n,
      0,
    );
  } finally {
    db.close();
  }
  assert.deepEqual(readFileSync(file), before);
});
