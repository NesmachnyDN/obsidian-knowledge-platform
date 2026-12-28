import { reconciled } from "./support/copied-operational-result.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import coordinator from "../plugin/desktop/copied-index-coordinator.cjs";
const { createCopiedIndexCoordinator } = coordinator;
const a = "a".repeat(64),
  b = "b".repeat(64),
  c = "c".repeat(64);

function harness({ reply, publishFails = false } = {}) {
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
      reader = true;
    },
    async publishReceipt(old, next) {
      assert.equal(active, 0);
      assert.equal(reader, false);
      assert.equal(token, old);
      if (publishFails) throw Error("private");
      calls.push("persist");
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
    ["indexing", "reconciled"],
  );
  assert.ok(!JSON.stringify(events).includes(a));
  assert.ok(!JSON.stringify(events).includes(b));
  assert.equal(index.canSearch(), true);
});
