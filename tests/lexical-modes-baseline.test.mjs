import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { buildLexicalView } from "../core/lexical.mjs";

// #137: frozen baseline for evaluating optional search modes, not a new mode.
const rows = new Map([
  ["g01", "Системный поиск"],
  ["g02", "Системного поиска"],
  ["g03", "running systems"],
  ["g04", "run system"],
  ["g05", "REQ-137_A.B"],
  ["g06", "REQ-137_A.B.EXTRA"],
  ["g07", "CAFÉ archive"],
  ["g08", "Системный поиск"],
]);

const judgments = [
  ["системный", ["g01"]],
  ["СИСТЕМНЫЙ ПОИСК", ["g01"]],
  ["системного", ["g02"]],
  ["поиска", ["g02"]],
  ["сист", []],
  ["стем", []],
  ["run", ["g04"]],
  ["RUNNING", ["g03"]],
  ["system", ["g04"]],
  ["systems", ["g03"]],
  ["unn", []],
  ["req-137_a.b", ["g05"]],
  ["REQ-137_A.B.EXTRA", ["g06"]],
  ["137_A", []],
  ["cafe", ["g07"]],
  ["café", ["g07"]],
];

test("default lexical modes baseline keeps normalized whole tokens, exact identifiers and original evidence", () => {
  const sources = [...rows.keys()].map((id) => ({
    id,
    scope: id === "g08" ? "restricted" : "public",
  }));
  const reads = [];
  const view = buildLexicalView(
    sources,
    (id) => {
      reads.push(id);
      return Buffer.from(rows.get(id));
    },
    ({ scope }) => scope === "public",
  );
  try {
    assert.deepEqual(reads, ["g01", "g02", "g03", "g04", "g05", "g06", "g07"]);
    for (const [query, expected] of judgments) {
      const hits = view.search(query);
      assert.deepEqual(
        hits.map(({ sourceId }) => sourceId),
        expected,
        query,
      );
      for (const hit of hits) {
        const original = Buffer.from(rows.get(hit.sourceId));
        assert.equal(hit.revision, createHash("sha256").update(original).digest("hex"), query);
        assert.equal(hit.id, "h1", query);
        assert.equal(hit.line, 1, query);
        assert.equal(hit.start, 0, query);
        assert.equal(hit.end, original.length, query);
        assert.equal(hit.excerpt, original.toString(), query);
      }
    }
    assert.equal(view.describe("g08"), null);
  } finally {
    view.close();
  }
});
