import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { linkSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { DOCX_PROFILE, MD_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import {
  MAX_MARKDOWN_BATCH,
  persistentMarkdownView,
  persistentNamedMixedView,
  readNamedMixedView,
} from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { MIXED_COORDINATES } from "../core/source-coordinates.mjs";
import {
  supportedRuntime,
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
  VERSION,
} from "../tools/fixture-child-protocol.mjs";
import {
  startObservedNamedMixedFixture,
  startObservedMarkdownFixture,
} from "../tools/fixture-current-client.mjs";
import {
  namedMixedObservedReply,
  markdownObservedReply,
} from "../tools/internal/current-fixture-reply.mjs";
import { loadCatalog, saveCatalog } from "../tools/internal/markdown-catalog.mjs";
import { observeNamedMixed } from "../tools/markdown-inventory.mjs";
import {
  bindMarkdownPilotAuthority,
  bindNamedMixedPilotAuthority,
  refreshNamedMixedPilot,
  resolveNamedMixedPilot,
  searchNamedMixedPilot,
  searchMarkdownPilot,
} from "../tools/markdown-pilot.mjs";
import { markdownFramedPeer } from "./support/markdown-framed-peer.mjs";
import { discardDerived, fixture, initial, q, rowId } from "./support/markdown-pilot.mjs";

// Opaque synthetic byte identities and predeclared canonical evidence. These
// are deliberately not PDF/DOCX files or qualification of a native parser.
const pdfPath = "Архитектура/План проекта.pdf";
const docxPath = "Требования к системе.docx";
const pdf = Buffer.from("named PDF revision A");
const editedPdf = Buffer.from("named PDF revision B");
const docx = Buffer.from("named DOCX revision A");
const pdfLocator = {
  kind: "pdf-page",
  page: 1,
  line: 3,
  startWord: 0,
  endWord: 2,
  box: [12, 24, 90, 36],
};
const docxLocator = {
  kind: "docx-structure",
  part: "word/document.xml",
  path: [0, 3],
  startChar: 0,
  endChar: 14,
  cellRange: null,
};
const identity = (f) =>
  new Map(loadCatalog(f.catalog, MIXED_COORDINATES).map(({ id, pathKey }) => [pathKey, id]));

function docxResult(raw) {
  return {
    revision: sourceDigest(raw),
    profile: DOCX_PROFILE,
    outcome: "complete",
    reasons: [],
    properties: [],
    units: [
      {
        id: "word/document.xml:0.3",
        locator: docxLocator,
        label: "heading",
        excerpt: "REQ-17 Договор",
      },
    ],
  };
}

function setup(t) {
  const f = fixture(t);
  const oldId = identity(f).get(initial);
  writeFileSync(join(f.sources, pdfPath), pdf);
  writeFileSync(join(f.sources, docxPath), docx);
  writeFileSync(join(f.sources, ".obsidian", "excluded.pdf"), pdf);
  writeFileSync(join(f.sources, "ignored.PDF"), pdf);
  let pdfCalls = 0,
    docxCalls = 0,
    failing = false;
  const adapters = {
    pdfExtractor(raw) {
      pdfCalls++;
      assert(raw.equals(pdf) || raw.equals(editedPdf));
      if (failing) throw Error("synthetic-extractor-interruption");
      return {
        revision: sourceDigest(raw),
        profile: PDF_PROFILE,
        outcome: "partial",
        reason: "native-text-only",
        properties: [],
        units: [
          {
            id: "p1l3",
            locator: pdfLocator,
            excerpt: raw.equals(pdf) ? "REQ-17 План" : "EDIT-42 План",
          },
        ],
      };
    },
    docxExtractor(raw) {
      docxCalls++;
      assert.deepEqual(raw, docx);
      return docxResult(raw);
    },
  };
  return {
    ...f,
    oldId,
    adapters,
    refresh: (move) => refreshNamedMixedPilot(f.root, adapters, move),
    search: (term, predicate = null) => searchNamedMixedPilot(f.root, q(term, predicate)),
    calls: () => [pdfCalls, docxCalls],
    fail: (value) => {
      failing = value;
    },
  };
}

function reference(hit) {
  const { sourceId, revision, id, profile, locator, start, end } = hit;
  return profile
    ? { sourceId, revision, id, profile, locator }
    : { sourceId, revision, id, start, end };
}

test("named mixed discovery reuses the Markdown UUID catalogue and one typed canonical index", (t) => {
  const f = setup(t);
  const originalCatalog = readFileSync(f.catalog);
  assert.throws(() => refreshNamedMixedPilot(f.root, {}), /unavailable-extraction-profile/u);
  assert.deepEqual(readFileSync(f.catalog), originalCatalog);
  assert.equal(searchMarkdownPilot(f.root, q("REQ-17")).hits.length, 1);
  const observed = observeNamedMixed(f.sources);
  assert.equal(observed.files.size, 3);
  assert.equal(observed.files.get(pdfPath).revision, sourceDigest(pdf));
  assert.deepEqual(observed.read(docxPath, docx.length), docx);
  assert.equal(f.refresh().changes.processed, 2);
  assert.deepEqual(f.calls(), [1, 1]);
  const ids = identity(f);
  assert.equal(ids.get(initial), f.oldId);
  assert.equal(new Set(ids.values()).size, 3);
  const result = f.search("REQ-17");
  assert.equal(result.summary.basis, "trusted-named-mixed-plan");
  assert.equal(result.summary.outcomes.partial, 1);
  assert.equal(result.summary.completeWithinPlan, false);
  assert.equal(result.summary.excluded, 2);
  assert.deepEqual(new Set(result.hits.map((hit) => hit.sourcePath)), new Set(ids.keys()));
  const p = result.hits.find((hit) => hit.profile === PDF_PROFILE);
  const d = result.hits.find((hit) => hit.profile === DOCX_PROFILE);
  assert.equal(p.sourceId, ids.get(pdfPath));
  assert.equal(d.sourceId, ids.get(docxPath));
  assert.deepEqual(p.locator, pdfLocator);
  assert.deepEqual(d.locator, docxLocator);
  assert.equal(d.label, "heading");
  assert.equal(
    f.search("REQ-17", { key: "kind", type: "string", value: "adr" }).hits[0].sourceId,
    f.oldId,
  );
  for (const hit of result.hits) {
    const resolved = resolveNamedMixedPilot(f.root, reference(hit));
    assert.deepEqual(resolved.hit, hit);
    if (hit.profile)
      assert.deepEqual(resolved.original, {
        path: hit.sourcePath,
        profile: hit.profile,
        locator: hit.locator,
      });
    else assert.equal(resolved.original.path, initial);
  }
  assert.throws(
    () =>
      resolveNamedMixedPilot(f.root, {
        ...reference(p),
        locator: { ...pdfLocator, box: [13, 24, 90, 36] },
      }),
    /evidence-unavailable/u,
  );
  assert.throws(() => searchMarkdownPilot(f.root, q("REQ-17")), /invalid-markdown-catalog/u);
  assert.equal(f.refresh().changes.unchanged, 3);
  assert.deepEqual(f.calls(), [1, 1]);
});

test("named binary edit, interruption, explicit move, delete and derived rebuild preserve admitted identity", (t) => {
  const f = setup(t);
  f.refresh();
  const ids = identity(f);
  const id = ids.get(pdfPath);
  const old = f.search("REQ-17").hits.find((hit) => hit.sourceId === id);
  const row = rowId(f, id);
  const moved = "Перемещённый план.pdf";
  renameSync(join(f.sources, pdfPath), join(f.sources, moved));
  assert.equal(f.search("REQ-17").hits.length, 2);
  assert.equal(f.refresh({ from: pdfPath, to: moved }).changes.moved, 1);
  assert.equal(identity(f).get(moved), id);
  assert.equal(rowId(f, id), row);
  assert.deepEqual(f.calls(), [1, 1]);
  const renamed = f.search("REQ-17").hits.find((hit) => hit.sourceId === id);
  assert.equal(renamed.sourcePath, moved);
  writeFileSync(join(f.sources, moved), editedPdf);
  assert.throws(() => resolveNamedMixedPilot(f.root, reference(old)), /evidence-unavailable/u);
  assert.equal(f.search("REQ-17").hits.length, 2);
  f.fail(true);
  assert.throws(() => f.refresh(), /synthetic-extractor-interruption/u);
  assert.equal(f.search("EDIT-42").hits.length, 0);
  assert.equal(identity(f).get(moved), id);
  f.fail(false);
  assert.equal(f.refresh().changes.processed, 1);
  assert.equal(f.search("EDIT-42").hits[0].sourceId, id);
  assert.deepEqual(f.calls(), [3, 1]);
  rmSync(join(f.sources, docxPath));
  assert.equal(f.refresh().changes.removed, 1);
  assert(!identity(f).has(docxPath));
  assert.equal(f.search("REQ-17").hits.length, 1);
  const retained = readFileSync(f.catalog);
  discardDerived(f);
  assert.equal(f.refresh().changes.processed, 2);
  assert.deepEqual(readFileSync(f.catalog), retained);
  assert.equal(f.search("EDIT-42").hits[0].sourceId, id);
  assert.deepEqual(f.calls(), [4, 1]);
});

test("mixed named path/profile, scope and filesystem admission refuse mismatches without publication", (t) => {
  const f = setup(t);
  f.refresh();
  const ids = identity(f);
  const retained = readFileSync(f.catalog);
  const invalidPath = join(f.sources, "unsafe.pdf");
  for (const create of [
    () => symlinkSync(join(f.sources, pdfPath), invalidPath),
    () => linkSync(join(f.sources, pdfPath), invalidPath),
    () => writeFileSync(invalidPath, Buffer.alloc(65537)),
  ]) {
    create();
    assert.throws(() => f.refresh());
    assert.deepEqual(readFileSync(f.catalog), retained);
    rmSync(invalidPath);
  }
  const invalidMove = "Renamed.docx";
  renameSync(join(f.sources, pdfPath), join(f.sources, invalidMove));
  assert.throws(() => f.refresh({ from: pdfPath, to: invalidMove }), /invalid-markdown-move/u);
  assert.deepEqual(readFileSync(f.catalog), retained);
  renameSync(join(f.sources, invalidMove), join(f.sources, pdfPath));
  const view = persistentNamedMixedView(f.db, "public", f.adapters);
  try {
    const pdfRow = view.indexedSources().find((row) => row.id === ids.get(pdfPath));
    assert.throws(
      () => view.stage(ids.get(pdfPath), sourceDigest(pdf), DOCX_PROFILE, pdfPath),
      /fixture-profile-mismatch/u,
    );
    assert.throws(
      () =>
        view.rename(pdfRow.id, pdfRow.generation, "Wrong.docx", () =>
          assert.fail("wrong-format original read"),
        ),
      /fixture-profile-mismatch/u,
    );
    assert.throws(
      () =>
        view.current({
          excluded: 0,
          sources: [
            { id: pdfRow.id, pathKey: pdfPath, profile: MD_PROFILE, revision: pdfRow.revision },
          ],
        }),
      /invalid-current-source/u,
    );
    assert.throws(
      () => persistentNamedMixedView(f.db, "restricted", f.adapters),
      /invalid-markdown-index/u,
    );
    const denied = readNamedMixedView(f.db, "restricted");
    try {
      assert.throws(
        () => denied.current({ excluded: 0, sources: [] }, q("REQ-17")),
        /invalid-markdown-index/u,
      );
    } finally {
      denied.close();
    }
    assert.equal(view.indexedSources().length, 3);
  } finally {
    view.close();
  }
  assert.deepEqual(f.calls(), [1, 1]);
});

test("named writer validates scope and mode again after a peer commits", (t) => {
  const f = fixture(t);
  discardDerived(f);
  const primary = persistentNamedMixedView(f.db, "public", { create: true });
  const foreign = persistentNamedMixedView(f.db, "restricted");
  const markdown = persistentMarkdownView(f.db, "public");
  try {
    const id = randomUUID();
    const raw = Buffer.from("SCOPE-17\n");
    const revision = sourceDigest(raw);
    const { generation } = primary.stage(id, revision, MD_PROFILE, "A.md");
    assert(primary.replace(id, generation, () => raw));
    assert.throws(
      () => foreign.stage(randomUUID(), revision, MD_PROFILE, "B.md"),
      /invalid-markdown-index/u,
    );
    // The Markdown writer has already validated this same-scope index.
    const second = markdown.stage(randomUUID(), revision, MD_PROFILE, "C.md");
    assert.equal(second.outcome, "pending");
    const binary = persistentNamedMixedView(f.db, "public", { docxExtractor: docxResult });
    try {
      const d = randomUUID();
      const claim = binary.stage(d, sourceDigest(docx), DOCX_PROFILE, "D.docx");
      assert(binary.replace(d, claim.generation, () => docx));
      assert.throws(
        () => markdown.stage(randomUUID(), revision, MD_PROFILE, "E.md"),
        /invalid-markdown-index/u,
      );
      assert.throws(() => markdown.remove(id, generation), /invalid-markdown-index/u);
    } finally {
      binary.close();
    }
    assert.equal(primary.indexedSources().length, 3);
    const plan = {
      excluded: 0,
      sources: primary
        .indexedSources()
        .map(({ id, pathKey, revision, profile }) => ({ id, pathKey, revision, profile })),
    };
    assert.deepEqual(
      primary.current(plan, q("SCOPE-17")).hits.map((hit) => hit.sourceId),
      [id],
    );
    assert(primary.integrity());
  } finally {
    markdown.close();
    foreign.close();
    primary.close();
  }
});

test("killed mixed refresh preserves committed work and permits explicit exact-generation recovery", (t) => {
  const f = setup(t);
  f.refresh();
  const before = identity(f);
  const id = before.get(pdfPath);
  const retained = [before.get(initial), before.get(docxPath)];
  const rows = retained.map((sourceId) => rowId(f, sourceId));
  const duplicate = "A-first.docx";
  writeFileSync(join(f.sources, duplicate), docx);
  writeFileSync(join(f.sources, pdfPath), editedPdf);
  assert.equal(f.search("REQ-17").hits.length, 2);
  const script = `import { writeSync } from "node:fs";
    import { refreshNamedMixedPilot } from "./tools/markdown-pilot.mjs";
    refreshNamedMixedPilot(process.argv[1], {
      docxExtractor() { writeSync(1, "DOCX\\n"); return JSON.parse(process.argv[2]); },
      pdfExtractor() { writeSync(1, "PDF\\n"); process.kill(process.pid, "SIGKILL"); }
    });`;
  const child = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", script, f.root, JSON.stringify(docxResult(docx))],
    { encoding: "utf8", timeout: 10000 },
  );
  assert.ifError(child.error);
  assert.equal(child.signal, "SIGKILL", child.stderr);
  assert.equal(child.stdout, "DOCX\nPDF\n");
  const assigned = identity(f);
  const duplicateId = assigned.get(duplicate);
  assert(duplicateId && duplicateId !== before.get(docxPath));
  assert.equal(assigned.get(pdfPath), id);
  const duplicateRow = rowId(f, duplicateId);
  assert.deepEqual(
    retained.map((sourceId) => rowId(f, sourceId)),
    rows,
  );
  assert.equal(f.search("REQ-17").hits.length, 3);
  assert.equal(f.search("EDIT-42").hits.length, 0);
  const sql = new DatabaseSync(f.db, { readOnly: true });
  let interrupted;
  try {
    interrupted = sql.prepare("SELECT generation,outcome,detail FROM source WHERE id=?").get(id);
    assert.equal(interrupted.outcome, "pending");
    assert(JSON.parse(interrupted.detail).fixtureAdmission);
  } finally {
    sql.close();
  }
  assert.throws(() => f.refresh(), /refresh-not-ready/u);
  assert.deepEqual(f.calls(), [1, 1]);
  const view = persistentNamedMixedView(f.db, "public", f.adapters);
  try {
    const { generation } = interrupted;
    assert(view.remove(id, generation));
    assert.equal(
      view.replace(id, generation, () => assert.fail("old generation read")),
      false,
    );
  } finally {
    view.close();
  }
  assert.equal(f.refresh().changes.processed, 1);
  assert.deepEqual(f.calls(), [2, 1]);
  assert.deepEqual(identity(f), assigned);
  assert.equal(rowId(f, duplicateId), duplicateRow);
  assert.deepEqual(
    retained.map((sourceId) => rowId(f, sourceId)),
    rows,
  );
  const hit = f.search("EDIT-42").hits[0];
  assert.equal(hit.sourceId, id);
  assert.deepEqual(resolveNamedMixedPilot(f.root, reference(hit)).hit, hit);
  const recovered = persistentNamedMixedView(f.db, "public", f.adapters);
  try {
    assert(recovered.integrity());
    assert.notEqual(
      recovered.indexedSources().find((row) => row.id === id).generation,
      interrupted.generation,
    );
  } finally {
    recovered.close();
  }
});

test("named mixed rejects an extractor result with the wrong profile or revision", (t) => {
  const f = setup(t);
  for (const pdfExtractor of [
    () => docxResult(docx),
    (raw) => ({ ...f.adapters.pdfExtractor(raw), revision: "a".repeat(64) }),
  ]) {
    assert.throws(
      () => refreshNamedMixedPilot(f.root, { ...f.adapters, pdfExtractor }),
      /invalid-pdf-result/u,
    );
    assert.equal(
      f.search("REQ-17").hits.some((hit) => hit.sourcePath === pdfPath),
      false,
    );
  }
  assert.equal(f.refresh().changes.processed, 2);
  assert.equal(f.search("REQ-17").hits.length, 3);
});

test("named mixed framed reader returns strict typed hits, stale counters and excludes unregistered sources", async (t) => {
  const f = setup(t);
  f.refresh();
  const { session } = markdownFramedPeer(t, f, "named-mixed", "named-mixed");
  await session.ready;
  assert.equal(session.searchMode, "named-mixed");
  assert.equal(session.original, undefined);
  const first = await session.search(q("REQ-17"));
  assert.deepEqual(first, f.search("REQ-17"));
  assert.equal(first.hits.length, 3);
  assert.deepEqual(first.hits.find((hit) => hit.profile === PDF_PROFILE).locator, pdfLocator);
  assert.deepEqual(first.hits.find((hit) => hit.profile === DOCX_PROFILE).locator, docxLocator);
  assert.deepEqual(
    await session.search(q("REQ-17", { key: "kind", type: "string", value: "adr" })),
    f.search("REQ-17", { key: "kind", type: "string", value: "adr" }),
  );
  assert.deepEqual((await session.search(q("absent"))).hits, []);
  writeFileSync(join(f.sources, pdfPath), editedPdf);
  writeFileSync(join(f.sources, "Unadmitted.md"), "REQ-17");
  const stale = await session.search(q("REQ-17"));
  assert.equal(stale.summary.freshness.stale, 1);
  assert.equal(stale.summary.outcomes.pending, 1);
  assert.equal(stale.summary.excluded, first.summary.excluded + 1);
  assert.equal(stale.hits.length, 2);
  assert(!stale.hits.some((hit) => hit.profile === PDF_PROFILE));
  await assert.rejects(session.search({ ...q("REQ-17"), scope: "restricted" }), /BAD_REQUEST/u);
  assert.deepEqual(f.calls(), [1, 1]);
  saveCatalog(f.catalog, loadCatalog(f.catalog, MIXED_COORDINATES), MIXED_COORDINATES);
  await assert.rejects(session.search(q("REQ-17")), /REVOKED/u);
  await session.exited;
});

test("named mixed authority and replies distinguish explicit modes and typed coordinates", async (t) => {
  const f = fixture(t);
  const a = bindNamedMixedPilotAuthority(f.root);
  const md = bindMarkdownPilotAuthority(f.root);
  t.after(a.close);
  t.after(md.close);
  assert.notEqual(a.token, md.token);
  assert.throws(() => bindNamedMixedPilotAuthority(f.root, md.token), /REVOKED/u);
  assert.throws(() => bindMarkdownPilotAuthority(f.root, a.token), /REVOKED/u);
  const initial = a.search("REQ-17", null, 5);
  assert.equal(initial.summary.completeWithinPlan, true);
  writeFileSync(join(f.sources, "Excluded.md"), "REQ-17");
  const excluded = a.search("REQ-17", null, 5);
  assert.equal(excluded.summary.completeWithinPlan, true);
  assert.equal(excluded.summary.excluded, initial.summary.excluded + 1);
  assert.deepEqual(excluded.hits, initial.hits);
  const mixed = setup(t);
  mixed.refresh();
  const rows = loadCatalog(mixed.catalog, MIXED_COORDINATES);
  const validate = namedMixedObservedReply(rows);
  const good = { v: VERSION, id: 1, ok: true, result: mixed.search("REQ-17") };
  const valid = (msg) => validate(msg, "search", 1, "public", 5);
  assert(valid(good));
  assert(!validate(good, "search", 1, "restricted", 5));
  assert(!markdownObservedReply(loadCatalog(f.catalog))(good, "search", 1, "public", 5));
  for (const change of [
    (r) => {
      r.summary.basis = "trusted-markdown-plan";
    },
    (r) => {
      r.summary.freshness.current--;
    },
    (r) => {
      r.hits.find((h) => h.profile === PDF_PROFILE).locator.page = 0;
    },
    (r) => {
      r.hits.find((h) => h.profile === DOCX_PROFILE).profile = PDF_PROFILE;
    },
    (r) => {
      r.hits.find((h) => h.profile === PDF_PROFILE).sourcePath = docxPath;
    },
    (r) => {
      r.hits.find((h) => h.profile === DOCX_PROFILE).sourceId = md.sources[0].id;
    },
  ]) {
    const bad = structuredClone(good);
    change(bad.result);
    assert(!valid(bad));
  }
  assert(valid({ v: VERSION, id: 1, ok: false, error: "RESULT_LIMIT" }));
  const peer = markdownFramedPeer(t, f, "named-mixed", "strict");
  await peer.session.ready;
  await assert.rejects(peer.session.search(q("REQ-17")), /BAD_RESPONSE/u);
  await peer.session.exited;
});

test("named mixed framed reader refuses a complete oversized reply without fallback", async (t) => {
  const f = setup(t);
  for (let i = 0; i < 5; i++)
    writeFileSync(join(f.sources, "Large-" + i + ".md"), "BOUNDARY " + "x".repeat(16500));
  f.refresh();
  const { session } = markdownFramedPeer(t, f, "named-mixed", "named-mixed");
  await session.ready;
  await assert.rejects(session.search(q("BOUNDARY")), /RESULT_LIMIT/u);
  const smaller = { ...q("BOUNDARY"), limit: 1 };
  assert.deepEqual(await session.search(smaller), searchNamedMixedPilot(f.root, smaller));
  await session.close();
  await session.exited;
  assert.deepEqual(f.calls(), [1, 1]);
});

test("pinned named mixed standalone reader is explicit and matches CLI without writes", async (t) => {
  const f = setup(t);
  f.refresh();
  if (!supportedRuntime()) {
    assert.throws(() => startObservedNamedMixedFixture(f.root), /INCOMPATIBLE/u);
    return;
  }
  assert.throws(() => startObservedMarkdownFixture(f.root, "named-mixed"), /BAD_REQUEST/u);
  assert.throws(() => startObservedNamedMixedFixture(f.root + "-missing"), /BAD_REQUEST/u);
  const index = readFileSync(f.db);
  const catalog = readFileSync(f.catalog);
  const session = startObservedNamedMixedFixture(f.root);
  try {
    await session.ready;
    assert.equal(session.original, undefined);
    for (const query of [
      q("REQ-17"),
      q("REQ-17", { key: "kind", type: "string", value: "adr" }),
      q("absent"),
    ]) {
      const expected = mixedCli(f.root, "--search-mixed", JSON.stringify(query));
      assert.equal(expected.status, 0, expected.stderr);
      assert.deepEqual(await session.search(query), JSON.parse(expected.stdout));
    }
    writeFileSync(join(f.sources, pdfPath), editedPdf);
    const stale = await session.search(q("REQ-17"));
    assert.equal(stale.summary.freshness.stale, 1);
    assert.equal(stale.summary.outcomes.pending, 1);
    assert.equal(stale.hits.length, 2);
    const cli = mixedCli(f.root, "--search-mixed", JSON.stringify(q("REQ-17")));
    assert.equal(cli.status, 0, cli.stderr);
    assert.deepEqual(stale, JSON.parse(cli.stdout));
    await session.close();
    assert.deepEqual(readFileSync(f.db), index);
    assert.deepEqual(readFileSync(f.catalog), catalog);
    assert.deepEqual(f.calls(), [1, 1]);
  } finally {
    session.revoke();
    await session.exited;
  }
});

function mixedCli(root, action, input) {
  return spawnSync(process.execPath, ["tools/markdown-pilot.mjs", action, root], {
    input,
    encoding: "utf8",
    timeout: 5000,
  });
}

function assertCliRefusal(result) {
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /Markdown pilot failed/u);
}

test("explicit named mixed CLI returns ordered canonical hits and typed targets without extraction", (t) => {
  const f = setup(t);
  f.refresh();
  const catalog = readFileSync(f.catalog);
  const index = readFileSync(f.db);
  const queries = [
    q("REQ-17"),
    q("REQ-17", { key: "kind", type: "string", value: "adr" }),
    q("not-present"),
  ];
  const hits = f.search("REQ-17").hits;
  assert.equal(hits.length, 3);
  for (const query of queries) {
    const result = mixedCli(f.root, "--search-mixed", JSON.stringify(query));
    if (supportedRuntime()) {
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(JSON.parse(result.stdout), searchNamedMixedPilot(f.root, query));
    } else assertCliRefusal(result);
  }
  for (const hit of hits) {
    const result = mixedCli(f.root, "--resolve-mixed", JSON.stringify(reference(hit)));
    if (supportedRuntime()) {
      assert.equal(result.status, 0, result.stderr);
      const { original } = resolveNamedMixedPilot(f.root, reference(hit));
      const { path, from, to } = original;
      const target = hit.profile ? original : { path, from, to };
      assert.deepEqual(JSON.parse(result.stdout), { hit, target });
      const expected =
        hit.profile === PDF_PROFILE
          ? { path: pdfPath, profile: PDF_PROFILE, locator: pdfLocator }
          : hit.profile === DOCX_PROFILE
            ? { path: docxPath, profile: DOCX_PROFILE, locator: docxLocator }
            : {
                path: initial,
                from: { line: 3, ch: 0 },
                to: { line: 3, ch: "Решение REQ-17".length },
              };
      assert.deepEqual(target, expected);
      assert(!Object.hasOwn(JSON.parse(result.stdout).target, "text"));
    } else assertCliRefusal(result);
  }
  assert.deepEqual(f.calls(), [1, 1]);
  assert.deepEqual(readFileSync(f.catalog), catalog);
  assert.deepEqual(readFileSync(f.db), index);
});

test("named mixed CLI denies stale or forged references, bad input and legacy implicit mode", (t) => {
  const f = setup(t);
  f.refresh();
  const hit = f.search("REQ-17").hits.find((hit) => hit.profile === PDF_PROFILE);
  const ref = reference(hit);
  for (const invalid of [
    { ...ref, locator: { ...pdfLocator, box: [13, 24, 90, 36] } },
    { ...ref, path: "../private.pdf" },
    { ...ref, sourceId: "00000000-0000-4000-8000-000000000001" },
  ])
    assertCliRefusal(mixedCli(f.root, "--resolve-mixed", JSON.stringify(invalid)));
  assertCliRefusal(mixedCli(f.root, "--search-mixed", "{"));
  assertCliRefusal(mixedCli(f.root, "--search-mixed", " ".repeat(MAX_REQUEST_BYTES + 1)));
  assertCliRefusal(mixedCli(f.root, "--search", JSON.stringify(q("REQ-17"))));
  assertCliRefusal(mixedCli(f.root, "--resolve", JSON.stringify(ref)));
  writeFileSync(join(f.sources, pdfPath), editedPdf);
  assertCliRefusal(mixedCli(f.root, "--resolve-mixed", JSON.stringify(ref)));
  const result = mixedCli(f.root, "--search-mixed", JSON.stringify(q("REQ-17")));
  if (supportedRuntime()) {
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), f.search("REQ-17"));
    assert.equal(JSON.parse(result.stdout).hits.length, 2);
    assert(!JSON.parse(result.stdout).summary.completeWithinPlan);
  } else assertCliRefusal(result);
  assert.deepEqual(f.calls(), [1, 1]);
});

test("named mixed CLI refuses oversized complete responses without truncating evidence", (t) => {
  const f = setup(t);
  for (let i = 0; i < 5; i++)
    writeFileSync(join(f.sources, "boundary-" + i + ".md"), "BOUNDARY " + "x".repeat(16500));
  writeFileSync(join(f.sources, "huge.md"), "OVERSIZE " + "x".repeat(65400));
  f.refresh();
  const expected = f.search("BOUNDARY");
  assert.equal(expected.hits.length, 5);
  assert(Buffer.byteLength(JSON.stringify(expected)) > MAX_RESPONSE_BYTES);
  assertCliRefusal(mixedCli(f.root, "--search-mixed", JSON.stringify(q("BOUNDARY"))));
  const smaller = { ...q("BOUNDARY"), limit: 1 };
  const result = mixedCli(f.root, "--search-mixed", JSON.stringify(smaller));
  if (supportedRuntime()) {
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), searchNamedMixedPilot(f.root, smaller));
  } else assertCliRefusal(result);
  const huge = f.search("OVERSIZE").hits[0];
  assert(huge.excerpt.length > 65400);
  assertCliRefusal(mixedCli(f.root, "--search-mixed", JSON.stringify(q("OVERSIZE"))));
  assertCliRefusal(mixedCli(f.root, "--resolve-mixed", JSON.stringify(reference(huge))));
  assert.deepEqual(f.calls(), [1, 1]);
});

test("mixed staging groups are bounded and atomic without grouping binary extraction", (t) => {
  const f = setup(t);
  f.refresh();
  const view = persistentNamedMixedView(f.db, "public", f.adapters);
  try {
    assert.equal(view.replaceMany, undefined);
    assert.equal(view.stageMany, undefined);
    const before = view.indexedSources();
    const existing = before.map(({ id, pathKey, revision, profile }) => ({
      id,
      pathKey,
      revision,
      profile,
    }));
    assert.deepEqual(
      view.stageMixedMany(existing),
      before.map(({ generation, outcome }) => ({ generation, outcome })),
    );
    const raw = Buffer.from("BATCH-17\n");
    const a = {
      id: randomUUID(),
      pathKey: "Batch.md",
      revision: sourceDigest(raw),
      profile: MD_PROFILE,
    };
    const b = {
      id: randomUUID(),
      pathKey: "Batch.pdf",
      revision: sourceDigest(pdf),
      profile: PDF_PROFILE,
    };
    const c = {
      id: randomUUID(),
      pathKey: "Batch.docx",
      revision: sourceDigest(docx),
      profile: DOCX_PROFILE,
    };
    const edited = {
      ...existing.find(({ profile }) => profile === PDF_PROFILE),
      revision: sourceDigest(editedPdf),
    };
    for (const invalid of [
      [],
      [a, a],
      Array.from({ length: MAX_MARKDOWN_BATCH + 1 }, (_, i) => ({
        ...a,
        id: randomUUID(),
        pathKey: "Batch-" + i + ".md",
      })),
      [a, { ...b, pathKey: "../Batch.pdf" }],
      [a, { ...b, profile: undefined }],
      [a, { ...b, profile: DOCX_PROFILE }],
      [edited, { ...b, pathKey: pdfPath }],
    ]) {
      assert.throws(() => view.stageMixedMany(invalid));
      assert.deepEqual(view.indexedSources(), before);
    }
    const withoutAdapters = persistentNamedMixedView(f.db, "public");
    try {
      assert.throws(
        () => withoutAdapters.stageMixedMany([a, b]),
        /unavailable-extraction-profile/u,
      );
      assert.deepEqual(withoutAdapters.indexedSources(), before);
    } finally {
      withoutAdapters.close();
    }
    const batch = [a, b, c];
    const staged = view.stageMixedMany(batch);
    assert(staged.every(({ outcome }) => outcome === "pending"));
    assert.deepEqual(f.calls(), [1, 1]);
    for (const [i, entry] of batch.entries()) {
      assert(view.replace(entry.id, staged[i].generation, () => [raw, pdf, docx][i]));
    }
    assert.deepEqual(f.calls(), [2, 2]);
    assert.deepEqual(
      view.stageMixedMany(batch),
      staged.map(({ generation }, i) => ({
        generation,
        outcome: i === 1 ? "partial" : "complete",
      })),
    );
    assert(view.integrity());
  } finally {
    view.close();
  }
});
