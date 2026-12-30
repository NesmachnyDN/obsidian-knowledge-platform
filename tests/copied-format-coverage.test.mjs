import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  emptyCopiedFormatOutcomes,
  validCopiedFormatOutcomes,
} from "../core/coverage-contract.mjs";
import { PRACTICAL_COORDINATES } from "../core/source-coordinates.mjs";
import { reconcileRestricted } from "../tools/internal/restricted-reconcile.mjs";
import { corpus, expireDiscovery, walkStatus } from "./support/copied-corpus.mjs";

test("copied retry reuses committed batches and resumes coverage", async (t) => {
  const { root, run, token, notes, calls } = await corpus(t);
  for (let i = 0; i < 36; i++) writeFileSync(join(notes, "z" + i + ".md"), "BATCH " + i);
  // Pause at persisted coverage boundaries, independent of the number of
  // authority checks used to resolve each bounded page of identities.
  const atCoverage = (planned) => () => (walkStatus(root).state.coverage?.planned ?? 0) === planned;
  const first = await expireDiscovery(t, run, token, "summary", atCoverage(0));
  assert.notEqual(first.token, token);
  assert.equal(walkStatus(root).state.applied, "z9.md");
  assert.deepEqual(calls, ["pdf", "docx"]);
  const second = await expireDiscovery(t, run, first.token, "summary", atCoverage(16));
  const prefix = walkStatus(root).state.coverage;
  assert.equal(prefix.planned, 16);
  assert.equal(validCopiedFormatOutcomes(prefix.byFormat, prefix.outcomes), true);
  await expireDiscovery(t, run, second.token, "summary", atCoverage(32));
  const advanced = walkStatus(root).state.coverage;
  assert.equal(advanced.planned, 32);
  assert.equal(validCopiedFormatOutcomes(advanced.byFormat, advanced.outcomes), true);
  const result = await run(second.token);
  assert.equal(result.summary.planned, 38);
  const expected = emptyCopiedFormatOutcomes();
  expected.Markdown.complete = 36;
  expected.PDF.partial = 1;
  expected.DOCX.partial = 1;
  assert.deepEqual(result.summary.byFormat, expected);
  assert.equal(result.changes.processed, 0);
  assert.deepEqual(calls, ["pdf", "docx"]);
});

test("legacy aggregate-only coverage restarts metadata pass without replaying application", async () => {
  const paths = ["a.md", "b.pdf", "c.docx"];
  const rows = paths.map((pathKey, i) => ({
    id: String(i + 1),
    pathKey,
    revision: "a".repeat(64),
    profile: PRACTICAL_COORDINATES.profile(pathKey),
    outcome: "complete",
  }));
  const ids = new Map(rows.map(({ pathKey, id }) => [pathKey, id]));
  const requestedPages = [];
  const saved = [];
  const progress = {
    retired: "3",
    applied: "c.docx",
    coverage: () => ({
      cursor: "2",
      planned: 2,
      outcomes: { pending: 0, complete: 2, partial: 0, empty: 0, failed: 0, unsupported: 0 },
      freshness: { current: 2, stale: 0, unverified: 0 },
    }),
    saveCoverage: (value) => saved.push(structuredClone(value)),
    advance: () => assert.fail("committed retire/application cursor was replayed"),
  };
  const view = {
    indexedPage(after) {
      requestedPages.push(after);
      return after === "" ? rows.slice(0, 2) : after === "2" ? rows.slice(2) : [];
    },
  };
  const byPath = {
    size: rows.length,
    get: (pathKey) => ids.get(pathKey),
    rows(after) {
      assert.equal(after, "c.docx");
      return [];
    },
    progress,
  };
  const observed = {
    files: { get: () => ({ revision: "a".repeat(64) }) },
    excluded: 0,
    unsupported: 0,
    oversized: { size: 0 },
    verify() {},
  };
  const result = await reconcileRestricted(view, { byPath }, observed, {
    root: "/synthetic",
    token: "b".repeat(64),
    verify() {},
  });
  const expected = emptyCopiedFormatOutcomes();
  for (const format of ["Markdown", "PDF", "DOCX"]) expected[format].complete = 1;
  assert.deepEqual(requestedPages, ["3", "", "2", "3"]);
  assert.deepEqual(
    saved.map(({ cursor, planned }) => ({ cursor, planned })),
    [
      { cursor: "2", planned: 2 },
      { cursor: "3", planned: 3 },
    ],
  );
  assert.equal(validCopiedFormatOutcomes(saved.at(-1).byFormat, saved.at(-1).outcomes), true);
  assert.deepEqual(result.summary.byFormat, expected);
  assert.deepEqual(result.changes, { processed: 0, unchanged: 0, removed: 0, moved: 0 });
  assert.equal(progress.retired, "3");
  assert.equal(progress.applied, "c.docx");
});
