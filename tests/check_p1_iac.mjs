// Canonical public KMM oracle supplied separately; no product KMM dependency.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { fixtureReader } from "../tools/fixture-search.mjs";

const oracleBytes = readFileSync(process.argv[2]);
assert.equal(
  sourceDigest(oracleBytes),
  "b13fb6ce8756e0fc23da609b1583c50fb4d5e930d4f0b18cdf03d4d3d2b5cf59",
);
const oracle = JSON.parse(oracleBytes);
assert.equal(oracle.contract_revision, "0.1.0-draft.1");
const [r1, r2] = oracle.fixture.revisions;
const term = oracle.fixture.lexical_query;
const original = Buffer.from(r1.utf8);
const changed = Buffer.from(r2.utf8);
assert.equal(sourceDigest(original), r1.sha256);
assert.equal(sourceDigest(changed), r2.sha256);
assert.deepEqual(oracle.fixture.expected_baseline_hits, [
  {
    source_id: oracle.fixture.source_id,
    revision: r1.revision,
    locator: r1.locator,
  },
]);

// The immutable conceptual fixture IDs are mapped to the existing synthetic
// ID/path keys, not introduced as a second product identity scheme.
const id = "g01";
function reference(revision) {
  return {
    sourceId: id,
    revision: revision.sha256,
    id: "h1",
    start: revision.locator.start,
    end: revision.locator.end,
  };
}
const historical = Object.freeze(reference(r1));
const expected = { ...historical, line: 1, excerpt: r1.excerpt };
function denied() {
  assert.fail("ineligible reference/extraction read");
}
function receipt(caseId, result) {
  assert(oracle.cases.some((c) => c.id === caseId));
  console.log(caseId, result);
}

function cli(db, root, action, args = {}) {
  return JSON.parse(
    execFileSync(process.execPath, ["tools/fixture-lifecycle.mjs", "--synthetic-db", db], {
      input: JSON.stringify({ action, scope: "public", root, ...args }),
      timeout: 5000,
      stdio: ["pipe", "pipe", "pipe"],
    }),
  );
}

function originalAndRename(context) {
  const { root, db, writer, reader, read } = context;
  writeFileSync(join(root, "g01.md"), original, { flag: "wx" });
  const first = writer.stage(id, r1.sha256);
  assert.equal(writer.replace(id, first.generation, read), true);
  assert.deepEqual(reader.search(term), [expected]);
  assert.deepEqual(cli(db, root, "search", { term }), [expected]);
  assert.deepEqual(cli(db, root, "resolve", { reference: historical }), expected);
  receipt("IAC-01-01", "PASS exact oracle bytes/digest/locator/CLI");
  const description = reader.describe(id);
  assert.deepEqual(description, {
    revision: r1.sha256,
    outcome: "complete",
    properties: [],
    units: [
      { id: "h1", start: r1.locator.start, end: r1.locator.end, line: 1, excerpt: r1.excerpt },
    ],
  });
  receipt("IAC-02-03", "PASS extraction only, no semantic qualification fields");
  receipt(
    "IAC-02-02",
    "PARTIAL absent KMM: exact baseline; no semantic admission in P1, package variants not exercised",
  );
  renameSync(join(root, "g01.md"), join(root, "g02.md"));
  const moved = writer.rename(id, first.generation, "g02", read);
  assert(moved);
  assert.notEqual(moved.generation, first.generation);
  assert.deepEqual(reader.search(term), [{ ...expected, sourcePath: "g02" }]);
  assert.deepEqual(cli(db, root, "resolve", { reference: historical }), {
    ...expected,
    sourcePath: "g02",
  });
  receipt(
    "IAC-01-02",
    "PASS mapped logical identity/revision/unit and original locator survive rename",
  );
}

function editAndRefuse(context) {
  const { root, writer, reader, read } = context;
  writeFileSync(join(root, "g01.md"), original, { flag: "wx" });
  const other = writer.stage("g03", r1.sha256, undefined, "g01");
  assert.equal(writer.replace("g03", other.generation, read), true);
  assert.deepEqual(
    reader
      .search(term)
      .map((hit) => hit.sourceId)
      .sort(),
    ["g01", "g03"],
  );
  receipt("IAC-01-03", "PASS distinct mapped logical identity with identical digest");

  writeFileSync(join(root, "g02.md"), changed);
  const unchanged = writer.stage(id, r1.sha256);
  assert.equal(unchanged.outcome, "complete");
  assert.equal(writer.replace(id, unchanged.generation, denied), false);
  assert.deepEqual(reader.describe(id).units[0].excerpt, r1.excerpt);

  assert.throws(() => reader.resolve(historical, read), /evidence-unavailable/);
  const staged = writer.stage(id, r2.sha256);
  assert.equal(
    reader.search(term).some((hit) => hit.sourceId === id),
    false,
  );
  assert.throws(() => writer.replace(id, staged.generation, () => original), /revision-mismatch/);
  assert.equal(reader.describe(id).outcome, "pending");
  assert.equal(writer.replace(id, staged.generation, read), true);
  const current = reader.resolve(reference(r2), read);
  assert.deepEqual(current, { ...reference(r2), sourcePath: "g02", line: 1, excerpt: r2.excerpt });
  assert.throws(() => reader.resolve(historical, denied), /evidence-unavailable/);
  assert.deepEqual(historical, reference(r1));
  receipt(
    "IAC-01-04",
    "PARTIAL current r2 and no stale r1; caller retains historical reference, durable history not exercised",
  );
  receipt("IAC-01-06", "PASS wrong/missing original revision rejected; current-only resolver");

  const bad = writer.stage("g04", r1.sha256);
  assert.throws(() => writer.replace("g04", bad.generation, () => changed), /revision-mismatch/);
  assert.equal(reader.describe("g04").outcome, "pending");
  assert.equal(
    reader.search(term).some((hit) => hit.sourceId === "g04"),
    false,
  );
  receipt("IAC-01-05", "PASS digest mismatch refused; no publication");

  const removed = writer.stage("g05", r1.sha256);
  assert.equal(
    writer.replace("g05", removed.generation, () => {
      assert.equal(reader.remove("g05", removed.generation), true);
      return original;
    }),
    false,
  );
  assert.equal(reader.describe("g05"), null);
  receipt("IAC-01-07", "PASS delete during extraction prevents commit");
}

function compatibleAdmission(context) {
  const { writer, reader } = context;
  const stage = writer.stage("g06", r1.sha256);
  let entries = 0;
  assert.equal(
    writer.replace("g06", stage.generation, () => {
      entries++;
      assert.equal(reader.replace("g06", stage.generation, denied), false);
      return original;
    }),
    true,
  );
  assert.equal(writer.replace("g06", stage.generation, denied), false);
  assert.equal(entries, 1);
  assert.deepEqual(reader.describe("g06").units, [
    { id: "h1", start: r1.locator.start, end: r1.locator.end, line: 1, excerpt: r1.excerpt },
  ]);
  receipt(
    "IAC-02-01",
    "PASS two DB connections, one admitted read/canonical unit; distinct-process barrier in existing fixture-admission.test.mjs",
  );
}

const root = mkdtempSync(join(tmpdir(), "okp-iac-"));
const db = join(root, "fixture.sqlite");
try {
  const writer = persistentFixtureView(db, "public", { create: true });
  const reader = persistentFixtureView(db, "public");
  try {
    const context = { root, db, writer, reader, read: fixtureReader(root) };
    originalAndRename(context);
    editAndRefuse(context);
    compatibleAdmission(context);
    assert.equal(reader.integrity(), true);
    receipt("IAC-02-04", "SEPARATE prior hosted PDF scan witness, not exercised by MD harness");
    console.log("Canonical IAC bounded fixture witness PASS; not full IAC or phase acceptance");
  } finally {
    reader.close();
    writer.close();
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
