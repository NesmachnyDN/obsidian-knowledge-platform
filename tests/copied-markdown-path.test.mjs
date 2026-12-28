import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  MARKDOWN_COORDINATES,
  MAX_MARKDOWN_BATCH,
  MIXED_COORDINATES,
  CANDIDATE_MIXED_COORDINATES,
  PRACTICAL_COORDINATES,
  SCALE_MARKDOWN_COORDINATES,
} from "../core/source-coordinates.mjs";
import { evidenceReference } from "../core/original-reference.mjs";
import { openCopiedCorpusReader } from "../tools/internal/copied-corpus.mjs";
import {
  context,
  markdownCopy,
  maintainSyntheticCopiedCorpus,
  withDatabase,
} from "./support/copied-corpus.mjs";
import { q } from "./support/markdown-pilot.mjs";

test("Linux Markdown leaf punctuation preserves the other coordinate boundaries", () => {
  for (const coordinates of [
    MARKDOWN_COORDINATES,
    MIXED_COORDINATES,
    CANDIDATE_MIXED_COORDINATES,
    PRACTICAL_COORDINATES,
    SCALE_MARKDOWN_COORDINATES,
  ]) {
    assert.equal(coordinates.path("Folder/Topic: detail.md"), process.platform === "linux");
    for (const path of [
      ":leading.md",
      "Folder/:leading.md",
      "trailing:.md",
      "Folder/trailing:.md",
      "C:relative.md",
      "Folder/C:relative.md",
      "C:/file.md",
      "Folder:bad/file.md",
      "Folder/../Topic: detail.md",
      "/Topic: detail.md",
      ".Topic: detail.md",
      "Folder/Topic: bad\\name.md",
      "Folder/Topic: bad\nname.md",
      "Folder/" + "é".repeat(127) + ": detail.md",
      "Folder/denied:name.md",
      "Folder/Topic: detail.pdf",
      "Folder/Topic: detail.docx",
    ])
      assert.equal(coordinates.path(path), false, path);
  }
});

test("copied Markdown colon leaf reconciles, resolves and refreshes without renaming", async (t) => {
  const { vault, notes } = context(t);
  const relative = "Folder/Topic: detail.md";
  mkdirSync(join(notes, "Folder"));
  const file = join(notes, relative);
  writeFileSync(file, "COLONMARKER\n");
  const { root, token, run } = await markdownCopy(vault);
  const initial = await run(token);
  assert.equal(initial.changes.processed, 1);
  assert.equal(initial.summary.completeWithinPlan, true);
  const first = openCopiedCorpusReader(root, initial.token);
  try {
    const [hit] = first.search(q("COLONMARKER")).hits;
    assert.equal(hit.sourcePath, relative);
    assert.equal(first.resolve(evidenceReference(hit)).original.path, "Notes/" + relative);
  } finally {
    first.close();
  }
  writeFileSync(file, "NEWCOLONMARKER\n");
  const updated = await maintainSyntheticCopiedCorpus(
    root,
    { op: "selected", token: initial.token, paths: [relative] },
    { batchedPdfExtractor: assert.fail, docxExtractor: assert.fail },
  );
  assert.equal(updated.changes.processed, 1);
  const reader = openCopiedCorpusReader(root, initial.token);
  t.after(reader.close);
  assert.deepEqual(reader.search(q("COLONMARKER")).hits, []);
  const [hit] = reader.search(q("NEWCOLONMARKER")).hits;
  assert.equal(hit.sourcePath, relative);
  assert.equal(reader.resolve(evidenceReference(hit)).original.path, "Notes/" + relative);
});

test("copied automatic properties cross admitted pages, preserving explicit results and global conflicts", async (t) => {
  const { vault, notes } = context(t);
  for (let i = 0; i < MAX_MARKDOWN_BATCH * 2 + 1; i++) {
    const value = i === MAX_MARKDOWN_BATCH * 2 ? '"18"' : "18";
    writeFileSync(
      join(notes, i + ".md"),
      '---\nqty: 18\nlabel: "18"\nflag: true\nitems: [18, 19]\nempty: null\nday: 2024-02-29\nword: "тест"\nquote: \'a"b\'\nconflict: ' +
        value +
        "\n---\nMARKER\n",
    );
  }
  const { root, token, run } = await markdownCopy(vault);
  const initial = await run(token);
  assert.equal(initial.changes.processed, MAX_MARKDOWN_BATCH * 2 + 1);
  const reader = openCopiedCorpusReader(root, initial.token);
  const query = (key, value, type = "auto") => q("MARKER", { key, value, type });
  try {
    const automatic = reader.search(query("qty", "18"));
    assert.equal(automatic.hits.length, 5);
    assert.deepEqual(automatic, reader.search(query("qty", 18, "number")));
    for (const [key, raw, value, type] of [
      ["label", "18", "18", "string"],
      ["flag", "true", true, "boolean"],
      ["items", "18", 18, "list"],
      ["empty", "null", null, "null"],
      ["day", "2024-02-29", "2024-02-29", "date"],
      ["word", "тест", "тест", "string"],
      ["quote", 'a"b', 'a"b', "string"],
    ]) {
      const result = reader.search(query(key, raw));
      assert.equal(result.hits.length, 5);
      assert.deepEqual(result, reader.search(query(key, value, type)));
    }
    assert.throws(() => reader.search(query("conflict", "18")), { message: "AMBIGUOUS_PROPERTY" });
    assert.throws(() => reader.search(query("missing", "18")), { message: "UNKNOWN_PROPERTY" });
    assert.throws(() => reader.search(query("qty", "18x")), { message: "INVALID_PROPERTY_VALUE" });
    assert.deepEqual(reader.search(query("qty", "18")), automatic);
    // Peer corruption of another property must not be hidden by projecting only
    // the requested key; the complete canonical snapshot/owner fence still runs.
    withDatabase(root, "index.sqlite", false, (db) => {
      db.exec("UPDATE source SET detail=json_set(detail,'$.properties[1].type','invalid')");
    });
    assert.throws(
      () => reader.search(query("qty", "18")),
      /REVOKED|invalid-scale-detail|evidence-unavailable|invalid-practical-evidence/u,
    );
  } finally {
    reader.close();
  }
});
