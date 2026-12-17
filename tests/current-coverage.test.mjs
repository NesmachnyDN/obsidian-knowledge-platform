import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { DOCX_PROFILE, MD_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import {
  persistentFixtureView,
  persistentMarkdownView,
  persistentNamedMixedView,
} from "../core/fixture-lifecycle.mjs";
import { MAX_SOURCES, sourceDigest } from "../core/lexical.mjs";
import { MAX_NAMED_ENTRIES } from "../core/source-primitives.mjs";
import { MARKDOWN_COORDINATES, MIXED_COORDINATES } from "../core/source-coordinates.mjs";
import {
  markdownObservedReply,
  namedMixedObservedReply,
} from "../tools/internal/current-fixture-reply.mjs";
import { resourceId } from "./support/named-mixed-resource.mjs";

const raw = Buffer.from("TOKEN\n");
const revision = sourceDigest(raw);
const changed = sourceDigest(Buffer.from("changed\n"));
const query = { term: "TOKEN", predicate: null, limit: 1 };

function entry(id, overrides = {}) {
  return { id, pathKey: id, revision, profile: MD_PROFILE, ...overrides };
}
function plan(sources, excluded = 0) {
  return { sources, excluded };
}
function cli(db, request, mode = "--synthetic-current-db") {
  return spawnSync(process.execPath, ["tools/fixture-lifecycle.mjs", mode, db], {
    input: JSON.stringify({ scope: "public", action: "current", ...request }),
    encoding: "utf8",
    timeout: 10000,
    maxBuffer: 8 * 1024 * 1024,
  });
}
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "okp-current-"));
  const db = join(root, "fixture.sqlite");
  let conversions = 0;
  const writer = persistentFixtureView(db, "public", {
    create: true,
    pdfExtractor(bytes) {
      conversions++;
      return {
        revision: sourceDigest(bytes),
        profile: PDF_PROFILE,
        outcome: "partial",
        reason: "image-without-native-text",
        properties: [],
        units: [],
      };
    },
    docxExtractor(bytes) {
      conversions++;
      return {
        revision: sourceDigest(bytes),
        profile: DOCX_PROFILE,
        outcome: "partial",
        reasons: ["empty-content-unverified"],
        properties: [],
        units: [],
      };
    },
  });
  const reader = persistentFixtureView(db, "public");
  const restricted = persistentFixtureView(db, "restricted");
  t.after(() => {
    restricted.close();
    reader.close();
    writer.close();
    rmSync(root, { recursive: true, force: true });
  });
  function add(id, bytes = raw, profile = MD_PROFILE, view = writer) {
    const rev = sourceDigest(bytes);
    const stage = view.stage(id, rev, profile);
    assert.equal(
      view.replace(id, stage.generation, () => bytes),
      true,
    );
    return entry(id, { revision: rev, profile });
  }
  return { db, writer, reader, restricted, add, conversions: () => conversions };
}

test("current plan distinguishes outcomes and freshness without exposing stale or foreign evidence", (t) => {
  const { db, writer, reader, restricted, add, conversions } = fixture(t);
  const stale = add("g01");
  const current = add("g02");
  const empty = add("g03", Buffer.from(""));
  const partial = add("g04", Buffer.from("---\ninvalid\n"));
  const failed = add("g05", Buffer.from([255]));
  const pdf = add("g06", raw, PDF_PROFILE);
  const docx = add("g07", raw, DOCX_PROFILE);
  writer.stage("g08", revision);
  add("g09"); // unplanned committed source
  add("g10", raw, MD_PROFILE, restricted);
  add("g11");
  add("g12");
  add("g13");
  add("g14");
  const input = plan(
    [
      { ...stale, revision: changed },
      current,
      empty,
      partial,
      failed,
      pdf,
      docx,
      entry("g08"),
      entry("g10"),
      entry("g11", { pathKey: "g21" }),
      entry("g12", { profile: PDF_PROFILE }),
      entry("g13", { revision: null }),
      entry("g14", { profile: null }),
      entry("g15", { profile: null }),
      entry("g16"),
    ],
    1,
  );
  const report = reader.current(input);
  assert.deepEqual(report.summary, {
    basis: "trusted-synthetic-plan",
    planned: 15,
    excluded: 1,
    unplanned: 1,
    outcomes: { pending: 7, complete: 1, partial: 3, empty: 1, failed: 1, unsupported: 2 },
    freshness: { current: 6, stale: 4, unverified: 5 },
    completeWithinPlan: false,
  });
  assert.deepEqual(
    report.sources.map(({ id, outcome, freshness, reason, reasons }) => [
      id,
      outcome,
      freshness,
      reason ?? reasons ?? null,
    ]),
    [
      ["g01", "pending", "stale", "identity-mismatch"],
      ["g02", "complete", "current", null],
      ["g03", "empty", "current", null],
      ["g04", "partial", "current", "unclosed-frontmatter"],
      ["g05", "failed", "current", "invalid-utf8"],
      ["g06", "partial", "current", "image-without-native-text"],
      ["g07", "partial", "current", ["empty-content-unverified"]],
      ["g08", "pending", "unverified", "processing-pending"],
      ["g10", "pending", "unverified", "index-missing"],
      ["g11", "pending", "stale", "identity-mismatch"],
      ["g12", "pending", "stale", "identity-mismatch"],
      ["g13", "pending", "unverified", "revision-unverified"],
      ["g14", "unsupported", "stale", "no-supported-profile"],
      ["g15", "unsupported", "unverified", "no-supported-profile"],
      ["g16", "pending", "unverified", "index-missing"],
    ],
  );
  assert.equal(reader.search("TOKEN", null, 1)[0].sourceId, "g01");
  const searched = reader.current(input, query);
  assert.deepEqual(searched, {
    summary: report.summary,
    hits: reader.search("TOKEN").filter((hit) => hit.sourceId === "g02"),
  });
  for (const [request, expected] of [
    [{ plan: input }, report],
    [{ plan: input, query }, searched],
  ]) {
    const result = cli(db, request);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), expected);
  }
  assert.equal(conversions(), 2);
  assert.equal(reader.integrity(), true);
});

test("current coverage follows committed stage, rename, delete, restart and plan-relative completeness", (t) => {
  const { db, writer, reader, add } = fixture(t);
  const first = add("g01");
  const input = plan([first], 2);
  assert.equal(reader.current(input).summary.completeWithinPlan, true);
  const sql = new DatabaseSync(db);
  try {
    sql.exec("BEGIN IMMEDIATE; UPDATE source SET rev='" + changed + "' WHERE id='g01'");
    assert.equal(reader.current(input, query).hits.length, 1);
    sql.exec("ROLLBACK");
  } finally {
    sql.close();
  }
  const stage = writer.stage("g01", changed);
  const next = plan([{ ...first, revision: changed }]);
  assert.equal(reader.current(input).sources[0].freshness, "stale");
  assert.equal(reader.current(next).sources[0].reason, "processing-pending");
  assert.deepEqual(reader.current(next, query).hits, []);
  const updated = Buffer.from("changed\n");
  assert.equal(
    writer.replace("g01", stage.generation, () => updated),
    true,
  );
  const renamed = writer.rename("g01", stage.generation, "g02", () => updated);
  assert.equal(reader.current(next).sources[0].freshness, "stale");
  const moved = plan([{ ...next.sources[0], pathKey: "g02" }]);
  const reopened = persistentFixtureView(db, "public");
  try {
    assert.equal(reopened.current(moved).summary.completeWithinPlan, true);
    assert.equal(reopened.current(moved, { ...query, term: "changed" }).hits[0].sourcePath, "g02");
    assert.equal(writer.remove("g01", renamed.generation), true);
    assert.equal(reopened.current(moved).sources[0].reason, "index-missing");
    assert.deepEqual(reopened.current(moved, { ...query, term: "changed" }).hits, []);
    assert.equal(reopened.current(plan([])).summary.completeWithinPlan, false);
  } finally {
    reopened.close();
  }
});

test("malformed plans and queries are refused, CLI modes and rollback stay bounded", (t) => {
  const { db, reader, add } = fixture(t);
  const first = add("g01");
  const input = plan([first]);
  for (const bad of [
    null,
    {},
    plan([], -1),
    plan([], 10001),
    plan([], 1.5),
    plan(Array(1)),
    { ...input, extra: true },
  ])
    assert.throws(() => reader.current(bad), /invalid-current-(plan|source)/u);
  for (const bad of [
    null,
    { ...first, id: "../g01" },
    { ...first, pathKey: "../g01" },
    { ...first, revision: "wrong" },
    { ...first, revision: 42 },
    { ...first, profile: "unknown" },
    { ...first, scope: "public" },
  ])
    assert.throws(() => reader.current(plan([bad])), /invalid-current-source/u);
  for (const sources of [
    [first, first],
    [first, entry("g02", { pathKey: first.pathKey })],
  ])
    assert.throws(() => reader.current(plan(sources)), /invalid-current-source/u);
  assert.throws(() => reader.current(input, { term: "TOKEN" }), /invalid-current-query/u);
  assert.throws(() => reader.current(input, { ...query, term: "" }), /invalid-query/u);
  assert.equal(reader.current(input, query).hits.length, 1);
  for (const result of [
    cli(db, { plan: input }, "--synthetic-db"),
    cli(db, { action: "delete", id: "g01" }),
    cli(db, { plan: { ...input, extra: "x".repeat(3 * 1024 * 1024) } }),
  ]) {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Fixture lifecycle failed:/u);
  }
  assert.equal(reader.current(input).summary.completeWithinPlan, true);
});

test("scope and mismatch precede decoding; corrupt current diagnostics or outcome fail closed", (t) => {
  const { db, reader, restricted, add } = fixture(t);
  const first = add("g01", Buffer.from("---\ninvalid\n"));
  const other = add("g02", Buffer.from("---\ninvalid\n"), MD_PROFILE, restricted);
  const sql = new DatabaseSync(db);
  try {
    sql.exec("UPDATE source SET detail='not-json' WHERE id='g02'");
    assert.equal(reader.current(plan([first, other])).sources[1].reason, "index-missing");
    sql.exec("UPDATE source SET detail='{\"reason\":\"private path\"}' WHERE id='g01'");
    assert.equal(
      reader.current(plan([{ ...first, revision: changed }])).sources[0].freshness,
      "stale",
    );
    assert.throws(() => reader.current(plan([first])), /invalid-current-diagnostics/u);
    sql.exec("UPDATE source SET outcome='unknown' WHERE id='g01'");
    assert.throws(() => reader.current(plan([first])), /invalid-current-outcome/u);
    assert.equal(reader.current(plan([])).summary.unplanned, 1);
  } finally {
    sql.close();
  }
});

test("named capacity separates absent catalogue identities from physical entries", (t) => {
  const { db, reader } = fixture(t);
  const fixed = Array.from({ length: MAX_SOURCES }, (_, i) =>
    entry("b" + String(i).padStart(6, "0"), { revision: i === 0 ? null : revision }),
  );
  assert.throws(() => reader.current(plan(fixed, 1)), /invalid-current-plan/u);
  const rows = Array.from({ length: MAX_SOURCES }, (_, i) => ({
    id: resourceId(i),
    pathKey: `n${i}.md`,
  }));
  const sources = rows.map((row) => ({ ...row, revision, profile: MD_PROFILE }));
  const missing = [{ ...sources[0], revision: null }, ...sources.slice(1)];
  for (const [create, coordinates] of [
    [persistentMarkdownView, MARKDOWN_COORDINATES],
    [persistentNamedMixedView, MIXED_COORDINATES],
  ]) {
    const view = create(db + "." + coordinates.basis + ".sqlite", "public", { create: true });
    try {
      const current = view.current(plan(missing, 1));
      assert.equal(current.summary.planned, MAX_SOURCES);
      assert.equal(current.summary.excluded, 1);
      assert.equal(current.sources[0].reason, "revision-unverified");
      assert.deepEqual(view.current(plan(missing, 1), query).hits, []);
      assert.equal(view.current(plan(sources, 1)).summary.excluded, 1);
      const atLimit = MAX_NAMED_ENTRIES - MAX_SOURCES;
      assert.equal(view.current(plan(sources, atLimit)).summary.excluded, atLimit);
      assert.equal(view.current(plan(missing, atLimit + 1)).summary.excluded, atLimit + 1);
      for (const invalid of [
        plan(sources, atLimit + 1),
        plan(missing, atLimit + 2),
        plan(missing, MAX_NAMED_ENTRIES + 1),
        plan([...missing, { ...sources[0], id: resourceId(MAX_SOURCES), pathKey: "overflow.md" }]),
      ])
        assert.throws(() => view.current(invalid), /invalid-current-plan/u);
    } finally {
      view.close();
    }
  }
});

test("named reply at capacity requires a feasible absent-identity count", () => {
  const rows = Array.from({ length: MAX_SOURCES }, (_, i) => ({
    id: resourceId(i),
    pathKey: `n${i}.md`,
  }));
  for (const [bind, coordinates] of [
    [markdownObservedReply, MARKDOWN_COORDINATES],
    [namedMixedObservedReply, MIXED_COORDINATES],
  ]) {
    const validate = bind(rows);
    const summary = {
      basis: coordinates.basis,
      planned: MAX_SOURCES,
      excluded: 1,
      unplanned: 0,
      outcomes: {
        pending: 1,
        complete: MAX_SOURCES - 1,
        partial: 0,
        empty: 0,
        failed: 0,
        unsupported: 0,
      },
      freshness: { current: MAX_SOURCES - 1, stale: 0, unverified: 1 },
      completeWithinPlan: false,
    };
    const check = (s) =>
      validate(
        { v: 1, id: 1, ok: true, result: { summary: s, hits: [] } },
        "search",
        1,
        "public",
        5,
      );
    assert(check(summary));
    const atLimit = { ...summary, excluded: MAX_NAMED_ENTRIES - MAX_SOURCES + 1 };
    assert(check(atLimit));
    for (const bad of [
      { ...atLimit, excluded: atLimit.excluded + 1 },
      { ...summary, excluded: MAX_NAMED_ENTRIES + 1 },
      { ...atLimit, freshness: { current: MAX_SOURCES - 1, stale: 1, unverified: 0 } },
      { ...atLimit, outcomes: { ...summary.outcomes, pending: 0, complete: MAX_SOURCES } },
      { ...summary, planned: MAX_SOURCES + 1 },
    ])
      assert(!check(bad));
  }
});
