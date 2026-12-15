import assert from "node:assert/strict";
import { linkSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { DOCX_PROFILE, MD_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { persistentNamedMixedView, readNamedMixedView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { MIXED_COORDINATES } from "../core/source-coordinates.mjs";
import { loadCatalog } from "../tools/internal/markdown-catalog.mjs";
import { observeNamedMixed } from "../tools/markdown-inventory.mjs";
import {
  refreshNamedMixedPilot,
  resolveNamedMixedPilot,
  searchNamedMixedPilot,
  searchMarkdownPilot,
} from "../tools/markdown-pilot.mjs";
import { discardDerived, fixture, initial, q, rowId } from "./support/markdown-pilot.mjs";

// Opaque synthetic byte identities and predeclared canonical evidence. These
// are deliberately not PDF/DOCX files or qualification of a native parser.
const pdfPath = "Архитектура/План проекта.pdf";
const docxPath = "Требования к системе.docx";
const pdf = Buffer.from("named PDF revision A");
const editedPdf = Buffer.from("named PDF revision B");
const docx = Buffer.from("named DOCX revision A");
const pdfLocator = {
  kind: "pdf-page",
  page: 1,
  line: 3,
  startWord: 0,
  endWord: 2,
  box: [12, 24, 90, 36],
};
const docxLocator = {
  kind: "docx-structure",
  part: "word/document.xml",
  path: [0, 3],
  startChar: 0,
  endChar: 14,
  cellRange: null,
};
const identity = (f) =>
  new Map(loadCatalog(f.catalog, MIXED_COORDINATES).map(({ id, pathKey }) => [pathKey, id]));

function setup(t) {
  const f = fixture(t);
  const oldId = identity(f).get(initial);
  writeFileSync(join(f.sources, pdfPath), pdf);
  writeFileSync(join(f.sources, docxPath), docx);
  writeFileSync(join(f.sources, ".obsidian", "excluded.pdf"), pdf);
  writeFileSync(join(f.sources, "ignored.PDF"), pdf);
  let pdfCalls = 0,
    docxCalls = 0,
    failing = false;
  const adapters = {
    pdfExtractor(raw) {
      pdfCalls++;
      assert(raw.equals(pdf) || raw.equals(editedPdf));
      if (failing) throw Error("synthetic-extractor-interruption");
      return {
        revision: sourceDigest(raw),
        profile: PDF_PROFILE,
        outcome: "partial",
        reason: "native-text-only",
        properties: [],
        units: [
          {
            id: "p1l3",
            locator: pdfLocator,
            excerpt: raw.equals(pdf) ? "REQ-17 План" : "EDIT-42 План",
          },
        ],
      };
    },
    docxExtractor(raw) {
      docxCalls++;
      assert.deepEqual(raw, docx);
      return {
        revision: sourceDigest(raw),
        profile: DOCX_PROFILE,
        outcome: "complete",
        reasons: [],
        properties: [],
        units: [
          {
            id: "word/document.xml:0.3",
            locator: docxLocator,
            label: "heading",
            excerpt: "REQ-17 Договор",
          },
        ],
      };
    },
  };
  return {
    ...f,
    oldId,
    adapters,
    refresh: (move) => refreshNamedMixedPilot(f.root, adapters, move),
    search: (term, predicate = null) => searchNamedMixedPilot(f.root, q(term, predicate)),
    calls: () => [pdfCalls, docxCalls],
    fail: (value) => {
      failing = value;
    },
  };
}

function reference(hit) {
  const { sourceId, revision, id, profile, locator, start, end } = hit;
  return profile
    ? { sourceId, revision, id, profile, locator }
    : { sourceId, revision, id, start, end };
}

test("named mixed discovery reuses the Markdown UUID catalogue and one typed canonical index", (t) => {
  const f = setup(t);
  const originalCatalog = readFileSync(f.catalog);
  assert.throws(() => refreshNamedMixedPilot(f.root, {}), /unavailable-extraction-profile/u);
  assert.deepEqual(readFileSync(f.catalog), originalCatalog);
  assert.equal(searchMarkdownPilot(f.root, q("REQ-17")).hits.length, 1);
  const observed = observeNamedMixed(f.sources);
  assert.equal(observed.files.size, 3);
  assert.equal(observed.files.get(pdfPath).revision, sourceDigest(pdf));
  assert.deepEqual(observed.read(docxPath, docx.length), docx);
  assert.equal(f.refresh().changes.processed, 2);
  assert.deepEqual(f.calls(), [1, 1]);
  const ids = identity(f);
  assert.equal(ids.get(initial), f.oldId);
  assert.equal(new Set(ids.values()).size, 3);
  const result = f.search("REQ-17");
  assert.equal(result.summary.basis, "trusted-named-mixed-plan");
  assert.equal(result.summary.outcomes.partial, 1);
  assert.equal(result.summary.completeWithinPlan, false);
  assert.equal(result.summary.excluded, 2);
  assert.deepEqual(new Set(result.hits.map((hit) => hit.sourcePath)), new Set(ids.keys()));
  const p = result.hits.find((hit) => hit.profile === PDF_PROFILE);
  const d = result.hits.find((hit) => hit.profile === DOCX_PROFILE);
  assert.equal(p.sourceId, ids.get(pdfPath));
  assert.equal(d.sourceId, ids.get(docxPath));
  assert.deepEqual(p.locator, pdfLocator);
  assert.deepEqual(d.locator, docxLocator);
  assert.equal(d.label, "heading");
  assert.equal(
    f.search("REQ-17", { key: "kind", type: "string", value: "adr" }).hits[0].sourceId,
    f.oldId,
  );
  for (const hit of result.hits) {
    const resolved = resolveNamedMixedPilot(f.root, reference(hit));
    assert.deepEqual(resolved.hit, hit);
    if (hit.profile)
      assert.deepEqual(resolved.original, {
        path: hit.sourcePath,
        profile: hit.profile,
        locator: hit.locator,
      });
    else assert.equal(resolved.original.path, initial);
  }
  assert.throws(
    () =>
      resolveNamedMixedPilot(f.root, {
        ...reference(p),
        locator: { ...pdfLocator, box: [13, 24, 90, 36] },
      }),
    /evidence-unavailable/u,
  );
  assert.throws(() => searchMarkdownPilot(f.root, q("REQ-17")), /invalid-markdown-catalog/u);
  assert.equal(f.refresh().changes.unchanged, 3);
  assert.deepEqual(f.calls(), [1, 1]);
});

test("named binary edit, interruption, explicit move, delete and derived rebuild preserve admitted identity", (t) => {
  const f = setup(t);
  f.refresh();
  const ids = identity(f);
  const id = ids.get(pdfPath);
  const old = f.search("REQ-17").hits.find((hit) => hit.sourceId === id);
  const row = rowId(f, id);
  const moved = "Перемещённый план.pdf";
  renameSync(join(f.sources, pdfPath), join(f.sources, moved));
  assert.equal(f.search("REQ-17").hits.length, 2);
  assert.equal(f.refresh({ from: pdfPath, to: moved }).changes.moved, 1);
  assert.equal(identity(f).get(moved), id);
  assert.equal(rowId(f, id), row);
  assert.deepEqual(f.calls(), [1, 1]);
  const renamed = f.search("REQ-17").hits.find((hit) => hit.sourceId === id);
  assert.equal(renamed.sourcePath, moved);
  writeFileSync(join(f.sources, moved), editedPdf);
  assert.throws(() => resolveNamedMixedPilot(f.root, reference(old)), /evidence-unavailable/u);
  assert.equal(f.search("REQ-17").hits.length, 2);
  f.fail(true);
  assert.throws(() => f.refresh(), /synthetic-extractor-interruption/u);
  assert.equal(f.search("EDIT-42").hits.length, 0);
  assert.equal(identity(f).get(moved), id);
  f.fail(false);
  assert.equal(f.refresh().changes.processed, 1);
  assert.equal(f.search("EDIT-42").hits[0].sourceId, id);
  assert.deepEqual(f.calls(), [3, 1]);
  rmSync(join(f.sources, docxPath));
  assert.equal(f.refresh().changes.removed, 1);
  assert(!identity(f).has(docxPath));
  assert.equal(f.search("REQ-17").hits.length, 1);
  const retained = readFileSync(f.catalog);
  discardDerived(f);
  assert.equal(f.refresh().changes.processed, 2);
  assert.deepEqual(readFileSync(f.catalog), retained);
  assert.equal(f.search("EDIT-42").hits[0].sourceId, id);
  assert.deepEqual(f.calls(), [4, 1]);
});

test("mixed named path/profile, scope and filesystem admission refuse mismatches without publication", (t) => {
  const f = setup(t);
  f.refresh();
  const ids = identity(f);
  const retained = readFileSync(f.catalog);
  const invalidPath = join(f.sources, "unsafe.pdf");
  for (const create of [
    () => symlinkSync(join(f.sources, pdfPath), invalidPath),
    () => linkSync(join(f.sources, pdfPath), invalidPath),
    () => writeFileSync(invalidPath, Buffer.alloc(65537)),
  ]) {
    create();
    assert.throws(() => f.refresh());
    assert.deepEqual(readFileSync(f.catalog), retained);
    rmSync(invalidPath);
  }
  const invalidMove = "Renamed.docx";
  renameSync(join(f.sources, pdfPath), join(f.sources, invalidMove));
  assert.throws(() => f.refresh({ from: pdfPath, to: invalidMove }), /invalid-markdown-move/u);
  assert.deepEqual(readFileSync(f.catalog), retained);
  renameSync(join(f.sources, invalidMove), join(f.sources, pdfPath));
  const view = persistentNamedMixedView(f.db, "public", f.adapters);
  try {
    const pdfRow = view.indexedSources().find((row) => row.id === ids.get(pdfPath));
    assert.throws(
      () => view.stage(ids.get(pdfPath), sourceDigest(pdf), DOCX_PROFILE, pdfPath),
      /fixture-profile-mismatch/u,
    );
    assert.throws(
      () =>
        view.rename(pdfRow.id, pdfRow.generation, "Wrong.docx", () =>
          assert.fail("wrong-format original read"),
        ),
      /fixture-profile-mismatch/u,
    );
    assert.throws(
      () =>
        view.current({
          excluded: 0,
          sources: [
            { id: pdfRow.id, pathKey: pdfPath, profile: MD_PROFILE, revision: pdfRow.revision },
          ],
        }),
      /invalid-current-source/u,
    );
    assert.throws(
      () => persistentNamedMixedView(f.db, "restricted", f.adapters),
      /invalid-markdown-index/u,
    );
    const denied = readNamedMixedView(f.db, "restricted");
    try {
      assert.throws(
        () => denied.current({ excluded: 0, sources: [] }, q("REQ-17")),
        /invalid-markdown-index/u,
      );
    } finally {
      denied.close();
    }
    assert.equal(view.indexedSources().length, 3);
  } finally {
    view.close();
  }
  assert.deepEqual(f.calls(), [1, 1]);
});
