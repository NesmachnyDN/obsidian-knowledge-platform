import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DOCX_PROFILE, MD_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { MAX_MARKDOWN_BATCH, persistentNamedMixedView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { refreshNamedMixedPilot } from "../tools/markdown-pilot.mjs";
import { stageAndReplace } from "../tools/internal/named-pilot-reconcile.mjs";
import { setup, pdf, docx } from "./support/named-mixed-pilot.mjs";

const raw = Buffer.from("BATCH-17\n");
const updated = Buffer.from("EDITED-17\n");
const entry = (pathKey, profile = MD_PROFILE, bytes = raw) => ({
  id: randomUUID(),
  pathKey,
  profile,
  revision: sourceDigest(bytes),
});
const deny = () => assert.fail("refused claim must not read an original");

function opened(t) {
  const f = setup(t);
  f.refresh();
  const view = persistentNamedMixedView(f.db, "public", f.adapters);
  const peer = persistentNamedMixedView(f.db, "public", f.adapters);
  t.after(() => {
    peer.close();
    view.close();
  });
  return { f, view, peer };
}

function stage(view, entries) {
  return view.stageMixedMany(entries).map(({ generation }, i) => ({
    id: entries[i].id,
    generation,
  }));
}

function vacant(f) {
  const db = new DatabaseSync(f.db, { readOnly: true });
  try {
    assert(
      db
        .prepare("SELECT detail FROM source WHERE outcome='pending'")
        .all()
        .every((r) => r.detail === "{}"),
    );
  } finally {
    db.close();
  }
}

test("mixed group reserves only Markdown in one transaction before reading anything", (t) => {
  const { f, view, peer } = opened(t);
  const entries = [
    entry("Group-a.md"),
    entry("Group.pdf", PDF_PROFILE, pdf),
    entry("Group-b.md"),
    entry("Group.docx", DOCX_PROFILE, docx),
  ];
  const [a, p, b, d] = stage(view, entries);
  assert.equal(view.replaceMany, undefined);
  for (const claims of [[p], [a, p], [d, b], [a, b, d], [a, { ...b, generation: a.generation }]]) {
    assert.equal(view.replaceMarkdownMany(claims, deny), false);
    vacant(f);
  }
  for (const invalid of [
    [],
    [a, a],
    [{ ...a, profile: MD_PROFILE }],
    [{ ...a, id: "bad" }],
    Array.from({ length: MAX_MARKDOWN_BATCH + 1 }, () => ({ ...a, id: randomUUID() })),
  ])
    assert.throws(() => view.replaceMarkdownMany(invalid, deny), /invalid-markdown-batch/u);
  assert.throws(
    () => view.replaceMarkdownMany([{ ...a, generation: "bad" }], deny),
    /invalid-generation/u,
  );
  let reads = 0;
  assert(
    view.replaceMarkdownMany([a, b], () => {
      assert.equal(peer.replace(a.id, a.generation, deny), false);
      assert.equal(peer.replaceMarkdownMany([b], deny), false);
      assert.deepEqual(peer.search("BATCH-17"), []);
      reads++;
      return raw;
    }),
  );
  assert.equal(reads, 2);
  assert.equal(view.search("BATCH-17").length, 2);
  assert.deepEqual(f.calls(), [1, 1]);
  assert(view.replace(p.id, p.generation, () => pdf));
  assert(view.replace(d.id, d.generation, () => docx));
  assert.deepEqual(f.calls(), [2, 2]);
  assert(view.integrity());
});

test("mixed Markdown group rejects partial preparation and stale generation then retries", (t) => {
  const { f, view, peer } = opened(t);
  const a = entry("Rollback-a.md"),
    b = entry("Rollback-b.md");
  const claims = stage(view, [a, b]);
  assert.throws(
    () => view.replaceMarkdownMany(claims, (path) => (path === a.pathKey ? raw : updated)),
    /revision-mismatch/u,
  );
  assert.deepEqual(view.search("BATCH-17"), []);
  vacant(f);
  let next;
  assert.equal(
    view.replaceMarkdownMany(claims, (path) => {
      if (path === b.pathKey) next = peer.stage(a.id, sourceDigest(updated));
      return raw;
    }),
    false,
  );
  vacant(f);
  assert.deepEqual(view.search("BATCH-17"), []);
  assert.equal(view.replaceMarkdownMany(claims, deny), false);
  assert(
    view.replaceMarkdownMany([{ id: a.id, generation: next.generation }, claims[1]], (path) =>
      path === a.pathKey ? updated : raw,
    ),
  );
  assert.equal(view.search("BATCH-17").length, 1);
  assert.equal(view.search("EDITED-17").length, 1);
  assert.deepEqual(f.calls(), [1, 1]);
  assert(view.integrity());
});

test("mixed refresh retains earlier binary completion and coalesced Markdown after later failure", (t) => {
  const f = setup(t);
  f.refresh();
  // Lexically interleave MD/PDF/DOCX within one pending window.
  for (const name of ["00.md", "03.md", "05.md"]) writeFileSync(join(f.sources, name), raw);
  for (const name of ["01.pdf", "04.pdf"]) writeFileSync(join(f.sources, name), pdf);
  writeFileSync(join(f.sources, "02.docx"), docx);
  const events = [];
  let fail = true;
  const adapters = {
    pdfExtractor(bytes) {
      events.push("pdf");
      if (fail && events.filter((kind) => kind === "pdf").length === 2)
        throw Error("test-binary-failure");
      return f.adapters.pdfExtractor(bytes);
    },
    docxExtractor(bytes) {
      events.push("docx");
      return f.adapters.docxExtractor(bytes);
    },
  };
  assert.throws(() => refreshNamedMixedPilot(f.root, adapters), /test-binary-failure/u);
  assert.deepEqual(events, ["pdf", "docx", "pdf"]);
  const partial = f.search("BATCH-17");
  assert.equal(partial.hits.length, 3);
  assert.equal(partial.summary.outcomes.pending, 1);
  assert.deepEqual(f.calls(), [2, 2]);
  fail = false;
  const repaired = refreshNamedMixedPilot(f.root, adapters);
  assert.equal(repaired.changes.processed, 1);
  assert.deepEqual(events, ["pdf", "docx", "pdf", "pdf"]);
  assert.deepEqual(f.calls(), [3, 2]);
  assert.equal(f.search("BATCH-17").hits.length, 3);
  assert.equal(repaired.summary.freshness.current, 9);
  assert.equal(repaired.summary.outcomes.pending, 0);
  assert.equal(refreshNamedMixedPilot(f.root, adapters).changes.unchanged, 9);
  assert.deepEqual(f.calls(), [3, 2]);
});

test("mixed reconciliation coalesces only within the existing pending window", (t) => {
  const { f, view } = opened(t);
  const profiles = [MD_PROFILE, PDF_PROFILE, DOCX_PROFILE];
  const bytes = [raw, pdf, docx];
  const extensions = ["md", "pdf", "docx"];
  const entries = Array.from({ length: MAX_MARKDOWN_BATCH + 3 }, (_, i) =>
    entry("Window-" + i + "." + extensions[i % 3], profiles[i % 3], bytes[i % 3]),
  );
  const byPath = new Map(entries.map(({ pathKey }, i) => [pathKey, bytes[i % 3]]));
  const indices = new Map(entries.map(({ id }, i) => [id, i]));
  const calls = [];
  const checkedView = {
    ...view,
    replaceMarkdownMany(claims, read) {
      calls.push(claims.map(({ id }) => indices.get(id)));
      return view.replaceMarkdownMany(claims, read);
    },
    replace(id, generation, read) {
      calls.push(indices.get(id));
      return view.replace(id, generation, read);
    },
  };
  const changes = { processed: 0, unchanged: 0 };
  stageAndReplace(checkedView, entries, (path) => byPath.get(path), changes);
  assert.deepEqual(calls, [[0, 3, 6, 9, 12, 15], 1, 2, 4, 5, 7, 8, 10, 11, 13, 14, 16, 17, [18]]);
  assert.deepEqual(changes, { processed: 19, unchanged: 0 });
  assert.equal(view.search("BATCH-17").length, 7);
  assert.deepEqual(f.calls(), [7, 7]);
  assert(view.integrity());
});
