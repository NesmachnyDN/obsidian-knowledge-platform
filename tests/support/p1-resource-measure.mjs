import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { checkedRead, sourceDigest } from "../../core/lexical.mjs";
import { query } from "./p1a-oracle.mjs";

export function cgroup() {
  const relative = readFileSync("/proc/self/cgroup", "utf8").trim().split("::")[1];
  assert(relative?.startsWith("/"));
  return "/sys/fs/cgroup" + relative;
}
function groupField(group, name) {
  const value = Number(readFileSync(join(group, name), "utf8").trim());
  assert(Number.isSafeInteger(value) && value >= 0);
  return value;
}
function groupCpu(group) {
  const cpu = readFileSync(join(group, "cpu.stat"), "utf8").match(/^usage_usec (\d+)$/mu);
  assert(cpu);
  const value = Number(cpu[1]);
  assert(Number.isSafeInteger(value) && value >= 0);
  return value;
}
export function groupCpuAndSwap(group) {
  return { cpuUs: groupCpu(group), swapBytes: groupField(group, "memory.swap.current") };
}
export function groupCounters(group) {
  return {
    cpuUs: groupCpu(group),
    memoryBytes: groupField(group, "memory.current"),
    servicePeakBytes: groupField(group, "memory.peak"),
    swapBytes: groupField(group, "memory.swap.current"),
  };
}
export function dbBytes(db) {
  return Object.fromEntries(
    ["", "-wal", "-shm"].map((suffix) => [
      suffix || "db",
      existsSync(db + suffix) ? statSync(db + suffix).size : 0,
    ]),
  );
}
export function cleanupIndex(db) {
  for (const suffix of ["", "-wal", "-shm"]) rmSync(db + suffix, { force: true });
  assert.equal(
    Object.values(dbBytes(db)).reduce((a, b) => a + b, 0),
    0,
  );
}
export function measure(group, db, phases, name, task) {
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

export function expectedHits(view, item) {
  const { term, predicate } = query(item);
  const hits = view.search(term, predicate);
  assert.deepEqual(
    hits.map(({ sourceId, id }) => sourceId + ":" + id),
    item[3],
  );
  return hits;
}
export function checkGold(view, cases) {
  for (const item of cases) expectedHits(view, item);
}
export function warmQueries(view, cases) {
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
export function coldCli(db, scope, item, plan) {
  const q = query(item);
  const request = plan
    ? {
        action: "current",
        scope,
        plan,
        query: { term: q.term, predicate: q.predicate ?? null, limit: 20 },
      }
    : { action: "search", scope, ...q };
  const mode = plan ? "--synthetic-current-db" : "--synthetic-db";
  const result = JSON.parse(
    execFileSync(process.execPath, ["tools/fixture-lifecycle.mjs", mode, db], {
      input: JSON.stringify(request),
      timeout: 10000,
      stdio: ["pipe", "pipe", "pipe"],
    }),
  );
  if (plan) assert.equal(result.summary.freshness.current, plan.sources.length);
  const hits = plan ? result.hits : result;
  assert.deepEqual(
    hits.map(({ sourceId, id }) => sourceId + ":" + id),
    item[3],
  );
}
export function updateAndDelete(view, root, scope, read, timing) {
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

export function startResourceTrial(db) {
  const group = cgroup();
  const phases = {};
  const initial = groupCounters(group);
  assert.equal(initial.swapBytes, 0);
  const baselineRssBytes = process.memoryUsage().rss;
  const timing = (name, task) => measure(group, db, phases, name, task);
  function finish(verify) {
    const closedDb = dbBytes(db);
    timing("cleanup", () => cleanupIndex(db));
    const final = groupCounters(group);
    verify();
    return {
      baselineRssBytes,
      closedDb,
      phases,
      aggregateCgroupCpuMs: (final.cpuUs - initial.cpuUs) / 1000,
      servicePeakBytes: final.servicePeakBytes,
      swapBytes: final.swapBytes,
    };
  }
  return { timing, finish };
}

// Continuous timer intervals, including observations straddling a phase
// boundary. Nominal 10 ms interval is included; this is not renderer input lag.
// The caller supplies monotonic timestamps and owns the one timer.
export function driverIntervals(start) {
  let phase = null,
    epoch = 0,
    last = { at: start, phase, epoch };
  const all = [],
    groups = new Map(),
    long = [];
  let longCount = 0;
  function sample(at) {
    assert(Number.isFinite(at) && at >= last.at);
    const ms = at - last.at;
    const label = phase !== null && last.epoch === epoch ? phase : "boundary";
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(ms);
    all.push(ms);
    if (ms > 100) {
      longCount++;
      // Keep bounded raw examples, including the worst observed interval.
      long.push({ ms, from: last.phase, to: phase, label });
      long.sort((a, b) => b.ms - a.ms);
      if (long.length > 32) long.pop();
    }
    last = { at, phase, epoch };
  }
  function stats(values) {
    const sorted = [...values].sort((a, b) => a - b);
    return {
      samples: sorted.length,
      p95Ms: sorted.length >= 20 ? sorted[Math.ceil(sorted.length * 0.95) - 1] : null,
      maxMs: sorted.at(-1) ?? null,
    };
  }
  return {
    phase(name) {
      phase = name;
      epoch++;
    },
    sample,
    report(at = last.at) {
      assert(Number.isFinite(at) && at >= last.at);
      return {
        terminalPartial: { ms: at - last.at, from: last.phase, to: phase },
        all: stats(all),
        groups: Object.fromEntries([...groups].map(([label, values]) => [label, stats(values)])),
        longCount,
        longestOver100Ms: [...long],
      };
    },
  };
}
