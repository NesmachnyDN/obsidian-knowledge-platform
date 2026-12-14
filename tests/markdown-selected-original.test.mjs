import assert from "node:assert/strict";
import { linkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { loadCatalog, saveCatalog } from "../tools/internal/markdown-catalog.mjs";
import { bindMarkdownPilotAuthority, refreshMarkdownPilot } from "../tools/markdown-pilot.mjs";
import { fixture, initial } from "./support/markdown-pilot.mjs";

test("verified original resolves one admitted file with exact normalized editor coordinates", (t) => {
  const f = fixture(t);
  const path = join(f.sources, initial);
  writeFileSync(path, "---\r\nkind: adr\r\n---\r\n\r\nПривет 😀 KEY\r\n");
  refreshMarkdownPilot(f.root);
  const binding = bindMarkdownPilotAuthority(f.root);
  t.after(binding.close);
  const hit = binding.searchVerified("KEY", null, 5).hits[0];
  const strict = binding.original(hit);
  assert.deepEqual(strict, {
    path: initial,
    text: "---\nkind: adr\n---\n\nПривет 😀 KEY\n",
    from: { line: 4, ch: 0 },
    to: { line: 4, ch: 13 },
  });
  // Unrelated tree is not read in explicitly incomplete candidate mode.
  symlinkSync(join(f.sources, "missing.md"), join(f.sources, "Unrelated.md"));
  assert.deepEqual(binding.originalVerified(hit), strict);
  assert.throws(() => binding.original(hit), /invalid-markdown-entry/u);
  for (const forged of [
    { ...hit, sourcePath: "Unrelated.md" },
    { ...hit, excerpt: "forged" },
    { ...hit, line: 1 },
  ])
    assert.throws(() => binding.originalVerified(forged), /MISMATCH/u);
  writeFileSync(path, "changed KEY\n");
  assert.throws(() => binding.originalVerified(hit), /evidence-unavailable/u);
});

test("selected original refuses linked paths, index-only revocation and changed catalogue", (t) => {
  const f = fixture(t);
  const path = join(f.sources, initial);
  const binding = bindMarkdownPilotAuthority(f.root);
  t.after(binding.close);
  const hit = binding.searchVerified("REQ-17", null, 5).hits[0];
  const other = join(f.sources, "Other.md");
  linkSync(path, other);
  assert.throws(() => binding.originalVerified(hit), /invalid-fixture-file/u);
  rmSync(other);
  const raw = Buffer.from(binding.originalVerified(hit).text);
  rmSync(path);
  assert.throws(() => binding.originalVerified(hit), { code: "ENOENT" });
  symlinkSync(other, path);
  assert.throws(() => binding.originalVerified(hit), /invalid-markdown-entry/u);
  rmSync(path);
  writeFileSync(path, raw);
  const db = new DatabaseSync(f.db);
  try {
    db.prepare("UPDATE source SET outcome='pending' WHERE id=?").run(hit.sourceId);
    assert.throws(() => binding.originalVerified(hit), /evidence-unavailable/u);
    db.prepare("UPDATE source SET outcome='complete' WHERE id=?").run(hit.sourceId);
    db.prepare("UPDATE source SET path_key=? WHERE id=?").run("Other.md", hit.sourceId);
    assert.throws(() => binding.originalVerified(hit), /evidence-unavailable/u);
    db.prepare("UPDATE source SET path_key=? WHERE id=?").run(initial, hit.sourceId);
    assert.equal(binding.originalVerified(hit).path, initial);
  } finally {
    db.close();
  }
  saveCatalog(f.catalog, loadCatalog(f.catalog));
  assert.throws(() => binding.originalVerified(hit), /REVOKED/u);
  assert.throws(() => binding.originalVerified(hit), /REVOKED/u);
});
