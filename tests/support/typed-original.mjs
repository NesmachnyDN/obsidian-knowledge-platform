import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureReader } from "../../tools/fixture-search.mjs";

export function checkOriginal(view, cli, hit, raw, extension) {
  const { sourceId, revision, id, profile, locator } = hit;
  const reference = { sourceId, revision, id, profile, locator };
  const root = mkdtempSync("/scratch/typed-original-");
  try {
    writeFileSync(join(root, (hit.sourcePath ?? sourceId) + extension), raw, { flag: "wx" });
    assert.deepEqual(view.resolve(reference, fixtureReader(root, profile)), hit);
    assert.deepEqual(cli("resolve", { root, reference }), hit);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
