import assert from "node:assert/strict";
import { test } from "node:test";
import { MD_SCALE_PROFILE } from "../core/extraction-profile.mjs";
import { reconciliationRequired } from "../tools/internal/markdown-maintenance-protocol.mjs";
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

test("owner-local reporting observes actual successful operations, not verification-only checks", async () => {
  const events = [];
  let bytes = 4096;
  const outcomes = { complete: 1, empty: 0, partial: 0, pending: 0, failed: 0, unsupported: 0 };
  const c = bindMarkdownActualization(
    {
      async verify() {},
      async reconcile() {
        return { outcomes, oversized: 2 };
      },
      async selected() {
        return { status: "updated", changes: { processed: 1, unchanged: 0 } };
      },
      cataloguedCount: () => 1,
      checkedIndexBytes: () => bytes,
      async close() {},
    },
    undefined,
    (...args) => events.push(args),
  );
  assert(await c.flush(true));
  const full = events.at(-1);
  assert.deepEqual(full.slice(0, 2), ["checked", 1]);
  assert.equal(full[2].kind, "full");
  assert.deepEqual(full[2].outcomes, outcomes);
  assert.equal(full[2].oversized, 2);
  assert(Number.isSafeInteger(full[2].at));
  assert.equal(full[3], 4096);
  bytes = 8192;
  assert(await c.flush(false));
  assert.equal(events.at(-1)[2], undefined);
  assert.equal(events.at(-1)[3], 8192);
  c.hint("modify", path);
  assert.deepEqual(events.at(-1), ["stale"]);
  assert(await c.flush(false));
  const selected = events.at(-1)[2];
  assert.equal(selected.kind, "selected");
  assert.equal(selected.oversized, undefined);
  assert(Number.isSafeInteger(selected.at));
  assert.deepEqual(selected.changes, { processed: 1, unchanged: 0 });
  await c.close();
  assert.deepEqual(events.at(-1), ["unavailable"]);
});

test("restricted cooperative pause remains stale until a successful full retry", async () => {
  const events = [];
  let attempt = 0;
  const outcomes = { complete: 1, empty: 0, partial: 0, pending: 0, failed: 0, unsupported: 0 };
  const c = bindMarkdownActualization(
    {
      profile: MD_SCALE_PROFILE,
      async verify() {},
      async reconcile() {
        return ++attempt === 1
          ? reconciliationRequired()
          : { outcomes, oversized: 0, unsupported: 0 };
      },
      cataloguedCount: () => 1,
      async close() {},
    },
    undefined,
    (...args) => events.push(args),
  );
  assert.equal(await c.flush(true), false);
  assert.deepEqual(events.at(-1), ["stale"]);
  assert(!events.some(([status]) => status === "checked"));
  assert.equal(await c.flush(false), false);
  assert.equal(attempt, 1);
  assert(await c.flush(true));
  assert.deepEqual(events.at(-1)[2].outcomes, outcomes);
  await c.close();
});
