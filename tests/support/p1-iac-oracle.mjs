// Immutable canonical KMM oracle, supplied by the test caller, not the runtime.
import assert from "node:assert/strict";
import { sourceDigest } from "../../core/lexical.mjs";
import { readFixtureFile } from "../../tools/fixture-search.mjs";

export function loadIacOracle(path) {
  const bytes = readFixtureFile(path, 32768);
  assert.equal(
    sourceDigest(bytes),
    "b13fb6ce8756e0fc23da609b1583c50fb4d5e930d4f0b18cdf03d4d3d2b5cf59",
  );
  const oracle = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  assert.equal(oracle.contract_revision, "0.1.0-draft.1");
  const [r1, r2] = oracle.fixture.revisions;
  for (const revision of [r1, r2]) {
    const raw = Buffer.from(revision.utf8);
    assert.equal(sourceDigest(raw), revision.sha256);
    assert.equal(
      raw.subarray(revision.locator.start, revision.locator.end).toString("utf8"),
      revision.excerpt,
    );
  }
  assert.deepEqual(oracle.fixture.expected_baseline_hits, [
    {
      source_id: oracle.fixture.source_id,
      revision: r1.revision,
      locator: r1.locator,
    },
  ]);
  return oracle;
}
