import assert from "node:assert/strict";
import { test } from "node:test";
import { strictAttribution } from "./support/native-load-attribution.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { pdfResource, docxResource, resourceInput } from "./support/named-mixed-resource.mjs";
import {
  binaryAuthority,
  checkNamedBinaryLoad,
  scaledBinarySample,
} from "./support/named-binary-load.mjs";

// Explicit marker-only doubles; no native conversion or full structure claim.
function markerDouble(raw, kind, byDigest) {
  const revision = sourceDigest(raw);
  const name = byDigest.get(revision);
  assert(name?.endsWith("." + kind));
  const index = Number(name.split("-").at(-1).split(".")[0]);
  const excerpt = name.slice(0, name.lastIndexOf(".")).toUpperCase();
  if (kind === "pdf") {
    const value = pdfResource(resourceInput(1));
    const page = 1 + (index % 2);
    value.units[0].id = `p${page}l1`;
    value.units[0].locator.page = page;
    value.units[0].excerpt = excerpt;
    return { ...value, revision };
  }
  const value = docxResource(resourceInput(2));
  const path = [0, 3 + 3 * (index % 4), 1, 0, 1];
  value.units[0] = {
    id: "word/document.xml:" + path.join("."),
    label: "text",
    excerpt,
    locator: {
      kind: "docx-structure",
      part: "word/document.xml",
      path,
      startChar: 0,
      endChar: excerpt.length,
      cellRange: [0, 1, 0, 2],
    },
  };
  return { ...value, revision };
}
function markerAdapters(size = 100) {
  const byDigest = new Map(
    Object.entries(binaryAuthority(size)).map(([name, spec]) => [spec.sha256, name]),
  );
  return {
    pdfExtractor: (raw) => markerDouble(raw, "pdf", byDigest),
    docxExtractor: (raw) => markerDouble(raw, "docx", byDigest),
  };
}

test("binary load witness uses one named index and exact predeclared markers with synthetic doubles", () => {
  const result = checkNamedBinaryLoad(markerAdapters());
  assert.equal(result.sources, 100);
  assert.equal(result.binaryMarkers, 10);
  assert.equal(result.queries, 63);
  assert.equal(result.cli, false);
  assert.deepEqual(result.calls, { pdf: 5, docx: 5 });
});

test("scaled named binary witness covers edit, rename, delete and restored exact inputs", () => {
  const result = checkNamedBinaryLoad(markerAdapters(1000), undefined, { size: 1000 });
  assert.equal(result.sources, 1000);
  assert.equal(result.binaryMarkers, 100);
  assert.equal(result.negativeBinaryQueries, 200);
  assert.equal(result.queries, 63);
  assert.equal(result.search.rawMs.length, 100);
  assert.deepEqual(result.calls, { pdf: 50, docx: 51 });
});

test("10k predeclared strict sample covers both boundaries and all structure variants", () => {
  const { positive, controls } = scaledBinarySample();
  assert.equal(new Set(positive).size, 50);
  assert.equal(new Set(controls).size, 10);
  assert.deepEqual([positive[0], positive.at(-1), controls[0], controls.at(-1)], [0, 499, 0, 499]);
  assert(controls.every((i) => positive.includes(i)));
  assert.deepEqual([...new Set(positive.map((i) => i % 4))].sort(), [0, 1, 2, 3]);
  assert.deepEqual([...new Set(controls.map((i) => i % 4))].sort(), [0, 1, 2, 3]);
});

test("10k named mixed marker doubles verify every binary anchor and bounded strict sample", () => {
  const events = [];
  const result = checkNamedBinaryLoad(markerAdapters(10000), undefined, {
    size: 10000,
    attributeStrict: strictAttribution,
    checkpoint: (event) => events.push(event),
  });
  assert.equal(result.sources, 10000);
  const expectedPhases = [
    "prepare",
    "build",
    "unchanged",
    "editAndRestore",
    "renameAndRestore",
    "deleteAndRestore",
    "strictAttribution",
    "markdownGold",
    "binaryGoldAndCli",
    "cleanup",
  ];
  assert.deepEqual(
    events,
    expectedPhases.flatMap((phase) => [
      { event: "phaseStart", phase },
      { event: "phaseComplete", phase },
    ]),
  );
  assert.equal(result.queries, 63);
  assert.equal(result.binaryMarkers, 1000);
  assert.equal(result.negativeBinaryQueries, 2000);
  assert.deepEqual(result.calls, { pdf: 500, docx: 501 });
  const { search } = result;
  assert.equal(search.coreBinaryMarkers, 1000);
  assert.equal(search.coreBinaryOriginals, 1000);
  assert.equal(search.coreNegativeBinaryQueries, 2000);
  assert.equal(search.strictBinaryMarkers, 100);
  assert.equal(search.strictBinaryOriginals, 20);
  assert.equal(search.strictNegativeBinaryQueries, 40);
  assert.equal(search.rawMs.length, 100);
  assert.deepEqual(
    result.strictCost.map(({ hits }) => hits),
    [1, 1, 1, 0],
  );
  for (const { phases } of result.strictCost) {
    assert.equal(Object.keys(phases).length, 9);
    assert(
      Object.values(phases).every(({ wallUs, parentCpuUs }) => wallUs >= 0 && parentCpuUs >= 0),
    );
  }
});
