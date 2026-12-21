import assert from "node:assert/strict";
import { readFileSync, writeFileSync, renameSync, truncateSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { spawnSync, spawn } from "node:child_process";
import navigation from "../plugin/synthetic/native-file-handoff.cjs";
import { ownMaintenanceChild } from "../tools/internal/markdown-maintenance-child.mjs";
import { BATCHED_PDF_PROFILE, DOCX_PROFILE } from "../core/extraction-profile.mjs";
import { persistentCandidateMixedView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/source-primitives.mjs";
import { evidenceReference } from "../core/original-reference.mjs";
import {
  refreshCandidateNamedMixed,
  searchCandidateNamedMixed,
  resolveCandidatePdf,
  resolveCandidateOriginal,
} from "../tools/internal/candidate-named-mixed.mjs";
import { pdfBatchedWire } from "../tools/internal/pdf-batched-wire.mjs";
import { encodeFrame } from "../tools/internal/fixture-stdio-frames.mjs";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { discardDerived, fixture, q } from "./support/markdown-pilot.mjs";
import { docx, docxPath, docxResult, pdfPath, identity } from "./support/named-mixed-pilot.mjs";

import { markdownFramedPeer } from "./support/markdown-framed-peer.mjs";
import { executeCandidateMixedMaintenance } from "../tools/internal/markdown-maintenance-operation.mjs";
import { bindNamedPilotAuthority } from "../tools/internal/named-pilot-authority.mjs";
import { CANDIDATE_MIXED_COORDINATES } from "../core/source-coordinates.mjs";

const query = q("REQ-17");
const raw = Buffer.alloc(128 * 1024, 65);
function certified(revision, sink, term = "REQ-17", { page = 7, reason, fault } = {}) {
  const identity = { revision, profile: BATCHED_PDF_PROFILE };
  const wire = pdfBatchedWire(revision, sink, Boolean(reason));
  const excerpt = term + " PDF";
  const pages = Math.ceil(page / 8) * 8;
  for (let first = 1; first <= pages; first += 8) {
    wire.push(
      encodeFrame(
        {
          kind: "batch",
          ...identity,
          first_page: first,
          last_page: first + 7,
          units:
            page >= first && page <= first + 7
              ? [
                  {
                    id: `p${page}l1`,
                    locator: {
                      kind: "pdf-page",
                      page,
                      line: 1,
                      startWord: 0,
                      endWord: 2,
                      box: [1, 2, 3, 4],
                    },
                    excerpt,
                  },
                ]
              : [],
        },
        16 * 1024 ** 2,
      ),
    );
  }
  const terminal = {
    kind: "terminal",
    ...identity,
    outcome: reason ? "failed" : "partial",
    reason: reason ?? "native-text-only",
    pages: reason ? 0 : pages,
    units: reason ? 0 : 1,
    excerpt_bytes: reason ? 0 : Buffer.byteLength(excerpt),
  };
  wire.push(encodeFrame(terminal, 16 * 1024 ** 2));
  wire.end();
  if (fault === "abort") wire.abort();
  if (fault === "forged") return terminal;
  return wire.finish({
    admitted: true,
    code: fault === "exit" ? 9 : 0,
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

test("deterministic failed PDF coverage rolls back evidence, retains budget and continues mixed sources", async (t) => {
  const f = fixture(t);
  discardDerived(f);
  const paths = [
    "A malformed.pdf",
    "B encrypted.pdf",
    "C 1001 pages.pdf",
    "D native bounds.pdf",
    pdfPath,
  ];
  const reasons = [
    "native-extraction-failed",
    "encrypted-or-unknown",
    "page-count",
    "tool-output-limit",
  ];
  for (const [i, path] of paths.entries())
    writeFileSync(join(f.sources, path), Buffer.from(`%PDF-1.4 fixture ${i}`));
  writeFileSync(join(f.sources, docxPath), docx);
  let failure, fault;
  const adapters = {
    docxExtractor: docxResult,
    async batchedPdfExtractor(path, revision, sink) {
      assert.equal(sourceDigest(readFileSync(path)), revision);
      const index = paths.findIndex((key) => join(f.sources, key) === path);
      return certified(revision, sink, "REQ-17", {
        page: 1000,
        reason: reasons[index] ?? failure,
        fault,
      });
    },
  };
  const refresh = () => refreshCandidateNamedMixed(f.root, adapters);
  const search = (mode = "strict") => searchCandidateNamedMixed(f.root, query, mode);
  const result = await refresh();
  assert.equal(result.changes.processed, 7);
  assert.equal(result.summary.outcomes.failed, 4);
  assert.equal(result.summary.outcomes.pending, 0);
  assert.equal(search().hits.length, 3);
  assert.deepEqual(search("verified").hits, search().hits);
  const db = new DatabaseSync(f.db, { readOnly: true });
  t.after(() => db.close());
  const failed = db
    .prepare("SELECT path_key,bytes,detail FROM source WHERE outcome='failed' ORDER BY path_key")
    .all();
  assert.deepEqual(
    failed.map((row) => JSON.parse(row.detail).reason),
    reasons,
  );
  assert(failed.every((row) => row.bytes === readFileSync(join(f.sources, row.path_key)).length));
  assert.equal(
    db
      .prepare(
        "SELECT count(*) AS n FROM evidence JOIN source ON evidence.source=source.id WHERE source.outcome='failed'",
      )
      .get().n,
    0,
  );
  const hit = search().hits.find((h) => h.profile === BATCHED_PDF_PROFILE);
  const ref = evidenceReference(hit);
  const original = resolveCandidateOriginal(f.root, ref).original;
  assert.equal(original.locator.page, 1000);
  const file = { path: pdfPath, extension: "pdf" },
    opens = [];
  const app = {
    vault: { getFileByPath: () => file },
    metadataCache: { getFirstLinkpathDest: () => file },
    workspace: { openLinkText: (...args) => opens.push(args) },
  };
  const verify = async () => resolveCandidatePdf(f.root, ref, hit);
  const handoff = () =>
    navigation.nativeMixedHandoff(app, original, () => true, verify, new AbortController().signal);
  assert.equal((await handoff()).status, "accepted");
  assert.deepEqual(opens, [[pdfPath + "#page=1000", "", true]]);
  writeFileSync(join(f.sources, pdfPath), "%PDF-1.4 changed");
  await assert.rejects(handoff(), /evidence-unavailable/);
  assert.equal(opens.length, 1);
  const authority = bindNamedPilotAuthority(f.root, undefined, CANDIDATE_MIXED_COORDINATES);
  t.after(() => authority.close());
  const request = { op: "selected", token: authority.token, paths: [pdfPath] };
  failure = "page-geometry";
  for (const denied of ["forged", "exit", "abort"]) {
    fault = denied;
    await assert.rejects(executeCandidateMixedMaintenance(f.root, request, adapters));
    assert.equal(search().summary.outcomes.pending, 1);
    assert.equal(search().hits.length, 2);
  }
  fault = undefined;
  const reply = await executeCandidateMixedMaintenance(f.root, request, adapters);
  assert.deepEqual(reply.result.changes, { processed: 1, unchanged: 0 });
  assert.equal(search().summary.outcomes.failed, 5);
  assert.equal(search().summary.outcomes.pending, 0);
  assert.equal(search().hits.length, 2);
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM lexical WHERE lexical MATCH 'PDF'").get().n,
    0,
  );
  failure = undefined;
  writeFileSync(join(f.sources, pdfPath), "%PDF-1.4 repaired");
  assert.deepEqual(
    (await executeCandidateMixedMaintenance(f.root, request, adapters)).result.changes,
    { processed: 1, unchanged: 0 },
  );
  assert.equal(search().hits.length, 3);
  assert.notEqual(
    search().hits.find((h) => h.profile === BATCHED_PDF_PROFILE).revision,
    hit.revision,
  );
});

async function candidateCliFixture(t) {
  const f = fixture(t);
  discardDerived(f);
  writeFileSync(join(f.sources, pdfPath), raw);
  await refreshCandidateNamedMixed(f.root, {
    async batchedPdfExtractor(_path, revision, sink) {
      return certified(revision, sink);
    },
  });
  return f;
}

function expectCli(result, expected) {
  if (supportedRuntime()) {
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), expected);
  } else {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Markdown pilot failed/u);
  }
}

test("candidate CLI parity on pinned runtime and fail-closed runtime admission", async (t) => {
  const f = await candidateCliFixture(t);
  const cli = (flag, input) =>
    spawnSync(process.execPath, ["tools/markdown-pilot.mjs", flag, f.root], {
      input: JSON.stringify(input),
      encoding: "utf8",
    });
  for (const [flag, mode] of [
    ["--search-candidate-mixed", "strict"],
    ["--search-candidate-mixed-verified", "verified"],
  ]) {
    const result = cli(flag, query);
    expectCli(result, searchCandidateNamedMixed(f.root, query, mode));
  }
  const hit = searchCandidateNamedMixed(f.root, query).hits.find((h) => h.profile);
  const ref = evidenceReference(hit);
  const result = cli("--resolve-candidate-mixed", ref);
  expectCli(result, {
    hit,
    target: resolveCandidateOriginal(f.root, ref).original,
  });
  assert.equal(cli("--search-mixed", query).status, 1);
  assert.equal(cli("--search-candidate-mixed", { ...query, limit: 0 }).status, 1);
});

test("candidate asynchronous framed selected maintenance completes and fails closed", async (t) => {
  const f = await candidateCliFixture(t);
  const authority = bindNamedPilotAuthority(f.root, undefined, CANDIDATE_MIXED_COORDINATES);
  t.after(() => authority.close());
  const request = { op: "selected", token: authority.token, paths: [pdfPath] };
  writeFileSync(join(f.sources, pdfPath), Buffer.from("changed PDF"));
  for (const fail of [true, false]) {
    const script = `import { serveMaintenance } from './tools/internal/maintenance-worker-entry.mjs';
      import { executeCandidateMixedMaintenance } from './tools/internal/markdown-maintenance-operation.mjs';
      import { pdfBatchedWire } from './tools/internal/pdf-batched-wire.mjs';
      import { encodeFrame } from './tools/internal/fixture-stdio-frames.mjs';
      import { BATCHED_PDF_PROFILE } from './core/extraction-profile.mjs';
      serveMaintenance(process.argv[1], (root, request) => executeCandidateMixedMaintenance(root, request, {
        async batchedPdfExtractor(path, revision, sink) {
          await new Promise(resolve => setImmediate(resolve));
          if (${fail}) throw Error('transport failed');
          const wire = pdfBatchedWire(revision, sink, true);
          wire.push(encodeFrame({kind:'terminal', revision, profile:BATCHED_PDF_PROFILE, outcome:'failed', reason:'page-count', pages:0, units:0, excerpt_bytes:0}, 4096));
          wire.end();
          return wire.finish({admitted:true, code:0, signal:null, diagnostic:false, cancelled:false});
        }
      }));`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", script, f.root], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    const operation = ownMaintenanceChild(child, request);
    let work = operation.done;
    let failure = /MAINTENANCE_FAILED/;
    if (!supportedRuntime()) {
      // The product worker must reject the generic runtime. Exercise the
      // canonical async operation directly, as the existing generic tests do.
      await assert.rejects(work, /INCOMPATIBLE/);
      failure = /transport failed/;
      work = executeCandidateMixedMaintenance(f.root, request, {
        async batchedPdfExtractor(_path, revision, sink) {
          await new Promise((resolve) => setImmediate(resolve));
          if (fail) throw Error("transport failed");
          return certified(revision, sink, "REQ-17", { reason: "page-count" });
        },
      });
    }
    if (fail) await assert.rejects(work, failure);
    else assert.deepEqual((await work).result.changes, { processed: 1, unchanged: 0 });
    const summary = searchCandidateNamedMixed(f.root, query).summary;
    assert.equal(summary.outcomes.pending, Number(fail));
    assert.equal(summary.outcomes.failed, Number(!fail));
  }
});
