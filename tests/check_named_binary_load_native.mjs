// Separately activated actual hosted native witness, not a default test.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { cgroup, groupCounters } from "./support/p1-resource-measure.mjs";
import { nativeAttribution, strictAttribution } from "./support/native-load-attribution.mjs";
import { checkNamedBinaryLoad } from "./support/named-binary-load.mjs";

assert(supportedRuntime());
assert.equal(process.cwd(), "/src");
assert.equal(process.getuid(), 65532);
const modes = new Map([
  ["chore/okp-public-binary-load-run", 100],
  ["chore/okp-public-binary-load-1000-run", 1000],
  ["chore/okp-public-binary-load-10000-run", 10000],
]);
const size = modes.get(process.env.MODE);
assert(size);
const group = size !== 100 ? cgroup() : undefined;
const baseline = group ? groupCounters(group) : undefined;
if (baseline) assert.equal(baseline.swapBytes, 0);

function convert(kind, raw) {
  return JSON.parse(
    execFileSync(
      "/usr/bin/python3",
      ["-B", "-s", "-E", "-m", "tests.binary_load_native_peer", kind],
      {
        input: raw,
        encoding: "utf8",
        timeout: kind === "pdf" ? 20000 : 5000,
        maxBuffer: 1024 * 1024,
        stdio: ["pipe", "pipe", "pipe"],
      },
    ),
  );
}
function cli(root, action, request) {
  return JSON.parse(
    execFileSync(process.execPath, ["tools/markdown-pilot.mjs", action, root], {
      input: JSON.stringify(request),
      encoding: "utf8",
      timeout: 5000,
      maxBuffer: 65536,
      stdio: ["pipe", "pipe", "pipe"],
    }),
  );
}
// Flush each bounded checkpoint to the hosted log even if the outer deadline
// later kills the synchronous witness. Partial records are never acceptance.
const checkpoint =
  size === 10000
    ? (record) => writeFileSync(1, "Native binary load checkpoint " + JSON.stringify(record) + "\n")
    : undefined;
const attribution = checkpoint ? nativeAttribution(group, convert, checkpoint) : null;
const extract = attribution ? attribution.convert : convert;
const receipt = checkNamedBinaryLoad(
  {
    pdfExtractor: (raw) => extract("pdf", raw),
    docxExtractor: (raw) => extract("docx", raw),
  },
  cli,
  { size, group, attributeStrict: attribution ? strictAttribution : undefined, checkpoint },
);
if (attribution) receipt.nativeAttribution = attribution.report(receipt);
if (group) {
  const end = groupCounters(group);
  assert.equal(end.swapBytes, 0);
  assert(end.cpuUs >= baseline.cpuUs);
  receipt.container = { baseline, end, totalCpuMs: (end.cpuUs - baseline.cpuUs) / 1000 };
}
console.log("Native binary load receipt", JSON.stringify(receipt));
