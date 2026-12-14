import assert from "node:assert/strict";
import { test } from "node:test";
import { bindMarkdownActualization } from "../tools/internal/markdown-actualization.mjs";

const path = "Note.md";
function harness(overrides = {}) {
  const calls = [];
  const operations = {
    async verify() {
      calls.push("verify");
    },
    async reconcile() {
      calls.push("reconcile");
    },
    async selected(paths) {
      calls.push(paths);
      return { status: "updated" };
    },
    async close() {
      calls.push("close");
    },
    ...overrides,
  };
  return { calls, coordinator: bindMarkdownActualization(operations) };
}

test("pending selected refresh rejects overlap and preserves uncertainty on an intervening hint", async () => {
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  let selected = 0;
  const { coordinator: c, calls } = harness({
    async selected(paths) {
      assert.deepEqual(paths, [path]);
      selected++;
      entered.resolve();
      await release.promise;
      return { status: "updated" };
    },
  });
  assert(await c.flush(true));
  assert.equal(c.hint("modify", path), false);
  const flushing = c.flush(false);
  await entered.promise;
  await assert.rejects(c.flush(true), /REVOKED/u);
  assert.equal(c.hint("modify", path), true);
  release.resolve();
  assert.equal(await flushing, false);
  assert.equal(await c.flush(false), false);
  assert(await c.flush(true));
  assert.equal(selected, 1);
  assert.equal(calls.filter((call) => call === "reconcile").length, 2);
  await c.close();
});

test("dispose drains in-flight reconciliation once, never admitting or starting further work", async () => {
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  const { coordinator: c, calls } = harness({
    async reconcile() {
      entered.resolve();
      await release.promise;
    },
  });
  const flushing = c.flush(true);
  await entered.promise;
  const closing = c.close();
  assert.equal(c.close(), closing);
  assert.deepEqual(calls, ["verify"]);
  await assert.rejects(c.flush(true), /REVOKED/u);
  release.resolve();
  assert.equal(await flushing, false);
  await closing;
  assert.deepEqual(calls, ["verify", "close"]);
});

test("unrecognized selected receipt or rejected operation retains full reconciliation requirement", async () => {
  let attempt = 0;
  const { coordinator: c, calls } = harness({
    async selected() {
      attempt++;
      if (attempt === 1) return { status: "unknown" };
      throw Error("failure");
    },
  });
  assert(await c.flush(true));
  for (const error of [/BAD_RESPONSE/u, /failure/u]) {
    c.hint("modify", path);
    await assert.rejects(c.flush(false), error);
    assert.equal(await c.flush(false), false);
    assert(await c.flush(true));
  }
  assert.equal(calls.filter((call) => call === "reconcile").length, 3);
  await c.close();
});
