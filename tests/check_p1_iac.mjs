// Canonical public KMM oracle supplied separately; no product KMM dependency.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { fixtureReader } from "../tools/fixture-search.mjs";
import { checkPackageIsolation } from "./support/p1-iac-isolation.mjs";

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
  // The caller-owned reference is outside the derived DB, before any edit.
  writeFileSync(join(root, "retained-reference.json"), JSON.stringify(historical), { flag: "wx" });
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
  checkPackageIsolation(
    {
      root,
      db,
      reader,
      term,
      reference: historical,
      expected,
      raw: original,
      cli: (action, args) => cli(db, root, action, args),
    },
    process.argv[3],
  );
  receipt(
    "IAC-02-02",
    "PASS bounded P1 lexical isolation for all five variants plus inert research control; semantic operation denied, actual KMM validation remains pre-P2",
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
  assert.deepEqual(
    reader.search(term).find((hit) => hit.sourceId === id),
    current,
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
  const { root, writer, reader, read } = context;
  writeFileSync(join(root, "g06.md"), original, { flag: "wx" });
  const stage = writer.stage("g06", r1.sha256);
  let entries = 0;
  assert.equal(
    writer.replace("g06", stage.generation, () => {
      entries++;
      assert.equal(reader.replace("g06", stage.generation, denied), false);
      return read("g06", 65536);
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

// A caller-owned synthetic authority, not a normative schema or product
// registry. It supplies explicit current identities; filenames alone cannot.
function recordRecoveryAuthority(context) {
  const { root, writer, reader } = context;
  const pending = writer.stage("g04", r1.sha256);
  assert.equal(pending.outcome, "pending");
  assert.equal(writer.remove("g04", pending.generation), true);
  const plan = [
    { id, pathKey: "g02", revision: r2.sha256, scope: "public" },
    { id: "g03", pathKey: "g01", revision: r1.sha256, scope: "public" },
    { id: "g06", pathKey: "g06", revision: r1.sha256, scope: "public" },
    { id: "g07", pathKey: "g07", revision: r1.sha256, scope: "restricted" },
  ];
  writeFileSync(join(root, "current-authority.json"), JSON.stringify(plan), { flag: "wx" });
  return { hits: reader.search(term), planDigest: sourceDigest(Buffer.from(JSON.stringify(plan))) };
}

function recoverFromAuthority(root, db, expected) {
  assert(!existsSync(db + "-wal") && !existsSync(db + "-shm"));
  rmSync(db);
  assert(!existsSync(db));
  const historicalBytes = readFileSync(join(root, "retained-reference.json"));
  const retained = JSON.parse(historicalBytes);
  assert.deepEqual(retained, reference(r1));
  const bytes = readFileSync(join(root, "current-authority.json"));
  assert.equal(sourceDigest(bytes), expected.planDigest);
  const plan = JSON.parse(bytes);
  const read = fixtureReader(root);
  const rebuilt = persistentFixtureView(db, "public", { create: true });
  try {
    for (const entry of plan) {
      if (entry.scope !== "public") continue;
      const stage = rebuilt.stage(entry.id, entry.revision, undefined, entry.pathKey);
      assert.equal(rebuilt.replace(entry.id, stage.generation, read), true);
    }
    assert.deepEqual(rebuilt.search(term), expected.hits);
    assert.deepEqual(rebuilt.resolve(reference(r2), read), {
      ...reference(r2),
      sourcePath: "g02",
      line: 1,
      excerpt: r2.excerpt,
    });
    assert.throws(() => rebuilt.resolve(retained, denied), /evidence-unavailable/);
    assert.deepEqual(readFileSync(join(root, "retained-reference.json")), historicalBytes);
    for (const absent of ["g04", "g05", "g07"]) assert.equal(rebuilt.describe(absent), null);
    assert.equal(rebuilt.integrity(), true);
    assert.deepEqual(read("g02", 65536), changed);
    assert.deepEqual(read("g01", 65536), original);
    assert.deepEqual(read("g06", 65536), original);
  } finally {
    rebuilt.close();
  }
  receipt(
    "IAC-01-04",
    "PASS bounded caller-retained historical reference and stable current ID after complete derived loss; product retention/identity registry policy still open",
  );
}

const root = mkdtempSync(join(tmpdir(), "okp-iac-"));
const db = join(root, "fixture.sqlite");
try {
  const writer = persistentFixtureView(db, "public", { create: true });
  const reader = persistentFixtureView(db, "public");
  let recovery;
  try {
    const context = { root, db, writer, reader, read: fixtureReader(root) };
    originalAndRename(context);
    editAndRefuse(context);
    compatibleAdmission(context);
    assert.equal(reader.integrity(), true);
    recovery = recordRecoveryAuthority(context);
    receipt("IAC-02-04", "SEPARATE prior hosted PDF scan witness, not exercised by MD harness");
  } finally {
    reader.close();
    writer.close();
  }
  recoverFromAuthority(root, db, recovery);
  console.log("Canonical IAC bounded fixture witness PASS; not full IAC or phase acceptance");
} finally {
  rmSync(root, { recursive: true, force: true });
}
