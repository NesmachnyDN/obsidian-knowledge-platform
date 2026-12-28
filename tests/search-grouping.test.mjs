import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { buildLexicalView } from "../core/lexical.mjs";
import { persistentPracticalView, readPracticalNamedView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/source-primitives.mjs";

const term = "океан";
const group = { kind: "sources" };
const within = (sourceId, offset = 0) => ({ kind: "source", sourceId, offset });
const filter = { key: "kind", type: "string", value: "manual" };
const many = Buffer.from(
  "---\nkind: book\n---\n" + (term + "\n\n").repeat(100) + "океан океан океан океан.\n",
);
const manual = Buffer.from(
  "---\nkind: manual\n---\n" + term + " documentation architecture requirements\n",
);

test("source selection precedes the limit and preserves ordinary evidence, filters and admission", () => {
  const sources = ["g01", "g02", "g03", "g04"].map((id) => ({ id, scope: "public" }));
  let allowed = true;
  const view = buildLexicalView(
    sources,
    (id) => (id === "g01" ? many : manual),
    ({ id }) => id !== "g04" && (allowed || id !== "g02"),
  );
  try {
    const flat = view.search(term, null, 5);
    assert.equal(flat.length, 5);
    assert.deepEqual(new Set(flat.map((hit) => hit.sourceId)), new Set(["g01"]));
    const grouped = view.search(term, null, 5, false, group);
    assert.deepEqual(
      grouped.map((hit) => hit.sourceId),
      ["g01", "g02", "g03"],
    );
    assert.deepEqual(grouped[0], flat[0]);
    assert.deepEqual(
      view.search(term, null, 2, false, { kind: "sources", offset: 1 }),
      grouped.slice(1),
    );
    assert.deepEqual(view.search(term, null, 2, false, within("g01")), flat.slice(0, 2));
    assert.deepEqual(view.search(term, null, 2, false, within("g01", 2)), flat.slice(2, 4));
    assert.deepEqual(view.search(term, null, 5, false, within("g01", 100_000)), []);
    assert.deepEqual(
      view.search(term, filter, 5, false, group).map((hit) => hit.sourceId),
      ["g02", "g03"],
    );
    assert.deepEqual(view.search(term, filter, 5, false, within("g01")), []);
    allowed = false;
    assert.deepEqual(view.search(term, null, 5, false, within("g02")), []);
    assert.deepEqual(view.search(term, null, 5, false, within("g04")), []);
    assert.deepEqual(
      view.search(term, null, 5, false, group).map((hit) => hit.sourceId),
      ["g01", "g03"],
    );
    for (const bad of [
      { kind: "bad" },
      { kind: "sources", offset: -1 },
      within("wrong"),
      within("g01", -1),
      within("g01", 100_001),
    ]) {
      assert.throws(() => view.search(term, null, 5, false, bad), /invalid-search-selection/);
    }
  } finally {
    view.close();
  }
});

async function practicalFixture(t, originals) {
  const dir = mkdtempSync(join(tmpdir(), "okp-grouping-"));
  const file = join(dir, "index.sqlite");
  const writer = persistentPracticalView(file, "public", { create: true });
  const reader = readPracticalNamedView(file, "public");
  t.after(() => {
    reader.close();
    writer.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const admitted = new Map();
  for (const [path, raw] of originals) {
    const id = randomUUID();
    admitted.set(id, path);
    const gen = writer.stage(id, sourceDigest(raw), undefined, path).generation;
    assert(await writer.replace(id, gen, () => raw));
  }
  const query = { term, predicate: null, limit: 5 };
  const search = (selection, input = query) =>
    reader.verifiedCandidates(
      admitted,
      selection ? { ...input, selection } : input,
      (path) => originals.get(path),
      () => {},
      true,
    );
  return { admitted, search, query, originals };
}

test("practical v8 verified pages select distinct sources and recheck original revision", async (t) => {
  const { originals, admitted, search, query } = await practicalFixture(
    t,
    new Map([
      ["book.md", many],
      ["manual-a.md", manual],
      ["manual-b.md", manual],
    ]),
  );
  const id = [...admitted.keys()][0];
  const flat = search(null).hits;
  assert.equal(flat.length, 5);
  assert(flat.every((hit) => hit.sourceId === id));
  const result = search(group);
  assert.equal(result.withheld, 0);
  assert.equal(result.hits.length, 3);
  assert.equal(new Set(result.hits.map((hit) => hit.sourceId)).size, 3);
  assert.deepEqual(result.hits[0], flat[0]);
  assert.deepEqual(
    result.matchCounts.map(({ count, complete }) => ({ count, complete })),
    [
      { count: 104, complete: true },
      { count: 1, complete: true },
      { count: 1, complete: true },
    ],
  );
  assert.deepEqual(search(group), result);
  const overlap = search(group, { ...query, term: "океан океан" });
  assert.equal(overlap.matchCounts[0].count, 2);
  assert.equal(overlap.matchCounts[0].complete, true);
  const first = search(within(id), { ...query, limit: 2 }).hits;
  const next = search(within(id, 2), { ...query, limit: 2 }).hits;
  assert.deepEqual(first, flat.slice(0, 2));
  assert.deepEqual(next, flat.slice(2, 4));
  assert(first.every((hit) => hit.matchSpan && hit.line > 0));
  assert.equal(search(group, { ...query, predicate: filter }).hits.length, 2);
  originals.set("book.md", Buffer.from("changed original"));
  assert.equal(search(group).withheld, 1);
  assert.equal(search(group).hits.length, 2);
  assert.equal(search(group).matchCounts.length, 2);
  assert(search(group).matchCounts.every((entry) => entry.sourceId !== id));
  assert.deepEqual(search(within(id)).hits, []);
  admitted.delete(id);
  assert.equal(search(group).withheld, 0);
  assert.deepEqual(search(within(id)).hits, []);
});

test("practical grouped ranking promotes matching basenames but not matching folder names", async (t) => {
  const { search, query } = await practicalFixture(
    t,
    new Map([
      ["Океан/book.md", many],
      ["vendors/ОКЕАН — руководство.md", manual],
    ]),
  );
  const q = { ...query, limit: 1 };
  assert.equal(search(null, q).hits[0].sourcePath, "Океан/book.md");
  assert.equal(search(group, q).hits[0].sourcePath, "vendors/ОКЕАН — руководство.md");
  assert.equal(search({ ...group, offset: 1 }, q).hits[0].sourcePath, "Океан/book.md");
});
