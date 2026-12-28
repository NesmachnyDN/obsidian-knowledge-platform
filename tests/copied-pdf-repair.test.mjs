import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { bindStaging } from "../core/fixture-staging.mjs";
import { bindStorage, transaction } from "../core/storage/lexical-storage.mjs";
import {
  bindRestrictedOwner,
  checkedRestrictedOwner,
  COPIED_CORPUS_PROFILE,
  PRACTICAL_COORDINATES,
} from "../core/source-coordinates.mjs";
import { bindRestrictedAuthority } from "../tools/internal/named-pilot-authority.mjs";
import { openRestrictedLease } from "../tools/internal/restricted-lease.mjs";
import { writeFileSync } from "node:fs";
import { writeCopiedCorpus } from "../tools/internal/candidate-named-mixed.mjs";
import { discoverCopied } from "../tools/internal/copied-discovery.mjs";
import { restrictedWorkBudget } from "../tools/internal/markdown-maintenance-protocol.mjs";
import { openCopiedCorpusReader } from "../tools/internal/copied-corpus.mjs";
import { corpus, withDatabase } from "./support/copied-corpus.mjs";
import { pdfUnits, publishWire } from "./support/practical-pdf.mjs";
import { q } from "./support/markdown-pilot.mjs";

test("explicit copied repair retries only a failed same-revision PDF", async (t) => {
  const { root, run, adapters } = await corpus(t);
  const original = adapters.batchedPdfExtractor;
  let attempts = 0;
  adapters.batchedPdfExtractor = (_path, revision, sink) => {
    attempts++;
    return publishWire(revision, sink, pdfUnits, "native-failed");
  };
  const initial = await run();
  assert.equal(initial.summary.outcomes.failed, 1);
  function pdfRow() {
    return withDatabase(root, "index.sqlite", true, (db) =>
      db.prepare("SELECT id,rev,generation,outcome FROM source WHERE path_key='columns.pdf'").get(),
    );
  }
  const failed = pdfRow();
  assert.equal(failed.outcome, "failed");
  assert.equal((await run(initial.token)).changes.unchanged, 2);
  assert.equal(attempts, 1);
  // Real restricted staging on the disposable index: a stale generation
  // cannot open a new pending repair even inside an owned transaction.
  const authority = bindRestrictedAuthority(root, initial.token, undefined, COPIED_CORPUS_PROFILE);
  const lease = openRestrictedLease(root, COPIED_CORPUS_PROFILE);
  try {
    withDatabase(root, "index.sqlite", false, (db) => {
      const path = join(root, "index.sqlite");
      const grant = bindRestrictedOwner(path, authority, () => {}, lease);
      const owner = checkedRestrictedOwner(path, "restricted", PRACTICAL_COORDINATES, grant);
      owner.attach(db);
      const stage = bindStaging(db, bindStorage(db), () => lease.verify(), {
        scope: "restricted",
        coordinates: PRACTICAL_COORDINATES,
        pdfExtractor: adapters.batchedPdfExtractor,
        docxExtractor: adapters.docxExtractor,
        owner,
        verifyWrite: () => authority.verify(),
        guardClaims: true,
      }).stageFailedPdfRepair;
      assert.throws(
        () => transaction(db, () => stage(failed.id, failed.rev, "columns.pdf", randomUUID())),
        /refresh-not-ready/u,
      );
      assert.throws(
        () => stage(failed.id, failed.rev, "columns.pdf", failed.generation),
        /refresh-not-ready/u,
      );
    });
  } finally {
    lease.close();
    authority.close();
  }
  assert.deepEqual(pdfRow(), failed);
  adapters.batchedPdfExtractor = original;
  const repair = () =>
    writeCopiedCorpus(
      root,
      initial.token,
      ["columns.pdf"],
      restrictedWorkBudget(),
      adapters,
      discoverCopied,
      true,
    );
  const recovered = await repair();
  assert.equal(recovered.status, "updated");
  assert.equal(recovered.changes.processed, 1);
  const partial = pdfRow();
  assert.equal(partial.id, failed.id);
  assert.equal(partial.rev, failed.rev);
  assert.notEqual(partial.generation, failed.generation);
  assert.equal(partial.outcome, "partial");
  assert.equal((await repair()).changes.unchanged, 1);
  assert.deepEqual(pdfRow(), partial);
  const reader = openCopiedCorpusReader(root, initial.token);
  t.after(reader.close);
  assert.ok(reader.search(q(pdfUnits[0].excerpt)).hits.length);
});

test("copied repair refuses changed revisions and does not retry other failure reasons", async (t) => {
  const { root, run, pdf, adapters } = await corpus(t);
  let attempts = 0;
  adapters.batchedPdfExtractor = (_path, revision, sink) => {
    attempts++;
    return publishWire(revision, sink, pdfUnits, "failed");
  };
  const initial = await run();
  const repair = (paths) =>
    writeCopiedCorpus(
      root,
      initial.token,
      paths,
      restrictedWorkBudget(),
      adapters,
      discoverCopied,
      true,
    );
  assert.equal((await repair(["columns.pdf"])).status, "failed");
  assert.equal(attempts, 1);
  await assert.rejects(repair(["small.docx"]), /refresh-not-ready/u);
  writeFileSync(pdf, "changed");
  await assert.rejects(repair(["columns.pdf"]), /refresh-not-ready/u);
  assert.equal(attempts, 1);
});
