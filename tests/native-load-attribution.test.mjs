import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { groupCounters } from "./support/p1-resource-measure.mjs";
import { phaseRunner } from "./support/named-binary-load.mjs";
import {
  nativeAttribution,
  nativeSample,
  summarizeNative,
} from "./support/native-load-attribution.mjs";

function response(overrides = {}) {
  return {
    result: { outcome: "partial" },
    timing: {
      admissionUs: 5,
      nativeUs: 30,
      inventoryUs: 0,
      peerCpuUs: 15,
      waitedChildCpuUs: 20,
      mainWallUs: 40,
      ...overrides,
    },
  };
}
const boundary = { wallUs: 50, parentCpuUs: 3, cgroupCpuUs: 42 };

test("native sample checks exact fields, format and non-overlapping wall intervals", () => {
  assert.equal(nativeSample("pdf", response(), boundary).nativeUs, 30);
  assert.equal(nativeSample("docx", response({ inventoryUs: 5 }), boundary).inventoryUs, 5);
  for (const bad of [
    { extra: 1 },
    { nativeUs: -1 },
    { mainWallUs: 51 },
    { nativeUs: 36 },
    { peerCpuUs: NaN },
    { inventoryUs: 1 },
    { admissionUs: 1.1 },
  ])
    assert.throws(() => nativeSample("pdf", response(bad), boundary));
  assert.throws(() => nativeSample("other", response(), boundary));
  assert.throws(() => nativeSample("pdf", response(), { ...boundary, cgroupCpuUs: -1 }));
});

test("native attribution preserves signed CPU residual and nearest-rank wall distribution", () => {
  const first = nativeSample("pdf", response(), boundary);
  const second = nativeSample("pdf", response(), { ...boundary, wallUs: 80, cgroupCpuUs: 20 });
  const result = summarizeNative([second, first]);
  assert.equal(result.calls, 2);
  assert.equal(result.totals.cgroupCpuUs, 62);
  assert.equal(result.totals.peerCpuUs, 30);
  assert.equal(result.totals.waitedChildCpuUs, 40);
  assert.equal(result.cgroupResidualUs, -14);
  assert.equal(result.outsideMainWallUs, 50);
  assert.deepEqual(result.rawWallUs, [80, 50]);
  assert.equal(result.p50WallUs, 50);
  assert.equal(result.p95WallUs, 80);
  assert.throws(() => summarizeNative([]));
});

test("adapter receipt separates initial format counts from restored DOCX and preserves result", () => {
  const group = mkdtempSync(join(tmpdir(), "okp-native-counters-"));
  try {
    let cpu = 0;
    for (const [file, value] of [["memory.swap.current", "0"]])
      writeFileSync(join(group, file), value);
    const counter = () => writeFileSync(join(group, "cpu.stat"), "usage_usec " + cpu + "\n");
    counter();
    const batches = [];
    const recorder = nativeAttribution(
      group,
      (kind, raw) => {
        cpu += 100;
        counter();
        return {
          result: { kind, raw },
          timing: {
            admissionUs: 0,
            nativeUs: 0,
            inventoryUs: 0,
            peerCpuUs: 10,
            waitedChildCpuUs: 0,
            mainWallUs: 0,
          },
        };
      },
      (record) => batches.push(record),
    );
    const receipt = { phases: { build: { cgroupCpuMs: 120 } } };
    assert.throws(() => recorder.report(receipt));
    for (const kind of ["pdf", "docx"]) {
      for (let i = 0; i < 500; i++) {
        assert.deepEqual(recorder.convert(kind, i), { kind, raw: i });
      }
    }
    recorder.convert("docx", 500);
    const result = recorder.report(receipt);
    assert.deepEqual(
      [result.initial.pdf.calls, result.initial.docx.calls, result.restoreDocx.calls],
      [500, 500, 1],
    );
    assert.deepEqual(
      [
        result.initial.pdf.totals.cgroupCpuUs,
        result.initial.docx.totals.cgroupCpuUs,
        result.restoreDocx.totals.cgroupCpuUs,
      ],
      [50000, 50000, 100],
    );
    assert.equal(result.buildOutsideAdaptersCpuUs, 20000);
    assert.equal(batches.length, 21);
    for (const kind of ["pdf", "docx"]) {
      const records = batches.filter((b) => b.kind === kind);
      assert.deepEqual(
        records.map((b) => b.first),
        [...Array.from({ length: 10 }, (_, i) => i * 50 + 1), ...(kind === "docx" ? [501] : [])],
      );
      assert(records.every((b) => b.event === "adapterSamples"));
      assert(
        records.every(
          (b) => b.samples.length <= 50 && Buffer.byteLength(JSON.stringify(b)) < 32768,
        ),
      );
      const samples = records.flatMap((b) => b.samples);
      assert.deepEqual(summarizeNative(samples.slice(0, 500)), result.initial[kind]);
      if (kind === "docx")
        assert.deepEqual(summarizeNative(samples.slice(500)), result.restoreDocx);
    }
    assert.throws(() => recorder.convert("pdf", 501), /adapter-count-limit/u);
    assert.throws(() => recorder.convert("docx", 501), /adapter-count-limit/u);
    assert.equal(batches.length, 21);
    // A nonzero swap observation on either boundary fails closed.
    let invoked = 0;
    const swap = join(group, "memory.swap.current");
    const refused = nativeAttribution(
      group,
      () => {
        invoked++;
        writeFileSync(swap, "1");
        return response();
      },
      (record) => batches.push(record),
    );
    writeFileSync(swap, "1");
    assert.throws(() => refused.convert("pdf", 0));
    assert.equal(invoked, 0);
    writeFileSync(swap, "0");
    assert.throws(() => refused.convert("pdf", 0));
    assert.equal(invoked, 1);
    assert.equal(batches.length, 21);
    // Whole-phase counters still require the original memory metrics.
    writeFileSync(join(group, "memory.swap.current"), "0");
    assert.throws(() => groupCounters(group));
    writeFileSync(join(group, "memory.current"), "1");
    writeFileSync(join(group, "memory.peak"), "2");
    assert.deepEqual(groupCounters(group), {
      cpuUs: 100100,
      memoryBytes: 1,
      servicePeakBytes: 2,
      swapBytes: 0,
    });
  } finally {
    rmSync(group, { recursive: true, force: true });
  }
});

test("phase checkpoint is completed only after task success", () => {
  const events = [];
  const timing = phaseRunner(undefined, "", {}, (event) => events.push(event));
  assert.equal(
    timing("build", () => 42),
    42,
  );
  assert.throws(
    () =>
      timing("binaryGoldAndCli", () => {
        throw Error("failed");
      }),
    /failed/u,
  );
  assert.deepEqual(events, [
    { event: "phaseStart", phase: "build" },
    { event: "phaseComplete", phase: "build" },
    { event: "phaseStart", phase: "binaryGoldAndCli" },
  ]);
});
