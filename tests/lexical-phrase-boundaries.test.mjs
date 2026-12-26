import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";

// #136: frozen characterization of the accepted evidence-row behavior,
// not an assertion that cross-row lexical matching has been implemented.
const corpus = [
  ["g01", "public", "На берегу стоит синий маяк сегодня\n"],
  ["g02", "public", "Синий старый маяк виден издалека\n"],
  ["g03", "public", "header\nWe entered a quiet harbor at dawn\n"],
  ["g04", "public", "We entered a quiet\nharbor at dawn\n"],
  ["g05", "public", "Это ночной\n"],
  ["g06", "public", "поезд до Казани\n"],
  ["g07", "restricted", "Синий маяк сегодня\n"],
  ["g08", "public", "Reference REQ-136\n"],
  ["g09", "public", "Reference REQ-136.EXTRA\n"],
  ["g10", "public", "# Arrival\nquiet\n\n# Departure\nharbor\n"],
];

function digest(text) {
  return createHash("sha256").update(text).digest("hex");
}

function populate(path, scope, create) {
  const view = persistentFixtureView(path, scope, { create });
  try {
    for (const [id, admitted, text] of corpus) {
      if (admitted !== scope) continue;
      const { generation } = view.stage(id, digest(text));
      assert.equal(
        view.replace(id, generation, () => Buffer.from(text)),
        true,
      );
    }
  } finally {
    view.close();
  }
}

function expectedHit(sourceId, id, start, line, excerpt) {
  const source = corpus.find(([name]) => name === sourceId);
  assert.ok(source);
  return {
    sourceId,
    revision: digest(source[2]),
    id,
    start,
    end: start + Buffer.byteLength(excerpt),
    line,
    excerpt,
  };
}

test("persistent lexical phrase baseline preserves row boundaries, scope and exact locators", (t) => {
  const root = mkdtempSync(join(tmpdir(), "okp-phrase-baseline-"));
  const path = join(root, "fixture.sqlite");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  populate(path, "public", true);
  populate(path, "restricted", false);

  const view = persistentFixtureView(path, "public");
  try {
    assert.deepEqual(view.search("синий маяк"), [
      expectedHit("g01", "h1", 0, 1, "На берегу стоит синий маяк сегодня"),
    ]);
    assert.deepEqual(view.search("quiet harbor"), [
      expectedHit("g03", "h2", 7, 2, "We entered a quiet harbor at dawn"),
    ]);
    assert.deepEqual(view.search("ночной поезд"), []);
    assert.deepEqual(view.search("ночной"), [expectedHit("g05", "h1", 0, 1, "Это ночной")]);
    assert.deepEqual(view.search("поезд"), [expectedHit("g06", "h1", 0, 1, "поезд до Казани")]);
    assert.deepEqual(view.search("REQ-136"), [expectedHit("g08", "h1", 0, 1, "Reference REQ-136")]);
    assert.deepEqual(view.search("REQ-136.EXTRA"), [
      expectedHit("g09", "h1", 0, 1, "Reference REQ-136.EXTRA"),
    ]);
    // The split rows are independently searchable: an absent phrase is
    // not explained by missing extraction or missing postings.
    assert.deepEqual(
      view
        .search("quiet")
        .map(({ sourceId }) => sourceId)
        .sort(),
      ["g03", "g04", "g10"],
    );
    assert.deepEqual(
      view
        .search("harbor")
        .map(({ sourceId }) => sourceId)
        .sort(),
      ["g03", "g04", "g10"],
    );
  } finally {
    view.close();
  }

  const restricted = persistentFixtureView(path, "restricted");
  try {
    assert.deepEqual(restricted.search("синий маяк"), [
      expectedHit("g07", "h1", 0, 1, "Синий маяк сегодня"),
    ]);
  } finally {
    restricted.close();
  }
});
