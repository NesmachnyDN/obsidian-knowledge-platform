import { reconciled } from "./support/copied-operational-result.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import coordinator from "../plugin/desktop/copied-index-coordinator.cjs";
const { createCopiedIndexCoordinator } = coordinator;
const a = "a".repeat(64),
  b = "b".repeat(64),
  c = "c".repeat(64);

function harness({ reply, publishFails = false, publication, restoration } = {}) {
  let token = a,
    reader = true,
    active = 0;
  const calls = [];
  const first = Promise.withResolvers();
  const gate = Promise.withResolvers();
  const index = createCopiedIndexCoordinator({
    admitted: () => true,
    readReceipt() {
      return token;
    },
    async retireReader() {
      calls.push("retire");
      reader = false;
    },
    async restoreReader(next) {
      assert.equal(active, 0);
      assert.equal(token, next);
      calls.push("restore");
      if (restoration) {
        restoration.entered.resolve();
        await restoration.gate.promise;
      }
      reader = true;
    },
    async publishReceipt(old, next) {
      assert.equal(active, 0);
      assert.equal(reader, false);
      assert.equal(token, old);
      if (publishFails) throw Error("private");
      calls.push("persist");
      if (publication) {
        publication.entered.resolve();
        await publication.gate.promise;
      }
      token = next;
    },
    async runWindow(old) {
      assert.equal(active, 0);
      assert.equal(reader, false);
      assert.equal(old, token);
      active++;
      calls.push("window");
      try {
        if (old === a) {
          first.resolve();
          await gate.promise;
          return reply ?? { token: b, result: { status: "paused" } };
        }
        return { token: c, result: reconciled };
      } finally {
        active--;
      }
    },
  });
  return { index, calls, first, gate, token: () => token, reader: () => reader };
}

test("discovery pause synchronously withdraws search through the safe window", async () => {
  let initial = true;
  const started = Promise.withResolvers();
  const gate = Promise.withResolvers();
  const index = createCopiedIndexCoordinator({
    admitted: () => true,
    canDiscover: () => true,
    readReceipt: () => a,
    publishReceipt: () => {},
    retireReader: () => {},
    restoreReader: () => assert.equal(initial, true),
    async runWindow() {
      if (initial) return { token: a, result: reconciled };
      started.resolve();
      await gate.promise;
      return { token: a, result: { status: "paused" } };
    },
  });
  await index.start();
  initial = false;
  const run = index.start();
  await started.promise;
  assert.equal(index.canSearch(), true);
  assert.equal(index.pause(), run);
  assert.equal(index.canSearch(), false);
  gate.resolve();
  assert.equal((await run).dirty, true);
  assert.equal(index.canSearch(), false);
  await index.dispose();
});

test("repeated clean checkpoints cannot authorize discovery on resume", async () => {
  let pinned = false;
  const index = createCopiedIndexCoordinator({
    requireReconciliation: true,
    admitted: () => true,
    readReceipt: () => a,
    canDiscover: () => pinned,
    retireReader() {
      pinned = false;
    },
    restoreReader() {
      pinned = true;
    },
    publishReceipt() {},
    async runWindow(token, signal, retire) {
      await retire();
      if (initial) return { token, result: reconciled };
      index.pause();
      return { token, result: { status: "paused" } };
    },
  });
  let initial = true;
  await index.resume();
  initial = false;
  pinned = false;
  assert.equal((await index.start()).phase, "paused");
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal(pinned, true);
    const resumed = index.resume();
    assert.equal(index.snapshot().phase, "indexing");
    assert.equal(index.canSearch(), false);
    assert.equal((await resumed).phase, "paused");
  }
  await index.dispose();
});

test("a clean pause before launch restores the admitted reader without a window", async () => {
  const h = harness();
  const operation = h.index.start();
  assert.equal(h.index.pause(), operation);
  assert.deepEqual(await operation, { phase: "paused", aggregate: null });
  assert.deepEqual(h.calls, ["retire", "restore"]);
  assert.equal(h.index.canSearch(), true);
  await h.index.dispose();
});

test("single writer, safe pause, durable token then reader restoration and resume", async () => {
  const h = harness();
  const { index } = h;
  assert.equal(index.canSearch(), true);
  const operation = index.start();
  assert.equal(index.start(), operation);
  assert.equal(index.canSearch(), false);
  await h.first.promise;
  assert.equal(index.pause(), operation);
  assert.equal(index.snapshot().phase, "pausing");
  h.gate.resolve();
  const paused = await operation;
  assert.deepEqual(paused, { phase: "paused", aggregate: null });
  assert.equal(h.token(), b);
  assert.equal(index.canSearch(), true);
  assert.deepEqual(h.calls, ["retire", "window", "persist", "restore"]);
  const complete = await index.resume();
  assert.equal(complete.phase, "reconciled");
  assert.deepEqual(complete.aggregate, reconciled);
  assert.equal(h.token(), c);
  assert.equal(index.canSearch(), true);
  assert.deepEqual(h.calls, [
    "retire",
    "window",
    "persist",
    "restore",
    "retire",
    "window",
    "persist",
    "restore",
  ]);
  await index.dispose();
  assert.equal(index.canSearch(), false);
  assert.equal(h.reader(), false);
});

for (const options of [
  { reply: { token: "invalid", result: { status: "paused" } } },
  { publishFails: true },
]) {
  test("invalid reply or failed durable publication fails closed without restoring a reader", async () => {
    const h = harness(options);
    const operation = h.index.start();
    await h.first.promise;
    h.gate.resolve();
    await assert.rejects(operation, /INDEX_UNAVAILABLE/u);
    assert.equal(h.index.canSearch(), false);
    assert.equal(h.reader(), false);
    assert.equal(h.index.snapshot().phase, "unavailable");
    assert.ok(!h.calls.includes("restore"));
    await assert.rejects(h.index.resume(), /INDEX_UNAVAILABLE/u);
  });
}

test("cancel pending pause keeps the same writer and sequential durable windows", async () => {
  const h = harness();
  const operation = h.index.start();
  await h.first.promise;
  assert.equal(h.index.pause(), operation);
  assert.equal(h.index.snapshot().phase, "pausing");
  assert.equal(h.index.resume(), operation);
  assert.equal(h.index.snapshot().phase, "indexing");
  assert.equal(h.index.canSearch(), false);
  assert.equal(h.index.start(), operation);
  h.gate.resolve();
  assert.equal((await operation).phase, "reconciled");
  assert.deepEqual(h.calls, ["retire", "window", "persist", "window", "persist", "restore"]);
  await h.index.dispose();
});

test("cancel then request pause again does not launch a new window", async () => {
  const h = harness();
  const operation = h.index.start();
  await h.first.promise;
  h.index.pause();
  h.index.resume();
  h.index.pause();
  h.gate.resolve();
  assert.equal((await operation).phase, "paused");
  assert.deepEqual(h.calls, ["retire", "window", "persist", "restore"]);
  await h.index.dispose();
});

for (const boundary of ["requested pause", "completed plan", "pause during checkpoint save"]) {
  test(`final publication fences controls for ${boundary}`, async () => {
    const publication = { entered: Promise.withResolvers(), gate: Promise.withResolvers() };
    const completed = boundary === "completed plan";
    const h = harness({
      publication,
      reply: completed ? { token: b, result: reconciled } : undefined,
    });
    const operation = h.index.start();
    await h.first.promise;
    if (boundary === "requested pause") h.index.pause();
    h.gate.resolve();
    await publication.entered.promise;
    if (boundary === "pause during checkpoint save") {
      assert.equal(h.index.snapshot().phase, "indexing");
      assert.equal(h.index.pause(), operation);
    }
    assert.equal(h.index.snapshot().phase, "finalizing");
    assert.equal(h.index.resume(), operation);
    assert.equal(h.index.pause(), operation);
    assert.equal(h.index.start(), operation);
    assert.equal(h.index.snapshot().phase, "finalizing");
    assert.equal(h.index.canSearch(), false);
    assert.equal(h.reader(), false);
    assert.equal(h.token(), a);
    assert.deepEqual(h.calls, ["retire", "window", "persist"]);
    publication.gate.resolve();
    assert.equal((await operation).phase, completed ? "reconciled" : "paused");
    assert.equal(h.token(), b);
    assert.equal(h.reader(), true);
    assert.deepEqual(h.calls, ["retire", "window", "persist", "restore"]);
    await h.index.dispose();
  });
}

test("a change during final publication triggers one follow-up after the receipt commits", async () => {
  const publication = { entered: Promise.withResolvers(), gate: Promise.withResolvers() };
  const h = harness({ publication, reply: { token: b, result: reconciled } });
  const operation = h.index.start();
  await h.first.promise;
  h.gate.resolve();
  await publication.entered.promise;
  assert.equal(h.index.changed(), operation);
  assert.equal(h.index.snapshot().phase, "finalizing");
  assert.deepEqual(h.calls, ["retire", "window", "persist"]);
  publication.gate.resolve();
  assert.equal((await operation).phase, "reconciled");
  assert.equal(h.token(), c);
  assert.deepEqual(h.calls, ["retire", "window", "persist", "window", "persist", "restore"]);
  await h.index.dispose();
});

test("finalizing fences controls while the committed reader is being restored", async () => {
  const restoration = { entered: Promise.withResolvers(), gate: Promise.withResolvers() };
  const h = harness({ restoration });
  const operation = h.index.start();
  await h.first.promise;
  h.index.pause();
  h.gate.resolve();
  await restoration.entered.promise;
  assert.equal(h.index.snapshot().phase, "finalizing");
  assert.equal(h.index.pause(), operation);
  assert.equal(h.index.resume(), operation);
  assert.equal(h.index.start(), operation);
  assert.equal(h.index.snapshot().phase, "finalizing");
  assert.equal(h.index.canSearch(), false);
  restoration.gate.resolve();
  assert.equal((await operation).phase, "paused");
  assert.deepEqual(h.calls, ["retire", "window", "persist", "restore"]);
  await h.index.dispose();
});

test("unload waits for current safe boundary, publishes before retiring without reopening reader", async () => {
  const h = harness();
  const operation = h.index.start();
  await h.first.promise;
  const retirement = h.index.dispose();
  assert.equal(h.index.dispose(), retirement);
  assert.equal(h.index.canSearch(), false);
  h.gate.resolve();
  await operation;
  await retirement;
  assert.equal(h.token(), b);
  assert.equal(h.reader(), false);
  assert.ok(!h.calls.includes("restore"));
});

test("automatic sequential maintenance windows do not restore a reader in the middle", async () => {
  const h = harness();
  const operation = h.index.start();
  await h.first.promise;
  h.gate.resolve();
  const complete = await operation;
  assert.equal(complete.phase, "reconciled");
  assert.deepEqual(h.calls, ["retire", "window", "persist", "window", "persist", "restore"]);
  assert.equal(h.index.canSearch(), true);
});

test("status projection failure cannot interrupt maintenance or leak a receipt", async () => {
  const events = [];
  const index = createCopiedIndexCoordinator({
    admitted: () => true,
    readReceipt: () => a,
    retireReader: async () => {},
    restoreReader: async () => {},
    publishReceipt: async () => {},
    runWindow: async () => ({ token: b, result: reconciled }),
    report(value) {
      events.push(value);
      throw Error("UI unavailable");
    },
  });
  await index.start();
  assert.deepEqual(
    events.map((x) => x.phase),
    ["indexing", "finalizing", "reconciled"],
  );
  assert.ok(!JSON.stringify(events).includes(a));
  assert.ok(!JSON.stringify(events).includes(b));
  assert.equal(index.canSearch(), true);
});
