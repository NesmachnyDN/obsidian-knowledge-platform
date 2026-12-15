import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { sourceDigest } from "../core/lexical.mjs";
import { MAX_SOURCE_BYTES } from "../core/markdown.mjs";
import { observeMarkdown, observeNamedMixed } from "../tools/markdown-inventory.mjs";
import { fixture } from "./support/markdown-pilot.mjs";

test("digest-only observation preserves full original bytes, exact revisions and physical bounds", (t) => {
  const f = fixture(t);
  const samples = new Map([
    ["Empty.md", Buffer.alloc(0)],
    ["Small.md", Buffer.from("Решение\r\n")],
    ["Limit.md", Buffer.alloc(MAX_SOURCE_BYTES, 97)],
  ]);
  for (const [path, bytes] of samples) writeFileSync(join(f.sources, path), bytes, { mode: 0o600 });
  const observed = observeMarkdown(f.sources);
  for (const [path, bytes] of samples) {
    assert.equal(observed.files.get(path).revision, sourceDigest(bytes));
    assert.deepEqual(observed.read(path, MAX_SOURCE_BYTES), bytes);
  }
  observed.verify();
  writeFileSync(join(f.sources, "Small.md"), "changed");
  assert.throws(observed.verify, /fixture-inventory-changed/u);
  assert.throws(() => observed.read("Small.md", MAX_SOURCE_BYTES), /fixture-inventory-changed/u);
  writeFileSync(join(f.sources, "Limit.md"), Buffer.alloc(MAX_SOURCE_BYTES + 1));
  assert.throws(() => observeMarkdown(f.sources), /invalid-fixture-file/u);
});

test("buffered observation retains every admitted entry across directory buffer boundaries", (t) => {
  const f = fixture(t);
  const folder = join(f.sources, "Nested");
  mkdirSync(folder, { mode: 0o700 });
  const samples = new Map();
  for (let i = 0; i < 300; i++) {
    const key = "Nested/File-" + String(i).padStart(3, "0") + ".md";
    const bytes = Buffer.from("TOKEN-" + i + "\n");
    writeFileSync(join(f.sources, key), bytes, { mode: 0o600 });
    samples.set(key, sourceDigest(bytes));
  }
  writeFileSync(join(folder, ".hidden.md"), "hidden");
  writeFileSync(join(folder, "ignored.txt"), "unsupported");
  const observed = observeMarkdown(f.sources);
  assert.equal(observed.files.size, samples.size + 1);
  assert.equal(observed.excluded, 3);
  for (const [key, digest] of samples) assert.equal(observed.files.get(key).revision, digest, key);
  observed.verify();
  symlinkSync("File-000.md", join(folder, "linked.md"));
  assert.throws(() => observeMarkdown(f.sources), /invalid-markdown-entry/u);
});

test("normalized root prefix preserves nested Unicode paths and exact physical checks", (t) => {
  const f = fixture(t);
  const folder = "Папка 🚀";
  mkdirSync(join(f.sources, folder));
  const key = folder + "/Документ.pdf";
  const nested = folder + "/Sub [#%+]";
  mkdirSync(join(f.sources, nested));
  const samples = new Map([
    [key, Buffer.from("exact original bytes")],
    [nested + "/Plan #1 (50%).docx", Buffer.from("DOCX bytes")],
    [nested + "/Note & [A+B].md", Buffer.from("решение")],
  ]);
  for (const [path, bytes] of samples) writeFileSync(join(f.sources, path), bytes);
  for (const suffix of ["/", "//", "//./"])
    assert.throws(() => observeNamedMixed(f.sources + suffix), /invalid-markdown-directory/u);
  for (const root of [f.sources, f.sources + "/."]) {
    const observed = observeNamedMixed(root);
    for (const [path, bytes] of samples) {
      assert.equal(observed.files.get(path).revision, sourceDigest(bytes));
      assert.deepEqual(observed.read(path, MAX_SOURCE_BYTES), bytes);
    }
    observed.verify();
  }
  const observed = observeNamedMixed(f.sources);
  writeFileSync(join(f.sources, key), Buffer.from("changed source bytes"));
  assert.throws(observed.verify, /fixture-inventory-changed/u);
  assert.throws(() => observed.read(key, MAX_SOURCE_BYTES), /fixture-inventory-changed/u);
});
