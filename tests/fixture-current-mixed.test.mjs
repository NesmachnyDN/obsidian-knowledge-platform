import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { DOCX_PROFILE, MD_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { currentFixtureBinding } from "../tools/internal/current-fixture-binding.mjs";
import { observedReply } from "../tools/internal/current-fixture-reply.mjs";
import { createObservedSearchModal } from "../tools/synthetic-plugin-fixture/observed-search-modal.cjs";
import { Modal } from "./support/modal-test-double.mjs";
import { bindingFor, cli, session } from "./support/observed-session.mjs";

// Synthetic byte identities and predeclared extractor doubles; not native parsing.
const md = Buffer.from("---\nkind: adr\n---\nTOKEN Markdown\n");
const pdf = Buffer.from("synthetic PDF identity for mixed transport");
const docx = Buffer.from("synthetic DOCX identity for mixed transport");
const pdfUnit = {
  id: "p2l1",
  locator: { kind: "pdf-page", page: 2, line: 1, startWord: 0, endWord: 2, box: [10, 10, 50, 20] },
  excerpt: "TOKEN PDF",
};
const docxUnit = {
  id: "word/document.xml:0.1.1.0.1",
  locator: {
    kind: "docx-structure",
    part: "word/document.xml",
    path: [0, 1, 1, 0, 1],
    startChar: 0,
    endChar: 10,
    cellRange: [0, 1, 0, 2],
  },
  label: "text",
  excerpt: "TOKEN DOCX",
};
const q = { term: "TOKEN", predicate: null, limit: 5 };
const entry = (id, extension, scope = "public", pathKey = id) => ({
  id,
  pathKey,
  scope,
  extension,
});

function setup(t) {
  const root = mkdtempSync("/tmp/okp-child-fixture-");
  const sources = join(root, "sources"),
    db = join(root, "index.sqlite");
  const catalog = [
    entry("g01", ".md"),
    entry("g02", ".pdf", "public", "g12"),
    entry("g03", ".docx"),
    entry("g04", ".md"),
    entry("g05", ".pdf"),
    entry("g06", ".bin"),
    entry("g07", ".docx", "restricted"),
  ];
  mkdirSync(sources);
  writeFileSync(join(root, "catalog.json"), JSON.stringify({ catalog }));
  let extractions = 0;
  const adapters = {
    pdfExtractor(raw) {
      extractions++;
      assert.deepEqual(raw, pdf);
      return {
        revision: sourceDigest(raw),
        profile: PDF_PROFILE,
        outcome: "partial",
        reason: "native-text-only",
        properties: [],
        units: [pdfUnit],
      };
    },
    docxExtractor(raw) {
      extractions++;
      assert.deepEqual(raw, docx);
      return {
        revision: sourceDigest(raw),
        profile: DOCX_PROFILE,
        outcome: "complete",
        reasons: [],
        properties: [],
        units: [docxUnit],
      };
    },
  };
  const writer = persistentFixtureView(db, "public", { create: true, ...adapters });
  const restricted = persistentFixtureView(db, "restricted", adapters);
  t.after(() => {
    restricted.close();
    writer.close();
    rmSync(root, { recursive: true, force: true });
  });
  function add(id, raw, profile, view = writer, pending = false) {
    const row = catalog.find((item) => item.id === id);
    writeFileSync(join(sources, row.pathKey + row.extension), raw);
    const { generation } = view.stage(id, sourceDigest(raw), profile, row.pathKey);
    if (!pending) assert(view.replace(id, generation, () => raw));
  }
  add("g01", md, MD_PROFILE);
  add("g02", pdf, PDF_PROFILE);
  add("g03", docx, DOCX_PROFILE);
  add("g05", pdf, PDF_PROFILE, writer, true);
  add("g07", docx, DOCX_PROFILE, restricted);
  writeFileSync(join(sources, "g06.bin"), "unsupported");
  return { root, sources, db, catalog, writer, extractions: () => extractions };
}

test("mixed observed transport reuses canonical current evidence and exact typed originals", async (t) => {
  const f = setup(t);
  const c = session(t, f.root, "public", true);
  try {
    await c.ready;
    assert.equal(c.mixed, true);
    const result = await c.search(q);
    assert.deepEqual(result, cli(f, "public", q, true));
    assert.deepEqual(result.hits.map((hit) => hit.sourceId).sort(), ["g01", "g02", "g03"]);
    assert.equal(result.summary.outcomes.partial, 1);
    assert.equal(result.summary.outcomes.complete, 2);
    assert.equal(result.summary.outcomes.pending, 2);
    assert.equal(result.summary.outcomes.unsupported, 1);
    assert.equal(result.summary.excluded, 1);
    assert.equal(result.summary.completeWithinPlan, false);
    const [m, p, d] = ["g01", "g02", "g03"].map((id) =>
      result.hits.find((hit) => hit.sourceId === id),
    );
    assert.deepEqual(c.original(m), {
      path: "g01.md",
      text: md.toString(),
      from: { line: 3, ch: 0 },
      to: { line: 3, ch: 14 },
    });
    assert.deepEqual(c.original(p), {
      path: "g12.pdf",
      profile: PDF_PROFILE,
      locator: pdfUnit.locator,
    });
    assert.deepEqual(c.original(d), {
      path: "g03.docx",
      profile: DOCX_PROFILE,
      locator: docxUnit.locator,
    });
    assert.throws(() => c.original({ ...p, locator: { ...p.locator, page: 1 } }), /MISMATCH/u);
    assert.throws(() => c.original({ ...d, sourcePath: "g07" }), /MISMATCH/u);
    const typed = { ...q, predicate: { key: "kind", type: "string", value: "adr" } };
    assert.deepEqual((await c.search(typed)).hits, [m]);
    assert.throws(() => c.original(d), /MISMATCH/u);
    await c.search(q);
    writeFileSync(join(f.sources, "g12.pdf"), "changed");
    assert.throws(() => c.original(p), /evidence-unavailable/u);
    assert.deepEqual((await c.search(q)).hits.map((hit) => hit.sourceId).sort(), ["g01", "g03"]);
    writeFileSync(join(f.sources, "g12.pdf"), pdf);
    await c.search(q);
    f.writer.stage("g02", sourceDigest(Buffer.from("later")), PDF_PROFILE, "g12");
    assert.throws(() => c.original(p), /evidence-unavailable/u);
    rmSync(join(f.sources, "g07.docx"));
    symlinkSync("absent", join(f.sources, "g07.docx"));
    assert.deepEqual((await c.search(q)).hits.map((hit) => hit.sourceId).sort(), ["g01", "g03"]);
    assert.equal(f.extractions(), 3);
    const legacy = session(t, f.root);
    try {
      await legacy.ready;
      assert.deepEqual((await legacy.search(q)).hits, [m]);
      assert.equal((await legacy.search(q)).summary.outcomes.unsupported, 4);
    } finally {
      legacy.revoke();
      await legacy.exited;
    }
  } finally {
    c.revoke();
    await c.exited;
  }
});

test("mixed admission token and reply checks reject scope, profile, locator and path substitutions", (t) => {
  const f = setup(t);
  const b = bindingFor(f.root, "public", true);
  const legacy = bindingFor(f.root);
  assert.notEqual(b.token, legacy.token);
  assert.throws(() => currentFixtureBinding(f.root, "public", legacy.token, true), /REVOKED/u);
  assert.throws(() => currentFixtureBinding(f.root, "public", b.token), /REVOKED/u);
  const result = cli(f, "public", q, true);
  const validate = observedReply(b);
  const check = (hits) =>
    validate({ v: 1, id: 1, ok: true, result: { ...result, hits } }, "search", 1, "public", 5);
  assert(check(result.hits));
  assert.equal(
    observedReply(legacy)({ v: 1, id: 1, ok: true, result }, "search", 1, "public", 5),
    false,
  );
  const p = result.hits.find((hit) => hit.profile === PDF_PROFILE),
    d = result.hits.find((hit) => hit.profile === DOCX_PROFILE);
  for (const bad of [
    { ...p, sourcePath: "g22" },
    { ...p, sourceId: "g07" },
    { ...p, profile: DOCX_PROFILE },
    { ...p, locator: { ...p.locator, page: 3 } },
    { ...p, extra: true },
    { ...d, locator: { ...d.locator, path: [0, 1] } },
    { ...d, label: "invented" },
  ])
    assert.equal(check([bad]), false);
});

test("mixed modal renders exact typed locations and hands off only a rechecked result", async (t) => {
  const f = setup(t);
  const c = session(t, f.root, "public", true);
  const delivered = [];
  const modal = createObservedSearchModal(
    Modal,
    {},
    c,
    async (hit, current) => {
      assert(current());
      delivered.push(c.original(hit));
    },
    () => {},
  );
  try {
    modal.open();
    modal.input.value = "TOKEN";
    await modal.search();
    assert.equal(modal.hits.length, 3);
    const labels = modal.results.children.map((row) => row.children[0].textContent);
    assert(labels.some((label) => label.includes("g12.pdf: page 2, line 1")));
    assert(labels.some((label) => label.includes("g03.docx: word/document.xml [0.1.1.0.1]")));
    const d = modal.hits.find((hit) => hit.profile === DOCX_PROFILE);
    await modal.select(d);
    assert.deepEqual(delivered, [
      { path: "g03.docx", profile: DOCX_PROFILE, locator: docxUnit.locator },
    ]);
    assert.equal(modal.closed, true);
    await c.exited;
  } finally {
    c.revoke();
    await c.exited;
  }
});
