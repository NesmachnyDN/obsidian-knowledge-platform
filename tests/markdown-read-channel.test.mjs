import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { actualRuntime, MAX_RESPONSE_BYTES, VERSION } from "../tools/fixture-child-protocol.mjs";
import { bindOwnedFixtureChild } from "../tools/internal/fixture-child-session.mjs";
import {
  restrictedPracticalObservedReply,
  markdownObservedReply,
} from "../tools/internal/current-fixture-reply.mjs";
import { bindMarkdownReadChannel } from "../tools/internal/markdown-read-channel.mjs";
import { loadCatalog, saveCatalog } from "../tools/internal/markdown-catalog.mjs";
import {
  bindMarkdownPilotAuthority,
  prepareMarkdownPilot,
  refreshMarkdownPilot,
  searchMarkdownPilot,
  searchVerifiedMarkdownCandidates,
} from "../tools/markdown-pilot.mjs";

const initial = "Архитектура/Решение 17.md";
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
