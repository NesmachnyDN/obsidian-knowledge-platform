import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { checkedPdfResult, MD_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";

const raw = Buffer.from("synthetic PDF identity");
const revision = sourceDigest(raw);
const unit = {
  id: "p1l1",
  locator: { kind: "pdf-page", page: 1, line: 1, startWord: 0, endWord: 2, box: [10, 10, 50, 20] },
  excerpt: "PDF-42 sample",
};
const result = {
  revision,
  profile: PDF_PROFILE,
  outcome: "partial",
  reason: "native-text-only",
  properties: [],
  units: [unit],
};

function index(t) {
  const root = mkdtempSync(join(tmpdir(), "okp-pdf-admission-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return join(root, "fixture.sqlite");
}

function failRead() {
  assert.fail("ineligible request must not read/extract");
}

test("fixed extraction profile is persisted and fenced before expensive work", (t) => {
  const path = index(t);
  let entries = 0;
  let reads = 0;
  const writer = persistentFixtureView(path, "public", {
    create: true,
    pdfExtractor(bytes) {
      entries++;
      assert.deepEqual(bytes, raw);
      return result;
    },
  });
  const mdOnly = persistentFixtureView(path, "public");
  try {
    assert.throws(
      () => mdOnly.stage("g01", revision, PDF_PROFILE),
      /unavailable-extraction-profile/,
    );
    assert.throws(() => writer.stage("g01", revision, "unknown"), /unavailable-extraction-profile/);
    const staged = writer.stage("g01", revision, PDF_PROFILE);
    assert.equal(mdOnly.replace("g01", staged.generation, failRead), false);
    assert.throws(() => mdOnly.stage("g01", revision, MD_PROFILE), /fixture-profile-mismatch/);
    assert.deepEqual(writer.describe("g01"), {
      revision,
      outcome: "pending",
      profile: PDF_PROFILE,
      properties: [],
      units: [],
    });
    const read = () => {
      reads++;
      return raw;
    };
    assert.equal(writer.replace("g01", staged.generation, read), true);
    assert.equal(writer.replace("g01", staged.generation, failRead), false);
    assert.equal(entries, 1);
    assert.equal(reads, 1);
    assert.deepEqual(writer.stage("g01", revision, PDF_PROFILE), {
      generation: staged.generation,
      outcome: "partial",
    });
    assert.deepEqual(mdOnly.search("PDF-42"), [
      { sourceId: "g01", revision, profile: PDF_PROFILE, ...unit },
    ]);
    assert.equal(writer.integrity(), true);
  } finally {
    mdOnly.close();
    writer.close();
  }
});

test("native adapter output must bind exact revision, profile, outcome and ordered units", () => {
  const expected = {
    outcome: "partial",
    reason: "native-text-only",
    properties: [],
    units: [unit],
  };
  assert.deepEqual(checkedPdfResult(result, revision), expected);
  for (const bad of [
    null,
    { ...result, revision: "0".repeat(64) },
    { ...result, profile: MD_PROFILE },
    { ...result, extra: true },
    { ...result, properties: [{ key: "x" }] },
    { ...result, outcome: "complete" },
    { ...result, outcome: "failed" },
    { ...result, reason: "no-native-text-unverified" },
    { ...result, units: [] },
    { ...result, units: Array(129).fill(unit) },
  ])
    assert.throws(() => checkedPdfResult(bad, revision), /invalid-pdf-result/);
  for (const units of [
    [unit, unit],
    [{ ...unit, id: "p1l9" }],
    [{ ...unit, start: 0 }],
    [{ ...unit, excerpt: "PDF-42  sample" }],
    [{ ...unit, excerpt: "PDF-42" }],
    [{ ...unit, excerpt: "PDF-42\0 sample" }],
    [{ ...unit, excerpt: "x".repeat(1024 * 1024 + 1) }],
    [{ ...unit, locator: { ...unit.locator, startWord: 1 } }],
  ])
    assert.throws(() => checkedPdfResult({ ...result, units }, revision), /invalid-pdf-evidence/);
  for (const reason of ["image-without-native-text", "no-native-text-unverified"]) {
    assert.equal(checkedPdfResult({ ...result, units: [], reason }, revision).outcome, "partial");
  }
  assert.equal(
    checkedPdfResult(
      { ...result, units: [], outcome: "failed", reason: "native-extraction-failed" },
      revision,
    ).outcome,
    "failed",
  );
});

test("stale PDF conversion cannot publish and malformed output releases its exact claim", (t) => {
  const path = index(t);
  const next = Buffer.from("changed source");
  let behavior = "bad";
  let fresh;
  const writer = persistentFixtureView(path, "public", {
    create: true,
    pdfExtractor() {
      if (behavior === "bad") return { ...result, revision: "0".repeat(64) };
      if (behavior === "stale") {
        fresh = other.stage("g01", sourceDigest(next), PDF_PROFILE).generation;
        return result;
      }
      return {
        revision: sourceDigest(next),
        profile: PDF_PROFILE,
        outcome: "failed",
        reason: "native-extraction-failed",
        properties: [],
        units: [],
      };
    },
  });
  const other = persistentFixtureView(path, "public", { pdfExtractor: failRead });
  try {
    const { generation } = writer.stage("g01", revision, PDF_PROFILE);
    assert.throws(() => writer.replace("g01", generation, () => raw), /invalid-pdf-result/);
    assert.equal(writer.describe("g01").outcome, "pending");
    behavior = "stale";
    assert.equal(
      writer.replace("g01", generation, () => raw),
      false,
    );
    assert.equal(writer.replace("g01", generation, failRead), false);
    assert.deepEqual(writer.search("PDF-42"), []);
    assert.equal(writer.describe("g01").revision, sourceDigest(next));
    behavior = "failed";
    assert.equal(
      writer.replace("g01", fresh, () => next),
      true,
    );
    assert.equal(writer.describe("g01").outcome, "failed");
    assert.deepEqual(writer.describe("g01").units, []);
    assert.equal(writer.integrity(), true);
  } finally {
    other.close();
    writer.close();
  }
});
