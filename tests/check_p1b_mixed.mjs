// Actual public hosted witness, intentionally excluded from default unit test discovery.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { MD_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";

import { checkOriginal } from "./support/typed-original.mjs";
import { nativePdfExtractor, checkPdfAnchors } from "./support-pdf-mixed.mjs";
import { checkDocxMixed, docxExtractor } from "./support-docx-mixed.mjs";

assert(supportedRuntime());
assert.equal(process.cwd(), "/src");
assert.equal(process.getuid(), 65532);
const path = "/scratch/mixed.sqlite";
const authorityBytes = readFileSync("tests/fixtures/p1b-pdf/authority.json");
assert.equal(
  sourceDigest(authorityBytes),
  "d5a633858b5c03e4f607c165e36a43e53a36863a58d7af278e5ddce8bba41bb1",
);
const docs = JSON.parse(authorityBytes).documents;
const md = Buffer.from("---\nkind: adr\n---\nRetention\nREQ-EX-101\n");
const mdRevision = "a2e4947348f7cbaba7f813e0ac2c41f3f360d008475d5a81e823815e45159453";
assert.equal(sourceDigest(md), mdRevision);
const mdHit = {
  sourceId: "g01",
  revision: mdRevision,
  id: "h2",
  start: 28,
  end: 38,
  line: 5,
  excerpt: "REQ-EX-101",
};
const names = {
  g02: "policy.pdf",
  g03: "policy.pdf",
  g04: "columns-v2.pdf",
  g05: "scan.pdf",
  g06: "malformed.pdf",
  g07: "blank-v2.pdf",
};
const revisions = new Map([["g01", mdRevision]]);
for (const [id, name] of Object.entries(names)) revisions.set(id, docs[name].sha256);

const read = (id) => {
  if (id === "g01") return md;
  const raw = readFileSync("/scratch/fixtures/" + names[id]);
  assert.equal(raw.length, docs[names[id]].bytes);
  assert.equal(sourceDigest(raw), revisions.get(id));
  return raw;
};
function denied() {
  assert.fail("stale or unauthorized source must not be read");
}

let calls = 0;
const pdfExtractor = (raw) => {
  calls++;
  return nativePdfExtractor(raw);
};

function cli(action, args = {}) {
  const input = JSON.stringify({ action, scope: "public", ...args });
  return JSON.parse(
    execFileSync(process.execPath, ["tools/fixture-lifecycle.mjs", "--synthetic-db", path], {
      input,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 5000,
    }),
  );
}

function add(view, id, profile) {
  const { generation } = view.stage(id, revisions.get(id), profile);
  assert.equal(view.replace(id, generation, read), true);
  assert.equal(view.replace(id, generation, denied), false);
  return generation;
}

function checkQueries(view) {
  const hits = view.search("REQ-EX-101");
  assert.deepEqual(hits.map((hit) => hit.sourceId).sort(), ["g01", "g02"]);
  assert.deepEqual(
    hits.find((hit) => hit.sourceId === "g01"),
    mdHit,
  );
  assert.deepEqual(view.search("REQ-EX-101", { key: "kind", type: "string", value: "adr" }), [
    mdHit,
  ]);
  assert.deepEqual(view.search("REQ-EX-1010"), []);
  assert.deepEqual(cli("search", { term: "REQ-EX-101" }), hits);
  assert.deepEqual(cli("search", { term: "Synthetic header" }), view.search("Synthetic header"));
  assert.equal(view.search("Synthetic header").length, 2);
}

const view = persistentFixtureView(path, "public", { create: true, pdfExtractor, docxExtractor });
const restricted = persistentFixtureView(path, "restricted", { pdfExtractor, docxExtractor });
try {
  add(view, "g01", MD_PROFILE);
  const policy = add(view, "g02", PDF_PROFILE);
  const deniedGeneration = restricted.stage("g03", revisions.get("g03"), PDF_PROFILE).generation;
  assert.equal(view.replace("g03", deniedGeneration, denied), false);
  assert.equal(restricted.replace("g03", deniedGeneration, read), true);
  const columns = add(view, "g04", PDF_PROFILE);
  for (const id of ["g05", "g06", "g07"]) add(view, id, PDF_PROFILE);
  assert.equal(calls, 6);
  assert.equal(view.describe("g03"), null);
  assert.equal(restricted.describe("g02"), null);
  assert.equal(restricted.search("REQ-EX-101")[0].sourceId, "g03");
  checkPdfAnchors(view, "g02", docs["policy.pdf"], "g03");
  checkPdfAnchors(view, "g04", docs["columns-v2.pdf"], "g03");
  for (const [id, outcome, reason] of [
    ["g05", "partial", "image-without-native-text"],
    ["g06", "failed", "native-extraction-failed"],
    ["g07", "partial", "no-native-text-unverified"],
  ]) {
    assert.deepEqual(view.describe(id), {
      revision: revisions.get(id),
      outcome,
      profile: PDF_PROFILE,
      reason,
      properties: [],
      units: [],
    });
  }
  checkQueries(view);
  const pdfHit = view.search("PAGE-TWO-42")[0];
  assert.equal(pdfHit.locator.page, 2);
  checkOriginal(view, cli, pdfHit, read("g04"), ".pdf");
  checkDocxMixed(view, restricted, cli, mdHit);
  const columnsHits = view.search("COLUMN-LEFT-1");
  const renamed = view.rename("g04", columns, "g08", () => read("g04"));
  assert.equal(renamed.outcome, "partial");
  assert.equal(calls, 6);
  assert.deepEqual(
    view.search("COLUMN-LEFT-1"),
    columnsHits.map((hit) => ({ ...hit, sourcePath: "g08" })),
  );
  checkOriginal(view, cli, view.search("COLUMN-LEFT-1")[0], read("g04"), ".pdf");
  assert.equal(view.replace("g04", columns, denied), false);
  assert.equal(view.remove("g04", renamed.generation), true);
  assert.deepEqual(view.search("COLUMN-LEFT-1"), []);
  const fresh = view.stage("g02", revisions.get("g06"), PDF_PROFILE);
  assert.equal(view.replace("g02", policy, denied), false);
  assert.deepEqual(view.search("REQ-EX-101"), [mdHit]);
  assert.equal(
    view.replace("g02", fresh.generation, () => read("g06")),
    true,
  );
  assert.equal(view.describe("g02").outcome, "failed");
  assert.equal(calls, 7);
  assert.equal(view.integrity(), true);
  const sql = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(sql.prepare("SELECT count(*) AS n FROM evidence").get().n, 15);
    assert.equal(
      sql
        .prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='lexical' AND type='table'")
        .get().n,
      1,
    );
  } finally {
    sql.close();
  }
  console.log(
    "Actual mixed persistent admission: 18/18 PDF anchors, shared identifier/typed predicate, scope/reopen/rename/delete/stale/integrity PASS; 7 admitted conversions only",
  );
} finally {
  restricted.close();
  view.close();
}
