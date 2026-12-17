import assert from "node:assert/strict";
import { renameSync, rmSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { persistentNamedMixedView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { DOCX_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { MIXED_COORDINATES } from "../core/source-coordinates.mjs";
import {
  bindMarkdownPilotAuthority,
  bindNamedMixedPilotAuthority,
  refreshChangedNamedMixed,
  resolveNamedMixedPilot,
} from "../tools/markdown-pilot.mjs";
import {
  executeMarkdownMaintenance,
  executeNamedMixedMaintenance,
} from "../tools/internal/markdown-maintenance-operation.mjs";
import { reconciliationRequired } from "../tools/internal/markdown-maintenance-protocol.mjs";
import { loadCatalog, saveCatalog } from "../tools/internal/markdown-catalog.mjs";
import {
  bindMarkdownMaintenance,
  bindNamedMixedMaintenance,
} from "../tools/internal/markdown-maintenance.mjs";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { startMixedMaintenancePeer } from "./support/markdown-maintenance.mjs";
import { initial, rowId } from "./support/markdown-pilot.mjs";
import {
  setup,
  identity,
  pdfPath,
  docxPath,
  pdf,
  docx,
  editedPdf,
  editedDocx,
  reference,
} from "./support/named-mixed-pilot.mjs";

function refresh(f, paths, adapters = f.adapters) {
  return refreshChangedNamedMixed(f.root, { paths }, adapters);
}

function indexed(f) {
  const view = persistentNamedMixedView(f.db, "public");
  try {
    assert(view.integrity());
    return view.indexedSources();
  } finally {
    view.close();
  }
}

test("mixed selected refresh processes only changed revisions and preserves unrelated evidence", (t) => {
  const f = setup(t);
  f.refresh();
  const ids = identity(f);
  const prior = f.search("REQ-17");
  const old = prior.hits;
  const catalogue = readFileSync(f.catalog);
  const before = indexed(f);
  const index = readFileSync(f.db);
  const all = [initial, pdfPath, docxPath];
  assert.deepEqual(refresh(f, all), {
    ...reconciliationRequired(),
    status: "updated",
    changes: { processed: 0, unchanged: 3 },
  });
  assert.deepEqual(readFileSync(f.db), index);
  writeFileSync(join(f.sources, initial), "EDIT-42\n");
  writeFileSync(join(f.sources, pdfPath), editedPdf);
  writeFileSync(join(f.sources, docxPath), editedDocx);
  writeFileSync(join(f.sources, "Unregistered.md"), "EDIT-42\n");
  assert.deepEqual(f.search("REQ-17").hits, []);
  assert.deepEqual(refresh(f, [initial, pdfPath]).changes, { processed: 2, unchanged: 0 });
  assert.deepEqual(f.calls(), [2, 1]);
  assert.deepEqual(
    indexed(f).find(({ profile }) => profile === DOCX_PROFILE),
    before.find(({ profile }) => profile === DOCX_PROFILE),
  );
  assert.equal(f.search("EDIT-42").hits.length, 2);
  assert.deepEqual(refresh(f, [pdfPath, docxPath]).changes, { processed: 1, unchanged: 1 });
  assert.deepEqual(f.calls(), [2, 2]);
  assert.deepEqual(readFileSync(f.catalog), catalogue);
  assert.deepEqual(identity(f), ids);
  const current = f.search("EDIT-42");
  assert.equal(current.hits.length, 3);
  assert.equal(current.summary.excluded, prior.summary.excluded + 1);
  for (const hit of current.hits)
    assert.deepEqual(resolveNamedMixedPilot(f.root, reference(hit)).hit, hit);
  for (const hit of old)
    assert.throws(() => resolveNamedMixedPilot(f.root, reference(hit)), /evidence-unavailable/u);
  assert.deepEqual(refresh(f, all).changes, { processed: 0, unchanged: 3 });
  assert.deepEqual(f.calls(), [2, 2]);
  assert.equal(f.refresh().changes.processed, 1);
  assert.equal(f.search("EDIT-42").hits.length, 4);
  assert.deepEqual(f.calls(), [2, 2]);
});

test("mixed selected refresh refuses structural uncertainty and unsafe coordinates before mutation", (t) => {
  const f = setup(t);
  f.refresh();
  const before = indexed(f);
  const catalogue = readFileSync(f.catalog);
  writeFileSync(join(f.sources, pdfPath), editedPdf);
  for (const bad of [[], [pdfPath, pdfPath], ["../bad.docx"], ["ignored.PDF"], Array(1)])
    assert.throws(() => refresh(f, bad), /invalid-refresh-hints/u);
  assert.deepEqual(refresh(f, [pdfPath, "New.docx"]), reconciliationRequired());
  rmSync(join(f.sources, docxPath));
  assert.deepEqual(refresh(f, [pdfPath, docxPath]), reconciliationRequired());
  symlinkSync(join(f.sources, pdfPath), join(f.sources, docxPath));
  assert.throws(() => refresh(f, [pdfPath, docxPath]), /invalid-markdown-entry/u);
  rmSync(join(f.sources, docxPath));
  writeFileSync(join(f.sources, docxPath), docx);
  assert.throws(() => refresh(f, [pdfPath], {}), /unavailable-extraction-profile/u);
  assert.deepEqual(indexed(f), before);
  assert.deepEqual(f.calls(), [1, 1]);
  assert.deepEqual(readFileSync(f.catalog), catalogue);
  const view = persistentNamedMixedView(f.db, "public", f.adapters);
  try {
    const id = identity(f).get(docxPath);
    writeFileSync(join(f.sources, docxPath), editedDocx);
    const claim = view.stage(id, sourceDigest(editedDocx), DOCX_PROFILE, docxPath);
    assert.deepEqual(refresh(f, [pdfPath]), reconciliationRequired());
    assert(
      view.replace(id, claim.generation, () => {
        assert.throws(() => refresh(f, [docxPath]), /refresh-not-ready/u);
        return editedDocx;
      }),
    );
    assert.deepEqual(refresh(f, [docxPath]).changes, { processed: 0, unchanged: 1 });
  } finally {
    view.close();
  }
  assert.deepEqual(f.calls(), [1, 2]);
});

test("mixed selected failure remains pending; retry reuses completed binary evidence", (t) => {
  const f = setup(t);
  f.refresh();
  const ids = identity(f);
  writeFileSync(join(f.sources, pdfPath), editedPdf);
  writeFileSync(join(f.sources, docxPath), editedDocx);
  f.fail(true);
  assert.throws(() => refresh(f, [docxPath, pdfPath]), /synthetic-extractor-interruption/u);
  const row = rowId(f, ids.get(docxPath));
  assert.equal(indexed(f).find(({ profile }) => profile === PDF_PROFILE).outcome, "pending");
  assert.equal(f.search("REQ-17").hits.length, 1);
  assert.equal(f.search("EDIT-42").hits.length, 1);
  f.fail(false);
  assert.deepEqual(refresh(f, [docxPath, pdfPath]).changes, { processed: 1, unchanged: 1 });
  assert.equal(rowId(f, ids.get(docxPath)), row);
  assert.deepEqual(f.calls(), [3, 2]);
  assert.equal(f.search("EDIT-42").hits.length, 2);
});

test("mixed maintenance operation binds mode and exact authority, then rebinds after structural changes", (t) => {
  const f = setup(t);
  f.refresh();
  const a = bindNamedMixedPilotAuthority(f.root),
    md = bindMarkdownPilotAuthority;
  t.after(a.close);
  const request = { op: "selected", token: a.token, paths: [pdfPath] };
  assert.throws(() => executeMarkdownMaintenance(f.root, request), /BAD_REQUEST/u);
  assert.throws(() => md(f.root), /invalid-markdown-catalog/u);
  assert.throws(
    () => executeNamedMixedMaintenance(f.root, { ...request, token: "0".repeat(64) }, f.adapters),
    /REVOKED/u,
  );
  writeFileSync(join(f.sources, pdfPath), editedPdf);
  assert.deepEqual(executeNamedMixedMaintenance(f.root, request, f.adapters), {
    token: a.token,
    result: {
      ...reconciliationRequired(),
      status: "updated",
      changes: { processed: 1, unchanged: 0 },
    },
  });
  a.verify();
  renameSync(join(f.sources, pdfPath), join(f.sources, "Moved.pdf"));
  writeFileSync(join(f.sources, "New.pdf"), pdf);
  rmSync(join(f.sources, docxPath));
  const result = executeNamedMixedMaintenance(
    f.root,
    { op: "reconcile", token: a.token },
    f.adapters,
  );
  assert.notEqual(result.token, a.token);
  assert.equal(result.result, null);
  assert.throws(a.verify, /REVOKED/u);
  const next = bindNamedMixedPilotAuthority(f.root, result.token);
  t.after(next.close);
  assert.equal(f.search("EDIT-42").hits[0].sourcePath, "Moved.pdf");
  assert.equal(f.search("REQ-17").hits.length, 2);
  saveCatalog(f.catalog, loadCatalog(f.catalog, MIXED_COORDINATES), MIXED_COORDINATES);
  const before = indexed(f);
  assert.throws(
    () =>
      executeNamedMixedMaintenance(
        f.root,
        { ...request, token: next.token, paths: ["Moved.pdf"] },
        f.adapters,
      ),
    /REVOKED/u,
  );
  assert.deepEqual(indexed(f), before);
});

test("mixed maintenance shares the fixed owner slot and offloads admitted synthetic work", async (t) => {
  const f = setup(t);
  f.refresh();
  const start = () => startMixedMaintenancePeer(f.root);
  if (!supportedRuntime()) {
    assert.throws(() => bindNamedMixedMaintenance(f.root, start), /INCOMPATIBLE/u);
    return;
  }
  assert.throws(() => bindNamedMixedMaintenance(f.root, null), /BAD_REQUEST/u);
  const ops = bindNamedMixedMaintenance(f.root, start);
  t.after(() => ops.close());
  assert(ops.mixed);
  assert.throws(() => bindMarkdownMaintenance(f.root), /BUSY/u);
  assert.throws(() => bindNamedMixedMaintenance(f.root, start), /BUSY/u);
  await assert.rejects(ops.selected(["../bad.pdf"]), /BAD_REQUEST/u);
  writeFileSync(join(f.sources, pdfPath), editedPdf);
  writeFileSync(join(f.sources, docxPath), editedDocx);
  let turn = false;
  setImmediate(() => {
    turn = true;
  });
  const writing = ops.selected([pdfPath, docxPath]);
  await assert.rejects(ops.reconcile(), /BUSY/u);
  assert.deepEqual((await writing).changes, { processed: 2, unchanged: 0 });
  assert(turn);
  assert.equal(f.search("EDIT-42").hits.length, 2);
  assert.deepEqual((await ops.selected([pdfPath, docxPath])).changes, {
    processed: 0,
    unchanged: 2,
  });
  const pending = ops.reconcile();
  const rejected = assert.rejects(pending, /MAINTENANCE_FAILED/u);
  const closing = ops.close();
  assert.throws(() => bindNamedMixedMaintenance(f.root, start), /BUSY/u);
  await closing;
  await rejected;
  const next = bindNamedMixedMaintenance(f.root, start);
  await next.close();
});

test("pending denied DOCX requires selection of both paths; PDF-first failure leaves both staged", (t) => {
  const f = setup(t);
  f.refresh();
  const ids = identity(f);
  const bad = Buffer.from("unadmitted DOCX");
  writeFileSync(join(f.sources, docxPath), bad);
  const denied = {
    ...f.adapters,
    docxExtractor(raw) {
      assert.deepEqual(raw, bad);
      throw Error("denied");
    },
  };
  assert.throws(() => refresh(f, [docxPath], denied), /denied/u);
  writeFileSync(join(f.sources, docxPath), docx);
  writeFileSync(join(f.sources, pdfPath), editedPdf);
  assert.deepEqual(refresh(f, [pdfPath]), reconciliationRequired());
  assert.deepEqual(f.calls(), [1, 1]);
  const attempts = [];
  const interrupted = {
    pdfExtractor(raw) {
      attempts.push("pdf");
      assert.deepEqual(raw, editedPdf);
      throw Error("interrupted");
    },
    docxExtractor() {
      assert.fail("DOCX dispatched before PDF");
    },
  };
  assert.throws(() => refresh(f, [pdfPath, docxPath], interrupted), /interrupted/u);
  assert.deepEqual(attempts, ["pdf"]);
  for (const [path, profile, raw] of [
    [pdfPath, PDF_PROFILE, editedPdf],
    [docxPath, DOCX_PROFILE, docx],
  ]) {
    const row = indexed(f).find(({ id }) => id === ids.get(path));
    assert.equal(row.outcome, "pending");
    assert.equal(row.revision, sourceDigest(raw));
    assert.equal(row.profile, profile);
  }
  assert.equal(f.search("REQ-17").hits.length, 1);
});
