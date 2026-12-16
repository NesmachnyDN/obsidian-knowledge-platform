/** Test-only attribution; no instrumentation or changed authority in product paths. */
import assert from "node:assert/strict";
import { readNamedMixedView } from "../../core/fixture-lifecycle.mjs";
import { MIXED_COORDINATES } from "../../core/source-coordinates.mjs";
import { loadCatalog } from "../../tools/internal/markdown-catalog.mjs";
import { pilotPaths } from "../../tools/internal/named-pilot-paths.mjs";
import { currentPlan } from "../../tools/internal/named-pilot-reconcile.mjs";
import { observeNamedMixed } from "../../tools/markdown-inventory.mjs";
import { searchNamedMixedPilot } from "../../tools/markdown-pilot.mjs";
import { groupCpuAndSwap } from "./p1-resource-measure.mjs";

const peerFields = [
  "admissionUs",
  "nativeUs",
  "inventoryUs",
  "peerCpuUs",
  "waitedChildCpuUs",
  "mainWallUs",
];
const fields = ["wallUs", "parentCpuUs", "cgroupCpuUs", ...peerFields];
const elapsed = (start) => Math.round((performance.now() - start) * 1000);

export function nativeSample(kind, response, boundary) {
  assert(["pdf", "docx"].includes(kind));
  assert(response?.result && typeof response.result === "object");
  assert.deepEqual(Object.keys(response.timing).sort(), [...peerFields].sort());
  const sample = { ...boundary, ...response.timing };
  assert.deepEqual(Object.keys(sample).sort(), [...fields].sort());
  for (const value of Object.values(sample)) assert(Number.isSafeInteger(value) && value >= 0);
  assert(sample.mainWallUs <= sample.wallUs);
  assert(sample.admissionUs + sample.nativeUs + sample.inventoryUs <= sample.mainWallUs);
  if (kind === "pdf") assert.equal(sample.inventoryUs, 0);
  return sample;
}

export function summarizeNative(samples) {
  assert(samples.length > 0);
  const totals = Object.fromEntries(
    fields.map((field) => [field, samples.reduce((sum, sample) => sum + sample[field], 0)]),
  );
  const sorted = samples.map(({ wallUs }) => wallUs).sort((a, b) => a - b);
  return {
    calls: samples.length,
    totals,
    outsideMainWallUs: totals.wallUs - totals.mainWallUs,
    // Cgroup accounting is not a precise per-child clock; keep residual signed.
    cgroupResidualUs:
      totals.cgroupCpuUs - totals.parentCpuUs - totals.peerCpuUs - totals.waitedChildCpuUs,
    rawWallUs: samples.map(({ wallUs }) => wallUs),
    p50WallUs: sorted[Math.ceil(sorted.length * 0.5) - 1],
    p95WallUs: sorted[Math.ceil(sorted.length * 0.95) - 1],
  };
}

export function nativeAttribution(group, convert, checkpoint) {
  const calls = { pdf: [], docx: [] };
  return {
    convert(kind, raw) {
      assert(["pdf", "docx"].includes(kind));
      const samples = calls[kind];
      assert(samples.length < (kind === "pdf" ? 500 : 501), "adapter-count-limit");
      const before = groupCpuAndSwap(group);
      assert.equal(before.swapBytes, 0);
      const cpu = process.cpuUsage(),
        start = performance.now();
      const response = convert(kind, raw);
      const wallUs = elapsed(start),
        usage = process.cpuUsage(cpu);
      const after = groupCpuAndSwap(group);
      assert.equal(after.swapBytes, 0);
      const sample = nativeSample(kind, response, {
        wallUs,
        parentCpuUs: usage.user + usage.system,
        cgroupCpuUs: after.cpuUs - before.cpuUs,
      });
      samples.push(sample);
      const count = samples.length;
      const batchSize = count % 50 === 0 ? 50 : kind === "docx" && count === 501 ? 1 : 0;
      if (batchSize && checkpoint) {
        checkpoint({
          event: "adapterSamples",
          kind,
          first: count - batchSize + 1,
          samples: samples.slice(-batchSize),
        });
      }
      return response.result;
    },
    report(receipt) {
      assert.equal(calls.pdf.length, 500);
      assert.equal(calls.docx.length, 501);
      const initial = {
        pdf: summarizeNative(calls.pdf),
        docx: summarizeNative(calls.docx.slice(0, 500)),
      };
      return {
        initial,
        restoreDocx: summarizeNative(calls.docx.slice(500)),
        buildOutsideAdaptersCpuUs:
          Math.round(receipt.phases.build.cgroupCpuMs * 1000) -
          initial.pdf.totals.cgroupCpuUs -
          initial.docx.totals.cgroupCpuUs,
      };
    },
  };
}

function timed(phases, name, task) {
  const start = performance.now(),
    cpu = process.cpuUsage();
  const result = task();
  const usage = process.cpuUsage(cpu);
  phases[name] = { wallUs: elapsed(start), parentCpuUs: usage.user + usage.system };
  return result;
}

// Separate quiescent diagnostic, not a reconstruction of the complete strict
// authority protocol. The genuine strict result remains the parity authority.
export function strictAttribution(root, summary) {
  const queries = [
    { term: "ERR-42", predicate: { key: "kind", type: "string", value: "adr" }, limit: 5 },
    { term: "LOAD-PDF-000000", predicate: null, limit: 5 },
    { term: "LOAD-DOCX-000499", predicate: null, limit: 5 },
    { term: "LOAD-PDF-999999", predicate: null, limit: 5 },
  ];
  return queries.map((query) => {
    const phases = {};
    const expected = timed(phases, "strict", () => searchNamedMixedPilot(root, query));
    assert.deepEqual(expected.summary, summary);
    const paths = timed(phases, "paths", () => pilotPaths(root));
    const catalogue = timed(phases, "catalogue", () =>
      loadCatalog(paths.catalog, MIXED_COORDINATES),
    );
    const observed = timed(phases, "observe", () => observeNamedMixed(paths.sources));
    const plan = timed(phases, "plan", () => currentPlan(catalogue, observed, MIXED_COORDINATES));
    const view = timed(phases, "openView", () => readNamedMixedView(paths.db, "public"));
    try {
      const actual = timed(phases, "currentQuery", () => view.current(plan, query));
      assert.deepEqual(actual, expected);
      timed(phases, "recheck", () => observed.verify());
    } finally {
      timed(phases, "closeView", () => view.close());
    }
    return { query, hits: expected.hits.length, phases };
  });
}
