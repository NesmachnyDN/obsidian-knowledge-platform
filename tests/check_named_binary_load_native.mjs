// Separately activated actual hosted native witness, not a default test.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { checkNamedBinaryLoad } from "./support/named-binary-load.mjs";

assert(supportedRuntime());
assert.equal(process.cwd(), "/src");
assert.equal(process.getuid(), 65532);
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
console.log(
  "Native binary load receipt",
  JSON.stringify(
    checkNamedBinaryLoad(
      {
        pdfExtractor: (raw) => convert("pdf", raw),
        docxExtractor: (raw) => convert("docx", raw),
      },
      cli,
    ),
  ),
);
