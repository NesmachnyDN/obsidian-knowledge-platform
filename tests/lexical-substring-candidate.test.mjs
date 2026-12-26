import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

// #137 characterization only: fixed public synthetic corpus, no runtime index.
const rows = [
  [1, "Системный поиск", true],
  [2, "Системного поиска", true],
  [3, "running systems", true],
  [4, "run system", true],
  [5, "REQ-137_A.B", true],
  [6, "REQ-137_A.B.EXTRA", true],
  [7, "CAFÉ archive", true],
  [8, 'a%b a_b a"b', true],
  [9, "axb", true],
  [10, "Системный поиск", false],
];

// Each judgment freezes byte-exact instr and default trigram MATCH independently.
const judgments = [
  ["Сист", [1, 2], [1, 2]],
  ["сист", [], [1, 2]],
  ["стем", [1, 2], [1, 2]],
  ["unn", [3], [3]],
  ["RUN", [], [3, 4]],
  ["run", [3, 4], [3, 4]],
  ["137_A", [5, 6], [5, 6]],
  ["REQ-137_A.B", [5, 6], [5, 6]],
  ["a.b", [], [5, 6]],
  ["CAFÉ", [7], [7]],
  ["café", [], [7]],
  ["cafe", [], []],
  ["a%b", [8], [8]],
  ["a_b", [8], [8]],
  ['a"b', [8], [8]],
  ["axb", [9], [9]],
  ["un", [3, 4], []],
  ["%", [8], []],
  ["notpresent", [], []],
];

test("literal substring candidates characterize case, punctuation, scope and short query gaps", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE canonical(id INTEGER PRIMARY KEY, body TEXT NOT NULL);
      CREATE VIRTUAL TABLE substring_probe USING fts5(
        body, content='canonical', content_rowid='id', tokenize='trigram'
      );
    `);
    const insert = db.prepare("INSERT INTO canonical(id, body) VALUES (?, ?)");
    for (const [id, body, admitted] of rows) {
      if (admitted) insert.run(id, body);
    }
    db.exec("INSERT INTO substring_probe(substring_probe) VALUES ('rebuild')");
    assert.equal(db.prepare("SELECT count(*) AS n FROM canonical").get().n, 9);
    const exact = db.prepare("SELECT id FROM canonical WHERE instr(body, ?) > 0 ORDER BY id");
    const trigram = db.prepare(
      "SELECT rowid AS id FROM substring_probe WHERE substring_probe MATCH ? ORDER BY rowid",
    );
    for (const [query, expectedExact, expectedTrigram] of judgments) {
      assert.deepEqual(
        exact.all(query).map(({ id }) => id),
        expectedExact,
        query,
      );
      const quoted = '"' + query.replaceAll('"', '""') + '"';
      assert.deepEqual(
        trigram.all(quoted).map(({ id }) => id),
        expectedTrigram,
        query,
      );
    }
    assert.equal(db.prepare("SELECT id FROM canonical WHERE id = 10").get(), undefined);
  } finally {
    db.close();
  }
});
