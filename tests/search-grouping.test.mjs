import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { buildLexicalView, lexicalReader } from "../core/lexical.mjs";
import { PRACTICAL_COORDINATES } from "../core/source-coordinates.mjs";
import { MD_SCALE_PROFILE } from "../core/extraction-profile.mjs";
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
  const search = (
    selection,
    input = query,
    read = (path) => originals.get(path),
    verify = () => {},
  ) =>
    reader.verifiedCandidates(
      admitted,
      selection ? { ...input, selection } : input,
      read,
      verify,
      true,
    );
  return { admitted, search, query, originals, writer };
}

test("practical automatic filters use admitted indexed metadata before selection and original reads", async (t) => {
  const note = (yaml, body = term) => Buffer.from(`---\n${yaml}\n---\n${body}\n`);
  const { originals, admitted, search, query } = await practicalFixture(
    t,
    new Map([
      [
        "a.md",
        note(
          'text: "18"\nqty: 18\nflag: true\nword: "true"\nitems: [18, 19]\nempty: []\nday: 2024-02-29\nmissing: null\nconflict: 18',
          (term + "\n\n").repeat(10),
        ),
      ],
      ["b.md", note('qty: 18\nitems: []\nconflict: "18"\nmixed: [true, "true"]\nonly: true')],
      ["denied.md", note('qty: "18"\nsecret: true', "unrelated")],
    ]),
  );
  const [a, b, denied] = admitted.keys();
  admitted.delete(denied);
  const input = (key, value, limit = 5) => ({
    ...query,
    limit,
    predicate: { key, type: "auto", value },
  });
  const reads = [];
  const read = (path) => {
    reads.push(path);
    return originals.get(path);
  };
  for (const [key, value] of [
    ["text", "18"],
    ["flag", "true"],
    ["word", "true"],
    ["items", "18"],
    ["day", "2024-02-29"],
    ["missing", "null"],
  ]) {
    reads.length = 0;
    const result = search(group, input(key, value), read);
    assert.deepEqual(
      result.hits.map((hit) => hit.sourceId),
      [a],
    );
    assert.deepEqual(reads, ["a.md"]);
  }
  for (const selection of [null, group]) {
    reads.length = 0;
    assert.deepEqual(
      search(selection, input("only", "true", 1), read).hits.map((hit) => hit.sourceId),
      [b],
    );
    assert.deepEqual(reads, ["b.md"]);
  }
  reads.length = 0;
  const page = search(group, input("qty", "18", 2), read);
  assert.deepEqual(new Set(page.hits.map((hit) => hit.sourceId)), new Set([a, b]));
  assert.equal(reads.length, 2);
  assert.deepEqual(
    page,
    search(group, { ...query, limit: 2, predicate: { key: "qty", type: "number", value: 18 } }),
  );
  for (const [key, value, message] of [
    ["empty", "1", "UNKNOWN_PROPERTY"],
    ["secret", "true", "UNKNOWN_PROPERTY"],
    ["conflict", "18", "AMBIGUOUS_PROPERTY"],
    ["mixed", "true", "AMBIGUOUS_PROPERTY"],
    ["day", "2023-02-29", "INVALID_PROPERTY_VALUE"],
    ["missing", "NULL", "INVALID_PROPERTY_VALUE"],
    ["flag", "True", "INVALID_PROPERTY_VALUE"],
  ]) {
    assert.throws(
      () => search(within(a), input(key, value, 1), () => assert.fail("original read")),
      { message },
    );
  }
  originals.set("a.md", Buffer.from("changed"));
  assert.equal(search(group, input("qty", "18")).withheld, 1);
  admitted.delete(b);
  assert.equal(search(group, input("conflict", "18")).withheld, 1);
  admitted.delete(a);
  assert.throws(() => search(group, input("qty", "18")), { message: "UNKNOWN_PROPERTY" });
});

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

test("counted windows preserve ranked evidence and exclude denied sources", async (t) => {
  const notes = new Map(
    Array.from({ length: 13 }, (_, i) => [
      `note-${i}.md`,
      i === 0 ? Buffer.from((term + "\n").repeat(6)) : manual,
    ]),
  );
  const { search, query, admitted, originals } = await practicalFixture(t, notes);
  const ids = [...admitted.keys()];
  admitted.delete(ids[12]);
  const machine = search(null);
  assert.equal(machine.window, undefined);
  for (const [kind, total] of [
    ["sources", 12],
    ["fragments", 17],
  ]) {
    for (const limit of [5, 10, 20]) {
      const seen = new Set();
      for (let offset = 0; offset < total; offset += limit) {
        const reads = [];
        const result = search({ kind, offset, count: true }, { ...query, limit }, (path) => {
          reads.push(path);
          return originals.get(path);
        });
        assert.deepEqual(result.window, {
          kind,
          offset,
          total,
          exact: true,
          hasPrevious: offset > 0,
          hasNext: offset + limit < total,
        });
        assert.equal(reads.length, new Set(result.hits.map((hit) => hit.sourceId)).size);
        if (kind === "fragments" && !offset)
          assert.deepEqual(result.hits.slice(0, 5), machine.hits);
        for (const hit of result.hits) {
          assert.notEqual(hit.sourceId, ids[12]);
          assert.equal(
            hit.excerpt,
            originals.get(hit.sourcePath).subarray(hit.start, hit.end).toString(),
          );
          seen.add(kind === "sources" ? hit.sourceId : hit.sourceId + hit.id);
        }
      }
      assert.equal(seen.size, total);
    }
  }
  const page = { kind: "sources", offset: 0, count: true };
  for (const total of [12, 10, 5, 1, 0]) {
    for (const id of ids.slice(total)) admitted.delete(id);
    const offset = Math.max(0, Math.ceil(total / 5) - 1) * 5;
    const result = search({ ...page, offset });
    assert.equal(result.window.total, total);
    assert.equal(result.window.hasNext, false);
    assert.equal(result.hits.length, total - offset);
  }
});

test("counted source windows consume withheld evidence and recheck admission", async (t) => {
  const { search, admitted, originals, query } = await practicalFixture(
    t,
    new Map([["book.md", many]]),
  );
  const sourceId = [...admitted.keys()][0];
  const selection = { ...within(sourceId), count: true };
  assert.equal(search(selection).window.total, 101);
  assert.equal(search({ ...selection, offset: 100 }).window.hasNext, false);
  originals.delete("book.md");
  const stale = search(selection, query, () => {
    throw Object.assign(Error(), { code: "ENOENT" });
  });
  assert.equal(stale.withheld, 5);
  assert.equal(stale.hits.length, 0);
  assert.equal(stale.window.hasNext, true);
  admitted.delete(sourceId);
  assert.equal(search(selection).window.total, 0);
  assert.throws(() => search({ ...selection, offset: 5 }), /evidence-unavailable/u);
  assert.throws(() => search({ ...selection, count: false }), /invalid-search-selection/u);
});

test("ranked scan counts duplicate and denied rows against the cutoff before admission", () => {
  const ids = Array.from({ length: 8 }, (_, i) => `00000000-0000-4000-8000-00000000000${i}`);
  const excerpt = Buffer.from(term);
  let rows,
    visited,
    early = 5;
  const reads = [];
  const storage = {
    one: (id) => ({
      rev: "a".repeat(64),
      profile: MD_SCALE_PROFILE,
      path_key: `${id}.md`,
      bytes: excerpt.length,
      scope: "restricted",
      outcome: "complete",
      detail: JSON.stringify({ properties: [] }),
    }),
    scaleRead: {
      *matches() {
        for (let rowid = 1; rowid <= rows; rowid++) {
          visited++;
          // Five admitted sources, then duplicates and denied rows. The extra
          // row would introduce a sixth admitted source if the scan continued.
          const index = rowid <= early ? rowid : rowid === 120_001 ? early + 1 : rowid % 2;
          yield { sourceId: ids[index], rowid };
        }
      },
      hit(rowid) {
        reads.push(rowid);
        return {
          id: "h1",
          start: 0,
          end: excerpt.length,
          line: 1,
          excerpt,
          locator: null,
          label: null,
        };
      },
    },
  };
  const reader = lexicalReader(storage, ({ id }) => id !== ids[0], PRACTICAL_COORDINATES);
  for (const [length, limit, exact, hasNext] of [
    [120_000, 5, true, false],
    [120_001, 5, false, null],
    [120_001, 4, false, true],
  ]) {
    rows = length;
    visited = 0;
    reads.length = 0;
    const selection = { kind: "sources", offset: 0, count: true };
    const result = reader.search(term, null, limit, false, selection);
    assert.equal(visited, length);
    assert.deepEqual(result.window, {
      kind: "sources",
      offset: 0,
      total: 5,
      exact,
      hasPrevious: false,
      hasNext,
    });
    assert.deepEqual(reads, [1, 2, 3, 4, 5].slice(0, limit));
    assert.deepEqual(
      result.hits.map((hit) => hit.sourceId),
      ids.slice(1, limit + 1),
    );
  }
  early = 4;
  rows = 120_001;
  for (const [offset, limit] of [
    [0, 5],
    [4, 1],
  ]) {
    const selection = { kind: "sources", offset };
    const legacy = reader.search(term, null, limit, false, selection);
    assert.deepEqual(
      legacy.map((hit) => hit.sourceId),
      ids.slice(offset + 1, 6),
    );
    const counted = reader.search(term, null, limit, false, { ...selection, count: true });
    assert.deepEqual(counted.hits, legacy);
    assert.equal(counted.window.exact, false);
  }
  // The iterator can naturally exhaust after the count cutoff while the
  // requested page is still short. Every admitted candidate has been counted.
  early = 3;
  for (const [offset, limit] of [
    [0, 5],
    [2, 5],
  ]) {
    const selection = { kind: "sources", offset };
    const legacy = reader.search(term, null, limit, false, selection);
    const counted = reader.search(term, null, limit, false, { ...selection, count: true });
    assert.deepEqual(counted.hits, legacy);
    assert.deepEqual(counted.window, {
      kind: "sources",
      offset,
      total: 4,
      exact: true,
      hasPrevious: offset > 0,
      hasNext: false,
    });
  }
});

test("distinct-source scan measures counted and legacy selection with owner eviction", (t) => {
  const sources = 120_000;
  const excerpt = Buffer.from(term);
  let lookups = 0;
  const storage = {
    one(id) {
      lookups++;
      return {
        rev: "a".repeat(64),
        profile: MD_SCALE_PROFILE,
        path_key: `${id}.md`,
        bytes: excerpt.length,
        scope: "restricted",
        outcome: "complete",
        detail: JSON.stringify({ properties: [] }),
      };
    },
    scaleRead: {
      *matches() {
        for (let rowid = 1; rowid <= sources; rowid++) {
          const suffix = String(rowid).padStart(12, "0");
          yield { sourceId: `00000000-0000-4000-8000-${suffix}`, rowid };
        }
      },
      hit: () => ({
        id: "h1",
        start: 0,
        end: excerpt.length,
        line: 1,
        excerpt,
        locator: null,
        label: null,
      }),
    },
  };
  const reader = lexicalReader(storage, () => true, PRACTICAL_COORDINATES, {});
  const page = { ...group, offset: 0 };
  const legacy = () => reader.search(term, null, 5, false, page);
  const counted = () => reader.search(term, null, 5, false, { ...page, count: true });
  const expected = legacy();
  const check = () => {
    const result = counted();
    assert.equal(result.window.total, sources);
    assert.equal(result.window.exact, true);
    assert.deepEqual(result.hits, expected);
  };
  for (const [label, run, expectedLookups] of [
    ["legacy", legacy, 5],
    ["counted", check, sources],
    ["counted-navigation-recheck", check, sources],
  ]) {
    run();
    run();
    const trials = [];
    for (let i = 0; i < 3; i++) {
      lookups = 0;
      const before = process.memoryUsage();
      const resource = process.resourceUsage();
      const cpu = process.cpuUsage();
      const start = performance.now();
      run();
      const elapsedMs = performance.now() - start;
      const used = process.cpuUsage(cpu);
      const after = process.resourceUsage();
      const memory = process.memoryUsage();
      assert.equal(lookups, expectedLookups);
      trials.push({
        elapsedMs,
        cpuMs: (used.user + used.system) / 1000,
        lookupCount: lookups,
        rssBefore: before.rss,
        rssAfter: memory.rss,
        heapBefore: before.heapUsed,
        heapAfter: memory.heapUsed,
        maxRSSKiB: after.maxRSS,
        fsRead: after.fsRead - resource.fsRead,
        fsWrite: after.fsWrite - resource.fsWrite,
      });
    }
    t.diagnostic(JSON.stringify({ label, sources, storage: "synthetic iterator", trials }));
  }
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

test("frequent sparse-source pages, rare queries and navigation rechecks use bounded counts", async (t) => {
  const crowd = Buffer.from("common common\n".repeat(10000));
  const originals = new Map([
    ...Array.from({ length: 12 }, (_, i) => [`common-folder/crowd-${i}.md`, crowd]),
    ...Array.from({ length: 60 }, (_, i) => [
      `common-${String(i).padStart(2, "0")}.md`,
      Buffer.from(i < 5 ? "common common rare\n" : "common\n"),
    ]),
  ]);
  const { search, query } = await practicalFixture(t, originals);
  const frequent = { ...query, term: "common" };
  const rare = { ...query, term: "rare" };
  const deep = { ...group, offset: 45 };
  const first = search(group, frequent);
  assert.equal(first.hits.length, 5);
  assert(first.hits.every((hit) => /^common-\d\d\.md$/u.test(hit.sourcePath)));
  assert(first.matchCounts.every(({ count }) => count >= 1));
  const deepResult = search(deep, frequent);
  assert.equal(deepResult.hits.length, 5);
  assert(deepResult.hits.every((hit) => /^common-\d\d\.md$/u.test(hit.sourcePath)));
  assert(deepResult.hits.every((hit) => !first.hits.some((row) => row.sourceId === hit.sourceId)));
  assert.deepEqual(
    search(group, rare).matchCounts.map(({ count, complete }) => [count, complete]),
    Array.from({ length: 5 }, () => [1, true]),
  );
  const countedDeep = { ...deep, count: true };
  const counted = search(countedDeep, frequent);
  assert.deepEqual(counted.hits, deepResult.hits);
  assert.equal(counted.window.exact, false);
  assert.equal(counted.window.hasNext, true);
  const selected = deepResult.hits[0];
  const scenarios = [
    ["flat-frequent", () => search(null, frequent)],
    ["group-frequent", () => search(group, frequent)],
    ...[5, 10, 20].map((limit) => [
      `counted-group-${limit}`,
      () => search({ ...group, offset: 0, count: true }, { ...frequent, limit }),
    ]),
    ["group-deep", () => search(deep, frequent)],
    ["counted-group-deep", () => search(countedDeep, frequent)],
    ["flat-rare", () => search(null, rare)],
    ["group-rare", () => search(group, rare)],
    [
      "counted-navigation-recheck",
      () => {
        // The exact decoded hit must still be a member of its query page.
        const fresh = search(countedDeep, frequent);
        assert.deepEqual(
          fresh.hits.find((hit) => hit.sourceId === selected.sourceId),
          selected,
        );
      },
    ],
  ];
  for (const [label, run] of scenarios) {
    run();
    run();
    const trials = [];
    for (let i = 0; i < 3; i++) {
      const cpu = process.cpuUsage();
      const resource = process.resourceUsage();
      const start = performance.now();
      run();
      const elapsedMs = performance.now() - start;
      const used = process.cpuUsage(cpu);
      const after = process.resourceUsage();
      trials.push({
        elapsedMs: Math.round(elapsedMs * 100) / 100,
        cpuMs: (used.user + used.system) / 1000,
        maxRSSKiB: after.maxRSS,
        fsRead: after.fsRead - resource.fsRead,
        fsWrite: after.fsWrite - resource.fsWrite,
      });
    }
    t.diagnostic(JSON.stringify({ label, sources: originals.size, frequentRows: 120_060, trials }));
  }
});
