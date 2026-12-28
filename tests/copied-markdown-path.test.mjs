import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  MARKDOWN_COORDINATES,
  MIXED_COORDINATES,
  CANDIDATE_MIXED_COORDINATES,
  PRACTICAL_COORDINATES,
  SCALE_MARKDOWN_COORDINATES,
} from "../core/source-coordinates.mjs";
import { evidenceReference } from "../core/original-reference.mjs";
import { openCopiedCorpusReader } from "../tools/internal/copied-corpus.mjs";
import { context, markdownCopy, maintainSyntheticCopiedCorpus } from "./support/copied-corpus.mjs";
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
