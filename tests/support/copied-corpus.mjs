// Disposable synthetic copied-corpus setup and local evidence-state assertions.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { COPIED_CORPUS_PROFILE } from "../../core/source-coordinates.mjs";
import { bindRestrictedAuthority } from "../../tools/internal/named-pilot-authority.mjs";
import { RESTRICTED_WORK_WINDOW_MS } from "../../tools/internal/markdown-maintenance-protocol.mjs";
import { maintainCopiedCorpus, prepareCopiedCorpus } from "../../tools/internal/copied-corpus.mjs";
import { extractDocxScale } from "../../tools/internal/native-converter.mjs";
import { withBatchedPdfSource } from "../../tools/internal/batched-pdf-source.mjs";
import { frozen, localScalePeer } from "../check_docx_scale_peer.mjs";
import { pdfAuthority, pdfUnits, publishWire } from "./practical-pdf.mjs";

export function context(t) {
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
export async function preparePrivateCopy(vault) {
  const copy = await prepareCopiedCorpus(vault, "Notes");
  process.env.TMPDIR = process.env.SQLITE_TMPDIR = copy.root;
  return copy;
}
export async function corpus(t) {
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
  const { root, token } = await preparePrivateCopy(vault);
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

export async function markdownCopy(vault) {
  const { root, token } = await preparePrivateCopy(vault);
  const adapters = { batchedPdfExtractor: assert.fail, docxExtractor: assert.fail };
  const run = (current, signal) =>
    maintainCopiedCorpus(root, { op: "reconcile", token: current }, adapters, signal);
  return { root, token, run };
}
export function withDatabase(root, name, readOnly, work) {
  const db = new DatabaseSync(join(root, name), { readOnly });
  try {
    return work(db);
  } finally {
    db.close();
  }
}
export function walkStatus(root) {
  return withDatabase(root, "restricted-discovery.sqlite", true, (db) => {
    const rows = db.prepare("SELECT path_key FROM walk WHERE kind=? ORDER BY path_key");
    const keys = (kind) => rows.all(kind).map(({ path_key }) => path_key);
    const state = db.prepare("SELECT stamp FROM walk WHERE kind='state'").get();
    return {
      directories: keys("directory"),
      observed: keys("observed"),
      state: state && JSON.parse(state.stamp),
    };
  });
}

export async function completeScaleWindows(t, root, run, token, label, unchangedToken = false) {
  const measure = measureWindow(t, root, label);
  for (let window = 1; window <= 21; window++) {
    const sample = measureWindow(t, root, `${label}-window-${window}`);
    const result = await run(token);
    sample();
    if (unchangedToken) assert.equal(result.token, token);
    if (!result.paused) {
      measure();
      assert.ok(result.summary, "completed window must report coverage");
      return result;
    }
    assert.deepEqual(result, { token: result.token, paused: true });
    assert.equal(typeof result.token, "string");
    token = result.token;
  }
  assert.fail(`${label} did not complete within 21 cooperative windows`);
}

export function measureWindow(t, root, label) {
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

export function retainIndexWal(root) {
  const reader = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
  try {
    reader.exec("BEGIN");
    reader.prepare("SELECT count(*) FROM source").get();
    withDatabase(root, "index.sqlite", false, (db) => {
      const { id, generation } = db
        .prepare("SELECT id,generation FROM source ORDER BY id LIMIT 1")
        .get();
      // A no-op UPDATE can produce no WAL frames. Force two real commits while
      // the older read snapshot remains pinned, then leave canonical data exact.
      const fixed = "00000000-0000-4000-8000-000000000001";
      const temporary = generation === fixed ? "00000000-0000-4000-8000-000000000002" : fixed;
      const replace = db.prepare("UPDATE source SET generation=? WHERE id=?");
      assert.equal(replace.run(temporary, id).changes, 1);
      assert.equal(replace.run(generation, id).changes, 1);
      assert.equal(
        db.prepare("SELECT generation FROM source WHERE id=?").get(id).generation,
        generation,
      );
    });
    assert.ok(statSync(join(root, "index.sqlite-wal")).size > 0);
    return () => reader.close();
  } catch (error) {
    reader.close();
    throw error;
  }
}

export function captureAdmissionState(root) {
  const catalogue = join(root, "identity.json");
  const before = readFileSync(catalogue);
  const generations = () =>
    withDatabase(root, "index.sqlite", true, (db) =>
      db.prepare("SELECT id,generation FROM source ORDER BY id").all(),
    );
  const initial = generations();
  return () => {
    assert.deepEqual(readFileSync(catalogue), before);
    assert.deepEqual(generations(), initial);
  };
}

// Node names the same lexical sweep differently when invoked as the raw
// preliminary method rather than through the completion callback.
export function liveSweepPhase(stack) {
  if (
    !stack.includes("boundedUnit") ||
    !["at verify (", "at Object.verify [as verifyPrior] ("].some((frame) => stack.includes(frame))
  )
    return undefined;
  return stack.includes("verifyPrior") ? "publication" : "completion";
}
export async function expireDiscovery(t, run, token, boundary, limit, liveSweep = false) {
  let now = 0;
  let checks = 0;
  const clock = t.mock.method(performance, "now", () => now);
  const stackLimit = Error.stackTraceLimit;
  if (
    /^(loadRestrictedCatalogRows|bindRestricted|checkedRestrictedOwner|verifyCatalogue|verifyPrior)/u.test(
      boundary,
    )
  )
    Error.stackTraceLimit = 40;
  try {
    const signal = new AbortController().signal;
    t.mock.method(signal, "throwIfAborted", () => {
      const stack = new Error().stack;
      if (stack.includes(boundary) && (!liveSweep || liveSweepPhase(stack))) {
        if (++checks === limit) now = RESTRICTED_WORK_WINDOW_MS;
      }
    });
    const result = await run(token, signal);
    assert.equal(checks, limit);
    assert.equal(result.paused, true);
    return result;
  } finally {
    Error.stackTraceLimit = stackLimit;
    clock.mock.restore();
  }
}

export async function expireDuringProof(t, run, token, limit) {
  const result = await expireDiscovery(t, run, token, "at Object.check (", limit);
  assert.equal(result.token, token);
}

export function validationCursor(root) {
  return withDatabase(
    root,
    "restricted-discovery.sqlite",
    true,
    (db) => db.prepare("SELECT cursor FROM validation").get().cursor,
  );
}
export function currentToken(root) {
  const authority = bindRestrictedAuthority(root, undefined, undefined, COPIED_CORPUS_PROFILE);
  authority.close();
  return authority.token;
}

export function cumulativePublicationClock(t) {
  const signal = new AbortController().signal;
  const phases = new Set();
  let readmission = false;
  const stackLimit = Error.stackTraceLimit;
  Error.stackTraceLimit = 40;
  const clock = t.mock.method(performance, "now", () => phases.size * 120_000);
  t.mock.method(signal, "throwIfAborted", () => {
    const stack = new Error().stack;
    if (
      stack.includes("bindRestrictedAuthority") &&
      (readmission || stack.includes("at publish ("))
    )
      phases.add("binding");
    if (
      stack.includes("saveRestrictedCatalog") ||
      (readmission && liveSweepPhase(stack) === "publication")
    )
      phases.add("publication");
  });
  return {
    signal,
    phases,
    beginReadmission() {
      phases.clear();
      readmission = true;
    },
    restore() {
      Error.stackTraceLimit = stackLimit;
      clock.mock.restore();
    },
  };
}
