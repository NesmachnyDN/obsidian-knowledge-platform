import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  emptyCopiedFormatOutcomes,
  validCopiedFormatOutcomes,
} from "../core/coverage-contract.mjs";
import { corpus, expireDiscovery, walkStatus } from "./support/copied-corpus.mjs";

test("copied retry reuses committed batches and resumes coverage", async (t) => {
  const { root, run, token, notes, calls } = await corpus(t);
  for (let i = 0; i < 36; i++) writeFileSync(join(notes, "z" + i + ".md"), "BATCH " + i);
  const first = await expireDiscovery(t, run, token, "summary", 34);
  assert.notEqual(first.token, token);
  assert.equal(walkStatus(root).state.applied, "z9.md");
  assert.deepEqual(calls, ["pdf", "docx"]);
  const second = await expireDiscovery(t, run, first.token, "summary", 34);
  const prefix = walkStatus(root).state.coverage;
  assert.equal(prefix.planned, 16);
  assert.equal(validCopiedFormatOutcomes(prefix.byFormat, prefix.outcomes), true);
  await expireDiscovery(t, run, second.token, "summary", 34);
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
