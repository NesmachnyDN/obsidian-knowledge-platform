import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { bindStaging, repairableDocxFailure } from "../core/fixture-staging.mjs";
import { DOCX_SCALE_PROFILE } from "../core/docx-scale-evidence.mjs";
import { bindStorage, transaction } from "../core/storage/lexical-storage.mjs";
import {
  bindRestrictedOwner,
  checkedRestrictedOwner,
  COPIED_CORPUS_PROFILE,
  PRACTICAL_COORDINATES,
} from "../core/source-coordinates.mjs";
import { bindRestrictedAuthority } from "../tools/internal/named-pilot-authority.mjs";
import { openRestrictedLease } from "../tools/internal/restricted-lease.mjs";
import { writeCopiedCorpus } from "../tools/internal/candidate-named-mixed.mjs";
import { discoverCopied } from "../tools/internal/copied-discovery.mjs";
import { restrictedWorkBudget } from "../tools/internal/markdown-maintenance-protocol.mjs";
import { openCopiedCorpusReader } from "../tools/internal/copied-corpus.mjs";
import { corpus, withDatabase } from "./support/copied-corpus.mjs";
import { q } from "./support/markdown-pilot.mjs";

const certifiedFailure = (revision, reason = "part-content-type-mismatch") => ({
  revision,
  profile: DOCX_SCALE_PROFILE,
  outcome: "failed",
  reasons: [reason],
  units: [],
  properties: [],
});

async function failedCorpus(t, reason) {
  const copy = await corpus(t);
  const { root, adapters, run } = copy;
  const extract = adapters.docxExtractor;
  let attempts = 0;
  adapters.docxExtractor = (_path, revision) => {
    attempts++;
    return certifiedFailure(revision, reason);
  };
  const initial = await run();
  assert.equal(initial.summary.outcomes.failed, 1);
  const row = () =>
    withDatabase(root, "index.sqlite", true, (db) =>
      db.prepare("SELECT * FROM source WHERE path_key = 'small.docx'").get(),
    );
  const repair = (paths = ["small.docx"], signal) =>
    writeCopiedCorpus(
      root,
      initial.token,
      paths,
      restrictedWorkBudget(signal),
      adapters,
      discoverCopied,
      DOCX_SCALE_PROFILE,
    );
  return { ...copy, initial, row, repair, extract, attempts: () => attempts };
}

test("DOCX singleton type failure keeps its generation on refusal and publishes only partial text", async (t) => {
  const { root, adapters, run, initial, row, repair, extract, attempts } = await failedCorpus(t);
  const before = row();
  assert.equal(repairableDocxFailure(before), true);
  assert.equal((await run(initial.token)).changes.unchanged, 2);
  assert.equal(attempts(), 1);
  assert.equal((await repair()).status, "failed");
  assert.deepEqual(row(), before);
  adapters.docxExtractor = (_path, revision) => ({
    ...certifiedFailure(revision),
    outcome: "partial",
    reasons: ["empty-content-unverified"],
  });
  assert.equal((await repair()).status, "failed");
  assert.deepEqual(row(), before);
  adapters.docxExtractor = async (...args) => {
    const frame = await extract(...args);
    const units = frame.units.filter(({ locator }) => locator.part === "word/document.xml");
    return { ...frame, outcome: "complete", reasons: [], units, properties: [] };
  };
  await assert.rejects(repair(), /refresh-not-ready/u);
  assert.deepEqual(row(), before);
  const controller = new AbortController();
  adapters.docxExtractor = async (...args) => {
    const result = await extract(...args);
    controller.abort();
    return result;
  };
  await assert.rejects(repair(undefined, controller.signal));
  assert.deepEqual(row(), before);
  adapters.docxExtractor = extract;
  const recovered = await repair();
  assert.equal(recovered.status, "updated");
  assert.deepEqual(recovered.changes, { processed: 1, unchanged: 0 });
  const after = row();
  assert.equal(after.id, before.id);
  assert.equal(after.rev, before.rev);
  assert.notEqual(after.generation, before.generation);
  assert.equal(after.outcome, "partial");
  assert.deepEqual((await repair()).changes, { processed: 0, unchanged: 1 });
  assert.deepEqual(row(), after);
  const reader = openCopiedCorpusReader(root, initial.token);
  t.after(reader.close);
  assert.ok(reader.search(q("REPEAT-DOCX-142")).hits.length);
});

test("selected DOCX repair refuses stale coordinate/generation and other certified failures", async (t) => {
  const { doc, repair, row, attempts } = await failedCorpus(t, "active-content-type");
  const previous = row();
  assert.equal(repairableDocxFailure(previous), false);
  assert.equal((await repair()).status, "failed");
  await assert.rejects(repair(["columns.pdf"]), /refresh-not-ready/u);
  writeFileSync(doc, "changed");
  await assert.rejects(repair(), /refresh-not-ready/u);
  assert.equal(attempts(), 1);
  assert.deepEqual(row(), previous);
  assert.equal(repairableDocxFailure({ ...previous, profile: "other" }), false);
});

test("direct DOCX staging is transaction-only and checks the exact failed generation", async (t) => {
  const { root, initial, row, adapters } = await failedCorpus(t);
  const failed = row();
  const authority = bindRestrictedAuthority(root, initial.token, undefined, COPIED_CORPUS_PROFILE);
  const lease = openRestrictedLease(root, COPIED_CORPUS_PROFILE);
  try {
    withDatabase(root, "index.sqlite", false, (db) => {
      const file = join(root, "index.sqlite");
      const grant = bindRestrictedOwner(file, authority, () => {}, lease);
      const owner = checkedRestrictedOwner(file, "restricted", PRACTICAL_COORDINATES, grant);
      owner.attach(db);
      const options = {
        scope: "restricted",
        coordinates: PRACTICAL_COORDINATES,
        ...adapters,
        pdfExtractor: adapters.batchedPdfExtractor,
        owner,
        verifyWrite: () => authority.verify(),
        guardClaims: true,
      };
      const stage = bindStaging(
        db,
        bindStorage(db),
        () => lease.verify(),
        options,
      ).stageFailedDocxRepair;
      for (const generation of [randomUUID(), failed.generation]) {
        const invoke = () => stage(failed.id, failed.rev, "small.docx", generation);
        if (generation === failed.generation) assert.throws(invoke, /refresh-not-ready/u);
        else assert.throws(() => transaction(db, invoke), /refresh-not-ready/u);
      }
    });
  } finally {
    lease.close();
    authority.close();
  }
  assert.deepEqual(row(), failed);
});
