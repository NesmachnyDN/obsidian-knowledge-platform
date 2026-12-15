// Opt-in hosted characterization. No actual Obsidian, native extraction or real Vault.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { setTimeout as delay, setImmediate as turn } from "node:timers/promises";
import { registerManagedNamedMixedPilot } from "../plugin/synthetic/observed-pilot.cjs";
import { persistentNamedMixedView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { MIXED_COORDINATES } from "../core/source-coordinates.mjs";
import { PDF_PROFILE, DOCX_PROFILE } from "../core/extraction-profile.mjs";
import { actualRuntime, supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { startObservedNamedMixedFixture } from "../tools/fixture-current-client.mjs";
import { bindNamedMixedMaintenance } from "../tools/internal/markdown-maintenance.mjs";
import { hostHarness } from "./support/pilot-host-harness.mjs";
import { startMixedResourceMaintenancePeer } from "./support/markdown-maintenance.mjs";
import { mixedCli } from "./support/named-mixed-pilot.mjs";
import { discardDerived, q } from "./support/markdown-pilot.mjs";
import {
  marker,
  resourcePath,
  resourceId,
  resourceInput,
  resourceFixture,
  verifyResourceInputs,
  pdfResource,
  docxResource,
} from "./support/named-mixed-resource.mjs";
import { cgroup, groupCounters, dbBytes } from "./support/p1-resource-measure.mjs";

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
function binaryRows(f) {
  const db = new DatabaseSync(f.db, { readOnly: true });
  try {
    return db
      .prepare("SELECT * FROM source WHERE profile IN (?,?) ORDER BY id")
      .all(PDF_PROFILE, DOCX_PROFILE);
  } finally {
    db.close();
  }
}

async function managed(f) {
  const h = hostHarness(f),
    sessions = [],
    selected = [];
  const operations = bindNamedMixedMaintenance(f.root, () =>
    startMixedResourceMaintenancePeer(f.root),
  );
  let registration;
  try {
    registration = registerManagedNamedMixedPilot(
      h.CaptureModal,
      h.plugin,
      f.root,
      () => {
        const session = startObservedNamedMixedFixture(f.root);
        sessions.push(session);
        return session;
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
    await operations.close();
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
    async search(term, property = false) {
      h.modal.input.value = term;
      h.modal.filter.key.value = property ? "kind" : "";
      h.modal.filter.type.value = property ? "string" : "";
      h.modal.filter.value.value = property ? "adr" : "";
      await h.modal.search();
      assert(!h.modal.closed);
      assert.equal(
        h.modal.status.textContent,
        h.modal.hits.length ? "Select a result." : "No current matches.",
      );
      assert.equal(h.modal.results.children.length, h.modal.hits.length);
      return h.modal.hits;
    },
    event: (name, path) => h.handlers.get(name)({ path }),
    async dispose() {
      await registration.dispose();
      await Promise.all(sessions.map((s) => s.exited));
    },
  };
}

function checkHit(hits, i, id = resourceId(i), bytes = resourceInput(i)) {
  assert.equal(hits.length, 1);
  const [hit] = hits;
  assert.equal(hit.sourceId, id);
  assert.equal(hit.sourcePath, resourcePath(i));
  assert.equal(hit.revision, sourceDigest(bytes));
  assert.equal(hit.profile, [undefined, PDF_PROFILE, DOCX_PROFILE][i % 3]);
  if (i % 3 === 0) {
    assert.equal(bytes.subarray(hit.start, hit.end).toString("utf8"), hit.excerpt);
  } else {
    const expected = (i % 3 === 1 ? pdfResource(bytes) : docxResource(bytes)).units[0];
    assert.deepEqual(
      { id: hit.id, locator: hit.locator, excerpt: hit.excerpt },
      { id: expected.id, locator: expected.locator, excerpt: expected.excerpt },
    );
  }
  return hit;
}

function timing(f) {
  const group = cgroup(),
    phases = {};
  const initial = groupCounters(group);
  assert.equal(initial.swapBytes, 0);
  const lag = monitorEventLoopDelay({ resolution: 10 });
  async function phase(name, task) {
    lag.enable();
    try {
      await delay(20);
      lag.reset();
      const before = groupCounters(group),
        at = performance.now();
      const result = await task();
      const wallMs = performance.now() - at,
        after = groupCounters(group);
      assert(after.cpuUs >= before.cpuUs && after.swapBytes === 0);
      // Include a sampling turn after synchronous work; lag is a driver timer, not UI input.
      await delay(20);
      phases[name] = {
        wallMs,
        cgroupCpuMs: (after.cpuUs - before.cpuUs) / 1000,
        cgroupMemoryBytes: after.memoryBytes,
        servicePeakBytes: after.servicePeakBytes,
        swapBytes: after.swapBytes,
        parentRssBytes: process.memoryUsage().rss,
        db: dbBytes(f.db),
        lagSamples: lag.count,
        lagP95Ms: lag.percentile(95) / 1e6,
        lagMaxMs: lag.max / 1e6,
      };
      assert(lag.count > 0);
      return result;
    } finally {
      lag.disable();
    }
  }
  return { initial, phases, phase };
}

async function gold(m, size) {
  const hits = [];
  for (const i of [0, 1, 2, size - 1]) hits.push(checkHit(await m.search(marker(i)), i));
  assert.equal((await m.search("ANCHOR-999999")).length, 0);
  checkHit(await m.search(marker(0), true), 0);
  assert.deepEqual(await m.search(marker(1), true), []);
  assert.match(
    m.h.modal.coverage.textContent,
    new RegExp("Planned: " + size + "; excluded: 0; unplanned: 0", "u"),
  );
  assert.match(m.h.modal.coverage.textContent, new RegExp("current: " + size + "(?:,|\\.)", "u"));
  assert.match(m.h.modal.coverage.textContent, /incomplete within plan/u);
  return hits;
}

async function warm(m, size) {
  const rawMs = [],
    hash = createHash("sha256");
  for (let i = 0; i < 3; i++) checkHit(await m.search(marker(i)), i);
  for (let j = 0; j < 100; j++) {
    const i = (j * 499 + 17) % size,
      at = performance.now();
    const hits = await m.search(marker(i));
    rawMs.push(performance.now() - at);
    checkHit(hits, i);
    hash.update(JSON.stringify(hits));
  }
  const sorted = [...rawMs].sort((a, b) => a - b);
  return {
    rawMs,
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
  checkHit(await m.search("UPDATED-000000"), 0, resourceId(0), changed);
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
  assert.match(m.h.modal.coverage.textContent, new RegExp("Planned: " + (f.size - 1) + ";", "u"));
  writeFileSync(file, resourceInput(3), { mode: 0o600 });
  m.event("create", path);
  await m.retired();
  await m.open();
  const hits = await m.search(marker(3));
  assert.equal(hits.length, 1);
  assert(MIXED_COORDINATES.id(hits[0].sourceId));
  assert.notEqual(hits[0].sourceId, resourceId(3));
  return checkHit(hits, 3, hits[0].sourceId);
}

async function trial(size) {
  const f = resourceFixture(size);
  const measure = timing(f),
    { phase } = measure;
  let m, result;
  const start = new Date().toISOString();
  try {
    m = await phase("initialBuildAndReady", async () => {
      openIndex(f, true).close();
      const next = await managed(f);
      m = next;
      await next.open();
      return next;
    });
    const before = await phase("initialBinarySnapshot", () => binaryRows(f));
    assert.equal(before.length, size - Math.ceil(size / 3));
    const first = await phase("firstQuery", () => m.search(marker(0)));
    checkHit(first, 0);
    const expected = await phase("gold", () => gold(m, size));
    const queries = await phase("warmWithWarmups", () => warm(m, size));
    await phase("coldCli", () => {
      const cli = mixedCli(f.root, "--search-mixed", JSON.stringify(q(marker(0))));
      assert.equal(cli.status, 0, cli.stderr);
      assert.deepEqual(JSON.parse(cli.stdout).hits, first);
    });
    const updateToVisibleMs = await phase("selectedEditAndRestore", () => edit(m, f));
    await phase("navigationAndReopen", () => navigation(m));
    const restored = await phase("deleteRestoreAndReopen", () => deleteRestore(m, f));
    const catalogue = readFileSync(f.catalog);
    await phase("retire", () => m.dispose());
    m = undefined;
    await phase("integrityBeforeRebuild", () => integrity(f));
    assert.deepEqual(binaryRows(f), before);
    await phase("discardDerived", () => discardDerived(f));
    assert.deepEqual(dbBytes(f.db), { db: 0, "-wal": 0, "-shm": 0 });
    await phase("rebuildAndReady", async () => {
      openIndex(f, true).close();
      m = await managed(f);
      await m.open();
    });
    await phase("rebuiltGold", async () => {
      assert.deepEqual(await gold(m, size), expected);
      assert.deepEqual(await m.search(marker(3)), [restored]);
      assert.deepEqual(readFileSync(f.catalog), catalogue);
    });
    await phase("finalRetire", () => m.dispose());
    m = undefined;
    await phase("rebuiltIntegrity", () => integrity(f));
    const finalManifest = verifyResourceInputs(f);
    await phase("cleanupDerived", () => discardDerived(f));
    assert.deepEqual(dbBytes(f.db), { db: 0, "-wal": 0, "-shm": 0 });
    result = {
      runtime: actualRuntime(),
      size,
      manifest: f.manifest,
      finalManifest,
      start,
      end: new Date().toISOString(),
      initial: measure.initial,
      phases: measure.phases,
      updateToVisibleMs,
      queries,
    };
  } finally {
    // Do not remove the root before successful owner retirement. On failure,
    // the existing hosted service owns process-tree retirement and scratch.
    await m?.dispose();
    rmSync(f.root, { recursive: true });
  }
  assert(!existsSync(f.root));
  console.log("COMPOSED_MIXED_RESOURCE " + JSON.stringify({ ...result, cleanup: true }));
}

assert(supportedRuntime(), "exact pinned runtime required");
assert.equal(process.argv.length, 2);
await trial(1000);
