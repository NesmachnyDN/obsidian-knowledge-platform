import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { bindObservedSession } from "../tools/internal/observed-session.mjs";
import { registerManagedMarkdownPilot } from "../plugin/synthetic/observed-pilot.cjs";
import { searchVerifiedMarkdownCandidates } from "../tools/markdown-pilot.mjs";
import { framedDesktop } from "./support/markdown-framed-peer.mjs";
import {
  hostHarness,
  reopenAfterFailure,
  surfaces,
  unavailableSurfaces,
} from "./support/pilot-host-harness.mjs";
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

for (const [cause, replacement] of [
  ["error", false],
  ["error", true],
  ["EOF", false],
  ["EOF", true],
]) {
  test(`idle ${cause} before dismissal clears status with exit held, replacement=${replacement}`, async (t) => {
    const desktop = await framedDesktop(t);
    const { host, h, peer: first } = desktop;
    if (replacement) {
      host.handlers.get("modify")({ path: initial });
      await host.modal.search();
      assert.notEqual(desktop.peer, first);
      assert.deepEqual(first.requests, ["search", "close"]);
      assert.equal(first.session.failed(), false);
      assert.equal(h.item.textContent, "OKP: 1 hits");
    }
    const { peer } = desktop;
    const { killed, exit } = peer.holdExit();
    let reopening;
    try {
      if (cause === "EOF") await peer.endReplies();
      else peer.interrupt();
      await turn();
      assert.deepEqual(surfaces(h), unavailableSurfaces());
      assert(peer.session.failed());
      host.modal.close();
      await turn();
      assert.deepEqual(surfaces(h), unavailableSurfaces());
      assert.equal(await killed, "SIGTERM");
      reopening = reopenAfterFailure(h, host);
      await turn();
      assert.equal(desktop.peer, peer);
    } finally {
      exit();
    }
    await reopening;
  });
}

test("failure during selected retirement clears status before permitting a replacement", async (t) => {
  const desktop = await framedDesktop(t);
  const { host, h, peer } = desktop;
  const { killed, exit } = peer.holdExit();
  const closing = peer.holdReply("close");
  host.handlers.get("modify")({ path: initial });
  const pending = host.modal.search();
  try {
    await closing;
    peer.interrupt();
    assert.equal(await killed, "SIGTERM");
    await turn();
    assert.deepEqual(surfaces(h), unavailableSurfaces());
    assert.equal(desktop.peer, peer);
  } finally {
    exit();
    await pending;
  }
  assert.notEqual(desktop.peer, peer);
  assert.equal(h.item.textContent, "OKP: 1 hits");
  assert.deepEqual(desktop.peer.requests, ["search"]);
  desktop.peer.interrupt();
  await turn();
  assert.deepEqual(surfaces(h), unavailableSurfaces());
});

for (const [cause, op] of [
  ["error", "search"],
  ["EOF", "search"],
  ["error", "original"],
  ["EOF", "original"],
]) {
  test(`a reply cannot publish after ${cause} during the final ${op} check`, async (t) => {
    const { host, h, peer } = await framedDesktop(t);
    const { killed, exit } = peer.holdExit();
    const original = op === "original";
    // Navigation checks the hit and original twice, including the final verifier.
    const verifier = peer.holdVerification(original ? 10 : 2);
    if (!original) host.modal.input.value = "absent";
    const pending = original
      ? host.modal.results.children[0].children[0].handlers.click()
      : host.modal.search();
    try {
      await verifier.entered;
      assert.deepEqual(
        peer.requests,
        original ? ["search", "search", "original", "search", "original"] : ["search", "search"],
      );
      if (cause === "EOF") await peer.endReplies();
      else peer.interrupt();
      await turn();
      assert.deepEqual(surfaces(h), unavailableSurfaces());
      assert(peer.session.failed());
      verifier.release();
      await pending;
      assert.deepEqual(host.selected, []);
      assert.deepEqual(surfaces(h), unavailableSurfaces());
      assert.equal(
        host.modal.status.textContent,
        original
          ? "Result unavailable. Search again."
          : "This search could not be completed. Contact your administrator for help.",
      );
      if (!original) assert.equal(host.modal.coverage.textContent, "");
      assert(peer.session.failed());
      assert.equal(await killed, "SIGTERM");
      host.modal.close();
    } finally {
      verifier.release();
      exit();
      await pending;
    }
    await reopenAfterFailure(h, host);
  });
}

for (const action of [
  "dismiss before ready",
  "dismiss after ready",
  "startup error",
  "startup EOF",
]) {
  test("reopened framed reader with no queries: " + action, async (t) => {
    const desktop = await framedDesktop(t);
    const { host, h, peer: first } = desktop;
    const before = surfaces(h);
    host.modal.close();
    await first.session.exited;
    await host.commands[0].callback();
    const { peer } = desktop;
    assert.notEqual(peer, first);
    assert.deepEqual(surfaces(h), before);
    const { killed, disconnected, exit } = peer.holdExit();
    const outcomes = [];
    peer.session.onTerminal((failed) => outcomes.push(failed));
    let exited = false;
    void peer.session.exited.then(() => {
      exited = true;
    });
    const failed = action.startsWith("startup");
    const ready = action === "dismiss after ready";
    const expected = failed ? unavailableSurfaces() : before;
    try {
      if (ready) await peer.session.ready;
      if (action === "startup EOF") {
        await peer.holdReply(undefined); // Drop readiness, then end exactly between frames.
        await peer.endReplies();
      } else if (failed) peer.interrupt();
      host.modal.close();
      if (ready) await disconnected;
      else {
        assert.equal(await killed, "SIGTERM");
        await assert.rejects(peer.session.ready, failed ? /CHILD_EXIT/u : /CANCELLED/u);
      }
      if (!failed) await peer.endReplies();
      await turn();
      assert.deepEqual(peer.requests, ready ? ["close"] : []);
      assert.deepEqual(outcomes, [failed]);
      assert.equal(peer.session.failed(), failed);
      assert.equal(exited, false);
      assert.deepEqual(surfaces(h), expected);
    } finally {
      exit();
    }
    await peer.session.exited;
    await turn();
    assert.deepEqual(outcomes, [failed]);
    assert.equal(peer.session.failed(), failed);
    assert.deepEqual(surfaces(h), expected);
    if (failed) await reopenAfterFailure(h, host);
  });
}
