import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { performance } from "node:perf_hooks";

import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { bindObservedChild, startObservedFixture } from "../tools/fixture-current-client.mjs";
import { actualRuntime, supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import {
  currentFixtureBinding,
  openObservedFixture,
} from "../tools/internal/current-fixture-binding.mjs";
import { observedReply } from "../tools/internal/current-fixture-reply.mjs";
import { frameReader, encodeFrame } from "../tools/internal/fixture-stdio-frames.mjs";

import { worker, launch, bindingFor, session, cli } from "./support/observed-session.mjs";

const q = { term: "TOKEN", predicate: null, limit: 5 };
const bytes = Buffer.from("TOKEN\n");
const revision = sourceDigest(bytes);
const entry = (id, scope = "public", pathKey = id, extension = ".md") => ({
  id,
  scope,
  pathKey,
  extension,
});

function setup(
  t,
  catalog = [
    entry("g01", "public", "g21"),
    entry("g02", "restricted"),
    entry("g03"),
    entry("g04", "public", "g04", ".pdf"),
  ],
) {
  const root = mkdtempSync("/tmp/okp-child-fixture-");
  const sources = join(root, "sources"),
    db = join(root, "index.sqlite"),
    manifest = join(root, "catalog.json");
  mkdirSync(sources);
  const writeCatalog = () => writeFileSync(manifest, JSON.stringify({ catalog }));
  writeCatalog();
  const writer = persistentFixtureView(db, "public", { create: true });
  const restricted = persistentFixtureView(db, "restricted");
  t.after(() => {
    restricted.close();
    writer.close();
    rmSync(root, { recursive: true, force: true });
  });
  function add(id, raw = bytes) {
    const row = catalog.find((x) => x.id === id);
    writeFileSync(join(sources, row.pathKey + row.extension), raw);
    const view = row.scope === "public" ? writer : restricted;
    const generation = view.stage(id, sourceDigest(raw), undefined, row.pathKey).generation;
    assert.equal(
      view.replace(id, generation, () => raw),
      true,
    );
    return generation;
  }
  return { root, sources, db, manifest, catalog, writer, restricted, add, writeCatalog };
}
function watch(child) {
  const frames = [];
  const reader = frameReader(
    65536,
    (message) => {
      frames.push(message);
      child.emit("frame", message);
    },
    () => {},
  );
  child.stdout.on("data", reader.push);
  child.stdout.on("end", reader.end);
  return frames;
}

test("actual observed transport matches CLI, observes edits and pending without writing, and reopens", async (t) => {
  const f = setup(t);
  f.add("g01");
  f.add("g02");
  rmSync(join(f.sources, "g02.md"));
  symlinkSync(join(f.sources, "absent"), join(f.sources, "g02.md"));
  const c = session(t, f.root);
  await c.ready;
  await assert.rejects(c.search({ ...q, path: f.sources }), /BAD_REQUEST/u);
  const expected = cli(f);
  assert.deepEqual(await c.search(q), expected);
  assert.deepEqual(
    expected.hits.map((hit) => [hit.sourceId, hit.sourcePath, hit.revision]),
    [["g01", "g21", revision]],
  );
  assert.equal(expected.summary.outcomes.unsupported, 1);
  assert.equal(expected.summary.outcomes.pending, 1);
  assert.equal(expected.summary.excluded, 1);
  const next = Buffer.from("NEW\n");
  writeFileSync(join(f.sources, "g21.md"), next);
  assert.deepEqual((await c.search(q)).hits, []);
  assert.equal((await c.search(q)).summary.freshness.stale, 1);
  const generation = f.writer.stage("g01", sourceDigest(next)).generation;
  assert.equal((await c.search(q)).summary.outcomes.pending, 2);
  assert.equal(
    f.writer.replace("g01", generation, () => next),
    true,
  );
  const newQuery = { ...q, term: "NEW" };
  assert.deepEqual(await c.search(newQuery), cli(f, "public", newQuery));
  rmSync(join(f.sources, "g21.md"));
  assert.deepEqual((await c.search(newQuery)).hits, []);
  assert.equal(f.writer.describe("g01").revision, sourceDigest(next));
  await c.close();
  await c.exited;
  rmSync(join(f.sources, "g02.md"));
  writeFileSync(join(f.sources, "g02.md"), bytes);
  const other = session(t, f.root, "restricted");
  await other.ready;
  assert.deepEqual(await other.search(q), cli(f, "restricted"));
  assert.equal((await other.search(q)).hits[0].sourceId, "g02");
  other.revoke();
  await other.exited;
  await assert.rejects(other.search(q), /REVOKED/u);
});

test("catalog or coordinate changes retire session; startup refuses replaced authority", async (t) => {
  const f = setup(t);
  f.add("g01");
  const old = bindingFor(f.root);
  const c = session(t, f.root);
  await c.ready;
  f.catalog[0].scope = "restricted";
  f.writeCatalog();
  await assert.rejects(c.search(q), /REVOKED/u);
  await c.exited;
  assert.throws(() => currentFixtureBinding(f.root, "public", old.token), /REVOKED/u);
  const fresh = session(t, f.root);
  await fresh.ready;
  assert.deepEqual((await fresh.search(q)).hits, []);
  renameSync(f.sources, f.sources + "-old");
  mkdirSync(f.sources);
  await assert.rejects(fresh.search(q), /REVOKED/u);
  await fresh.exited;
  const bound = bindingFor(f.root);
  renameSync(f.db, f.db + "-old");
  writeFileSync(f.db, "not sqlite");
  assert.throws(bound.verify, /REVOKED/u);
});

test("actual raw frames accept only query/close, wrong boot token and incompatible runtime refuse", async (t) => {
  const f = setup(t);
  f.add("g01");
  const b = bindingFor(f.root);
  const child = launch(t, b);
  const frames = watch(child);
  await once(child, "frame");
  for (const [id, message] of [
    [1, { op: "stage" }],
    [2, { op: "search", input: q, scope: "restricted" }],
    [3, { op: "search", input: { ...q, root: f.root } }],
  ]) {
    const result = once(child, "frame");
    child.stdin.write(encodeFrame({ v: 1, id, ...message }, 4096));
    assert.deepEqual((await result)[0], { v: 1, id, ok: false, error: "BAD_REQUEST" });
  }
  const ended = once(child, "close");
  child.stdin.write(encodeFrame({ v: 1, id: 4, op: "close" }, 4096));
  await ended;
  assert.deepEqual(frames.at(-1), { v: 1, id: 4, ok: true, closed: true });
  const wrong = launch(t, { ...b, token: "0".repeat(64) });
  const bad = watch(wrong);
  await once(wrong, "close");
  assert.deepEqual(bad, [{ v: 1, id: 0, ok: false, error: "BAD_REQUEST" }]);
  const preload = join(f.root, "old.mjs");
  writeFileSync(preload, 'Object.defineProperty(process.versions,"node",{value:"22.23.2"});');
  const incompatible = launch(t, { ...b, root: join(f.root, "missing") }, worker, [
    "--import",
    preload,
  ]);
  const refused = watch(incompatible);
  await once(incompatible, "close");
  assert.deepEqual(refused, [{ v: 1, id: 0, ok: false, error: "INCOMPATIBLE" }]);
  if (!supportedRuntime())
    assert.throws(() => startObservedFixture("missing", "public"), /INCOMPATIBLE/u);
});

test("response validation refuses foreign identity, malformed coverage and locators", (t) => {
  const f = setup(t);
  f.add("g01");
  const b = bindingFor(f.root);
  const validate = observedReply(b);
  const result = cli(f);
  const reply = { v: 1, id: 1, ok: true, result };
  const check = (message) => validate(message, "search", 1, "public", 5);
  assert(check(reply));
  for (const hit of [
    { ...result.hits[0], sourceId: "g02" },
    { ...result.hits[0], sourcePath: "g22" },
    { ...result.hits[0], revision: "no" },
    { ...result.hits[0], start: 99 },
    { ...result.hits[0], path: f.root },
    { ...result.hits[0], sourceId: "g04" },
  ])
    assert(!check({ ...reply, result: { ...result, hits: [hit] } }));
  for (const summary of [
    { ...result.summary, planned: 999 },
    { ...result.summary, excluded: -1 },
    { ...result.summary, outcomes: { ...result.summary.outcomes, pending: 8 } },
    { ...result.summary, completeWithinPlan: true },
    { ...result.summary, basis: "unverified" },
  ])
    assert(!check({ ...reply, result: { ...result, summary } }));
  assert(!check({ ...reply, id: 2 }));
  assert(!check({ ...reply, result: { ...result, hits: Array(6).fill(result.hits[0]) } }));
  assert(check({ v: 1, id: 1, ok: false, error: "BAD_REQUEST" }));
});

test("binding refuses invalid catalog, noncanonical paths and fixed-bound DB", (t) => {
  const f = setup(t);
  for (const raw of [
    '{"catalog":[],"extra":true}',
    '{"catalog":[null]}',
    JSON.stringify({ catalog: Array(101).fill(entry("g01")) }),
  ]) {
    writeFileSync(f.manifest, raw);
    assert.throws(() => bindingFor(f.root));
  }
  f.writeCatalog();
  const alias = f.root + "-alias";
  symlinkSync(f.root, alias);
  t.after(() => rmSync(alias, { force: true }));
  assert.throws(() => bindingFor(alias));
  const b = bindingFor(f.root);
  const view = openObservedFixture(b);
  view.close();
  // A fixed-bound DB cannot be opened through the new unbound read-only route.
  const path = join(f.root, "bound.sqlite");
  const binding = {
    scope: "public",
    epoch: "a".repeat(64),
    manifest: "b".repeat(64),
    revisions: Object.fromEntries(
      ["g01", "g02", "g03", "g04", "g05"].map((id) => [
        id,
        { scope: "public", allowed: [revision] },
      ]),
    ),
  };
  const fixed = persistentFixtureView(path, "public", { create: true, boundWriter: binding });
  fixed.close();
  assert.throws(() => openObservedFixture({ ...b, db: path }), /invalid-binding/u);
});

test("100-entry bounded observed transport measures cold ready and repeated exact current query", async (t) => {
  const catalog = Array.from({ length: 100 }, (_, i) =>
    entry("b" + String(i).padStart(6, "0"), i < 80 ? "public" : "restricted"),
  );
  const f = setup(t, catalog);
  for (const row of catalog)
    f.add(row.id, Buffer.from(row.id === "b000000" ? "TOKEN\n" : "other text\n"));
  const started = performance.now();
  const c = session(t, f.root);
  await c.ready;
  const readyMs = performance.now() - started;
  const expected = cli(f);
  const durations = [];
  for (let i = 0; i < 20; i++) {
    const at = performance.now();
    assert.deepEqual(await c.search(q), expected);
    durations.push(performance.now() - at);
  }
  const sorted = [...durations].sort((a, b) => a - b);
  assert.equal(expected.summary.planned, 80);
  assert.equal(expected.summary.excluded, 20);
  assert.equal(expected.hits.length, 1);
  await c.close();
  await c.exited;
  t.diagnostic(
    "OBSERVED_TRANSPORT " +
      JSON.stringify({
        runtime: actualRuntime(),
        pinned: supportedRuntime(),
        readyMs,
        p95Ms: sorted[18],
        rawMs: durations,
      }),
  );
});

test("parent suppresses a valid-looking late response after manifest change", async (t) => {
  const f = setup(t);
  f.add("g01");
  const b = bindingFor(f.root);
  const result = cli(f);
  const ready = { v: 1, id: 0, ok: true, ready: true, ...actualRuntime() };
  const fake = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import { writeFileSync } from "node:fs";
    const encode = value => {
      const body=Buffer.from(JSON.stringify(value));
      const header=Buffer.alloc(4);header.writeUInt32BE(body.length);
      return Buffer.concat([header,body]);
    };
    process.stdout.write(encode(${JSON.stringify(ready)}));
    process.stdin.once("data",()=>{
      writeFileSync(${JSON.stringify(f.manifest)},${JSON.stringify(JSON.stringify({ catalog: [] }))});
      process.stdout.write(encode(${JSON.stringify({ v: 1, id: 1, ok: true, result })}));
    });
  `,
    ],
    { env: { LANG: "C.UTF-8" }, stdio: ["pipe", "pipe", "ignore"] },
  );
  t.after(() => fake.kill("SIGKILL"));
  const c = bindObservedChild(fake, b, { expectedRuntime: actualRuntime() });
  await c.ready;
  await assert.rejects(c.search(q), /REVOKED/u);
  await c.exited;
});

test("cancel active observed request retires owned real process and restart works", async (t) => {
  const f = setup(t);
  f.add("g01");
  const b = bindingFor(f.root);
  const child = launch(t, b);
  const c = bindObservedChild(child, b, { expectedRuntime: actualRuntime() });
  await c.ready;
  child.kill("SIGSTOP");
  const pending = c.search(q);
  assert.equal(c.cancel(), true);
  await assert.rejects(pending, /CANCELLED/u);
  await c.exited;
  const fresh = session(t, f.root);
  await fresh.ready;
  assert.deepEqual(await fresh.search(q), cli(f));
  await fresh.close();
});

test("observed modal with real child displays current coverage and prevents stale navigation", async (t) => {
  const { Modal } = await import("./support/modal-test-double.mjs");
  const { createObservedSearchModal } =
    await import("../tools/synthetic-plugin-fixture/observed-search-modal.cjs");
  const f = setup(t);
  f.add("g01");
  f.add("g02");
  const c = session(t, f.root);
  const navigated = [];
  const done = Promise.withResolvers();
  const modal = createObservedSearchModal(
    Modal,
    {},
    c,
    async (hit, current) => {
      assert(current());
      navigated.push(hit);
    },
    done.resolve,
  );
  modal.open();
  modal.input.value = q.term;
  const started = performance.now();
  await modal.search();
  const wallMs = performance.now() - started;
  const expected = cli(f);
  assert.deepEqual(modal.hits, expected.hits);
  assert.match(modal.coverage.textContent, /complete: 1/u);
  assert.match(modal.coverage.textContent, /unsupported: 1/u);
  assert.match(modal.coverage.textContent, /excluded: 1/u);
  assert.match(modal.results.children[0].children[0].textContent, /^g21\.md:/u);
  const hit = modal.hits[0];
  writeFileSync(join(f.sources, "g21.md"), "changed\n");
  await modal.select(hit);
  assert.deepEqual(navigated, []);
  assert.equal(modal.coverage.textContent, "");
  assert.equal(modal.status.textContent, "Result unavailable. Search again.");
  await modal.search();
  assert.deepEqual(modal.hits, []);
  assert.match(modal.coverage.textContent, /stale: 1/u);
  modal.invalidate();
  assert.equal(modal.coverage.textContent, "");
  modal.close();
  await done.promise;
  await c.exited;
  t.diagnostic("OBSERVED_MODAL " + JSON.stringify({ pinned: supportedRuntime(), wallMs }));
});

test("original access requires last validated canonical evidence and refuses stale bytes, wrong scope and retired sessions", async (t) => {
  const f = setup(t);
  const raw = Buffer.from("---\r\nkind: adr\r\n---\r\nРусский TOKEN 😀\r\n");
  f.add("g01", raw);
  f.add("g02");
  const c = session(t, f.root);
  await c.ready;
  const expected = cli(f).hits[0];
  assert.throws(() => c.original(expected), /MISMATCH/u);
  const result = await c.search(q);
  const hit = result.hits[0];
  assert.deepEqual(hit, expected);
  assert.deepEqual(c.original(hit), {
    path: "g21.md",
    text: raw.toString().replace(/\r\n/gu, "\n"),
    from: { line: 3, ch: 0 },
    to: { line: 3, ch: "Русский TOKEN 😀".length },
  });
  const falseHit = { ...hit, id: "h2" };
  assert.throws(() => c.original(falseHit), /MISMATCH/u);
  assert.throws(() => c.original({ ...hit, sourceId: "g02", sourcePath: "g02" }), /MISMATCH/u);
  result.hits[0].excerpt = "forged";
  assert.throws(() => c.original(result.hits[0]), /MISMATCH/u);
  assert.deepEqual(c.original(expected).path, "g21.md");
  writeFileSync(join(f.sources, "g21.md"), "changed\n");
  assert.throws(() => c.original(expected), /MISMATCH/u);
  writeFileSync(join(f.sources, "g21.md"), raw);
  await c.search({ ...q, term: "absent" });
  assert.throws(() => c.original(expected), /MISMATCH/u);
  await c.search(q);
  c.revoke();
  assert.throws(() => c.original(expected), /REVOKED/u);
  await c.exited;
});

test("original access rejects catalog change and unsafe physical file despite previously valid hit", async (t) => {
  const f = setup(t);
  f.add("g01");
  const c = session(t, f.root);
  await c.ready;
  const {
    hits: [hit],
  } = await c.search(q);
  const path = join(f.sources, "g21.md");
  rmSync(path);
  symlinkSync(join(f.sources, "absent"), path);
  assert.throws(() => c.original(hit), /invalid-fixture-file/u);
  rmSync(path);
  writeFileSync(path, bytes);
  f.catalog[0].scope = "restricted";
  f.writeCatalog();
  assert.throws(() => c.original(hit), /REVOKED/u);
  await c.exited;
});
