import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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
