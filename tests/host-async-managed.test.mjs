import assert from "node:assert/strict";
import { test } from "node:test";
import { bindObservedSession } from "../tools/internal/observed-session.mjs";
import { registerManagedMarkdownPilot } from "../plugin/synthetic/observed-pilot.cjs";
import { searchVerifiedMarkdownCandidates } from "../tools/markdown-pilot.mjs";
import { hostHarness } from "./support/pilot-host-harness.mjs";
import { fixture, initial, q } from "./support/markdown-pilot.mjs";

function managedReader(t) {
  const f = fixture(t),
    h = hostHarness(f);
  const result = searchVerifiedMarkdownCandidates(f.root, q("REQ-17"));
  assert.equal(result.hits.length, 1);
  const exited = Promise.withResolvers();
  let checks = 0,
    searches = 0,
    originals = 0,
    hold;
  const session = {
    ...bindObservedSession(
      {
        ready: Promise.resolve(),
        exited: exited.promise,
        async search() {
          searches++;
          return result;
        },
        revoke: () => exited.resolve(),
        cancel: () => false,
      },
      {
        verify: () => assert.fail("synchronous verification"),
        async verifyAsync() {
          if (++checks === hold?.at) {
            hold.entered.resolve();
            await hold.release.promise;
          }
        },
      },
      f.sources,
      "public",
      async () => {
        originals++;
        throw Error("unexpected original dispatch");
      },
      true,
      true,
    ),
    searchMode: "verified",
  };
  const ops = {
    sourceRoot: f.sources,
    scope: "public",
    async verify() {},
    async selected() {
      return { status: "updated" };
    },
    async reconcile() {},
    async close() {},
  };
  const registration = registerManagedMarkdownPilot(
    h.CaptureModal,
    h.plugin,
    f.root,
    () => session,
    ops,
  );
  t.after(() => registration.dispose());
  return {
    h,
    registration,
    block(offset) {
      hold = {
        at: checks + offset,
        entered: Promise.withResolvers(),
        release: Promise.withResolvers(),
      };
      return hold;
    },
    counts: () => ({ searches, originals }),
  };
}

for (const kind of ["search", "original"]) {
  for (const cause of ["notification", "root"]) {
    test(
      "managed Vault " + cause + " prevents stale " + kind + " dispatch across verification",
      async (t) => {
        const { h, block, counts } = managedReader(t);
        await h.commands[0].callback();
        h.modal.input.value = "REQ-17";
        if (kind === "original") await h.modal.search();
        // Navigation first rechecks the hit (two authority checks), then requests original.
        const held = block(kind === "search" ? 1 : 3);
        const pending = kind === "search" ? h.modal.search() : h.modal.select(h.modal.hits[0]);
        try {
          await held.entered.promise;
          const before = counts();
          if (cause === "root") h.root = "/unadmitted";
          else h.handlers.get("modify")({ path: initial });
          held.release.resolve();
          await pending;
          assert.deepEqual(counts(), before);
          assert.deepEqual(h.modal.hits, []);
          assert.deepEqual(h.selected, []);
          assert.deepEqual(h.opened, []);
          if (cause === "notification") {
            assert.equal(h.modal.closed, false);
            await h.modal.search();
            assert.equal(h.modal.hits.length, 1);
          }
        } finally {
          held.release.resolve();
          await pending;
        }
      },
    );
  }
}

function pendingReader(t, rejectAfterHold = false, status) {
  const f = fixture(t),
    h = hostHarness(f);
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  const exit = Promise.withResolvers(),
    revoked = Promise.withResolvers();
  let starts = 0,
    closes = 0,
    revokes = 0,
    reconciles = 0,
    onRevoke = () => {};
  const session = {
    sourceRoot: f.sources,
    scope: "public",
    searchMode: "verified",
    exited: exit.promise,
    revoke() {
      revokes++;
      revoked.resolve();
      onRevoke();
    },
  };
  const ops = {
    sourceRoot: f.sources,
    scope: "public",
    verify() {},
    selected() {
      return { status: "updated" };
    },
    reconcile() {
      reconciles++;
    },
    close() {
      closes++;
    },
  };
  const registration = registerManagedMarkdownPilot(
    h.CaptureModal,
    h.plugin,
    f.root,
    async (current) => {
      starts++;
      if (starts > 1) {
        const next = Promise.withResolvers();
        return { ...session, exited: next.promise, revoke: () => next.resolve() };
      }
      entered.resolve(current);
      await release.promise;
      if (rejectAfterHold) throw Error("REVOKED");
      return session;
    },
    ops,
    status,
  );
  return {
    h,
    registration,
    entered,
    release,
    exit,
    revoked,
    counts: () => [starts, revokes, closes],
    reconciles: () => reconciles,
    onRevoke: (callback) => {
      onRevoke = callback;
    },
  };
}

for (const cause of ["dispose", "notification", "root"]) {
  test("managed async reader startup retires a late child on " + cause, async (t) => {
    const { h, registration, entered, release, exit, revoked, counts } = pendingReader(t);
    const run = h.commands[0].callback;
    const starting = run();
    let closing;
    try {
      const current = await entered.promise;
      assert(current());
      await run();
      if (cause === "dispose") closing = registration.dispose();
      else if (cause === "root") h.root = "/unadmitted";
      else h.handlers.get("modify")({ path: initial });
      assert.equal(current(), false);
      release.resolve();
      await revoked.promise;
      assert.equal(h.modal, undefined);
      assert.deepEqual(counts(), [1, 1, 0]);
      await run();
      assert.deepEqual(counts(), [1, 1, 0]);
      exit.resolve();
      await starting;
      await (closing ?? registration.dispose());
      assert.deepEqual(counts(), [1, 1, 1]);
    } finally {
      release.resolve();
      exit.resolve();
      await starting;
      await registration.dispose();
    }
  });
}

test("unproved late reader retirement quarantines the existing writer owner", async (t) => {
  const { h, registration, entered, release, exit, revoked, counts } = pendingReader(t);
  const starting = h.commands[0].callback();
  const failure = assert.rejects(starting, /PILOT_UNAVAILABLE/u);
  await entered.promise;
  const closing = registration.dispose();
  const unretired = assert.rejects(closing, /UNRETIRED/u);
  release.resolve();
  await revoked.promise;
  exit.reject(Error("unretired"));
  await failure;
  await unretired;
  assert.equal(h.modal, undefined);
  assert.deepEqual(counts(), [1, 1, 0]);
  await h.commands[0].callback();
  assert.deepEqual(counts(), [1, 1, 0]);
});

test("an unconfirmed active reader exit clears status and retains writer ownership", async (t) => {
  const states = [];
  const { h, registration, entered, release, exit, counts } = pendingReader(t, false, {
    state: (state) => states.push(state),
  });
  const starting = h.commands[0].callback();
  await entered.promise;
  release.resolve();
  await starting;
  assert.equal(states.at(-1), "checked");
  const failure = assert.rejects(exit.promise, /unretired/u);
  exit.reject(Error("unretired"));
  await failure;
  assert.equal(states.at(-1), "unavailable");
  await assert.rejects(registration.dispose(), /UNRETIRED/u);
  await h.commands[0].callback();
  assert.deepEqual(counts(), [1, 1, 0]);
});

test("reentrant dispose during rejected late-reader retirement retains writer ownership", async (t) => {
  const { h, registration, entered, release, exit, onRevoke, counts } = pendingReader(t);
  const starting = h.commands[0].callback();
  const failure = assert.rejects(starting, /PILOT_UNAVAILABLE/u);
  await entered.promise;
  h.handlers.get("modify")({ path: initial });
  let unretired;
  onRevoke(() => {
    unretired = assert.rejects(registration.dispose(), /UNRETIRED/u);
    exit.reject(Error("unretired"));
  });
  release.resolve();
  await failure;
  await unretired;
  assert.equal(h.modal, undefined);
  assert.deepEqual(counts(), [1, 1, 0]);
  await h.commands[0].callback();
  assert.deepEqual(counts(), [1, 1, 0]);
});

for (const rejectAfterHold of [true, false]) {
  test(
    "observed startup root loss requires full reconciliation after restoration: " + rejectAfterHold,
    async (t) => {
      const { h, registration, entered, release, exit, revoked, reconciles, counts } =
        pendingReader(t, rejectAfterHold);
      const originalRoot = h.plugin.app.vault.adapter.getBasePath();
      const run = h.commands[0].callback,
        starting = run();
      try {
        const current = await entered.promise;
        assert.equal(reconciles(), 1);
        h.root = "/unadmitted";
        assert.equal(current(), false);
        h.root = originalRoot;
        assert.equal(current(), false);
        release.resolve();
        if (!rejectAfterHold) {
          await revoked.promise;
          exit.resolve();
        }
        await starting;
        assert.equal(h.modal, undefined);
        await run();
        assert.equal(reconciles(), 2);
        assert.equal(counts()[0], 2);
        assert.ok(h.modal);
      } finally {
        release.resolve();
        exit.resolve();
        await starting;
        await registration.dispose();
      }
    },
  );
}
