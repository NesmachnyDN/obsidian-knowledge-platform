// Proportional public-only mixed observed witness, not native/host acceptance.
// Run in a fresh pinned process for each mode/trial; no timing thresholds invented.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { test } from "node:test";

import { DOCX_PROFILE, MD_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { MAX_SOURCE_BYTES } from "../core/markdown.mjs";
import { bindObservedChild } from "../tools/fixture-current-client.mjs";
import { actualRuntime, supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { bindingFor, cli, launch } from "./support/observed-session.mjs";
import { dbBytes } from "./support/p1-resource-measure.mjs";

const profiles = [MD_PROFILE, PDF_PROFILE, DOCX_PROFILE];
const extensions = [".md", ".pdf", ".docx"];
const text = (id) => ("MARK-" + id + " " + "x ".repeat(4090)).trimEnd();
const term = (id) => ({ term: "MARK-" + id, predicate: null, limit: 1 });

function typedEvidence(raw, profile) {
  const excerpt = text(raw.toString("utf8", 0, 7));
  const pdf = profile === PDF_PROFILE;
  const unit = pdf
    ? {
        id: "p1l1",
        locator: {
          kind: "pdf-page",
          page: 1,
          line: 1,
          startWord: 0,
          endWord: excerpt.split(" ").length,
          box: [10, 10, 50, 20],
        },
        excerpt,
      }
    : {
        id: "word/document.xml:0.0",
        locator: {
          kind: "docx-structure",
          part: "word/document.xml",
          path: [0, 0],
          startChar: 0,
          endChar: excerpt.length,
          cellRange: null,
        },
        label: "text",
        excerpt,
      };
  return {
    revision: sourceDigest(raw),
    profile,
    properties: [],
    units: [unit],
    ...(pdf
      ? { outcome: "partial", reason: "native-text-only" }
      : { outcome: "complete", reasons: [] }),
  };
}

function fixture(t) {
  const root = mkdtempSync("/tmp/okp-child-fixture-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sources = join(root, "sources"),
    db = join(root, "index.sqlite");
  mkdirSync(sources);
  const catalog = Array.from({ length: 100 }, (_, i) => {
    const id = "b" + String(i).padStart(6, "0");
    return { id, pathKey: id, scope: "public", extension: extensions[i % 3] };
  });
  const manifest = createHash("sha256");
  writeFileSync(join(root, "catalog.json"), JSON.stringify({ catalog }));
  let extractions = 0;
  const writer = persistentFixtureView(db, "public", {
    create: true,
    pdfExtractor(raw) {
      extractions++;
      return typedEvidence(raw, PDF_PROFILE);
    },
    docxExtractor(raw) {
      extractions++;
      return typedEvidence(raw, DOCX_PROFILE);
    },
  });
  try {
    for (const [i, row] of catalog.entries()) {
      const raw = Buffer.alloc(MAX_SOURCE_BYTES, 32);
      raw.write(i % 3 === 0 ? text(row.id) + "\n" : row.id);
      const revision = sourceDigest(raw);
      manifest.update(row.id + row.extension + "\0" + revision + "\n");
      writeFileSync(join(sources, row.id + row.extension), raw);
      const { generation } = writer.stage(row.id, revision, profiles[i % 3]);
      assert(writer.replace(row.id, generation, () => raw));
    }
  } finally {
    writer.close();
  }
  assert.equal(extractions, 66);
  return { root, sources, db, catalog, manifest: manifest.digest("hex"), extractions };
}

function proc(pid) {
  const read = (file) => readFileSync("/proc/" + pid + "/" + file, "utf8");
  const status = read("status"),
    io = read("io"),
    stat = read("stat");
  const field = (data, name) => {
    const match = data.match(new RegExp("^" + name + ":\\s+(\\d+)", "mu"));
    assert(match, name);
    return Number(match[1]);
  };
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return {
    rssKiB: field(status, "VmRSS"),
    hwmKiB: field(status, "VmHWM"),
    swapKiB: field(status, "VmSwap"),
    cpuTicks: Number(fields[11]) + Number(fields[12]),
    rchar: field(io, "rchar"),
    readBytes: field(io, "read_bytes"),
  };
}

function sample(child) {
  const parent = proc(process.pid),
    worker = proc(child.pid);
  return Object.fromEntries(Object.keys(parent).map((key) => [key, parent[key] + worker[key]]));
}

function percentile(values, p) {
  return [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];
}

function timings(values) {
  return { p50: percentile(values, 0.5), p95: percentile(values, 0.95), raw: values };
}

function verifyOriginal(client, hit, i) {
  const original = client.original(hit);
  assert.equal(original.path, hit.sourceId + extensions[i]);
  if (i === 0) assert(original.text.includes(hit.excerpt));
  else
    assert.deepEqual(
      { profile: original.profile, locator: original.locator },
      { profile: hit.profile, locator: hit.locator },
    );
}

async function observeTrial(t, mixed, f) {
  const queries = ["b000000", "b000001", "b000002"].map(term);
  const expected = queries.map((query) => cli(f, "public", query, mixed));
  assert.deepEqual(
    expected.map((result) => result.hits.length),
    mixed ? [1, 1, 1] : [1, 0, 0],
  );
  const clockHz = Number(execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }));
  const baseline = proc(process.pid);
  const start = performance.now();
  const binding = bindingFor(f.root, "public", mixed);
  const child = launch(t, binding);
  const client = bindObservedChild(child, binding);
  try {
    await client.ready;
    const readyMs = performance.now() - start;
    const idle = sample(child);
    let sampledPeakRssKiB = idle.rssKiB;
    const updatePeak = () => {
      const now = sample(child);
      assert.equal(now.swapKiB, baseline.swapKiB);
      sampledPeakRssKiB = Math.max(sampledPeakRssKiB, now.rssKiB);
      return now;
    };
    for (const query of queries) await client.search(query);
    const before = updatePeak();
    const search = [[], [], []],
      original = [[], [], []];
    for (let n = 0; n < 100; n++) {
      const i = n % 3,
        at = performance.now();
      const result = await client.search(queries[i]);
      search[i].push(performance.now() - at);
      assert.deepEqual(result, expected[i]);
      updatePeak();
    }
    const afterSearch = updatePeak();
    for (let n = 0; n < 30; n++) {
      const i = mixed ? n % 3 : 0;
      const { hits } = await client.search(queries[i]);
      const at = performance.now();
      verifyOriginal(client, hits[0], i);
      original[i].push(performance.now() - at);
      updatePeak();
    }
    const after = updatePeak();
    await client.close();
    const cleanupAt = performance.now();
    const closedDb = dbBytes(f.db);
    rmSync(f.root, { recursive: true });
    const delta = (a, b) => ({
      cpuMs: ((b.cpuTicks - a.cpuTicks) * 1000) / clockHz,
      readChars: b.rchar - a.rchar,
      storageReadBytes: b.readBytes - a.readBytes,
    });
    t.diagnostic(
      "OBSERVED_MIXED_RESOURCE " +
        JSON.stringify({
          runtime: actualRuntime(),
          mixed,
          manifest: f.manifest,
          sources: f.catalog.length,
          originalBytes: f.catalog.length * MAX_SOURCE_BYTES,
          typedEvidenceBytes: text("b000001").length,
          extractorsDuringBuild: f.extractions,
          baseline,
          readyMs,
          idle,
          sampledPeakRssKiB,
          hwmSumKiB: after.hwmKiB,
          search: search.map(timings),
          combinedSearch: timings(search.flat()),
          original: original.map((values) => (values.length ? timings(values) : null)),
          warmSearch: delta(before, afterSearch),
          navigationIncludingRequery: delta(afterSearch, after),
          closedDb,
          cleanupMs: performance.now() - cleanupAt,
        }),
    );
  } finally {
    client.revoke();
    await client.exited;
  }
}

test("bounded mixed/legacy observed transport resource trial", async (t) => {
  assert(supportedRuntime(), "exact pinned runtime required");
  assert(["legacy", "mixed"].includes(process.argv[2]));
  await observeTrial(t, process.argv[2] === "mixed", fixture(t));
});
