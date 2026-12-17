import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { sourceDigest } from "../core/lexical.mjs";
import { MAX_SOURCE_BYTES } from "../core/markdown.mjs";
import { MAX_NAMED_ENTRIES, MAX_SOURCES } from "../core/source-primitives.mjs";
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

test("named document capacity is independent of profile, directories and excluded entries", (t) => {
  const f = fixture(t);
  const folder = join(f.sources, "Nested");
  mkdirSync(folder, { mode: 0o700 });
  const hidden = join(f.sources, ".obsidian", "not-admitted.md");
  writeFileSync(hidden, "HIDDEN", { mode: 0o600 });
  for (let i = 1; i < MAX_SOURCES; i++)
    writeFileSync(join(folder, "note-" + i + ".md"), "TOKEN", { mode: 0o600 });
  const overflow = join(folder, "overflow.md");
  for (const observe of [observeMarkdown, observeNamedMixed]) {
    const result = observe(f.sources);
    assert.equal(result.files.size, MAX_SOURCES);
    assert.equal(result.excluded, 1);
    assert(!result.files.has(".obsidian/not-admitted.md"));
    assert.throws(
      () => result.read(".obsidian/not-admitted.md", MAX_SOURCE_BYTES),
      /unadmitted-markdown-path/u,
    );
    writeFileSync(overflow, "OVERFLOW");
    assert.throws(() => observe(f.sources), /source-count-limit/u);
    rmSync(overflow);
  }
  writeFileSync(join(folder, "overflow.pdf"), "binary");
  assert.throws(() => observeNamedMixed(f.sources), /source-count-limit/u);
  assert.equal(observeMarkdown(f.sources).excluded, 2);
});

test("named physical traversal remains bounded even with ignored entries", (t) => {
  const f = fixture(t);
  // One initial note, its containing directory and the hidden profile already exist.
  for (let i = 3; i < MAX_NAMED_ENTRIES; i++) writeFileSync(join(f.sources, ".ignored-" + i), "");
  const result = observeMarkdown(f.sources);
  assert.equal(result.files.size, 1);
  assert.equal(result.excluded, MAX_NAMED_ENTRIES - 2);
  writeFileSync(join(f.sources, ".overflow"), "");
  assert.throws(() => observeMarkdown(f.sources), /entry-count-limit/u);
  assert.throws(() => observeNamedMixed(f.sources), /entry-count-limit/u);
});
