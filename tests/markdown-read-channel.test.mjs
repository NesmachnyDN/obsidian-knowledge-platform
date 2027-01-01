import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  lstatSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createObservedSearchModal } from "../plugin/synthetic/observed-search-modal.cjs";
import { Modal } from "./support/modal-test-double.mjs";
import { actualRuntime, MAX_RESPONSE_BYTES, VERSION } from "../tools/fixture-child-protocol.mjs";
import { bindOwnedFixtureChild } from "../tools/internal/fixture-child-session.mjs";
import {
  restrictedPracticalObservedReply,
  markdownObservedReply,
  streamedPracticalReply,
} from "../tools/internal/current-fixture-reply.mjs";
import { inventoryStamp } from "../tools/fixture-inventory.mjs";
import { bindMarkdownReadChannel } from "../tools/internal/markdown-read-channel.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { COPIED_CORPUS_PROFILE } from "../core/source-coordinates.mjs";
import {
  corpus,
  cumulativePublicationClock,
  maintainSyntheticCopiedCorpus,
} from "./support/copied-corpus.mjs";
import { openCopiedCorpusReader, prepareCopiedCorpus } from "../tools/internal/copied-corpus.mjs";
import { bindRestrictedAuthorityAsync } from "../tools/internal/named-pilot-authority.mjs";
import { bindNamedMixedObservedChild } from "../tools/internal/markdown-observed-session.mjs";
import { spawnOwnedWorker } from "../tools/internal/owned-reader-launch.mjs";
import { preparePortablePayload } from "./support/pilot-host-harness.mjs";
import { startPortableCopiedCorpusReader } from "../tools/internal/named-pilot-reader.mjs";
import {
  spawnPortableNamedMixedReader,
  spawnPortableRestrictedPracticalReader,
} from "../tools/internal/portable-worker.mjs";
import { RESTRICTED_PRACTICAL_MODE, mixedReaderMode } from "../tools/internal/mixed-pilot-mode.mjs";
import { loadCatalog, saveCatalog } from "../tools/internal/markdown-catalog.mjs";
import {
  bindMarkdownPilotAuthority,
  prepareMarkdownPilot,
  refreshMarkdownPilot,
  searchMarkdownPilot,
  searchVerifiedMarkdownCandidates,
} from "../tools/markdown-pilot.mjs";

const initial = "Архитектура/Решение 17.md";

test(
  "generic copied preparation, publication recovery and read under the desktop cache prefix",
  { skip: process.env.OKP_COPIED_DESKTOP_SMOKE !== "1" },
  async (t) => {
    assert.equal(process.env.XDG_CACHE_HOME, "/pilot/cache");
    const vault = mkdtempSync("/tmp/okp-generic-copy-");
    const previous = { TMPDIR: process.env.TMPDIR, SQLITE_TMPDIR: process.env.SQLITE_TMPDIR };
    let root;
    t.after(() => {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      if (root) rmSync(root, { recursive: true });
      rmSync(vault, { recursive: true });
    });
    const subtree = "Projects";
    mkdirSync(join(vault, subtree));
    writeFileSync(join(vault, subtree, "A.md"), "RECOVERMARK\n");
    const prepared = await prepareCopiedCorpus(vault, subtree);
    root = prepared.root;
    assert.ok(root.startsWith("/pilot/cache/okp-basic-search/"));
    process.env.TMPDIR = process.env.SQLITE_TMPDIR = root;
    const adapters = { batchedPdfExtractor: assert.fail, docxExtractor: assert.fail };
    const run = (token, signal) =>
      maintainSyntheticCopiedCorpus(root, { op: "reconcile", token }, adapters, signal);
    const clock = cumulativePublicationClock(t);
    let paused;
    try {
      paused = await run(prepared.token, clock.signal);
      assert.equal(paused.paused, true);
      assert.ok(clock.phases.has("publication") && clock.phases.has("binding"));
      assert.notEqual(paused.token, prepared.token);
    } finally {
      clock.restore();
    }
    const recovered = await run(paused.token);
    assert.equal(recovered.summary.planned, 1);
    const reader = openCopiedCorpusReader(root, recovered.token);
    try {
      assert.equal(reader.search(q("RECOVERMARK")).hits[0].sourcePath, "A.md");
    } finally {
      reader.close();
    }
  },
);

async function checkCopiedPageSizes(session, q) {
  const flat = await session.search(q("GROUPMARK"));
  for (const limit of [5, 10, 20]) {
    const selection = { kind: "fragments", offset: 0, count: true };
    const page = await session.search({ ...q("GROUPMARK"), limit, selection });
    assert.deepEqual(page.hits.slice(0, 5), flat.hits);
    assert.equal(page.hits.length, limit);
    assert.equal(page.window.total, 102);
    assert.equal(page.window.hasNext, true);
    assert(
      Buffer.byteLength(JSON.stringify({ v: VERSION, id: 1, ok: true, result: page })) <=
        MAX_RESPONSE_BYTES,
    );
  }
  await assert.rejects(session.search({ ...q("GROUPMARK"), limit: 10 }), /BAD_REQUEST/u);
  for (const selection of [
    { kind: "fragments", offset: 0, count: false },
    {
      kind: "fragments",
      offset: 0,
      get count() {
        throw Error("getter must not execute");
      },
    },
    { kind: "fragments", offset: -1, count: true },
  ])
    await assert.rejects(session.search({ ...q("GROUPMARK"), selection }), /BAD_REQUEST/u);
  const last = await session.search({
    ...q("GROUPMARK"),
    limit: 20,
    selection: { kind: "fragments", offset: 100, count: true },
  });
  assert.equal(last.hits.length, 2);
  assert.equal(last.window.hasNext, false);
  assert.equal(flat.window, undefined);
  return flat;
}

test("fixed copied reader frames verified mixed hits and subtree-relative originals", async (t) => {
  const { root, vault, notes, run, token: previous, pdf } = await corpus(t);
  writeFileSync(join(notes, "note.md"), "COPYMARK\n" + "GROUPMARK\n".repeat(100));
  writeFileSync(join(notes, "other.md"), "GROUPMARK architecture evidence\n");
  writeFileSync(join(notes, "third.md"), "GROUPMARK additional documentation\n");
  const { token } = await run();
  const mode = COPIED_CORPUS_PROFILE;
  const bind = (expected, profile) => bindRestrictedAuthorityAsync(root, expected, profile);
  await assert.rejects(bind(previous, mode), /REVOKED/u);
  await assert.rejects(bind(token));
  await assert.rejects(startPortableCopiedCorpusReader(root, {}, token), /INCOMPATIBLE/u);
  assert.throws(() => spawnPortableNamedMixedReader({}, root, token, mode), /invalid-search-mode/u);
  assert.throws(
    () => spawnPortableRestrictedPracticalReader({}, root, token, mode),
    /INCOMPATIBLE/u,
  );
  for (const invalid of ["verified", "strict", "practical-mixed-verified"])
    assert.throws(
      () => spawnPortableRestrictedPracticalReader({}, root, token, invalid),
      /BAD_REQUEST/u,
    );
  assert.throws(() => mixedReaderMode(mode, "verified"), /INVALID_SYNTHETIC_MODE/u);

  const binding = await bind(token, mode);
  t.after(binding.close);
  const observe = (child, semantics, candidate) =>
    bindNamedMixedObservedChild(child, binding, undefined, true, semantics, candidate);
  assert.throws(() => observe({}, "strict", mode), /REVOKED/u);
  assert.throws(() => observe({}, "verified", RESTRICTED_PRACTICAL_MODE), /REVOKED/u);

  // Exercise the actual fixed, digest-admitted portable reader and private framing.
  const { payload, node } = preparePortablePayload(vault);
  const portable = await import(pathToFileURL(join(payload, "tools/internal/portable-worker.mjs")));
  const ticket = await portable.admitPortableWorker(root, vault);
  const named = await import(pathToFileURL(join(payload, "tools/internal/named-pilot-reader.mjs")));
  await assert.rejects(named.startPortableCopiedCorpusReader(root, ticket, previous), /REVOKED/u);
  const owned = await named.startPortableCopiedCorpusReader(root, ticket, token);
  try {
    await owned.ready;
    assert.equal(owned.sourceRoot, notes);
    assert.equal((await owned.search(q("COPYMARK"))).hits[0].sourcePath, "note.md");
  } finally {
    await owned.close();
    await owned.exited;
  }
  const child = portable.spawnPortableRestrictedPracticalReader(ticket, root, token, mode);
  const script = join(payload, "tools/markdown-read-worker.mjs");
  assert.deepEqual(child.spawnargs, [node, script, root, mode, "stdin"]);
  assert.equal(readFileSync(`/proc/${child.pid}/cmdline`).includes(token), false);
  const session = observe(child, "verified", mode);
  t.after(() => session.close());
  await session.ready;
  assert.equal(session.profile, mode);
  assert.equal(session.searchMode, mode);
  await assert.rejects(session.search({ ...q("COPYMARK"), path: "../note.md" }), /BAD_REQUEST/u);
  for (const [term, path] of [
    ["COPYMARK", "note.md"],
    ["INNER-142", "small.docx"],
    ["PAGE-TWO-42", "columns.pdf"],
  ]) {
    const result = await session.search({ ...q(term), limit: 1 });
    assert.equal(result.basis, "verified-index-candidates");
    assert.equal(result.corpusFreshness, "unverified");
    assert.equal(result.completeWithinPlan, false);
    assert.equal(result.hits.length, 1);
    const [hit] = result.hits;
    assert.equal(hit.sourcePath, path);
    assert.deepEqual(result.originalStamps, [
      inventoryStamp(lstatSync(join(notes, path), { bigint: true })),
    ]);
    assert.equal(hit.preview.kind, "fts-match");
    const target = await session.original(hit);
    assert.equal(target.path, path);
    assert.equal(target.profile, hit.profile);
    if (hit.locator) assert.deepEqual(target.locator, hit.locator);
    else assert.deepEqual(target.to, { line: 0, ch: 8 });
    await assert.rejects(session.original({ ...hit, sourcePath: "../" + path }), /MISMATCH/u);
    const reply = { v: VERSION, id: 1, ok: true, result };
    const valid = (validate) => validate(reply, "search", 1, "restricted", 1);
    assert(valid(streamedPracticalReply(mode)));
    const stamp = result.originalStamps.pop();
    assert(!valid(streamedPracticalReply(mode)));
    result.originalStamps.push(stamp);
    if (hit.locator) assert(!valid(streamedPracticalReply()));
    hit.sourcePath = "../" + path;
    assert(!valid(streamedPracticalReply(mode)));
  }
  const flat = await checkCopiedPageSizes(session, q);
  assert.equal(flat.hits.length, 5);
  assert(flat.hits.every((hit) => hit.sourcePath === "note.md"));
  const selection = { kind: "sources", offset: 0 };
  const grouped = await session.search({ ...q("GROUPMARK"), selection });
  assert.equal(grouped.hits.length, 3);
  assert.equal(new Set(grouped.hits.map((hit) => hit.sourceId)).size, 3);
  const primary = grouped.hits.find((hit) => hit.sourcePath === "note.md");
  assert(primary);
  assert.deepEqual(
    grouped.matchCounts.find((entry) => entry.sourceId === primary.sourceId),
    {
      sourceId: primary.sourceId,
      count: 100,
      complete: true,
    },
  );
  const reply = { v: VERSION, id: 1, ok: true, result: grouped };
  const valid = () => streamedPracticalReply(mode)(reply, "search", 1, "restricted", 5);
  assert(valid());
  const originalCount = grouped.matchCounts[0];
  for (const bad of [
    { ...originalCount, count: 0 },
    { ...originalCount, complete: "true" },
    { ...originalCount, sourceId: "forged" },
  ]) {
    grouped.matchCounts[0] = bad;
    assert(!valid());
  }
  grouped.matchCounts[0] = originalCount;
  assert(valid());
  const later = await session.search({
    ...q("GROUPMARK"),
    selection: { kind: "source", sourceId: primary.sourceId, offset: 5 },
  });
  assert.equal(later.hits.length, 5);
  assert.equal(later.matchCounts, undefined);
  assert(later.hits.every((hit) => hit.sourceId === primary.sourceId));
  assert.equal(new Set([...flat.hits, ...later.hits].map((hit) => hit.id)).size, 10);
  assert.equal((await session.original(later.hits[0])).path, "note.md");
  await assert.rejects(
    session.search({
      ...q("GROUPMARK"),
      selection: { kind: "source", path: "../note.md", offset: 0 },
    }),
    /BAD_REQUEST/u,
  );
  writeFileSync(pdf, "changed");
  const stale = await session.search(q("PAGE-TWO-42"));
  assert.deepEqual(stale.hits, []);
  assert.equal(stale.withheld, 1);
  await session.close();
  await session.exited;
  await assert.rejects(session.search(q("COPYMARK")), /REVOKED/u);
});

test("oversized counted pages clear copied results and retry at five on the same reader", async (t) => {
  const { root, vault, notes, run } = await corpus(t);
  // JSON escapes each quote in the path. Together with the three-byte preview
  // characters this exceeds the frame at 20 hits even before adding metadata.
  const folder = join(notes, ...[1, 2, 3, 4].map((n) => n + '"'.repeat(220)));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const line = "WIDEMARK " + "界".repeat(503);
  writeFileSync(join(folder, "wide.md"), (line + "\n").repeat(20));
  const { token } = await run();
  const { payload } = preparePortablePayload(vault);
  const portable = await import(pathToFileURL(join(payload, "tools/internal/portable-worker.mjs")));
  const ticket = await portable.admitPortableWorker(root, vault);
  const named = await import(pathToFileURL(join(payload, "tools/internal/named-pilot-reader.mjs")));
  const session = await named.startPortableCopiedCorpusReader(root, ticket, token);
  const navigate = t.mock.fn();
  const modal = createObservedSearchModal(
    Modal,
    {},
    session,
    navigate,
    () => {},
    undefined,
    () => true,
  );
  modal.open();
  t.after(async () => {
    modal.close();
    await session.exited;
  });
  await session.ready;
  const selection = { kind: "fragments", offset: 0, count: true };
  const query = { ...q("WIDEMARK"), selection };
  const first = await session.search(query);
  assert.equal(first.hits.length, 5);
  assert.equal(first.window.total, 20);
  await assert.rejects(session.search({ ...query, limit: 20 }), { message: "RESULT_LIMIT" });
  await assert.rejects(session.original(first.hits[0]), { message: "MISMATCH" });
  assert.equal(session.failed(), false);

  modal.input.value = query.term;
  await modal.modeButtons[1].activate();
  await modal.search();
  assert.deepEqual(modal.hits, first.hits);
  const oldButton = modal.results.children[0].children[0];
  const size = modal.pageControls.size;
  size.value = "20";
  await size.handlers.change();
  assert.equal(
    modal.status.textContent,
    "The page was too large. Search again with 5 results per page.",
  );
  assert.deepEqual(modal.hits, []);
  assert.equal(modal.results.children.length, 0);
  assert.equal(modal.coverage.textContent, "");
  assert.equal(modal.pageControls, undefined);
  assert.equal(modal.submit.disabled, false);
  await oldButton.activate();
  assert.equal(navigate.mock.callCount(), 0);
  await modal.contentEl.children[0].handlers.submit({ preventDefault() {} });
  assert.equal(modal.input.value, query.term);
  assert.deepEqual(modal.hits, first.hits);
  assert.equal(modal.pageControls.size.value, "5");
  assert.equal(modal.pageControls.next.disabled, false);
  assert.equal((await session.original(modal.hits[0])).path, first.hits[0].sourcePath);
});

test("owned copied sessions retire on malformed hits and selection mismatches", async (t) => {
  const { root, notes, run } = await corpus(t);
  writeFileSync(join(notes, "note.md"), "GROUPMARK\nGROUPMARK\n" + "FULLMARK\n".repeat(5));
  const { token } = await run();
  const mode = COPIED_CORPUS_PROFILE;
  const validateReply = streamedPracticalReply(mode);
  const query = q("GROUPMARK");
  const grouped = { ...query, selection: { kind: "sources", offset: 0 } };
  const within = {
    ...query,
    selection: { kind: "source", sourceId: "00000000-0000-4000-8000-000000000001", offset: 0 },
  };
  const counted = { ...query, selection: { kind: "fragments", offset: 0, count: true } };
  const full = { ...counted, term: "FULLMARK" };
  const cases = [
    ["null hit", grouped, grouped],
    ["duplicate sources", grouped, query],
    ["missing counts", grouped, query],
    ["unexpected counts", query, grouped],
    ["wrong source", within, query],
    [
      "missing window",
      { ...query, selection: { kind: "fragments", offset: 0, count: true } },
      query,
    ],
    ["inexact short page", counted, counted],
    ["inexact empty page", counted, counted],
    ["full inexact unknown continuation", full, full],
  ];
  for (const [label, request, workerQuery] of cases)
    await t.test(label, async (t) => {
      const p = peer(t, root);
      const c = bindOwnedFixtureChild(p.child, "restricted", {
        expectedRuntime: actualRuntime(),
        validateReply,
        allowSelection: true,
        resultOf: (message) => message.result,
      });
      bindMarkdownReadChannel(p.worker, root, mode, token, true, true);
      await c.ready;
      // Capture a genuine worker frame before delivering it to the owned session.
      let reply;
      const send = p.worker.send;
      p.worker.send = (message) => {
        reply = message;
      };
      const pending = c.search(request);
      await Promise.resolve();
      if (workerQuery !== request) {
        // Use a fresh worker request ID for the alternate projection, then bind
        // its response to the pending request to isolate selection validation.
        p.worker.emit("message", { v: VERSION, id: 2, op: "search", input: workerQuery });
        reply.id = 1;
      }
      const valid = () => validateReply(reply, "search", 1, "restricted", 5);
      assert(valid(), label);
      const { result } = reply;
      if (label === "null hit") {
        assert.equal(result.matchCounts.length, 1);
        result.hits[0] = null;
        assert.equal(valid(), false);
      } else if (label === "duplicate sources") {
        assert.equal(result.hits.length, 2);
        result.matchCounts = result.hits.map(({ sourceId }) => ({
          sourceId,
          count: 2,
          complete: true,
        }));
        assert(valid());
      } else if (label === "wrong source") {
        assert.notEqual(result.hits[0].sourceId, within.selection.sourceId);
      } else if (label === "inexact short page" || label === "inexact empty page") {
        assert.equal(result.hits.length, 2);
        if (label === "inexact empty page") {
          result.hits = [];
          result.originalStamps = [];
          result.window.total = 0;
        }
        result.window.exact = false;
        result.window.hasNext = null;
      } else if (label === "full inexact unknown continuation") {
        assert.equal(result.hits.length, 5);
        result.window.exact = false;
        result.window.hasNext = null;
        assert(valid());
        p.child.emit("message", reply);
        assert.deepEqual(await pending, result);
        assert.equal(c.failed(), false);
        p.worker.send = send;
        await c.close();
        await c.exited;
        return;
      }
      p.child.emit("message", reply);
      await assert.rejects(pending, { message: "BAD_RESPONSE" }, label);
      await c.exited;
      assert.equal(c.failed(), true, label);
      assert.deepEqual(p.signals, ["SIGTERM"], label);
      await assert.rejects(c.search(query), { message: "CLOSED" }, label);
    });
});

test("copied startup rejects legacy arguments and malformed or truncated private prefixes", async (t) => {
  const { root, token } = await corpus(t);
  const script = fileURLToPath(new URL("../tools/markdown-read-worker.mjs", import.meta.url));
  const mode = COPIED_CORPUS_PROFILE;
  for (const [args, prefix] of [
    [[mode, "0".repeat(64), mode], ""],
    [[mode, "stdin"], "g".repeat(64)],
    [[mode, "stdin"], token.slice(0, 63)],
    [[mode, "desktop-stdin"], token],
  ]) {
    const child = spawnOwnedWorker(process.execPath, script, root, args);
    const binding = await bindRestrictedAuthorityAsync(root, token, mode);
    const session = bindNamedMixedObservedChild(child, binding, undefined, true, "verified", mode);
    child.stdin.end(prefix);
    await assert.rejects(session.ready);
    await session.exited;
    binding.close();
  }
});

test("copied channel denies nonfixed, stale and cross-profile admission", async (t) => {
  const { root, run, token: previous } = await corpus(t);
  const { token } = await run();
  for (const [mode, expected, fixed] of [
    [COPIED_CORPUS_PROFILE, token, false],
    [COPIED_CORPUS_PROFILE, previous, true],
    [RESTRICTED_PRACTICAL_MODE, token, true],
    ["practical-mixed-verified", token, true],
  ]) {
    const p = peer(t, root);
    bindMarkdownReadChannel(p.worker, root, mode, expected, true, fixed);
    assert.deepEqual(p.replies, [{ v: VERSION, id: 0, ok: false, error: "BAD_REQUEST" }]);
  }
});
const q = (term) => ({ term, predicate: null, limit: 5 });
function fixture(t) {
  const f = prepareMarkdownPilot();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  return f;
}

// Deliberately an in-memory owned transport, not an executable or host test.
function peer(t, root) {
  const worker = new EventEmitter();
  const child = new EventEmitter();
  const replies = [];
  const signals = [];
  let closed = false;
  worker.send = (reply, flushed) => {
    replies.push(structuredClone(reply));
    queueMicrotask(() => {
      if (!closed) child.emit("message", reply);
      flushed?.();
    });
  };
  worker.disconnect = () => {
    if (closed) return;
    closed = true;
    worker.emit("disconnect");
    child.emit("close");
  };
  child.send = (message) =>
    queueMicrotask(() => {
      if (!closed) worker.emit("message", message);
    });
  child.kill = (signal) => {
    signals.push(signal);
    worker.disconnect();
  };
  t.after(worker.disconnect);
  return { worker, child, replies, signals, start: () => bindMarkdownReadChannel(worker, root) };
}
function session(t, f) {
  const p = peer(t, f.root);
  const c = bindOwnedFixtureChild(p.child, "public", {
    expectedRuntime: actualRuntime(),
    validateReply: markdownObservedReply(loadCatalog(f.catalog)),
    resultOf: (message) => message.result,
  });
  p.start();
  return { ...p, c };
}

test("owned Markdown channel reuses real current search, stale denial, refresh and close", async (t) => {
  const f = fixture(t);
  const { c, replies } = session(t, f);
  await c.ready;
  const before = searchMarkdownPilot(f.root, q("REQ-17"));
  assert.deepEqual(await c.search(q("REQ-17")), before);
  assert.equal(before.hits[0].sourcePath, initial);
  const path = join(f.sources, initial);
  writeFileSync(path, "UPDATED-17\n");
  const stale = await c.search(q("REQ-17"));
  assert.equal(stale.summary.freshness.stale, 1);
  assert.deepEqual(stale.hits, []);
  refreshMarkdownPilot(f.root);
  const fresh = await c.search(q("UPDATED-17"));
  assert.deepEqual(fresh, searchMarkdownPilot(f.root, q("UPDATED-17")));
  assert.equal(fresh.hits[0].sourceId, before.hits[0].sourceId);
  await assert.rejects(c.search({ ...q("UPDATED-17"), path: path }), /BAD_REQUEST/u);
  await c.close();
  await c.exited;
  assert.equal(replies.at(-1).closed, true);
  await assert.rejects(c.search(q("UPDATED-17")), /CLOSED/u);
});

test("channel rejects raw paths, replay and oversized result without truncation", async (t) => {
  const f = fixture(t);
  writeFileSync(join(f.sources, initial), "LARGE-17 " + "x".repeat(65520) + "\n");
  refreshMarkdownPilot(f.root);
  const expected = searchMarkdownPilot(f.root, q("LARGE-17"));
  assert.equal(expected.hits.length, 1);
  assert(
    Buffer.byteLength(JSON.stringify({ v: VERSION, id: 2, ok: true, result: expected })) >
      MAX_RESPONSE_BYTES,
  );
  const p = peer(t, f.root);
  p.start();
  const send = (packet) => p.worker.emit("message", { v: VERSION, ...packet });
  send({ id: 1, op: "search", input: { ...q("LARGE-17"), scope: "restricted" } });
  send({ id: 2, op: "search", input: q("LARGE-17") });
  send({ id: 2, op: "search", input: q("absent") });
  assert.deepEqual(
    p.replies.slice(1),
    [1, 2, 2].map((id) => ({ v: VERSION, id, ok: false, error: "BAD_REQUEST" })),
  );
  send({ id: 3, op: "search", input: q("absent") });
  assert.deepEqual(p.replies.at(-1).result.hits, []);
  send({ id: 4, op: "close" });
  send({ id: 5, op: "search", input: q("LARGE-17") });
  assert.equal(p.replies.at(-1).closed, true);
});

test("Markdown reply policy binds exact catalogue coordinates, counts and frame budget", (t) => {
  const f = fixture(t);
  const rows = loadCatalog(f.catalog);
  const validate = markdownObservedReply(rows);
  const good = { v: VERSION, id: 1, ok: true, result: searchMarkdownPilot(f.root, q("REQ-17")) };
  const valid = (msg) => validate(msg, "search", 1, "public", 5);
  assert(valid(good));
  for (const change of [
    (r) => {
      r.hits[0].sourceId = "00000000-0000-4000-8000-000000000001";
    },
    (r) => {
      r.hits[0].sourcePath = "Other.md";
    },
    (r) => {
      delete r.hits[0].sourcePath;
    },
    (r) => {
      r.hits[0].end++;
    },
    (r) => {
      r.summary.basis = "trusted-synthetic-plan";
    },
    (r) => {
      r.summary.planned++;
    },
    (r) => {
      r.summary.outcomes.complete++;
    },
    (r) => {
      r.summary.completeWithinPlan = false;
    },
    (r) => {
      r.hits[0].excerpt = "x".repeat(65536);
      r.hits[0].start = 0;
      r.hits[0].end = 65536;
    },
  ]) {
    const forged = structuredClone(good);
    change(forged.result);
    assert(!valid(forged));
  }
  assert(!valid(null));
  assert(!validate(good, "search", 1, "restricted", 5));
  assert(!validate(good, "unknown", 1, "public", 5));
  assert.throws(() => markdownObservedReply([...rows, ...rows]), /invalid-markdown-catalog/u);
  rows[0].pathKey = "Other.md";
  assert(valid(good));
});

test("authority replacement refuses and permanently retires the bound reader", async (t) => {
  const f = fixture(t);
  const { c } = session(t, f);
  await c.ready;
  assert.equal((await c.search(q("REQ-17"))).hits.length, 1);
  saveCatalog(f.catalog, loadCatalog(f.catalog)); // same bytes, new inode
  await assert.rejects(c.search(q("REQ-17")), /BAD_REQUEST/u);
  await c.close();
  const b = bindMarkdownPilotAuthority(f.root);
  const previous = f.sources + "-previous";
  renameSync(f.sources, previous);
  assert.throws(b.verify, /REVOKED/u);
  renameSync(previous, f.sources);
  assert.throws(b.verify, /REVOKED/u);
  const next = bindMarkdownPilotAuthority(f.root);
  const index = readFileSync(f.db);
  renameSync(f.db, f.db + "-previous");
  writeFileSync(f.db, index, { mode: 0o600 });
  assert.throws(next.verify, /REVOKED/u);
  const last = bindMarkdownPilotAuthority(f.root);
  last.close();
  assert.throws(last.verify, /REVOKED/u);
  const wrong = peer(t, f.root);
  bindMarkdownReadChannel(wrong.worker, f.root, "strict", "0".repeat(64));
  assert.deepEqual(wrong.replies, [{ v: VERSION, id: 0, ok: false, error: "BAD_REQUEST" }]);
  const invalid = peer(t, f.root + "-missing");
  invalid.start();
  assert.deepEqual(invalid.replies, [{ v: VERSION, id: 0, ok: false, error: "BAD_REQUEST" }]);
});

test("verified reply policy denies mode confusion, forged completeness and candidate count overflow", (t) => {
  const f = fixture(t);
  const rows = loadCatalog(f.catalog);
  const validate = markdownObservedReply(rows, "verified");
  const good = {
    v: VERSION,
    id: 1,
    ok: true,
    result: searchVerifiedMarkdownCandidates(f.root, q("REQ-17")),
  };
  const valid = (msg) => validate(msg, "search", 1, "public", 5);
  assert(valid(good));
  assert(!markdownObservedReply(rows)(good, "search", 1, "public", 5));
  assert(!valid({ ...good, result: searchMarkdownPilot(f.root, q("REQ-17")) }));
  for (const change of [
    (r) => {
      r.basis = "trusted-markdown-plan";
    },
    (r) => {
      r.corpusFreshness = "current";
    },
    (r) => {
      r.completeWithinPlan = true;
    },
    (r) => {
      r.withheld = -1;
    },
    (r) => {
      r.withheld = 5;
    },
    (r) => {
      r.withheld = 0.5;
    },
    (r) => {
      r.summary = {};
    },
    (r) => {
      r.hits[0].sourcePath = "Other.md";
    },
    (r) => {
      r.hits[0].end++;
    },
    (r) => {
      r.hits = null;
    },
  ]) {
    const forged = structuredClone(good);
    change(forged.result);
    assert(!valid(forged));
  }
  assert(!validate(good, "search", 1, "restricted", 5));
  assert.throws(() => markdownObservedReply(rows, "unknown"), /invalid-search-mode/u);
  const p = peer(t, f.root);
  bindMarkdownReadChannel(p.worker, f.root, "unknown");
  assert.deepEqual(p.replies, [{ v: VERSION, id: 0, ok: false, error: "BAD_REQUEST" }]);
});

test("restricted practical channel validates late projected evidence and compact original", async (t) => {
  const { enableOrdinary } = await import("../tools/internal/ordinary-grant.mjs");
  const { MD_SCALE_PROFILE } = await import("../core/extraction-profile.mjs");
  const { PRACTICAL_COORDINATES } = await import("../core/source-coordinates.mjs");
  const { bindNamedPilotAuthority } = await import("../tools/internal/named-pilot-authority.mjs");
  const { refreshRestrictedPracticalMarkdown } =
    await import("../tools/internal/candidate-named-mixed.mjs");
  const { RESTRICTED_PRACTICAL_MODE } = await import("../tools/internal/mixed-pilot-mode.mjs");
  const { evidenceReference } = await import("../core/original-reference.mjs");
  const { checkedPracticalTarget } = await import("../tools/internal/practical-presentation.mjs");
  const base = mkdtempSync("/tmp/okp-read-restricted-");
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const old = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = base;
  t.after(() => {
    if (old === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = old;
  });
  const vault = join(base, "Vault"),
    sources = join(vault, "Notes");
  mkdirSync(sources, { recursive: true, mode: 0o700 });
  const file = join(sources, "A.md");
  writeFileSync(file, ("x".repeat(511) + "\n").repeat(150) + "LATE-17\n");
  const root = await enableOrdinary(vault, "Notes", MD_SCALE_PROFILE);
  const bind = (expected) =>
    bindNamedPilotAuthority(
      root,
      expected,
      PRACTICAL_COORDINATES,
      undefined,
      undefined,
      MD_SCALE_PROFILE,
    );
  const first = bind();
  const token = first.token;
  first.close();
  const receipt = await refreshRestrictedPracticalMarkdown(root, token);
  const binding = bind(receipt.token);
  t.after(binding.close);
  const p = peer(t, root);
  bindMarkdownReadChannel(p.worker, root, RESTRICTED_PRACTICAL_MODE, receipt.token, true);
  assert.equal(p.replies[0].ready, true);
  p.worker.emit("message", { v: VERSION, id: 1, op: "search", input: q("LATE-17") });
  const reply = p.replies.at(-1),
    validate = restrictedPracticalObservedReply(binding.sources);
  assert(validate(reply, "search", 1, "restricted", 5));
  assert.equal(validate(reply, "search", 1, "public", 5), false);
  const hit = reply.result.hits[0];
  assert.equal(hit.start, 76800);
  assert.equal(hit.preview.kind, "fts-match");
  const ref = evidenceReference(hit);
  p.worker.emit("message", { v: VERSION, id: 2, op: "original", input: ref });
  const original = checkedPracticalTarget(p.replies.at(-1).target, hit);
  assert.equal(original.profile, MD_SCALE_PROFILE);
  assert.deepEqual(original.from, { line: 150, ch: 0 });
  assert.equal(typeof original.editorDigest, "string");
  writeFileSync(file, "changed");
  p.worker.emit("message", { v: VERSION, id: 3, op: "original", input: ref });
  assert.equal(p.replies.at(-1).ok, false);
});
