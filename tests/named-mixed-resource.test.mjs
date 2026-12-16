import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { collectResourceExtractionReceipt } from "./support/markdown-maintenance.mjs";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { persistentNamedMixedView } from "../core/fixture-lifecycle.mjs";
import {
  refreshChangedNamedMixed,
  refreshNamedMixedPilot,
  searchNamedMixedPilot,
} from "../tools/markdown-pilot.mjs";
import { supportedRuntime, MAX_REQUEST_BYTES } from "../tools/fixture-child-protocol.mjs";
import { mixedSearchCliAsync } from "./support/named-mixed-pilot.mjs";
import { checkNamedRepresentative } from "./support/named-mixed-representative.mjs";
import { driverIntervals } from "./support/p1-resource-measure.mjs";
import { createObservedSearchModal } from "../plugin/synthetic/observed-search-modal.cjs";
import { Modal } from "./support/modal-test-double.mjs";
import {
  canonicalResourceSnapshot,
  checkExtractionCounts,
  checkResourceCatalog,
  checkResourceCoverage,
  checkResourceHit,
  resourceQuery,
  resourceSummary,
  searchResourceModal,
} from "./support/named-mixed-resource-oracle.mjs";
import {
  marker,
  resourcePath,
  resourceInput,
  resourceFixture,
  verifyResourceInputs,
  pdfResource,
  docxResource,
  registerResourceOwner,
  cleanupResourceRoot,
  cleanupResourceTrial,
} from "./support/named-mixed-resource.mjs";

test("resource fixture is frozen and synthetic adapters reject unapproved bytes", async (t) => {
  assert.throws(() => resourceFixture(101));
  assert.throws(() => resourceInput(-1));
  assert.throws(() => resourceInput(10000));
  assert.throws(() => pdfResource(resourceInput(2)));
  assert.throws(() => docxResource(Buffer.from("invalid")));
  const f = resourceFixture(100);
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const path = join(f.sources, resourcePath(1));
  const before = readFileSync(path);
  const changed = Buffer.from(before);
  changed[100] = 65;
  assert.throws(() => pdfResource(changed));
  writeFileSync(path, changed);
  assert.throws(() => verifyResourceInputs(f));
  writeFileSync(path, before);
  assert.equal(verifyResourceInputs(f), f.manifest);
  const view = persistentNamedMixedView(f.db, "public", { create: true });
  view.close();
  const calls = [0, 0];
  const adapters = {
    pdfExtractor(raw) {
      calls[0]++;
      return pdfResource(raw);
    },
    docxExtractor(raw) {
      calls[1]++;
      return docxResource(raw);
    },
  };
  const result = refreshNamedMixedPilot(f.root, adapters);
  assert.equal(result.changes.processed, 100);
  assert.deepEqual(result.summary, resourceSummary(100));
  checkExtractionCounts([calls], 100, 1);
  assert.throws(() => checkExtractionCounts([[34, 33]], 100, 1));
  assert.throws(() => checkExtractionCounts([null], 100, 1));
  checkResourceCatalog(f);
  const input = JSON.stringify(resourceQuery(marker(1)));
  await assert.rejects(mixedSearchCliAsync(f.root, "x".repeat(MAX_REQUEST_BYTES + 1)));
  if (supportedRuntime()) {
    assert.deepEqual(
      JSON.parse(await mixedSearchCliAsync(f.root, input)),
      searchNamedMixedPilot(f.root, resourceQuery(marker(1))),
    );
    await assert.rejects(mixedSearchCliAsync(f.root, "{}"));
  } else {
    await assert.rejects(mixedSearchCliAsync(f.root, input));
  }
  const snapshot = canonicalResourceSnapshot(f);
  for (const i of [0, 1, 2, 99]) {
    const { hits, summary } = searchNamedMixedPilot(f.root, resourceQuery(marker(i)));
    const hit = checkResourceHit(hits, i);
    assert.deepEqual(summary, resourceSummary(100));
    assert.throws(() => checkResourceHit([{ ...hit, excerpt: "wrong" }], i));
    if (i % 3 === 0) assert.throws(() => checkResourceHit([{ ...hit, start: 19 }], i));
    else
      assert.throws(() =>
        checkResourceHit([{ ...hit, locator: { ...hit.locator, kind: "wrong" } }], i),
      );
  }
  // Real modal validation/rendering, using the canonical API in-process on development
  // Node. No admission override, child or pinned runtime claim.
  const queries = [];
  const modal = createObservedSearchModal(
    Modal,
    {},
    {
      mixed: true,
      searchMode: "named-mixed",
      ready: Promise.resolve(),
      async search(query) {
        queries.push(query);
        return searchNamedMixedPilot(f.root, query);
      },
    },
  );
  modal.open();
  const ordinary = await searchResourceModal(modal, marker(1));
  checkResourceHit(ordinary, 1);
  checkResourceCoverage(modal.coverage.textContent, 100);
  assert.throws(() =>
    checkResourceCoverage(modal.coverage.textContent.replace("partial: 33", "partial: 32"), 100),
  );
  checkResourceHit(await searchResourceModal(modal, marker(0), true), 0);
  assert.deepEqual(await searchResourceModal(modal, marker(1), true), []);
  assert.deepEqual(await searchResourceModal(modal, marker(1)), ordinary);
  assert.deepEqual(queries, [
    resourceQuery(marker(1)),
    resourceQuery(marker(0), true),
    resourceQuery(marker(1), true),
    resourceQuery(marker(1)),
  ]);
  const md = join(f.sources, resourcePath(0));
  const edited = Buffer.from(resourceInput(0).toString().replace(marker(0), "UPDATED-000000"));
  writeFileSync(md, edited);
  assert.deepEqual(
    refreshChangedNamedMixed(f.root, { paths: [resourcePath(0)] }, adapters).changes,
    { processed: 1, unchanged: 0 },
  );
  checkResourceHit(
    await searchResourceModal(modal, "UPDATED-000000"),
    0,
    undefined,
    edited,
    "UPDATED-000000",
  );
  writeFileSync(md, resourceInput(0));
  refreshChangedNamedMixed(f.root, { paths: [resourcePath(0)] }, adapters);
  checkExtractionCounts([calls], 100, 1);
  assert.deepEqual(canonicalResourceSnapshot(f), snapshot);
  assert.equal(verifyResourceInputs(f), f.manifest);
});

// Exercise the fixed telemetry pipe itself without executing the pinned witness.
test("resource extraction receipt is bounded and collected before process retirement", async () => {
  for (const [payload, code, expected] of [
    ["[33,33]", 0, [33, 33]],
    ["[33,33]", 1, null],
    ["[33,", 0, null],
    ["", 0, null],
    [" ".repeat(128) + "[33,33]", 0, null],
  ]) {
    const receipts = [];
    const child = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        'import {writeSync} from "node:fs"; writeSync(3, ' +
          JSON.stringify(payload) +
          "); process.exitCode = " +
          code,
      ],
      { env: {}, stdio: ["ignore", "ignore", "ignore", "pipe"] },
    );
    collectResourceExtractionReceipt(child, receipts);
    await once(child, "close");
    assert.deepEqual(receipts, [expected]);
  }
});

test("10k resource authority is the frozen exact prefix extension", () => {
  const digest = createHash("sha256");
  for (let i = 0; i < 10000; i++) {
    const raw = resourceInput(i);
    assert.equal(raw.length, 3000);
    digest.update(resourcePath(i) + "\0" + createHash("sha256").update(raw).digest("hex") + "\n");
  }
  assert.equal(
    digest.digest("hex"),
    "e80805553934eda4a413b012a0673a6aa8e241d8faa6b410b3d9e9f280558d93",
  );
  assert.equal(pdfResource(resourceInput(9997)).units[0].excerpt, marker(9997));
  assert.equal(docxResource(resourceInput(9998)).units[0].excerpt, marker(9998));
});

test("continuous driver intervals retain long boundary gaps and do not invent short-phase p95", () => {
  const lag = driverIntervals(0);
  lag.phase("a");
  lag.sample(10);
  lag.sample(20);
  lag.phase(null);
  lag.phase("b");
  lag.sample(145);
  lag.sample(155);
  lag.phase(null);
  lag.phase("b");
  lag.sample(165);
  for (let i = 1; i <= 20; i++) lag.sample(165 + i * 10);
  const result = lag.report();
  assert.deepEqual(result.groups.a, { samples: 1, p95Ms: null, maxMs: 10 });
  assert.deepEqual(result.groups.boundary, { samples: 3, p95Ms: null, maxMs: 125 });
  assert.deepEqual(result.groups.b, { samples: 21, p95Ms: 10, maxMs: 10 });
  assert.deepEqual(result.all, { samples: 25, p95Ms: 10, maxMs: 125 });
  assert.equal(result.longCount, 1);
  assert.deepEqual(result.longestOver100Ms, [{ ms: 125, from: "a", to: "b", label: "boundary" }]);
  assert.throws(() => lag.sample(100));
});

test("driver interval evidence counts all strict threshold exceedances and bounds examples", () => {
  const lag = driverIntervals(0);
  lag.phase("a");
  lag.sample(100);
  let at = 100;
  for (let ms = 101; ms <= 140; ms++) {
    at += ms;
    lag.sample(at);
  }
  lag.phase(null);
  const r = lag.report(at + 7);
  assert.equal(r.all.samples, 41);
  assert.equal(r.longCount, 40);
  assert.equal(r.longestOver100Ms.length, 32);
  assert.equal(r.longestOver100Ms[0].ms, 140);
  assert.equal(r.longestOver100Ms.at(-1).ms, 109);
  assert.deepEqual(r.terminalPartial, { ms: 7, from: "a", to: null });
  assert.throws(() => lag.report(at - 1));
});

function paired(first, second) {
  return (error) =>
    error instanceof AggregateError &&
    error.errors.length === 2 &&
    error.errors[0] === first &&
    error.errors[1] === second;
}

function ownedRoot(t) {
  const root = mkdtempSync("/tmp/okp-resource-cleanup-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root };
}

test("failed resource preparation preserves the primary error and a failed cleanup", (t) => {
  const primary = Error("source setup failed"),
    cleanup = Error("root removal failed");
  for (const failCleanup of [false, true]) {
    let root;
    assert.throws(
      () =>
        resourceFixture(100, {
          createSources(path) {
            root = dirname(path);
            t.after(() => rmSync(root, { recursive: true, force: true }));
            throw primary;
          },
          removeRoot: failCleanup
            ? (path) => {
                assert.equal(path, root);
                throw cleanup;
              }
            : undefined,
        }),
      failCleanup ? paired(primary, cleanup) : (error) => error === primary,
    );
    assert.equal(existsSync(root), failCleanup);
  }
});

test("registration transfers ownership only on success and preserves retirement failures", async () => {
  const primary = Error("registration failed"),
    cleanup = Error("writer retirement failed");
  let closed = 0;
  const operations = {
    async close() {
      closed++;
    },
  };
  const registration = {};
  assert.equal(await registerResourceOwner(operations, () => registration), registration);
  assert.equal(closed, 0);
  const register = () => {
    throw primary;
  };
  await assert.rejects(registerResourceOwner(operations, register), (error) => error === primary);
  assert.equal(closed, 1);
  await assert.rejects(
    registerResourceOwner(
      {
        async close() {
          throw cleanup;
        },
      },
      register,
    ),
    paired(primary, cleanup),
  );
});

for (const rejected of [false, true]) {
  test(`transferred registration receipt ${rejected ? "rejects and preserves" : "resolves before removing"} scratch`, async (t) => {
    const f = ownedRoot(t);
    const retirement = Error("writer retirement failed");
    const release = Promise.withResolvers();
    const primary = Object.assign(Error("PILOT_UNAVAILABLE"), { retirement: release.promise });
    let closes = 0,
      cleanupCalls = 0,
      finished = false;
    const operations = {
      async close() {
        closes++;
      },
    };
    async function trial() {
      let failure;
      try {
        await registerResourceOwner(operations, () => {
          throw primary;
        });
      } catch (error) {
        failure = error;
      }
      await cleanupResourceTrial(
        f,
        undefined,
        (name, task) => {
          assert.equal(name, "cleanupRoot");
          cleanupCalls++;
          return task();
        },
        failure,
      );
    }
    const result = assert
      .rejects(trial(), rejected ? paired(primary, retirement) : (error) => error === primary)
      .then(() => {
        finished = true;
      });
    await new Promise((resolve) => setImmediate(resolve));
    assert(existsSync(f.root));
    assert.deepEqual([closes, cleanupCalls, finished], [0, 0, false]);
    if (rejected) release.reject(retirement);
    else release.resolve();
    await result;
    assert.equal(existsSync(f.root), rejected);
    assert.deepEqual([closes, cleanupCalls, finished], [0, rejected ? 0 : 1, true]);
  });
}

test("root cleanup fallback preserves the original and aggregates a distinct removal failure", async (t) => {
  const primary = Error("cleanup phase failed"),
    fallback = Error("fallback removal failed");
  const phase = async (name) => {
    assert.equal(name, "cleanupRoot");
    throw primary;
  };
  const first = ownedRoot(t);
  await assert.rejects(cleanupResourceRoot(first, phase), (error) => error === primary);
  assert(!existsSync(first.root));
  const second = ownedRoot(t);
  await assert.rejects(
    cleanupResourceRoot(second, phase, (path) => {
      assert.equal(path, second.root);
      throw fallback;
    }),
    paired(primary, fallback),
  );
  assert(existsSync(second.root));
});

test("failed retirement preserves scratch and both trial failures; successful retirement precedes removal", async (t) => {
  const primary = Error("trial failed"),
    retirement = Error("owner not retired");
  const f = ownedRoot(t);
  const retired = Promise.withResolvers();
  let cleanupCalls = 0;
  const phase = async (name, task) => {
    assert.equal(name, "cleanupRoot");
    cleanupCalls++;
    return task();
  };
  const pending = cleanupResourceTrial(f, { dispose: () => retired.promise }, phase, primary);
  assert(existsSync(f.root));
  assert.equal(cleanupCalls, 0);
  retired.reject(retirement);
  await assert.rejects(pending, paired(primary, retirement));
  assert(existsSync(f.root));
  assert.equal(cleanupCalls, 0);
  await assert.rejects(
    cleanupResourceTrial(f, { async dispose() {} }, phase, primary),
    (error) => error === primary,
  );
  assert(!existsSync(f.root));
  assert.equal(cleanupCalls, 1);
});

test("trial cleanup-only failure is not hidden and never removes scratch after failed retirement", async (t) => {
  const f = ownedRoot(t);
  const failure = Error("retirement failed");
  await assert.rejects(
    cleanupResourceTrial(
      f,
      {
        async dispose() {
          throw failure;
        },
      },
      () => assert.fail("cleanup called"),
    ),
    (error) => error === failure,
  );
  assert(existsSync(f.root));
  await cleanupResourceTrial(f, undefined, (_name, task) => task());
  assert(!existsSync(f.root));
});

test("unretired registration failure never authorizes outer trial removal", async (t) => {
  const f = ownedRoot(t);
  const primary = Error("registration failed"),
    retirement = Error("retirement failed");
  let failure;
  await assert.rejects(
    registerResourceOwner(
      {
        async close() {
          throw retirement;
        },
      },
      () => {
        throw primary;
      },
    ),
    (error) => {
      failure = error;
      return paired(primary, retirement)(error);
    },
  );
  await assert.rejects(
    cleanupResourceTrial(f, undefined, () => assert.fail("cleanup called"), failure),
    (error) => error === failure,
  );
  assert(existsSync(f.root));
});

test("frozen representative Markdown oracle through strict named mixed search", () => {
  const result = checkNamedRepresentative(100);
  assert.equal(result.markdown.sources, 93);
  assert.equal(result.queries, 63);
});
