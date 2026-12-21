import assert from "node:assert/strict";
import { readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { persistentNamedMixedView, readNamedMixedView } from "../core/fixture-lifecycle.mjs";
import { DOCX_PROFILE, MD_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { bindNamedSources } from "../core/named-sources.mjs";
import { MIXED_COORDINATES } from "../core/source-coordinates.mjs";
import { supportedRuntime, VERSION } from "../tools/fixture-child-protocol.mjs";
import { startObservedNamedMixedFixture } from "../tools/fixture-current-client.mjs";
import { namedMixedObservedReply } from "../tools/internal/current-fixture-reply.mjs";
import { loadCatalog, saveCatalog } from "../tools/internal/markdown-catalog.mjs";
import {
  resolveNamedMixedPilot,
  searchVerifiedNamedMixedCandidates,
} from "../tools/markdown-pilot.mjs";
import { markdownFramedPeer } from "./support/markdown-framed-peer.mjs";
import { fixture, initial, q } from "./support/markdown-pilot.mjs";
import {
  setup,
  pdfPath,
  docxPath,
  pdfLocator,
  docxLocator,
  editedPdf,
  reference,
  mixedCli,
  readOnlyWitness,
  invalidMixedHitMutations,
} from "./support/named-mixed-pilot.mjs";

const query = q("REQ-17");
const mode = "named-mixed-verified";
const envelope = (hits, withheld = 0) => ({
  basis: "verified-index-candidates",
  corpusFreshness: "unverified",
  completeWithinPlan: false,
  hits,
  withheld,
});

async function checkVerifiedSearch(t, owned) {
  const f = setup(t);
  f.refresh();
  const unchanged = readOnlyWitness(f);
  const session = owned
    ? startObservedNamedMixedFixture(f.root, "verified")
    : markdownFramedPeer(t, f, mode, mode).session;
  t.after(() => session.close());
  await session.ready;
  assert.equal(session.searchMode, mode);
  assert.equal(session.mixed, true);
  for (const request of [
    query,
    q("REQ-17", { key: "kind", type: "string", value: "adr" }),
    q("absent"),
    { ...query, limit: 1 },
  ]) {
    const expected = envelope(
      f.search(request.term, request.predicate).hits.slice(0, request.limit),
    );
    const result = searchVerifiedNamedMixedCandidates(f.root, request);
    assert.deepEqual(result, expected);
    assert.deepEqual(await session.search(request), expected);
    if (owned) {
      const cli = mixedCli(f.root, "--search-mixed-verified", JSON.stringify(request));
      assert.equal(cli.status, 0, cli.stderr);
      assert.deepEqual(JSON.parse(cli.stdout), expected);
    }
  }
  const { hits } = await session.search(query);
  assert.equal(hits.length, 3);
  assert.deepEqual(hits.find((hit) => hit.profile === PDF_PROFILE).locator, pdfLocator);
  assert.deepEqual(hits.find((hit) => hit.profile === DOCX_PROFILE).locator, docxLocator);
  for (const hit of hits) {
    const original = await session.original(hit);
    assert.equal(original.path, hit.sourcePath);
    if (hit.profile) assert.deepEqual(original.locator, hit.locator);
    else assert.equal(original.text, readFileSync(join(f.sources, initial), "utf8"));
    await assert.rejects(session.original({ ...hit, excerpt: "forged" }), /MISMATCH/u);
  }
  // The pinned CLI peer stays alive across 100 genuine operational queries.
  if (owned)
    for (let i = 0; i < 100; i++) assert.deepEqual(await session.search(query), envelope(hits));
  await session.close();
  unchanged();
}

test("verified mixed framed search preserves ordered strict evidence and Properties", (t) =>
  checkVerifiedSearch(t, false));

test("verified candidate scan preserves canonical ties independent of insertion order", (t) => {
  const f = fixture(t);
  const raw = Buffer.from("TIE-42\n");
  const entries = [2, 1].map((i) => ({
    id: `00000000-0000-4000-8000-00000000000${i}`,
    pathKey: `Tie-${i}.md`,
    profile: MD_PROFILE,
    revision: sourceDigest(raw),
  }));
  const writer = persistentNamedMixedView(f.db, "public");
  try {
    const staged = writer.stageMixedMany(entries);
    assert(
      writer.replaceMarkdownMany(
        entries.map(({ id }, i) => ({ id, generation: staged[i].generation })),
        () => raw,
      ),
    );
  } finally {
    writer.close();
  }
  const view = readNamedMixedView(f.db, "public");
  try {
    const admitted = new Map(entries.map(({ id, pathKey }) => [id, pathKey]));
    const request = q("TIE-42");
    const expected = view.current({ sources: entries, excluded: 0 }, request).hits;
    assert.deepEqual(
      expected.map((hit) => hit.sourceId),
      [entries[1].id, entries[0].id],
    );
    assert.deepEqual(
      view.verifiedCandidates(admitted, request, () => raw),
      { hits: expected, withheld: 0 },
    );
    assert.deepEqual(
      view.verifiedCandidates(admitted, { ...request, limit: 1 }, () => raw),
      { hits: expected.slice(0, 1), withheld: 0 },
    );
  } finally {
    view.close();
  }
});

test("verified eligibility rejects same-connection corruption outside the admitted subset", (t) => {
  const f = setup(t);
  f.refresh();
  const db = new DatabaseSync(f.db);
  try {
    const named = bindNamedSources(db, "public", MIXED_COORDINATES);
    const [selected, unadmitted] = named.indexed();
    const admitted = new Map([[selected.id, selected.pathKey]]);
    assert.deepEqual(named.eligibleIds(admitted), new Set([selected.id]));
    const version = db.prepare("PRAGMA data_version");
    const before = version.get().data_version;
    db.prepare("UPDATE source SET rev='invalid' WHERE id=?").run(unadmitted.id);
    assert.equal(version.get().data_version, before);
    assert.throws(() => named.eligibleIds(admitted), /invalid-markdown-index/u);
  } finally {
    db.close();
  }
});

test(
  "pinned operational CLI and 100 warm owned searches match strict evidence",
  { skip: !supportedRuntime() },
  (t) => checkVerifiedSearch(t, true),
);

test("mixed candidates withhold edited/deleted sources and leave unadmitted originals undiscovered", async (t) => {
  const f = setup(t);
  f.refresh();
  const { session } = markdownFramedPeer(t, f, mode, mode, true);
  await session.ready;
  const { hits } = await session.search(query);
  const pdf = hits.find((hit) => hit.profile === PDF_PROFILE);
  writeFileSync(join(f.sources, pdfPath), editedPdf);
  await assert.rejects(session.original(pdf), /BAD_REQUEST/u);
  rmSync(join(f.sources, docxPath));
  writeFileSync(join(f.sources, "New.md"), "NEW-42 REQ-17\n");
  const expected = envelope(
    hits.filter((hit) => !hit.profile),
    2,
  );
  assert.deepEqual(await session.search(query), expected);
  assert.deepEqual(searchVerifiedNamedMixedCandidates(f.root, query), expected);
  assert.deepEqual(await session.search(q("NEW-42")), envelope([]));
  await assert.rejects(session.original(pdf), /MISMATCH/u);
  assert.throws(() => resolveNamedMixedPilot(f.root, reference(pdf)), /evidence-unavailable/u);
  const strict = f.search("REQ-17");
  assert.equal(strict.summary.freshness.stale, 1);
  assert.equal(strict.summary.freshness.unverified, 1);
  assert.equal(strict.summary.completeWithinPlan, false);
  assert.deepEqual(strict.hits, expected.hits);
  assert.deepEqual(f.calls(), [1, 1]);
  saveCatalog(f.catalog, loadCatalog(f.catalog, MIXED_COORDINATES), MIXED_COORDINATES);
  await assert.rejects(session.search(query), /REVOKED/u);
  await session.exited;
});

test("mixed selected reads admit only bounded canonical coordinates and refuse index changes", (t) => {
  const f = setup(t);
  f.refresh();
  const admitted = new Map(
    loadCatalog(f.catalog, MIXED_COORDINATES).map(({ id, pathKey }) => [id, pathKey]),
  );
  const view = readNamedMixedView(f.db, "public");
  const sql = new DatabaseSync(f.db);
  t.after(() => {
    view.close();
    sql.close();
  });
  const read = (path) => readFileSync(join(f.sources, path));
  const expected = f.search("REQ-17").hits;
  const selected = [];
  assert.deepEqual(
    view.verifiedCandidates(admitted, { ...query, limit: 2 }, (path) => {
      selected.push(path);
      return read(path);
    }),
    { hits: expected.slice(0, 2), withheld: 0 },
  );
  assert.deepEqual(
    selected,
    expected.slice(0, 2).map((hit) => hit.sourcePath),
  );
  assert.deepEqual(
    view.verifiedCandidates(new Map([[expected[0].sourceId, "Wrong.pdf"]]), query, () =>
      assert.fail("unadmitted read"),
    ),
    { hits: [], withheld: 0 },
  );
  assert.throws(
    () =>
      view.verifiedCandidates(admitted, query, (path) => {
        sql
          .prepare("UPDATE source SET generation=? WHERE id=?")
          .run("00000000-0000-4000-8000-000000000001", expected[0].sourceId);
        return read(path);
      }),
    /evidence-unavailable/u,
  );
  const pdf = expected.find((hit) => hit.profile === PDF_PROFILE);
  const markdown = expected.find((hit) => !hit.profile);
  const selectedOnly = new Map([[markdown.sourceId, markdown.sourcePath]]);
  assert.deepEqual(view.verifiedCandidates(selectedOnly, query, read).hits, [markdown]);
  const revision = sql.prepare("SELECT rev FROM source WHERE id=?").get(pdf.sourceId).rev;
  sql.prepare("UPDATE source SET rev='invalid' WHERE id=?").run(pdf.sourceId);
  // A malformed index row must be refused even outside the admitted subset.
  assert.throws(
    () => view.verifiedCandidates(selectedOnly, query, () => assert.fail("selected read")),
    /invalid-markdown-index/u,
  );
  sql.prepare("UPDATE source SET rev=? WHERE id=?").run(revision, pdf.sourceId);
  assert.deepEqual(view.verifiedCandidates(selectedOnly, query, read).hits, [markdown]);
  sql.prepare("UPDATE source SET profile=? WHERE id=?").run(DOCX_PROFILE, pdf.sourceId);
  assert.throws(() => view.verifiedCandidates(admitted, query, read), /invalid-markdown-index/u);
  sql
    .prepare("UPDATE source SET profile=?,scope='restricted' WHERE id=?")
    .run(PDF_PROFILE, pdf.sourceId);
  assert.throws(() => view.verifiedCandidates(admitted, query, read), /invalid-markdown-index/u);
});

test("unselected unsafe files are not traversed; selected unsafe paths fail closed", (t) => {
  const f = setup(t);
  f.refresh();
  const md = f.search("REQ-17", { key: "kind", type: "string", value: "adr" }).hits;
  rmSync(join(f.sources, pdfPath));
  symlinkSync(join(f.sources, docxPath), join(f.sources, pdfPath));
  assert.deepEqual(
    searchVerifiedNamedMixedCandidates(
      f.root,
      q("REQ-17", { key: "kind", type: "string", value: "adr" }),
    ),
    envelope(md),
  );
  assert.throws(() => searchVerifiedNamedMixedCandidates(f.root, query), /invalid-markdown-entry/u);
  assert.throws(() => f.search("REQ-17"), /invalid-markdown-entry/u);
});

test("verified mixed IPC refuses strict, forged and over-limit replies, and cancels pending disclosure", async (t) => {
  const f = setup(t);
  f.refresh();
  const rows = loadCatalog(f.catalog, MIXED_COORDINATES);
  const good = { v: VERSION, id: 1, ok: true, result: envelope(f.search("REQ-17").hits) };
  const validate = namedMixedObservedReply(rows, "verified");
  const valid = (msg) => validate(msg, "search", 1, "public", 5);
  assert(valid(good));
  assert(!validate(good, "search", 1, "restricted", 5));
  assert(!namedMixedObservedReply(rows)(good, "search", 1, "public", 5));
  for (const change of [
    (r) => {
      r.completeWithinPlan = true;
    },
    (r) => {
      r.withheld = 3;
    },
    ...invalidMixedHitMutations,
    (r) => {
      r.hits[0].sourceId = "00000000-0000-4000-8000-000000000001";
    },
  ]) {
    const bad = structuredClone(good);
    change(bad.result);
    assert(!valid(bad));
  }
  const wrong = markdownFramedPeer(t, f, mode, "named-mixed");
  await wrong.session.ready;
  await assert.rejects(wrong.session.search(query), /BAD_RESPONSE/u);
  await wrong.session.exited;
  const peer = markdownFramedPeer(t, f, mode, mode, true);
  await peer.session.ready;
  const held = peer.holdVerification(1);
  const pending = peer.session.search(query);
  const refused = assert.rejects(pending, /REVOKED/u);
  await held.entered;
  peer.session.cancel();
  held.release();
  await refused;
  assert.deepEqual(peer.requests, []);
  await peer.session.close();
});
