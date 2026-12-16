import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { collectResourceExtractionReceipt } from "./support/markdown-maintenance.mjs";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { persistentNamedMixedView } from "../core/fixture-lifecycle.mjs";
import {
  refreshChangedNamedMixed,
  refreshNamedMixedPilot,
  searchNamedMixedPilot,
} from "../tools/markdown-pilot.mjs";
import { supportedRuntime, MAX_REQUEST_BYTES } from "../tools/fixture-child-protocol.mjs";
import { mixedSearchCliAsync } from "./support/named-mixed-pilot.mjs";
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
