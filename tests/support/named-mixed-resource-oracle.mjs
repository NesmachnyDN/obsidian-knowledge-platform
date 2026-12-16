// Frozen expectations from the public 3 KB corpus, independent of extraction output.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { MIXED_COORDINATES } from "../../core/source-coordinates.mjs";
import { loadCatalog } from "../../tools/internal/markdown-catalog.mjs";
import { MD_PROFILE, PDF_PROFILE, DOCX_PROFILE } from "../../core/extraction-profile.mjs";
import { marker, resourceId, resourceInput, resourcePath } from "./named-mixed-resource.mjs";

export function resourceQuery(term, property = false) {
  return {
    term,
    predicate: property ? { key: "kind", type: "string", value: "adr" } : null,
    limit: 5,
  };
}

export async function searchResourceModal(modal, term, property = false) {
  modal.input.value = term;
  modal.filter.key.value = property ? "kind" : "";
  modal.filter.type.value = property ? "string" : "none";
  modal.filter.value.value = property ? "adr" : "";
  await modal.search();
  assert(!modal.closed);
  assert.equal(
    modal.status.textContent,
    modal.hits.length ? "Select a result." : "No current matches.",
  );
  assert.equal(modal.results.children.length, modal.hits.length);
  return modal.hits;
}

export function checkResourceHit(
  hits,
  i,
  id = resourceId(i),
  bytes = resourceInput(i),
  term = marker(i),
) {
  assert.equal(hits.length, 1);
  const [hit] = hits;
  assert.equal(hit.sourceId, id);
  assert.equal(hit.sourcePath, resourcePath(i));
  assert.equal(hit.revision, createHash("sha256").update(bytes).digest("hex"));
  assert.equal(hit.excerpt, term);
  assert.equal(hit.profile, [undefined, PDF_PROFILE, DOCX_PROFILE][i % 3]);
  if (i % 3 === 0) {
    assert.deepEqual([hit.id, hit.start, hit.end, hit.line], ["h1", 18, 18 + term.length, 4]);
    assert.equal(bytes.subarray(18, 18 + term.length).toString("utf8"), term);
  } else if (i % 3 === 1) {
    const { kind, page, line, startWord, endWord, box, ...rest } = hit.locator;
    assert.deepEqual(
      [hit.id, kind, page, line, startWord, endWord, box, rest],
      ["p1l1", "pdf-page", 1, 1, 0, 1, [10, 10, 50, 20], {}],
    );
  } else {
    const { kind, part, path, startChar, endChar, cellRange, ...rest } = hit.locator;
    assert.deepEqual(
      [hit.id, kind, part, path, startChar, endChar, cellRange, rest],
      ["word/document.xml:0.0", "docx-structure", "word/document.xml", [0, 0], 0, 13, null, {}],
    );
  }
  return hit;
}

export function resourceSummary(size) {
  const partial = Math.floor((size + 1) / 3);
  return {
    basis: "trusted-named-mixed-plan",
    planned: size,
    excluded: 0,
    unplanned: 0,
    outcomes: {
      pending: 0,
      complete: size - partial,
      partial,
      empty: 0,
      failed: 0,
      unsupported: 0,
    },
    freshness: { current: size, stale: 0, unverified: 0 },
    completeWithinPlan: false,
  };
}

export function checkResourceCoverage(text, size) {
  const { outcomes } = resourceSummary(size);
  assert.equal(
    text,
    "Observed synthetic plan at search time — incomplete within plan. " +
      "Planned: " +
      size +
      "; excluded: 0; unplanned: 0. " +
      "Outcomes — pending: 0, complete: " +
      outcomes.complete +
      ", partial: " +
      outcomes.partial +
      ", empty: 0, failed: 0, unsupported: 0. Freshness — current: " +
      size +
      ", stale: 0, unverified: 0.",
  );
}

export function canonicalResourceSnapshot(f) {
  const db = new DatabaseSync(f.db, { readOnly: true });
  try {
    const sources = db.prepare("SELECT * FROM source ORDER BY path_key").all();
    assert.equal(sources.length, f.size);
    for (const [i, row] of sources.entries()) {
      assert.equal(row.path_key, resourcePath(i));
      assert.equal(row.profile, [MD_PROFILE, PDF_PROFILE, DOCX_PROFILE][i % 3]);
      assert.equal(row.outcome, i % 3 === 1 ? "partial" : "complete");
      if (i % 3 === 1)
        assert.deepEqual(JSON.parse(row.detail), { reason: "native-text-only", properties: [] });
    }
    const binary = {
      sources: sources.filter((row) => row.profile !== MD_PROFILE),
      evidence: db
        .prepare(
          "SELECT e.* FROM evidence e JOIN source s ON s.id=e.source WHERE s.profile IN (?,?) ORDER BY e.source,e.unit",
        )
        .all(PDF_PROFILE, DOCX_PROFILE),
    };
    assert.equal(binary.sources.length, f.size - Math.ceil(f.size / 3));
    assert.equal(binary.evidence.length, binary.sources.length);
    return binary;
  } finally {
    db.close();
  }
}

export function checkResourceCatalog(f, replacement = resourceId(3)) {
  const expected = Array.from({ length: f.size }, (_, i) => ({
    id: i === 3 ? replacement : resourceId(i),
    pathKey: resourcePath(i),
  })).filter((row) => row.id !== null);
  assert.deepEqual(loadCatalog(f.catalog, MIXED_COORDINATES), expected);
}

export function checkExtractionCounts(receipts, size, builds) {
  const totals = [0, 0];
  assert(receipts.length > 0);
  for (const counts of receipts) {
    assert(Array.isArray(counts) && counts.length === 2);
    counts.forEach((value, i) => {
      assert(Number.isSafeInteger(value) && value >= 0);
      totals[i] += value;
    });
  }
  assert.deepEqual(totals, [Math.floor((size + 1) / 3) * builds, Math.floor(size / 3) * builds]);
}
