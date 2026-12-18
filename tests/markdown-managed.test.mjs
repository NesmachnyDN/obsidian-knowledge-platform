import assert from "node:assert/strict";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { registerManagedMarkdownPilot } from "../plugin/synthetic/observed-pilot.cjs";
import {
  prepareMarkdownPilot,
  searchMarkdownPilot,
  searchVerifiedMarkdownCandidates,
} from "../tools/markdown-pilot.mjs";
import { loadCatalog, saveCatalog } from "../tools/internal/markdown-catalog.mjs";
import { testMarkdownMaintenance } from "./support/markdown-maintenance.mjs";
import { markdownFramedPeer } from "./support/markdown-framed-peer.mjs";
import { hostHarness } from "./support/pilot-host-harness.mjs";

function managedHarness(t, wrap = (ops) => ops, status) {
  const f = prepareMarkdownPilot();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const h = hostHarness(f);
  const peers = [];
  const operations = wrap(testMarkdownMaintenance(f.root));
  const registration = registerManagedMarkdownPilot(
    h.CaptureModal,
    h.plugin,
    f.root,
    () => {
      const peer = markdownFramedPeer(t, f, "verified", "verified");
      peers.push(peer);
      return peer.session;
    },
    operations,
    status,
  );
  t.after(registration.dispose);
  const run = h.commands[0].callback;
  const event = (name, path) => h.handlers.get(name)({ path });
  return { f, h, peers, registration, run, event, path: "Архитектура/Решение 17.md" };
}

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

test("managed Markdown startup reconciles and coalesces edit hints before the next search", async (t) => {
  const { f, h, peers, run, event, path } = managedHarness(t);
  writeFileSync(join(f.sources, "Startup.md"), "STARTUP-17\n");
  await run();
  await run();
  assert.equal(peers.length, 1);
  h.modal.input.value = "STARTUP-17";
  await h.modal.search();
  assert.equal(h.modal.hits[0].sourcePath, "Startup.md");
  h.modal.input.value = "REQ-17";
  await h.modal.search();
  const old = h.modal.hits[0];
  const catalogue = readFileSync(f.catalog);
  writeFileSync(join(f.sources, path), "---\nkind: adr\n---\nEDIT-17\n");
  for (let i = 0; i < 30; i++) event("modify", path);
  assert.deepEqual(h.modal.hits, []);
  assert.equal(
    searchVerifiedMarkdownCandidates(f.root, { term: "EDIT-17", predicate: null, limit: 5 }).hits
      .length,
    0,
  );
  h.modal.input.value = "EDIT-17";
  await h.modal.search();
  assert.equal(h.modal.hits[0].sourceId, old.sourceId);
  assert.notEqual(h.modal.hits[0].revision, old.revision);
  assert.deepEqual(readFileSync(f.catalog), catalogue);
  assert.equal(peers.length, 1);
  assert.match(h.modal.coverage.textContent, /completeness unverified/u);
  await h.modal.select(h.modal.hits[0]);
  assert.deepEqual(h.selected, [{ from: { line: 3, ch: 0 }, to: { line: 3, ch: 7 } }]);
  await peers[0].session.exited;
});

test("managed edit during a pending reply invalidates it and never writes until the next search", async (t) => {
  const { f, h, peers, run, event, path } = managedHarness(t);
  await run();
  await peers[0].session.ready;
  const q = { term: "EDIT-17", predicate: null, limit: 5 };
  peers[0].onReply(() => {
    peers[0].onReply(() => {});
    writeFileSync(join(f.sources, path), "EDIT-17\n");
    event("modify", path);
    assert.deepEqual(searchVerifiedMarkdownCandidates(f.root, q).hits, []);
  });
  h.modal.input.value = "REQ-17";
  await h.modal.search();
  assert.deepEqual(h.modal.hits, []);
  assert.deepEqual(searchVerifiedMarkdownCandidates(f.root, q).hits, []);
  h.modal.input.value = q.term;
  await h.modal.search();
  assert.deepEqual(h.modal.hits, searchMarkdownPilot(f.root, q).hits);
  assert.equal(h.modal.hits.length, 1);
  h.modal.close();
  await peers[0].session.exited;
});

test("managed structural change waits for both worker exit and navigation settlement before reconciliation", async (t) => {
  const { f, h, peers, run, event, path } = managedHarness(t);
  await run();
  h.modal.input.value = "REQ-17";
  await h.modal.search();
  const old = h.modal.hits[0];
  const opening = Promise.withResolvers(),
    release = Promise.withResolvers();
  h.afterOpen = async () => {
    opening.resolve();
    await release.promise;
  };
  const selecting = h.modal.select(old);
  await opening.promise;
  renameSync(join(f.sources, path), join(f.sources, "Moved.md"));
  event("rename", "Moved.md");
  await peers[0].session.exited;
  const catalogue = readFileSync(f.catalog);
  await run();
  assert.equal(peers.length, 1);
  assert.deepEqual(readFileSync(f.catalog), catalogue);
  release.resolve();
  await selecting;
  await nextTurn();
  assert.deepEqual(h.selected, []);
  await run();
  assert.equal(peers.length, 2);
  h.modal.input.value = "REQ-17";
  await h.modal.search();
  assert.equal(h.modal.hits[0].sourcePath, "Moved.md");
  assert.notEqual(h.modal.hits[0].sourceId, old.sourceId);
  h.modal.close();
  await peers[1].session.exited;
});

test("managed reopen after idle structural closure waits for retirement without losing the command", async (t) => {
  const { f, h, peers, run, event, path } = managedHarness(t);
  await run();
  h.modal.input.value = "REQ-17";
  await h.modal.search();
  rmSync(join(f.sources, path));
  event("delete", path);
  assert(h.modal.closed);
  const reopening = run();
  assert.equal(peers.length, 1);
  await run(); // coalesce while the original command awaits release
  await reopening;
  assert.equal(peers.length, 2);
  h.modal.input.value = "REQ-17";
  await h.modal.search();
  assert.deepEqual(h.modal.hits, []);
});

test("managed reopen waiting for idle retirement is invalidated by a new structural event", async (t) => {
  const { f, h, peers, run, event, path } = managedHarness(t);
  await run();
  await peers[0].session.ready;
  rmSync(join(f.sources, path));
  event("delete", path);
  assert(h.modal.closed);
  const reopening = run();
  writeFileSync(join(f.sources, "Later.md"), "LATER-17\n");
  event("create", "Later.md");
  await reopening;
  assert.equal(peers.length, 1);
  await run();
  assert.equal(peers.length, 2);
  h.modal.input.value = "LATER-17";
  await h.modal.search();
  assert.equal(h.modal.hits.length, 1);
});

test("managed unknown, structural and overflow hints require full reconciliation; disposal and revocation refuse writes", async (t) => {
  const { f, h, peers, run, event, path, registration } = managedHarness(t);
  await run();
  h.modal.input.value = "REQ-17";
  await h.modal.search();
  writeFileSync(join(f.sources, "New.md"), "NEW-17\n");
  event("modify", "New.md"); // a well-formed but unregistered path
  await h.modal.search();
  assert(h.modal.closed);
  await peers[0].session.exited;
  await nextTurn();
  await run();
  h.modal.input.value = "NEW-17";
  await h.modal.search();
  assert.equal(h.modal.hits.length, 1);
  rmSync(join(f.sources, "New.md"));
  event("delete", "New.md");
  assert(h.modal.closed);
  await peers[1].session.exited;
  await nextTurn();
  await run();
  h.modal.input.value = "NEW-17";
  await h.modal.search();
  assert.deepEqual(h.modal.hits, []);
  for (let i = 0; i < 17; i++) {
    writeFileSync(join(f.sources, `Added-${i}.md`), `ADDED-${i}\n`);
    event("modify", `Added-${i}.md`);
  }
  assert(h.modal.closed);
  await peers[2].session.exited;
  await nextTurn();
  await run();
  h.modal.input.value = "ADDED-16";
  await h.modal.search();
  assert.equal(h.modal.hits.length, 1);
  registration.uncertain();
  await peers[3].session.exited;
  await nextTurn();
  await run();
  h.modal.input.value = "REQ-17";
  await h.modal.search();
  saveCatalog(f.catalog, loadCatalog(f.catalog)); // external same-byte replacement
  writeFileSync(join(f.sources, path), "REVOKED-17\n");
  event("modify", path);
  h.modal.input.value = "REVOKED-17";
  await h.modal.search();
  assert(h.modal.closed);
  await peers[4].session.exited;
  await nextTurn();
  await assert.rejects(run, /PILOT_UNAVAILABLE/u);
  assert.deepEqual(
    searchVerifiedMarkdownCandidates(f.root, { term: "REVOKED-17", predicate: null, limit: 5 })
      .hits,
    [],
  );
  await registration.dispose();
  await run();
  assert.equal(peers.length, 5);
});

test("managed startup awaits reconciliation and discards admission on intervening events or disposal", async (t) => {
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  let calls = 0,
    closed = 0;
  const { f, peers, run, event, registration } = managedHarness(t, (ops) => ({
    ...ops,
    async reconcile() {
      calls++;
      if (calls === 1) {
        entered.resolve();
        await release.promise;
      }
      await ops.reconcile();
    },
    close() {
      closed++;
      ops.close();
    },
  }));
  const first = run();
  await entered.promise;
  await run();
  assert.equal(calls, 1);
  assert.equal(peers.length, 0);
  writeFileSync(join(f.sources, "During.md"), "DURING-17\n");
  event("create", "During.md");
  release.resolve();
  await first;
  assert.equal(peers.length, 0);
  await run();
  assert.equal(calls, 2);
  assert.equal(peers.length, 1);
  await registration.dispose();
  await peers[0].session.exited;
  await run();
  assert.equal(closed, 1);
  assert.equal(peers.length, 1);
});

test("managed disposal keeps ownership until a closed reader and held editor operation both settle", async (t) => {
  let closed = 0;
  const { h, peers, run, registration } = managedHarness(t, (ops) => ({
    ...ops,
    close() {
      closed++;
      return ops.close();
    },
  }));
  await run();
  h.modal.input.value = "REQ-17";
  await h.modal.search();
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  h.afterOpen = async () => {
    entered.resolve();
    await release.promise;
  };
  const selecting = h.modal.select(h.modal.hits[0]);
  try {
    await entered.promise;
    let disposed = false;
    const completion = registration.dispose();
    assert.equal(registration.dispose(), completion);
    const observed = completion.then(() => {
      disposed = true;
    });
    await peers[0].session.exited;
    await nextTurn();
    assert.equal(disposed, false);
    assert.equal(closed, 0);
    await run();
    assert.equal(peers.length, 1);
    release.resolve();
    await selecting;
    await observed;
    assert.equal(closed, 1);
    assert.deepEqual(h.selected, []);
  } finally {
    release.resolve();
    await selecting;
    await registration.dispose();
  }
});

test("managed disposal drains startup before releasing maintenance ownership", async (t) => {
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  let closed = 0;
  const { run, peers, registration } = managedHarness(t, (ops) => ({
    ...ops,
    async reconcile() {
      entered.resolve();
      await release.promise;
      return ops.reconcile();
    },
    close() {
      closed++;
      return ops.close();
    },
  }));
  const starting = run();
  try {
    await entered.promise;
    const completion = registration.dispose();
    await nextTurn();
    assert.equal(closed, 0);
    assert.equal(peers.length, 0);
    release.resolve();
    await starting;
    await completion;
    assert.equal(closed, 1);
    assert.equal(peers.length, 0);
  } finally {
    release.resolve();
    await starting;
    await registration.dispose();
  }
});

test("status receives only current verified query aggregates and existing actualization events", async (t) => {
  const states = [],
    queries = [];
  const status = {
    state: (state) => states.push(state),
    query: (reply, ms) => queries.push({ count: reply.hits.length, withheld: reply.withheld, ms }),
  };
  const { f, h, peers, run, event, path, registration } = managedHarness(t, (ops) => ops, status);
  assert.deepEqual(states, ["pending"]);
  await run();
  assert.equal(states.at(-1), "checked");
  h.modal.input.value = "REQ-17";
  await h.modal.search();
  assert.equal(queries.length, 1);
  assert.equal(queries[0].count, 1);
  assert.equal(queries[0].withheld, 0);
  assert.ok(queries[0].ms >= 0);
  peers[0].onReply(() => {
    peers[0].onReply(() => {});
    writeFileSync(join(f.sources, path), "EDIT-17\n");
    event("modify", path);
  });
  await h.modal.search();
  assert.equal(queries.length, 1);
  assert.equal(states.at(-1), "stale");
  h.modal.input.value = "EDIT-17";
  await h.modal.search();
  assert.equal(queries.length, 2);
  assert.equal(queries[1].count, 1);
  await registration.dispose();
  assert.equal(states.at(-1), "unavailable");
});

test("status clears a verified query on unexpected reader retirement while the modal is open", async (t) => {
  let latest;
  const status = {
    state: (state) => (latest = state),
    query: (reply) => (latest = reply.hits.length),
  };
  const { h, peers, run, registration } = managedHarness(t, (ops) => ops, status);
  await run();
  h.modal.input.value = "REQ-17";
  await h.modal.search();
  assert.equal(latest, 1);
  h.modal.close();
  await peers[0].session.exited;
  assert.equal(latest, 1); // ordinary modal dismissal preserves the last query
  await run();
  h.modal.input.value = "REQ-17";
  await h.modal.search();
  assert.equal(latest, 1);
  peers[1].session.revoke();
  await peers[1].session.exited;
  assert.equal(h.modal.closed, false);
  assert.equal(latest, "unavailable");
  await registration.dispose();
});
