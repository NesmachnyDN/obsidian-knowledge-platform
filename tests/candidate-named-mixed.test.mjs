import assert from "node:assert/strict";
import { readFileSync, writeFileSync, renameSync, truncateSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { BATCHED_PDF_PROFILE, DOCX_PROFILE } from "../core/extraction-profile.mjs";
import { persistentCandidateMixedView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/source-primitives.mjs";
import { evidenceReference } from "../core/original-reference.mjs";
import {
  refreshCandidateNamedMixed,
  searchCandidateNamedMixed,
  resolveCandidatePdf,
} from "../tools/internal/candidate-named-mixed.mjs";
import { pdfBatchedWire } from "../tools/internal/pdf-batched-wire.mjs";
import { encodeFrame } from "../tools/internal/fixture-stdio-frames.mjs";
import { discardDerived, fixture, q } from "./support/markdown-pilot.mjs";
import { docx, docxPath, docxResult, pdfPath, identity } from "./support/named-mixed-pilot.mjs";

import { markdownFramedPeer } from "./support/markdown-framed-peer.mjs";
import { executeCandidateMixedMaintenance } from "../tools/internal/markdown-maintenance-operation.mjs";
import { bindNamedPilotAuthority } from "../tools/internal/named-pilot-authority.mjs";
import { CANDIDATE_MIXED_COORDINATES } from "../core/source-coordinates.mjs";

const query = q("REQ-17");
const raw = Buffer.alloc(128 * 1024, 65);
function certified(revision, sink, term = "REQ-17") {
  const identity = { revision, profile: BATCHED_PDF_PROFILE };
  const wire = pdfBatchedWire(revision, sink);
  const excerpt = term + " PDF";
  for (const event of [
    {
      kind: "batch",
      ...identity,
      first_page: 1,
      last_page: 8,
      units: [
        {
          id: "p7l1",
          locator: {
            kind: "pdf-page",
            page: 7,
            line: 1,
            startWord: 0,
            endWord: 2,
            box: [1, 2, 3, 4],
          },
          excerpt,
        },
      ],
    },
    {
      kind: "terminal",
      ...identity,
      outcome: "partial",
      reason: "native-text-only",
      pages: 8,
      units: 1,
      excerpt_bytes: Buffer.byteLength(excerpt),
    },
  ])
    wire.push(encodeFrame(event, 16 * 1024 ** 2));
  wire.end();
  return wire.finish({
    admitted: true,
    code: 0,
    signal: null,
    diagnostic: false,
    cancelled: false,
  });
}
test("candidate named SQLite, certified mixed evidence, selected originals and recoverable lifecycle", async (t) => {
  const f = fixture(t);
  const old = readFileSync(f.db);
  const oldId = [...identity(f).values()][0];
  const pdf = join(f.sources, pdfPath);
  writeFileSync(pdf, raw);
  writeFileSync(join(f.sources, docxPath), docx);
  let calls = 0,
    term = "REQ-17",
    controller;
  const adapters = {
    docxExtractor: docxResult,
    async batchedPdfExtractor(path, revision, sink) {
      calls++;
      assert.equal(sourceDigest(readFileSync(path)), revision);
      const receipt = certified(revision, sink, term);
      controller?.abort();
      return receipt;
    },
  };
  const refresh = (move, signal) => refreshCandidateNamedMixed(f.root, adapters, move, signal);
  const search = (mode = "strict", request = query) =>
    searchCandidateNamedMixed(f.root, request, mode);
  await assert.rejects(refresh(), /unrecognized-index/);
  assert.deepEqual(readFileSync(f.db), old);
  assert.throws(() => search(), /unrecognized-index/);
  assert.throws(() => persistentCandidateMixedView(f.db, "invalid"), /invalid-scope/);
  discardDerived(f);
  assert.equal((await refresh()).changes.processed, 3);
  const strict = search();
  assert.equal(strict.summary.freshness.current, 3);
  assert.equal(strict.summary.outcomes.partial, 1);
  assert.equal(strict.hits.length, 3);
  assert(strict.hits.some((hit) => hit.sourceId === oldId));
  assert(strict.hits.some((hit) => hit.profile === DOCX_PROFILE));
  const hit = strict.hits.find((hit) => hit.profile === BATCHED_PDF_PROFILE);
  assert.equal(hit.locator.page, 7);
  assert.deepEqual(search("verified").hits, strict.hits);
  const peer = markdownFramedPeer(
    t,
    f,
    "candidate-mixed-verified",
    "candidate-mixed-verified",
    true,
  );
  await peer.session.ready;
  assert.deepEqual(await peer.session.search(query), search("verified"));
  for (const item of strict.hits) {
    const original = await peer.session.original(item);
    assert.equal(original.path, item.sourcePath);
    if (item.profile) assert.deepEqual(original.locator, item.locator);
  }
  await peer.session.close();
  const authority = bindNamedPilotAuthority(f.root, undefined, CANDIDATE_MIXED_COORDINATES);
  const oldAuthority = bindNamedPilotAuthority(f.root, undefined, true);
  assert.notEqual(authority.token, oldAuthority.token);
  await assert.rejects(
    executeCandidateMixedMaintenance(
      f.root,
      { op: "reconcile", token: oldAuthority.token },
      adapters,
    ),
    /REVOKED/,
  );
  const updated = await executeCandidateMixedMaintenance(
    f.root,
    { op: "selected", token: authority.token, paths: [pdfPath] },
    adapters,
  );
  assert.deepEqual(updated.result.changes, { processed: 0, unchanged: 1 });
  authority.close();
  oldAuthority.close();
  const ref = evidenceReference(hit);
  assert.equal(resolveCandidatePdf(f.root, ref, hit).original.path, pdfPath);
  assert.throws(
    () => resolveCandidatePdf(f.root, ref, { ...hit, excerpt: "forged" }),
    /evidence-unavailable/,
  );
  assert.throws(
    () => resolveCandidatePdf(f.root, { ...ref, locator: { ...ref.locator, page: 3 } }, hit),
    /invalid-evidence-reference/,
  );
  const target = "Moved.pdf";
  renameSync(pdf, join(f.sources, target));
  assert.equal(search("verified").withheld, 1);
  assert.equal((await refresh({ from: pdfPath, to: target })).changes.moved, 1);
  assert.equal(calls, 1);
  const moved = search().hits.find((h) => h.sourceId === hit.sourceId);
  assert.equal(moved.sourcePath, target);
  writeFileSync(join(f.sources, target), Buffer.alloc(raw.length, 66));
  assert.equal(search().summary.freshness.stale, 1);
  assert.equal(search("verified").withheld, 1);
  assert.throws(
    () => resolveCandidatePdf(f.root, evidenceReference(moved), moved),
    /evidence-unavailable/,
  );
  controller = new AbortController();
  term = "EDIT-42";
  await assert.rejects(refresh(undefined, controller.signal), { name: "AbortError" });
  controller = undefined;
  assert.equal(search().summary.outcomes.pending, 1);
  const db = new DatabaseSync(f.db);
  db.prepare("UPDATE source SET detail=? WHERE id=?").run(
    '{"fixtureAdmission":"interrupted"}',
    hit.sourceId,
  );
  db.close();
  assert.equal((await refresh()).changes.processed, 1);
  assert.equal(search("verified", q(term)).hits[0].sourceId, hit.sourceId);
  const catalogue = readFileSync(f.catalog);
  discardDerived(f);
  await refresh();
  assert.deepEqual(readFileSync(f.catalog), catalogue);
  assert.equal(search("verified", q(term)).hits[0].sourceId, hit.sourceId);
  const sql = new DatabaseSync(f.db);
  assert.equal(sql.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.equal(sql.prepare("PRAGMA user_version").get().user_version, 6);
  sql.prepare("UPDATE source SET bytes=? WHERE id=?").run(64 * 1024 ** 2 + 1, hit.sourceId);
  assert.throws(() => search(), /invalid-markdown-index/);
  assert.throws(() => search("verified"), /invalid-markdown-index/);
  sql.prepare("UPDATE source SET bytes=? WHERE id=?").run(raw.length, hit.sourceId);
  sql.prepare("UPDATE source SET scope='restricted' WHERE id=?").run(hit.sourceId);
  assert.throws(() => search(), /invalid-markdown-index/);
  assert.throws(() => search("verified"), /invalid-markdown-index/);
  sql.prepare("UPDATE source SET scope='public' WHERE id=?").run(hit.sourceId);
  sql.close();
  truncateSync(join(f.sources, target), 64 * 1024 ** 2 + 1);
  assert.throws(() => search(), /invalid-fixture-file/);
  assert.equal(search("verified", q("REQ-17")).hits.length, 2);
});
