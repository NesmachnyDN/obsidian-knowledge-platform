import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { FIXTURES } from "./tools/fixture-child-protocol.mjs";

const revisions = Object.fromEntries(
  Object.entries(FIXTURES).map(([id, { scope, revision }]) => [id, { scope, allowed: [revision] }]),
);
revisions.g18.allowed.push(createHash("sha256").update("новый NEW-ANCHOR\n").digest("hex"));
writeFileSync(
  "okp-shared-manifest.json",
  JSON.stringify({ scope: "public", epoch: randomBytes(32).toString("hex"), revisions }),
  { flag: "wx" },
);

function patch(file, before, after) {
  const text = readFileSync(file, "utf8");
  if (text.split(before).length !== 2) throw Error("changed fixture template");
  writeFileSync(file, text.replace(before, after));
}
patch(
  "tools/fixture-synthetic-launcher.mjs",
  '"/work/tools/fixture-stdio-worker.mjs"',
  '"/work/tools/fixture-shared-worker.mjs"',
);
const artifact = "tools/synthetic-plugin-fixture/main.cjs";
const opening = '    const filename = hit.sourceId + ".md";';
patch(
  artifact,
  opening,
  [
    "    const stillCurrent = async () => {",
    '      if (!this.owned || generation !== this.epoch) throw Error("REVOKED");',
    "      const fresh = await this.owned.search(this.query);",
    "      if (generation !== this.epoch ||",
    "          !fresh.some((row) => JSON.stringify(row) === JSON.stringify(hit)))",
    '        throw Error("REVOKED");',
    "    };",
    "    await stillCurrent();",
    opening,
  ].join("\n"),
);
const beforeSelection = "    const editor = leaf.view.editor;";
patch(artifact, beforeSelection, "    await stillCurrent();\n" + beforeSelection);

if (process.argv[2] === "process") {
  const view = "core/shared-fixture-view.mjs";
  const imports = 'import { lstatSync, realpathSync } from "node:fs";';
  patch(
    view,
    imports,
    'import { closeSync, existsSync, lstatSync, openSync, readSync, realpathSync, writeSync } from "node:fs";',
  );
  const check = "        admit(hits);";
  patch(
    view,
    check,
    [
      '        if (existsSync("/work/pre-disclosure-control")) {',
      '          if (!hits.length) throw Error("checkpoint requires prepared evidence");',
      '          const role = process.argv[1].endsWith("fixture-shared-cli.mjs") ? "cli" : "worker";',
      '          writeSync(2, "PRE-DISCLOSURE-READY\\n");',
      '          const fd = openSync("/work/disclosure-release-" + role, "r");',
      "          try {",
      '            if (readSync(fd, Buffer.alloc(1)) !== 1) throw Error("missing release");',
      "          } finally { closeSync(fd); }",
      "        }",
      check,
    ].join("\n"),
  );
} else if (process.argv[2] !== "host") {
  throw Error("invalid optional fixture witness mode");
}
