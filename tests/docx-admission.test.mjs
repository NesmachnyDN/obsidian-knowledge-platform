import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  checkedDocxResult,
  DOCX_PROFILE,
  MD_PROFILE,
  PDF_PROFILE,
} from "../core/extraction-profile.mjs";
import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";

const raw = Buffer.from("synthetic DOCX identity");
const revision = sourceDigest(raw);
const unit = {
  id: "word/document.xml:0.1.1.0.1",
  locator: {
    kind: "docx-structure",
    part: "word/document.xml",
    path: [0, 1, 1, 0, 1],
    startChar: 0,
    endChar: 12,
    cellRange: [0, 1, 0, 2],
  },
  label: "text",
  excerpt: "DOCX-42 😀 Я!",
};
const result = {
  revision,
  profile: DOCX_PROFILE,
  outcome: "complete",
  reasons: [],
  properties: [],
  units: [unit],
};
const normalized = { outcome: "complete", reasons: [], properties: [], units: [unit] };

function path(t) {
  const root = mkdtempSync(join(tmpdir(), "okp-docx-admission-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return join(root, "fixture.sqlite");
}
function denied() {
  assert.fail("ineligible work must not read or extract");
}

test("DOCX binds exact revision, Unicode code points, physical path, cell and label", () => {
  assert.deepEqual(checkedDocxResult(result, revision), normalized);
  for (const bad of [
    null,
    { ...result, revision: "0".repeat(64) },
    { ...result, profile: PDF_PROFILE },
    { ...result, extra: true },
    { ...result, properties: [{}] },
    { ...result, outcome: "partial" },
    { ...result, outcome: "failed" },
    { ...result, units: [] },
    { ...result, units: Array(129).fill(unit) },
    { ...result, reasons: ["empty-content-unverified"] },
  ])
    assert.throws(() => checkedDocxResult(bad, revision), /invalid-docx-result/);
  for (const bad of [
    { ...unit, id: "other" },
    { ...unit, label: "furniture" },
    { ...unit, excerpt: "" },
    { ...unit, excerpt: "\ud800" },
    { ...unit, excerpt: "x\0y" },
    { ...unit, excerpt: "x".repeat(1024 * 1024 + 1) },
    { ...unit, start: 0 },
    ...[
      { kind: "pdf-page" },
      { part: "../document.xml" },
      { path: [0, 1] },
      { path: [0, 1, 1, 0, -1] },
      { startChar: 1 },
      { endChar: 0 },
      { endChar: 13 },
      { cellRange: [0, 2, 0, 2] },
      { cellRange: [0, 1, 2, 2] },
      { cellRange: [0, 1, 0, 129] },
      { cellRange: [] },
    ].map((loc) => ({ ...unit, locator: { ...unit.locator, ...loc } })),
  ])
    assert.throws(
      () => checkedDocxResult({ ...result, units: [bad] }, revision),
      /invalid-docx-(locator|evidence)/,
    );
  assert.throws(
    () => checkedDocxResult({ ...result, units: [unit, unit] }, revision),
    /invalid-docx-evidence/,
  );
  for (const reasons of [["unsupported-block-content"], ["empty-content-unverified"]]) {
    const units = reasons[0] === "empty-content-unverified" ? [] : [unit];
    assert.equal(
      checkedDocxResult({ ...result, outcome: "partial", reasons, units }, revision).outcome,
      "partial",
    );
  }
  assert.equal(
    checkedDocxResult(
      { ...result, outcome: "failed", reasons: ["invalid-or-unsafe-docx"], units: [] },
      revision,
    ).outcome,
    "failed",
  );
  const footer = {
    id: "word/footer1.xml:0",
    locator: {
      kind: "docx-structure",
      part: "word/footer1.xml",
      path: [0],
      startChar: 0,
      endChar: 6,
      cellRange: null,
    },
    label: "furniture",
    excerpt: "footer",
  };
  assert.deepEqual(
    checkedDocxResult(
      {
        ...result,
        outcome: "partial",
        reasons: ["furniture-placement-unqualified"],
        units: [unit, footer],
      },
      revision,
    ).units,
    [unit, footer],
  );
  assert.throws(
    () => checkedDocxResult({ ...result, units: [footer, unit] }, revision),
    /invalid-docx-evidence/,
  );
});

test("DOCX callback is admitted once, same index retains source identity, scope and locator", (t) => {
  const index = path(t);
  let calls = 0;
  const writer = persistentFixtureView(index, "public", {
    create: true,
    docxExtractor(bytes) {
      calls++;
      assert.deepEqual(bytes, raw);
      return result;
    },
  });
  const reader = persistentFixtureView(index, "public");
  const restricted = persistentFixtureView(index, "restricted", { docxExtractor: denied });
  try {
    assert.throws(
      () => reader.stage("g01", revision, DOCX_PROFILE),
      /unavailable-extraction-profile/,
    );
    assert.throws(
      () => persistentFixtureView(index, "public", { docxExtractor: 1 }),
      /invalid-docx-extractor/,
    );
    const staged = writer.stage("g01", revision, DOCX_PROFILE);
    assert.equal(reader.replace("g01", staged.generation, denied), false);
    assert.equal(restricted.replace("g01", staged.generation, denied), false);
    assert.throws(() => writer.stage("g01", revision, MD_PROFILE), /fixture-profile-mismatch/);
    assert.equal(
      writer.replace("g01", staged.generation, () => raw),
      true,
    );
    assert.equal(writer.replace("g01", staged.generation, denied), false);
    assert.equal(calls, 1);
    const hit = { sourceId: "g01", revision, profile: DOCX_PROFILE, ...unit };
    assert.deepEqual(reader.search("DOCX-42"), [hit]);
    assert.deepEqual(reader.describe("g01"), { revision, profile: DOCX_PROFILE, ...normalized });
    assert.deepEqual(restricted.search("DOCX-42"), []);
    const moved = writer.rename("g01", staged.generation, "g02", () => raw);
    assert.deepEqual(reader.search("DOCX-42"), [{ ...hit, sourcePath: "g02" }]);
    assert.equal(writer.remove("g01", moved.generation), true);
    assert.deepEqual(reader.search("DOCX-42"), []);
    assert.equal(writer.integrity(), true);
  } finally {
    restricted.close();
    reader.close();
    writer.close();
  }
});

test("stale DOCX results cannot commit and failed validation releases claim", (t) => {
  const index = path(t);
  let behavior = "bad";
  const next = Buffer.from("next revision");
  const nextRev = sourceDigest(next);
  let fresh;
  const writer = persistentFixtureView(index, "public", {
    create: true,
    docxExtractor() {
      if (behavior === "bad") return { ...result, revision: nextRev };
      if (behavior === "stale") {
        fresh = other.stage("g01", nextRev, DOCX_PROFILE);
        return result;
      }
      return {
        ...result,
        revision: nextRev,
        outcome: "failed",
        reasons: ["invalid-or-unsafe-docx"],
        units: [],
      };
    },
  });
  const other = persistentFixtureView(index, "public", { docxExtractor: denied });
  try {
    const staged = writer.stage("g01", revision, DOCX_PROFILE);
    assert.throws(() => writer.replace("g01", staged.generation, () => raw), /invalid-docx-result/);
    assert.equal(writer.describe("g01").outcome, "pending");
    behavior = "stale";
    assert.equal(
      writer.replace("g01", staged.generation, () => raw),
      false,
    );
    assert.equal(writer.replace("g01", staged.generation, denied), false);
    assert.deepEqual(writer.search("DOCX-42"), []);
    behavior = "failed";
    assert.equal(
      writer.replace("g01", fresh.generation, () => next),
      true,
    );
    assert.equal(writer.describe("g01").outcome, "failed");
    assert.equal(writer.integrity(), true);
  } finally {
    other.close();
    writer.close();
  }
});
