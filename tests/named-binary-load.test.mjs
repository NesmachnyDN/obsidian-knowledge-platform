import assert from "node:assert/strict";
import { test } from "node:test";
import { sourceDigest } from "../core/lexical.mjs";
import { pdfResource, docxResource, resourceInput } from "./support/named-mixed-resource.mjs";
import { binaryAuthority, checkNamedBinaryLoad } from "./support/named-binary-load.mjs";

// Explicit marker-only doubles; no native conversion or full structure claim.
function markerDouble(raw, kind, size = 100) {
  const revision = sourceDigest(raw);
  const entry = Object.entries(binaryAuthority(size)).find(
    ([name, spec]) => name.endsWith("." + kind) && spec.sha256 === revision,
  );
  assert(entry);
  const name = entry[0],
    index = Number(name.split("-").at(-1).split(".")[0]);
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
test("binary load witness uses one named index and exact predeclared markers with synthetic doubles", () => {
  const result = checkNamedBinaryLoad({
    pdfExtractor: (raw) => markerDouble(raw, "pdf"),
    docxExtractor: (raw) => markerDouble(raw, "docx"),
  });
  assert.equal(result.sources, 100);
  assert.equal(result.binaryMarkers, 10);
  assert.equal(result.queries, 63);
  assert.equal(result.cli, false);
  assert.deepEqual(result.calls, { pdf: 5, docx: 5 });
});

test("scaled named binary witness covers edit, rename, delete and restored exact inputs", () => {
  const result = checkNamedBinaryLoad(
    {
      pdfExtractor: (raw) => markerDouble(raw, "pdf", 1000),
      docxExtractor: (raw) => markerDouble(raw, "docx", 1000),
    },
    undefined,
    { size: 1000 },
  );
  assert.equal(result.sources, 1000);
  assert.equal(result.binaryMarkers, 100);
  assert.equal(result.negativeBinaryQueries, 200);
  assert.equal(result.queries, 63);
  assert.equal(result.search.rawMs.length, 100);
  assert.deepEqual(result.calls, { pdf: 50, docx: 51 });
});
