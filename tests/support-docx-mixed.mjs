// Actual hosted witness: original fixture identities and independently frozen evidence.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { checkOriginal } from "./support/typed-original.mjs";
import { DOCX_PROFILE } from "../core/extraction-profile.mjs";
import { sourceDigest } from "../core/lexical.mjs";

const authority = readFileSync("tests/fixtures/p1b-docx/authority.json");
assert.equal(
  sourceDigest(authority),
  "c21bc69baa01f6f170aca28ee5999baaa6af8636248f4a8a02d43d8bd7f964c4",
);
const docs = JSON.parse(authority).documents;
let calls = 0;
export function docxExtractor(raw) {
  calls++;
  return JSON.parse(
    execFileSync("/usr/bin/python3", ["-B", "-s", "-E", "-m", "tests.docx_native_peer"], {
      input: raw,
      timeout: 5000,
      maxBuffer: 1024 * 1024,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    }),
  );
}
function noRead() {
  assert.fail("redundant or unauthorized DOCX read");
}
function add(view, id, name, raw) {
  const spec = docs[name];
  assert.equal(raw.length, spec.bytes);
  assert.equal(sourceDigest(raw), spec.sha256);
  const { generation } = view.stage(id, spec.sha256, DOCX_PROFILE);
  assert.equal(
    view.replace(id, generation, () => raw),
    true,
  );
  assert.equal(view.replace(id, generation, noRead), false);
  return generation;
}
export function checkDocxFixture(view, id, name) {
  const spec = docs[name];
  const desc = view.describe(id);
  assert.equal(desc.revision, spec.sha256);
  assert.equal(desc.profile, DOCX_PROFILE);
  assert.equal(desc.outcome, spec.outcome);
  const body = desc.units.filter((u) => u.locator.part === "word/document.xml");
  const furniture = desc.units.filter((u) => u.label === "furniture");
  assert.deepEqual(
    body.map((u) => [u.excerpt, u.label]),
    spec.body,
  );
  assert.deepEqual(
    furniture.map((u) => u.excerpt),
    spec.furniture,
  );
  assert.deepEqual(
    body
      .filter((u) => u.locator.cellRange !== null)
      .map((u) => [u.excerpt, ...u.locator.cellRange]),
    spec.cells,
  );
  if (spec.paths)
    assert.deepEqual(
      body.map((u) => u.locator.path),
      spec.paths,
    );
  for (const unit of desc.units) {
    const hit = view.search(unit.excerpt).find((h) => h.sourceId === id && h.id === unit.id);
    assert(hit, unit.id);
    assert.deepEqual(hit.locator, unit.locator);
    assert.equal(hit.label, unit.label);
  }
  return desc;
}
export function checkDocxMixed(view, restricted, cli, mdHit) {
  const policy = readFileSync("/input/policy.docx");
  const nested = execFileSync(
    "/usr/bin/python3",
    [
      "-B",
      "-c",
      "import sys; from tests.p1b_docx_fixtures import nested; sys.stdout.buffer.write(nested())",
    ],
    { timeout: 5000, maxBuffer: 65536 },
  );
  const a = add(view, "g09", "policy.docx", policy);
  const b = add(restricted, "g10", "policy.docx", policy);
  const c = add(view, "g11", "nested-v2.docx", nested);
  const desc = checkDocxFixture(view, "g09", "policy.docx");
  checkDocxFixture(view, "g11", "nested-v2.docx");
  assert.equal(view.describe("g10"), null);
  assert.equal(restricted.describe("g09"), null);
  const hits = view.search("REQ-EX-101");
  assert.deepEqual(hits.map((h) => h.sourceId).sort(), ["g01", "g02", "g09"]);
  assert.deepEqual(cli("search", { term: "REQ-EX-101" }), hits);
  assert.deepEqual(cli("show", { id: "g09" }), desc);
  assert.deepEqual(view.search("REQ-EX-101", { key: "kind", type: "string", value: "adr" }), [
    mdHit,
  ]);
  assert.deepEqual(view.search("REQ-EX-1010"), []);
  const nestedHits = view.search("REQ-DOC-43");
  assert.equal(nestedHits.length, 1);
  assert.equal(nestedHits[0].excerpt, "REQ-DOC-43: Exact evidence.");
  checkOriginal(view, cli, nestedHits[0], nested, ".docx");
  const merged = view.search("Merged unique value")[0];
  assert.deepEqual(merged.locator.cellRange, [1, 2, 0, 2]);
  checkOriginal(view, cli, merged, nested, ".docx");
  const moved = view.rename("g11", c, "g12", () => nested);
  assert.equal(moved.outcome, "complete");
  assert.deepEqual(
    view.search("REQ-DOC-43"),
    nestedHits.map((h) => ({ ...h, sourcePath: "g12" })),
  );
  checkOriginal(view, cli, view.search("REQ-DOC-43")[0], nested, ".docx");
  assert.equal(view.replace("g11", c, noRead), false);
  assert.equal(view.remove("g11", moved.generation), true);
  assert.equal(view.remove("g09", a), true);
  assert.equal(restricted.remove("g10", b), true);
  assert.deepEqual(view.search("REQ-DOC-43"), []);
  assert.equal(calls, 3);
  console.log(
    "Mixed MD/PDF/DOCX: 21/21 frozen DOCX units searchable; shared identifier/typed predicate, scope/reopen/rename/delete/stale PASS; 3 admitted DOCX conversions only",
  );
}
