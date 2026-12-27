import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { COPIED_CORPUS_PROFILE } from "../core/source-coordinates.mjs";
import { MD_SCALE_PROFILE } from "../core/extraction-profile.mjs";
import { evidenceReference } from "../core/original-reference.mjs";
import { extractDocxScale } from "../tools/internal/native-converter.mjs";
import { withBatchedPdfSource } from "../tools/internal/batched-pdf-source.mjs";
import { bindRestrictedAuthority } from "../tools/internal/named-pilot-authority.mjs";
import { enableOrdinary } from "../tools/internal/ordinary-grant.mjs";
import { RESTRICTED_WORK_WINDOW_MS } from "../tools/internal/markdown-maintenance-protocol.mjs";
import {
  maintainCopiedCorpus,
  openCopiedCorpusReader,
  prepareCopiedCorpus,
} from "../tools/internal/copied-corpus.mjs";
import { frozen, localScalePeer } from "./check_docx_scale_peer.mjs";
import { pdfAuthority, pdfUnits, publishWire } from "./support/practical-pdf.mjs";
import { q } from "./support/markdown-pilot.mjs";
import navigation from "../plugin/synthetic/native-file-handoff.cjs";

function context(t) {
  const cache = mkdtempSync("/tmp/okp-copy-");
  const old = process.env.XDG_CACHE_HOME;
  const previous = { TMPDIR: process.env.TMPDIR, SQLITE_TMPDIR: process.env.SQLITE_TMPDIR };
  process.env.XDG_CACHE_HOME = cache;
  t.after(() => {
    if (old === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = old;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(cache, { recursive: true, force: true });
  });
  const vault = join(cache, "Copy");
  const notes = join(vault, "Notes");
  mkdirSync(notes, { recursive: true, mode: 0o700 });
  return { vault, notes };
}

async function corpus(t) {
  const { vault, notes } = context(t);
  const pdf = join(notes, "columns.pdf");
  const doc = join(notes, "small.docx");
  await promisify(execFile)("/usr/bin/python3", [
    "-B",
    "-c",
    `from pathlib import Path
import sys
from tests.p1b_pdf_fixtures import fixtures
from tests.docx_scale_fixtures import fixture
Path(sys.argv[1]).write_bytes(fixtures()["columns-v2.pdf"])
Path(sys.argv[2]).write_bytes(fixture("small"))`,
    pdf,
    doc,
  ]);
  const { root, token } = await prepareCopiedCorpus(vault, "Notes");
  process.env.TMPDIR = process.env.SQLITE_TMPDIR = root;
  const calls = [];
  const adapters = {
    batchedPdfExtractor(path, revision, sink, signal) {
      assert.equal(path, pdf);
      assert.equal(revision, pdfAuthority.sha256);
      const allowed = new Map([[pdfAuthority.sha256, pdfAuthority.bytes]]);
      return withBatchedPdfSource(path, revision, allowed, signal, async (source, verify) => {
        let bytes = 0;
        for await (const chunk of source) bytes += chunk.length;
        assert.equal(bytes, pdfAuthority.bytes);
        await verify();
        calls.push("pdf");
        return publishWire(revision, sink, pdfUnits);
      });
    },
    async docxExtractor(path, revision, signal) {
      assert.equal(path, doc);
      assert.equal(revision, frozen.small.sha256);
      calls.push("docx");
      const allowed = new Map([[frozen.small.sha256, frozen.small.bytes]]);
      const reply = await extractDocxScale(
        path,
        revision,
        allowed,
        signal,
        localScalePeer,
        () => {},
      );
      const gold = join(root, "peer-result.json");
      writeFileSync(gold, JSON.stringify(reply), { mode: 0o600 });
      await promisify(execFile)("/usr/bin/python3", [
        "-B",
        "-c",
        `import json, sys
from pathlib import Path
from tests.check_docx_scale import check_gold
check_gold(Path(sys.argv[1]).read_bytes(), "small", json.loads(Path(sys.argv[2]).read_bytes()))`,
        path,
        gold,
      ]);
      return reply;
    },
  };
  const run = (current = token, signal) =>
    maintainCopiedCorpus(root, { op: "reconcile", token: current }, adapters, signal);
  return { root, token, vault, notes, pdf, doc, adapters, calls, run };
}

// Advance the monotonic clock at a specific proof boundary, independent of
// filesystem speed and of the number of grant checks during owner setup.
async function expireDuringProof(t, run, token, limit) {
  let checks = 0;
  let now = 0;
  const clock = t.mock.method(performance, "now", () => now);
  try {
    const result = await run(token, {
      throwIfAborted() {
        if (new Error().stack.includes("verifyPracticalRows") && ++checks === limit)
          now = RESTRICTED_WORK_WINDOW_MS;
      },
    });
    assert.equal(checks, limit);
    assert.deepEqual(result, { token, paused: true });
  } finally {
    clock.mock.restore();
  }
}

function validationCursor(root) {
  const db = new DatabaseSync(join(root, "restricted-discovery.sqlite"), { readOnly: true });
  try {
    return db.prepare("SELECT cursor FROM validation").get().cursor;
  } finally {
    db.close();
  }
}

test("copied initial proof advances across closed owners and rejects a changed prefix", async (t) => {
  const { root, run, calls, notes } = await corpus(t);
  writeFileSync(join(notes, "a.md"), "PROOF\n");
  const { token } = await run();
  await expireDuringProof(t, run, token, 2);
  const first = validationCursor(root);
  await expireDuringProof(t, run, token, 2);
  assert.ok(validationCursor(root) > first);
  const result = await run(token);
  assert.equal(result.changes.unchanged, 3);
  assert.deepEqual(calls, ["pdf", "docx"]);
  await expireDuringProof(t, run, token, 2);
  const id = validationCursor(root);
  const db = new DatabaseSync(join(root, "index.sqlite"));
  try {
    assert.equal(db.prepare("UPDATE source SET detail='{}' WHERE id=?").run(id).changes, 1);
  } finally {
    db.close();
  }
  await assert.rejects(run(token), /invalid-practical-evidence|invalid-scale-detail/u);
  assert.deepEqual(calls, ["pdf", "docx"]);
});

function measureWindow(t, root, label) {
  const cpu = process.cpuUsage();
  const start = performance.now();
  return () => {
    const { user, system } = process.cpuUsage(cpu);
    const bytes = readdirSync(root).reduce((sum, name) => sum + statSync(join(root, name)).size, 0);
    t.diagnostic(
      JSON.stringify({
        label,
        elapsedMs: performance.now() - start,
        cpuMicros: user + system,
        peakRssKiB: process.resourceUsage().maxRSS,
        cacheBytes: bytes,
      }),
    );
  };
}

test(
  "copied reconciliation exceeds both former aggregate limits and reuses committed evidence",
  { skip: process.env.OKP_COPIED_SCALE !== "1" },
  async (t) => {
    const { vault, notes } = context(t);
    const count = 10_001;
    const body = Buffer.alloc(27 * 1024, 32);
    body.write("SCALEMARK\n");
    for (let i = 0; i < count; i++) writeFileSync(join(notes, `${i}.md`), body);
    const { root, token } = await prepareCopiedCorpus(vault, "Notes");
    process.env.TMPDIR = process.env.SQLITE_TMPDIR = root;
    const adapters = { batchedPdfExtractor: assert.fail, docxExtractor: assert.fail };
    const run = (current, signal) =>
      maintainCopiedCorpus(root, { op: "reconcile", token: current }, adapters, signal);
    const measure = measureWindow(t, root, "initial");
    let result = await run(token);
    for (let retry = 0; result.paused && retry < 20; retry++) result = await run(result.token);
    measure();
    assert.equal(result.summary.planned, count);
    assert.equal(result.summary.outcomes.complete, count);
    assert.equal(result.summary.freshness.current, count);
    assert.equal(result.summary.completeWithinPlan, true);
    const db = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
    let generations;
    try {
      const totals = db.prepare("SELECT count(*) AS n,sum(bytes) AS bytes FROM source").get();
      assert.equal(totals.n, count);
      assert.equal(totals.bytes, count * body.length);
      assert.ok(totals.bytes > 256 * 1024 ** 2);
      generations = db.prepare("SELECT id,generation FROM source ORDER BY id").all();
    } finally {
      db.close();
    }
    const pause = measureWindow(t, root, "proof-pause");
    await expireDuringProof(t, run, result.token, 128);
    pause();
    const restart = measureWindow(t, root, "restart");
    const replay = await run(result.token);
    restart();
    assert.equal(replay.changes.processed, 0);
    assert.equal(replay.changes.unchanged, count);
    assert.deepEqual(replay.summary, result.summary);
    const reopened = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
    try {
      assert.deepEqual(
        reopened.prepare("SELECT id,generation FROM source ORDER BY id").all(),
        generations,
      );
    } finally {
      reopened.close();
    }
    const reader = openCopiedCorpusReader(root, replay.token);
    t.after(reader.close);
    assert.equal(reader.search(q("SCALEMARK")).hits[0].excerpt, "SCALEMARK");
  },
);

test("copied corpus publishes once and resolves structural and page evidence", async (t) => {
  const { root, vault, notes, run, calls, token, pdf } = await corpus(t);
  writeFileSync(join(notes, "a.md"), "---\nflag: true\n---\nMARKER\n");
  writeFileSync(join(notes, "ignored.txt"), "MARKER");
  writeFileSync(join(notes, "empty.docx"), "");
  const oversized = join(notes, "too.pdf");
  writeFileSync(oversized, "");
  truncateSync(oversized, 64 * 1024 ** 2 + 1);
  const first = run();
  await assert.rejects(run(), /candidate-writer-busy/u);
  const result = await first;
  assert.equal(result.changes.processed, 3);
  assert.equal(result.summary.outcomes.partial, 2);
  assert.equal(result.summary.completeWithinPlan, false);
  assert.equal(result.unsupported, 2);
  assert.equal(result.oversized, 1);
  assert.throws(() => openCopiedCorpusReader(root, token), /REVOKED/u);
  assert.equal((await run(result.token)).changes.unchanged, 3);
  assert.deepEqual(calls, ["pdf", "docx"]);
  const reader = openCopiedCorpusReader(root, result.token);
  t.after(reader.close);
  const [note] = reader.search(q("MARKER", { key: "flag", type: "boolean", value: true })).hits;
  assert.equal(note.line, 4);
  const [page] = reader.search(q("PAGE-TWO-42")).hits;
  assert.deepEqual(page.locator, pdfUnits.at(-1).locator);
  const hits = reader.search(q("REPEAT-DOCX-142")).hits;
  assert.equal(hits.length, frozen.small.repeat_occurrences);
  const [struct] = hits;
  const { original } = reader.resolve(evidenceReference(struct));
  assert.deepEqual(original.locator, struct.locator);
  assert.equal(original.excerpt, struct.excerpt);
  assert.equal(original.path, "Notes/small.docx");
  assert.equal(original.label, struct.label);
  assert.throws(() => reader.search(q("MARKER"), "strict"), /invalid-query/u);
  const [inner] = reader.search(q("INNER-142")).hits;
  assert.deepEqual(inner.locator.path, frozen.small.inner_path);
  assert.deepEqual(reader.resolve(evidenceReference(inner)).original.locator, inner.locator);
  const links = [];
  for (const hit of [page, struct]) {
    const target = reader.resolve(evidenceReference(hit)).original;
    const file = { path: target.path, extension: target.path.split(".").at(-1) };
    const app = {
      vault: { getFileByPath: () => file },
      metadataCache: { getFirstLinkpathDest: () => file },
      workspace: { openLinkText: (link) => links.push(link) },
    };
    const host = {
      vault,
      current: () => true,
      open: (original, verify, signal) =>
        navigation.nativeMixedHandoff(app, original, host.current, verify, signal),
    };
    const signal = new AbortController().signal;
    await assert.rejects(reader.handoff(hit, { ...host, vault: root }, signal), /REVOKED/u);
    await assert.rejects(reader.handoff({ ...hit, excerpt: "forged" }, host, signal));
    await reader.handoff(hit, host, signal);
  }
  assert.deepEqual(links, ["Notes/columns.pdf#page=2", "Notes/small.docx"]);
  writeFileSync(pdf, "changed");
  assert.equal(reader.search(q("PAGE-TWO-42")).withheld, 1);
  assert.throws(() => reader.resolve(evidenceReference(page)), /evidence-unavailable/u);
  rmSync(pdf);
  const updated = await run(result.token);
  assert.equal(updated.changes.removed, 1);
  assert.equal(updated.changes.unchanged, 2);
  const reopened = openCopiedCorpusReader(root, updated.token);
  t.after(reopened.close);
  assert.deepEqual(reopened.search(q("PAGE-TWO-42")).hits, []);
});

test("copied grant rejects other profiles, unbound hints and linked originals", async (t) => {
  const { vault, notes } = context(t);
  const root = await enableOrdinary(vault, "Notes", MD_SCALE_PROFILE);
  assert.throws(() => openCopiedCorpusReader(root, "0".repeat(64)), /REVOKED/u);
  await assert.rejects(prepareCopiedCorpus(vault, "../Notes"), /INVALID_SELECTION/u);
  const copy = join(vault, "Copy");
  mkdirSync(join(copy, "Notes"), { recursive: true });
  const granted = await prepareCopiedCorpus(copy, "Notes");
  process.env.TMPDIR = process.env.SQLITE_TMPDIR = granted.root;
  const adapters = { batchedPdfExtractor: assert.fail, docxExtractor: assert.fail };
  const full = { op: "reconcile", token: granted.token };
  const grant = join(granted.root, "grant.json");
  const original = readFileSync(grant);
  writeFileSync(grant, original.toString().replace("{", '{"profile":"other",'));
  assert.throws(() => openCopiedCorpusReader(granted.root, granted.token), /INVALID_GRANT/u);
  writeFileSync(grant, original);
  const authority = bindRestrictedAuthority(
    granted.root,
    undefined,
    undefined,
    COPIED_CORPUS_PROFILE,
  );
  full.token = authority.token;
  authority.close();
  const request = { op: "selected", token: granted.token, paths: ["../other.docx"] };
  assert.throws(() => maintainCopiedCorpus(granted.root, request, adapters), /BAD_REQUEST/u);
  symlinkSync(join(notes, "missing"), join(copy, "Notes", "other.docx"));
  await assert.rejects(maintainCopiedCorpus(granted.root, full, {}), /unavailable-extraction/u);
  await assert.rejects(
    maintainCopiedCorpus(granted.root, full, adapters),
    /invalid-markdown-entry/u,
  );
});

test("selected binary refresh rejects stale producer identity", async (t) => {
  const { root, doc, adapters, run, calls } = await corpus(t);
  const { token } = await run();
  const request = { op: "selected", token, paths: ["small.docx"] };
  const unchanged = await maintainCopiedCorpus(root, request, adapters);
  assert.equal(unchanged.changes.unchanged, 1);
  assert.equal(calls.length, 2);
  writeFileSync(doc, "different");
  adapters.docxExtractor = () => ({
    revision: frozen.small.sha256,
    profile: MD_SCALE_PROFILE,
    outcome: "complete",
    units: [],
    properties: [],
    reasons: [],
  });
  await assert.rejects(maintainCopiedCorpus(root, request, adapters));
  const reader = openCopiedCorpusReader(root, token);
  t.after(reader.close);
  assert.deepEqual(reader.search(q("REPEAT-DOCX-142")).hits, []);
});

for (const failure of ["cancel", "revoke", "revision", "incomplete"]) {
  test("copied PDF rolls back provisional rows on " + failure, async (t) => {
    const { root, pdf, adapters, run, token } = await corpus(t);
    const controller = new AbortController();
    adapters.batchedPdfExtractor = (_path, revision, sink) =>
      publishWire(revision, sink, pdfUnits, failure, () => {
        if (failure === "cancel") controller.abort();
        if (failure === "revoke") rmSync(join(root, "grant.json"));
        if (failure === "revision") writeFileSync(pdf, "changed");
      });
    await assert.rejects(run(token, controller.signal));
    const db = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
    t.after(() => db.close());
    assert.equal(db.prepare("SELECT count(*) AS n FROM evidence").get().n, 0);
    if (failure === "revoke") {
      assert.throws(() => openCopiedCorpusReader(root, token));
      return;
    }
    const authority = bindRestrictedAuthority(root, undefined, undefined, COPIED_CORPUS_PROFILE);
    const current = authority.token;
    authority.close();
    if (failure === "revision") return;
    adapters.batchedPdfExtractor = (_path, revision, sink) => publishWire(revision, sink, pdfUnits);
    assert.equal((await run(current)).changes.processed, 2);
  });
}
