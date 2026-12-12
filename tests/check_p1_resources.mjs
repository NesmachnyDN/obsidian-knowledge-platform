// Public synthetic hosted characterization only; no host or real-Vault budget verdict.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { checkedRead, isFixtureId, sourceDigest } from "../core/lexical.mjs";
import { fixtureReader } from "../tools/fixture-search.mjs";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { gold, query } from "./support/p1a-oracle.mjs";

function checkManifest(read, sources, size) {
  assert.equal(sources.length, size);
  assert.equal(new Set(sources.map((source) => source.id)).size, size);
  const digest = createHash("sha256");
  let bytes = 0;
  for (const { id, scope } of sources) {
    assert(isFixtureId(id) && ["public", "restricted"].includes(scope));
    const raw = checkedRead(read, id);
    digest.update(id + ".md\0" + scope + "\0" + sourceDigest(raw) + "\n");
    bytes += raw.length;
  }
  assert.deepEqual({ sha256: digest.digest("hex"), bytes }, gold("manifest")[size]);
}

function cgroup() {
  const relative = readFileSync("/proc/self/cgroup", "utf8").trim().split("::")[1];
  assert(relative?.startsWith("/"));
  return "/sys/fs/cgroup" + relative;
}
function groupCounters(group) {
  const field = (name) => {
    const value = Number(readFileSync(join(group, name), "utf8").trim());
    assert(Number.isSafeInteger(value) && value >= 0);
    return value;
  };
  const cpu = readFileSync(join(group, "cpu.stat"), "utf8").match(/^usage_usec (\d+)$/mu);
  assert(cpu);
  return {
    cpuUs: Number(cpu[1]),
    memoryBytes: field("memory.current"),
    servicePeakBytes: field("memory.peak"),
    swapBytes: field("memory.swap.current"),
  };
}
function dbBytes(db) {
  return Object.fromEntries(
    ["", "-wal", "-shm"].map((suffix) => [
      suffix || "db",
      existsSync(db + suffix) ? statSync(db + suffix).size : 0,
    ]),
  );
}
function cleanupIndex(db) {
  for (const suffix of ["", "-wal", "-shm"]) rmSync(db + suffix, { force: true });
  assert.equal(
    Object.values(dbBytes(db)).reduce((a, b) => a + b, 0),
    0,
  );
}
function measure(group, db, phases, name, task) {
  const cpu = groupCounters(group);
  assert.equal(cpu.swapBytes, 0);
  const started = performance.now();
  const result = task();
  const wallMs = performance.now() - started;
  const after = groupCounters(group);
  assert.equal(after.swapBytes, 0);
  assert(after.cpuUs >= cpu.cpuUs);
  phases[name] = {
    wallMs,
    cgroupCpuMs: (after.cpuUs - cpu.cpuUs) / 1000,
    rssBytes: process.memoryUsage().rss,
    processPeakRssKiB: process.resourceUsage().maxRSS,
    cgroupMemoryBytes: after.memoryBytes,
    servicePeakBytes: after.servicePeakBytes,
    dbBytes: dbBytes(db),
  };
  return result;
}

function build(db, scope, entries, read) {
  const view = persistentFixtureView(db, scope, { create: true });
  try {
    for (const { id } of entries) {
      const raw = checkedRead(read, id);
      const stage = view.stage(id, sourceDigest(raw));
      assert.equal(
        view.replace(id, stage.generation, () => raw),
        true,
      );
    }
    return view;
  } catch (error) {
    view.close();
    throw error;
  }
}

function expectedHits(view, item) {
  const { term, predicate } = query(item);
  const hits = view.search(term, predicate);
  assert.deepEqual(
    hits.map(({ sourceId, id }) => sourceId + ":" + id),
    item[3],
  );
  return hits;
}
function checkGold(view, cases) {
  for (const item of cases) expectedHits(view, item);
}
function warmQueries(view, cases) {
  const rawMs = [];
  for (let i = 0; i < 100; i++) {
    const item = cases[i % cases.length];
    const start = performance.now();
    expectedHits(view, item);
    rawMs.push(performance.now() - start);
  }
  const sorted = [...rawMs].sort((a, b) => a - b);
  return { rawMs, p50Ms: sorted[49], p95Ms: sorted[94] };
}
function coldCli(db, scope, item) {
  const request = { action: "search", scope, ...query(item) };
  const hits = JSON.parse(
    execFileSync(process.execPath, ["tools/fixture-lifecycle.mjs", "--synthetic-db", db], {
      input: JSON.stringify(request),
      timeout: 10000,
      stdio: ["pipe", "pipe", "pipe"],
    }),
  );
  assert.deepEqual(
    hits.map(({ sourceId, id }) => sourceId + ":" + id),
    item[3],
  );
}
function updateAndDelete(view, root, scope, read, timing) {
  const id = scope === "public" ? "b000042" : "b000043";
  const file = join(root, id + ".md");
  const original = checkedRead(read, id);
  const oldMarker = "BG-" + id.slice(1);
  const newMarker = "UPD-" + oldMarker;
  const originalText = original.toString("utf8");
  assert(original.length >= 1024 && original.length <= 4096);
  const units = view.describe(id).units;
  assert(units.length >= 1 && units.length <= 3);
  assert.deepEqual(
    view.search(oldMarker).map((hit) => [hit.sourceId, hit.id]),
    [[id, "h1"]],
  );
  assert.equal(originalText.split(oldMarker).length, 2);
  const next = Buffer.from(originalText.replace(oldMarker, newMarker));
  assert(next.length <= 4096);
  let generation;
  try {
    timing("update", () => {
      writeFileSync(file, next);
      generation = view.stage(id, sourceDigest(next)).generation;
      assert.deepEqual(view.search(oldMarker), []);
      assert.equal(view.replace(id, generation, read), true);
      const hits = view.search(newMarker);
      assert.equal(hits.length, 1);
      assert.equal(hits[0].sourceId, id);
      assert.equal(hits[0].id, "h1");
      assert.equal(hits[0].revision, sourceDigest(next));
      assert.equal(next.subarray(hits[0].start, hits[0].end).toString(), hits[0].excerpt);
    });
    timing("delete", () => {
      assert.equal(view.remove(id, generation), true);
      assert.deepEqual(view.search(newMarker), []);
    });
  } finally {
    writeFileSync(file, original);
  }
}

function trial(root, sources, scope, size, number) {
  const read = fixtureReader(root);
  checkManifest(read, sources, size);
  const cases = gold("oracle").cases.filter((row) => row[1] === scope);
  const entries = sources.filter((row) => row.scope === scope);
  const scratch = mkdtempSync(join(tmpdir(), "okp-resource-"));
  const db = join(scratch, "fixture.sqlite");
  const group = cgroup();
  const phases = {};
  const initial = groupCounters(group);
  assert.equal(initial.swapBytes, 0);
  const baselineRssBytes = process.memoryUsage().rss;
  const timing = (name, task) => measure(group, db, phases, name, task);
  let view;
  try {
    view = timing("build", () => build(db, scope, entries, read));
    timing("gold", () => checkGold(view, cases));
    const warm = timing("warm", () => warmQueries(view, cases));
    view.close();
    view = undefined;
    timing("coldCliFirstQuery", () => coldCli(db, scope, cases[0]));
    view = timing("open", () => persistentFixtureView(db, scope));
    timing("firstQuery", () => expectedHits(view, cases[0]));
    updateAndDelete(view, root, scope, read, timing);
    timing("integrity", () => assert.equal(view.integrity(), true));
    view.close();
    view = undefined;
    timing("retireBeforeRebuild", () => cleanupIndex(db));
    view = timing("rebuild", () => build(db, scope, entries, read));
    timing("rebuiltGold", () => checkGold(view, cases));
    timing("rebuiltIntegrity", () => assert.equal(view.integrity(), true));
    view.close();
    view = undefined;
    const closedDb = dbBytes(db);
    timing("cleanup", () => cleanupIndex(db));
    const final = groupCounters(group);
    checkManifest(read, sources, size);
    console.log(
      "RESOURCE_TRIAL",
      JSON.stringify({
        size,
        scope,
        number,
        admitted: entries.length,
        judgments: cases.length,
        baselineRssBytes,
        closedDb,
        phases,
        warm,
        aggregateCgroupCpuMs: (final.cpuUs - initial.cpuUs) / 1000,
        servicePeakBytes: final.servicePeakBytes,
        swapBytes: final.swapBytes,
      }),
    );
  } finally {
    view?.close();
    rmSync(scratch, { recursive: true, force: true });
  }
}

const [root, plan, sizeText, scope, numberText] = process.argv.slice(2);
assert(supportedRuntime());
const size = Number(sizeText),
  number = Number(numberText);
assert([100, 1000, 10000].includes(size));
assert(["public", "restricted"].includes(scope));
assert([1, 2, 3].includes(number));
trial(root, JSON.parse(readFileSync(plan)), scope, size, number);
