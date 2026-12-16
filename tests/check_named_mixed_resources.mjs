// Opt-in hosted characterization. No actual Obsidian, native extraction or real Vault.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay, setImmediate as turn } from "node:timers/promises";
import { registerManagedNamedMixedPilot } from "../plugin/synthetic/observed-pilot.cjs";
import { persistentNamedMixedView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { MIXED_COORDINATES } from "../core/source-coordinates.mjs";
import { actualRuntime, supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { startObservedNamedMixedFixture } from "../tools/fixture-current-client.mjs";
import { bindNamedMixedMaintenance } from "../tools/internal/markdown-maintenance.mjs";
import { hostHarness } from "./support/pilot-host-harness.mjs";
import { startMixedResourceMaintenancePeer } from "./support/markdown-maintenance.mjs";
import { mixedSearchCliAsync } from "./support/named-mixed-pilot.mjs";
import { discardDerived } from "./support/markdown-pilot.mjs";
import {
  marker,
  resourcePath,
  resourceId,
  resourceInput,
  resourceFixture,
  verifyResourceInputs,
} from "./support/named-mixed-resource.mjs";
import {
  canonicalResourceSnapshot,
  checkResourceCatalog,
  checkExtractionCounts,
  checkResourceHit as checkHit,
  checkResourceCoverage,
  resourceSummary,
  resourceQuery,
  searchResourceModal,
} from "./support/named-mixed-resource-oracle.mjs";
import { cgroup, groupCounters, dbBytes, driverIntervals } from "./support/p1-resource-measure.mjs";

function openIndex(f, create = false) {
  return persistentNamedMixedView(f.db, "public", { create });
}
function integrity(f) {
  const view = openIndex(f);
  try {
    assert(view.integrity());
    assert.equal(view.indexedSources().length, f.size);
  } finally {
    view.close();
  }
}
async function managed(f, receipts) {
  const h = hostHarness(f),
    sessions = [],
    selected = [];
  const operations = bindNamedMixedMaintenance(f.root, () =>
    startMixedResourceMaintenancePeer(f.root, receipts),
  );
  let registration, lastSessionSearch;
  let searchSequence = 0;
  try {
    registration = registerManagedNamedMixedPilot(
      h.CaptureModal,
      h.plugin,
      f.root,
      () => {
        const session = startObservedNamedMixedFixture(f.root);
        sessions.push(session);
        return {
          ...session,
          async search(query) {
            const at = performance.now(),
              cpu = process.cpuUsage();
            const result = await session.search(query);
            const delta = process.cpuUsage(cpu);
            lastSessionSearch = {
              sequence: ++searchSequence,
              wallMs: performance.now() - at,
              parentCpuUs: delta.user + delta.system,
            };
            return result;
          },
        };
      },
      operations,
      (target) => {
        const revision = sourceDigest(readFileSync(join(f.sources, target.path)));
        let retired = false;
        return {
          ready: Promise.resolve({
            ...target,
            revision,
            select(locator) {
              assert(!retired);
              selected.push({ ...target, locator });
            },
          }),
          retire() {
            retired = true;
            return true;
          },
        };
      },
    );
  } catch (error) {
    // Bind failed before the caller obtained ownership; retire the writer.
    try {
      await operations.close();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "registration and retirement failed");
    }
    throw error;
  }
  return {
    h,
    selected,
    async open() {
      const count = sessions.length;
      await h.commands[0].callback();
      assert.equal(sessions.length, count + 1);
      await sessions.at(-1).ready;
      assert(!h.modal.closed);
    },
    async retired() {
      assert(h.modal.closed);
      await sessions.at(-1).exited;
      await turn();
    },
    search: (term, property = false) => searchResourceModal(h.modal, term, property),
    sessionSearch: () => lastSessionSearch,
    event: (name, path) => h.handlers.get(name)({ path }),
    async dispose() {
      await registration.dispose();
      await Promise.all(sessions.map((s) => s.exited));
    },
  };
}

function timing(fixture) {
  const group = cgroup(),
    phases = {};
  const initial = groupCounters(group);
  assert.equal(initial.swapBytes, 0);
  const lag = driverIntervals(performance.now());
  const timer = setInterval(() => lag.sample(performance.now()), 10);
  async function phase(name, task) {
    lag.phase(name);
    console.log("COMPOSED_PHASE " + name + " START");
    try {
      const before = groupCounters(group),
        at = performance.now();
      const result = await task();
      const wallMs = performance.now() - at,
        after = groupCounters(group);
      assert(after.cpuUs >= before.cpuUs && after.swapBytes === 0);
      phases[name] = {
        wallMs,
        cpuBeforeUs: before.cpuUs,
        cpuAfterUs: after.cpuUs,
        cgroupCpuMs: (after.cpuUs - before.cpuUs) / 1000,
        cgroupMemoryBytes: after.memoryBytes,
        servicePeakBytes: after.servicePeakBytes,
        swapBytes: after.swapBytes,
        parentRssBytes: process.memoryUsage().rss,
        db: fixture() ? dbBytes(fixture().db) : null,
      };
      console.log("COMPOSED_PHASE " + name + " OK");
      return result;
    } catch (error) {
      console.log("COMPOSED_PHASE " + name + " FAIL");
      throw error;
    } finally {
      lag.phase(null);
    }
  }
  return {
    initial,
    phases,
    phase,
    final: () => groupCounters(group),
    async stop() {
      // Observe the last synchronous/boundary interval before retiring the timer.
      try {
        await delay(20);
      } finally {
        clearInterval(timer);
      }
      return lag.report(performance.now());
    },
  };
}

async function cliParity(f, term, property, hits, cliWaits) {
  const at = performance.now();
  const stdout = await mixedSearchCliAsync(f.root, JSON.stringify(resourceQuery(term, property)));
  cliWaits.push({ term, property, wallMs: performance.now() - at });
  assert.deepEqual(JSON.parse(stdout), { summary: resourceSummary(f.size), hits });
}

async function gold(m, f, cliWaits) {
  const hits = [];
  for (const i of [0, 1, 2, f.size - 1]) {
    const found = await m.search(marker(i));
    hits.push(checkHit(found, i));
    checkResourceCoverage(m.h.modal.coverage.textContent, f.size);
    if (cliWaits) await cliParity(f, marker(i), false, found, cliWaits);
  }
  for (const [term, property, expected] of [
    ["ANCHOR-999999", false, []],
    [marker(0), true, [hits[0]]],
    [marker(1), true, []],
    [marker(1), false, [hits[1]]],
  ]) {
    const found = await m.search(term, property);
    assert.deepEqual(found, expected);
    checkResourceCoverage(m.h.modal.coverage.textContent, f.size);
    if (cliWaits) await cliParity(f, term, property, found, cliWaits);
  }
  return hits;
}

async function warm(m, size) {
  const rawMs = [],
    sessionSamples = [],
    hash = createHash("sha256");
  for (let i = 0; i < 3; i++) checkHit(await m.search(marker(i)), i);
  for (let j = 0; j < 100; j++) {
    const i = (j * 499 + 17) % size,
      at = performance.now();
    const previous = m.sessionSearch().sequence;
    const hits = await m.search(marker(i));
    const elapsed = performance.now() - at;
    rawMs.push(elapsed);
    const sample = m.sessionSearch();
    assert.equal(sample.sequence, previous + 1);
    assert(sample.wallMs <= elapsed);
    sessionSamples.push({
      wallMs: sample.wallMs,
      parentCpuUs: sample.parentCpuUs,
      outsideSessionMs: elapsed - sample.wallMs,
    });
    checkHit(hits, i);
    hash.update(JSON.stringify(hits));
  }
  const sorted = [...rawMs].sort((a, b) => a - b);
  return {
    rawMs,
    sessionSamples,
    p50Ms: sorted[49],
    p95Ms: sorted[94],
    maxMs: sorted[99],
    receipt: hash.digest("hex"),
  };
}

async function edit(m, f) {
  const path = resourcePath(0),
    file = join(f.sources, path);
  const original = resourceInput(0),
    changed = Buffer.from(original.toString().replace(marker(0), "UPDATED-000000"));
  const old = checkHit(await m.search(marker(0)), 0);
  const started = performance.now();
  writeFileSync(file, changed);
  m.event("modify", path);
  assert.deepEqual(m.h.modal.hits, []);
  await m.h.modal.select(old);
  assert.deepEqual(m.h.selected, []);
  checkHit(await m.search("UPDATED-000000"), 0, resourceId(0), changed, "UPDATED-000000");
  const updateToVisibleMs = performance.now() - started;
  assert.deepEqual(await m.search(marker(0)), []);
  writeFileSync(file, original);
  m.event("modify", path);
  checkHit(await m.search(marker(0)), 0);
  return updateToVisibleMs;
}

async function navigation(m) {
  for (const i of [1, 2, 0]) {
    const hit = checkHit(await m.search(marker(i)), i);
    await m.h.modal.select(hit);
    await m.retired();
    if (i)
      assert.deepEqual(m.selected.at(-1), {
        path: resourcePath(i),
        profile: hit.profile,
        locator: hit.locator,
      });
    else
      assert.deepEqual(m.h.selected.at(-1), {
        from: { line: 3, ch: 0 },
        to: { line: 3, ch: marker(0).length },
      });
    await m.open();
  }
}

async function deleteRestore(m, f) {
  const path = resourcePath(3),
    file = join(f.sources, path);
  rmSync(file);
  m.event("delete", path);
  await m.retired();
  await m.open();
  assert.deepEqual(await m.search(marker(3)), []);
  checkResourceCoverage(m.h.modal.coverage.textContent, f.size - 1);
  checkResourceCatalog(f, null);
  writeFileSync(file, resourceInput(3), { mode: 0o600 });
  m.event("create", path);
  await m.retired();
  await m.open();
  const hits = await m.search(marker(3));
  assert.equal(hits.length, 1);
  assert(MIXED_COORDINATES.id(hits[0].sourceId));
  assert.notEqual(hits[0].sourceId, resourceId(3));
  checkResourceCoverage(m.h.modal.coverage.textContent, f.size);
  checkResourceCatalog(f, hits[0].sourceId);
  return checkHit(hits, 3, hits[0].sourceId);
}

async function cleanupRoot(f, phase) {
  try {
    await phase("cleanupRoot", () => rmSync(f.root, { recursive: true }));
  } catch (error) {
    try {
      if (existsSync(f.root)) rmSync(f.root, { recursive: true });
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "root cleanup and fallback failed");
    }
    throw error;
  }
  assert(!existsSync(f.root));
}

async function trial(size) {
  let f, m, result, failure, cleanupFailure, lag;
  const start = new Date().toISOString(),
    at = performance.now();
  const measure = timing(() => f),
    { phase } = measure,
    receipts = [],
    cliWaits = [];
  try {
    await phase("fixtureGeneration", () => {
      f = resourceFixture(size);
    });
    m = await phase("initialBuildAndReady", async () => {
      openIndex(f, true).close();
      m = await managed(f, receipts);
      await m.open();
      return m;
    });
    const before = await phase("initialCanonicalSnapshot", () => {
      checkResourceCatalog(f);
      checkExtractionCounts(receipts, size, 1);
      return canonicalResourceSnapshot(f);
    });
    assert.equal(before.sources.length, size - Math.ceil(size / 3));
    const first = await phase("firstQuery", () => m.search(marker(0)));
    checkHit(first, 0);
    await phase("coldCli", () => cliParity(f, marker(0), false, first, cliWaits));
    const expected = await phase("goldAndCliParity", () => gold(m, f, cliWaits));
    const queries = await phase("warmWithWarmups", () => warm(m, size));
    const updateToVisibleMs = await phase("selectedEditAndRestore", () => edit(m, f));
    await phase("navigationAndReopen", () => navigation(m));
    const restored = await phase("deleteRestoreAndReopen", () => deleteRestore(m, f));
    const catalogue = readFileSync(f.catalog);
    await phase("retire", () => m.dispose());
    m = undefined;
    await phase("integrityBeforeRebuild", () => {
      integrity(f);
      assert.deepEqual(canonicalResourceSnapshot(f), before);
      checkExtractionCounts(receipts, size, 1);
    });
    await phase("discardDerived", () => discardDerived(f));
    assert.deepEqual(dbBytes(f.db), { db: 0, "-wal": 0, "-shm": 0 });
    await phase("rebuildAndReady", async () => {
      openIndex(f, true).close();
      m = await managed(f, receipts);
      await m.open();
    });
    await phase("rebuiltGold", async () => {
      assert.deepEqual(await gold(m, f), expected);
      assert.deepEqual(await m.search(marker(3)), [restored]);
      assert.deepEqual(readFileSync(f.catalog), catalogue);
      checkExtractionCounts(receipts, size, 2);
    });
    await phase("finalRetire", () => m.dispose());
    m = undefined;
    const finalManifest = await phase("rebuiltIntegrityAndManifest", () => {
      integrity(f);
      canonicalResourceSnapshot(f);
      return verifyResourceInputs(f);
    });
    await phase("cleanupDerived", () => discardDerived(f));
    assert.deepEqual(dbBytes(f.db), { db: 0, "-wal": 0, "-shm": 0 });
    result = {
      runtime: actualRuntime(),
      size,
      manifest: f.manifest,
      finalManifest,
      start,
      updateToVisibleMs,
      queries,
      cliWaits,
      extractionReceipts: receipts,
    };
  } catch (error) {
    failure = error;
  } finally {
    try {
      // Only remove owned scratch after every owner has retired.
      await m?.dispose();
      if (f) await cleanupRoot(f, phase);
    } catch (cleanupError) {
      cleanupFailure = cleanupError;
    } finally {
      lag = await measure.stop();
    }
  }
  if (failure && cleanupFailure)
    throw new AggregateError([failure, cleanupFailure], "trial and cleanup failed");
  if (failure) throw failure;
  if (cleanupFailure) throw cleanupFailure;
  const final = measure.final(),
    wallMs = performance.now() - at;
  const cgroupCpuMs = (final.cpuUs - measure.initial.cpuUs) / 1000;
  const phasedCpuMs = Object.values(measure.phases).reduce((sum, p) => sum + p.cgroupCpuMs, 0);
  assert(cgroupCpuMs >= phasedCpuMs - 0.001 && final.swapBytes === 0);
  console.log(
    "COMPOSED_MIXED_RESOURCE " +
      JSON.stringify({
        ...result,
        end: new Date().toISOString(),
        initial: measure.initial,
        final,
        wallMs,
        cgroupCpuMs,
        phasedCpuMs,
        unallocatedCpuMs: cgroupCpuMs - phasedCpuMs,
        finalParentRssBytes: process.memoryUsage().rss,
        driverIntervals: lag,
        phases: measure.phases,
        cleanup: true,
      }),
  );
}

assert(supportedRuntime(), "exact pinned runtime required");
assert.equal(process.argv.length, 3);
const size = Number(process.argv[2]);
assert([100, 1000, 10000].includes(size) && String(size) === process.argv[2]);
await trial(size);
