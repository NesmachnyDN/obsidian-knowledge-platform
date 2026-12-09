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
