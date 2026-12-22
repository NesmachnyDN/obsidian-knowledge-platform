// Test-only synthetic witness. The injected launcher exercises real Python
// stdin/stdout/exit and the production JS boundary without host admission.
import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { MAX_DOCX_SCALE_REPLY } from "../core/docx-scale-evidence.mjs";
import { docxScaleAuthority, extractDocxScale } from "../tools/internal/native-converter.mjs";

export const frozen = JSON.parse(
  readFileSync(new URL("./fixtures/docx-scale/authority.json", import.meta.url)),
);
const python = "/usr/bin/python3";
const execute = promisify(execFile);

export async function generateScaleFixture(scratch, shape) {
  await execute(python, ["-B", "-m", "tests.check_docx_scale", "generate", shape, scratch], {
    timeout: 60000,
    encoding: "utf8",
  });
}

export function localScalePeer(_exe, args, options) {
  assert.equal(args.at(-3), "docx-scale-v2");
  return spawn(
    python,
    ["-B", "-s", "-E", "-m", "tests.docx_scale_native_peer", ...args.slice(-2)],
    options,
  );
}

export async function checkFrozenScale(scratch, shape) {
  const path = resolve(scratch, shape + ".docx");
  const spec = frozen[shape];
  const authority = docxScaleAuthority(
    JSON.stringify({ [shape + ".docx"]: { bytes: spec.bytes, sha256: spec.sha256 } }),
  );
  const receipts = [];
  const start = performance.now(),
    cpu = process.cpuUsage();
  const reply = await extractDocxScale(
    path,
    spec.sha256,
    authority,
    undefined,
    localScalePeer,
    (...entry) => receipts.push(entry),
  );
  const measured = {
    wall_ms: performance.now() - start,
    parent_cpu_us: Object.values(process.cpuUsage(cpu)).reduce((sum, n) => sum + n, 0),
    parent_peak_rss_kib: process.resourceUsage().maxRSS,
  };
  assert.deepEqual(receipts, [
    ["attempt", "docx-scale-v2", spec.sha256],
    ["complete", "docx-scale-v2", spec.sha256],
  ]);
  // Separate direct extraction and frozen independent original XML/gold oracle.
  const oracle = await execute(
    python,
    [
      "-B",
      "-c",
      "import json,sys; from pathlib import Path; from tests.check_docx_scale import check_gold; from worker.docx_scale import extract_scale; raw=Path(sys.argv[1]).read_bytes(); result=extract_scale(raw); check_gold(raw,sys.argv[2],result); print(json.dumps(result,ensure_ascii=False,separators=(',',':')))",
      path,
      shape,
    ],
    { timeout: 60000, maxBuffer: MAX_DOCX_SCALE_REPLY, encoding: "utf8" },
  );
  assert.deepEqual(reply, JSON.parse(oracle.stdout));
  assert.equal(reply.units.length, spec.gold_units);
  return {
    shape,
    revision: reply.revision,
    outcome: reply.outcome,
    reasons: reply.reasons,
    source_bytes: spec.bytes,
    units: reply.units.length,
    excerpt_bytes: reply.units.reduce((sum, unit) => sum + Buffer.byteLength(unit.excerpt), 0),
    frame_bytes: Buffer.byteLength(JSON.stringify(reply)),
    ...measured,
  };
}

// The adapter can return JS values directly, without passing through the frame decoder.
export function* malformedDocxResults(valid) {
  function* records(record, field) {
    yield Object.assign([], record);
    yield Object.assign(Array(512), record);
    yield Object.assign(Object.create(null), record);
    yield Object.assign(Object.create(record), record);
    yield { ...record, toJSON: () => ({}) };
    yield { ...record, [Symbol("extra")]: 1 };
    const missing = { ...record };
    delete missing[field];
    yield missing;
    yield Object.defineProperty({ ...record, extra: 1 }, field, { enumerable: false });
    yield Object.defineProperty({ ...record }, field, { get: () => record[field] });
  }
  const [unit] = valid.units;
  for (const [field, value] of [
    ["startChar", -0],
    ["path", [-0, ...unit.locator.path.slice(1)]],
    ["cellRange", [-0, ...unit.locator.cellRange.slice(1)]],
  ])
    yield { ...valid, units: [{ ...unit, locator: { ...unit.locator, [field]: value } }] };
  yield { ...valid, properties: [null] };
  yield { ...valid, reasons: [null] };
  yield* records(valid, "profile");
  for (const bad of records(unit, "label")) yield { ...valid, units: [bad] };
  for (const bad of records(unit.locator, "kind"))
    yield { ...valid, units: [{ ...unit, locator: bad }] };

  function* arrays(array) {
    yield Object.assign([...array], { named: true });
    yield Object.assign([...array], { toJSON: () => [] });
    yield Object.assign([...array], { [Symbol("extra")]: 1 });
    yield Object.setPrototypeOf([...array], Object.create(Array.prototype));
    for (const [i, slot] of array.entries()) {
      const sparse = [...array];
      delete sparse[i];
      yield sparse;
      yield Object.setPrototypeOf(
        sparse.slice(),
        Object.assign(Object.create(Array.prototype), { [i]: slot }),
      );
      yield Object.defineProperty([...array], i, { enumerable: false });
      yield Object.defineProperty([...array], i, { get: () => slot });
    }
  }
  for (const key of ["units", "reasons", "properties"])
    for (const array of arrays(valid[key])) yield { ...valid, [key]: array };
  for (const key of ["path", "cellRange"])
    for (const array of arrays(unit.locator[key])) {
      const locator = { ...unit.locator, [key]: array };
      yield {
        ...valid,
        units: [{ ...unit, id: locator.part + ":" + locator.path.join("."), locator }],
      };
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [scratch, shape] = process.argv.slice(2);
  assert.ok(["small", "large", "text-heavy"].includes(shape));
  console.log(JSON.stringify(await checkFrozenScale(scratch, shape)));
}
