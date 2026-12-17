import assert from "node:assert/strict";
import { test } from "node:test";
import { bindSerializedPortablePilot } from "../tools/internal/portable-markdown-pilot.mjs";

function harness(mixed = false) {
  const calls = [],
    readers = [];
  let launchHook, selectedHook, newReaderHook, verifyHook;
  function makeReader() {
    const id = readers.length + 1;
    const exited = Promise.withResolvers(),
      revoked = Promise.withResolvers();
    const reader = {
      id,
      exited,
      revoked,
      hold: false,
      session: {
        sourceRoot: "/synthetic/sources",
        scope: "public",
        searchMode: mixed ? "named-mixed" : "verified",
        ...(mixed ? { mixed: true } : {}),
        ready: Promise.resolve(),
        exited: exited.promise,
        async search(query, admitted) {
          await Promise.resolve();
          if (!admitted()) throw Error("REVOKED");
          calls.push(["search", id, query]);
          return id;
        },
        async original(hit, admitted) {
          await Promise.resolve();
          if (!admitted()) throw Error("REVOKED");
          calls.push(["original", id, hit]);
          return id;
        },
        revoke() {
          calls.push(["revoke", id]);
          revoked.resolve();
          if (!reader.hold) exited.resolve();
        },
        cancel: () => false,
      },
    };
    readers.push(reader);
    newReaderHook?.(reader);
    return reader.session;
  }
  const pilot = bindSerializedPortablePilot(
    {
      verify() {
        calls.push(["verify"]);
      },
      async verifyAsync() {
        calls.push(["verifyAsync"]);
        await verifyHook?.();
        return "token";
      },
      async close() {
        calls.push(["owner-close"]);
      },
      async reconcile(current) {
        assert(current());
        calls.push(["reconcile"]);
      },
      async selected(paths, current) {
        assert(current());
        calls.push(["selected", paths]);
        if (selectedHook) await selectedHook();
        return { status: "updated" };
      },
    },
    async (current) => {
      assert(current());
      calls.push(["launch"]);
      if (launchHook) await launchHook();
      return makeReader();
    },
  );
  return {
    ...pilot,
    readers,
    calls,
    onLaunch: (hook) => {
      launchHook = hook;
    },
    onSelected: (hook) => {
      selectedHook = hook;
    },
    onReader: (hook) => {
      newReaderHook = hook;
    },
    onVerify: (hook) => {
      verifyHook = hook;
    },
  };
}

test("selected refresh waits for physical reader exit and writer settlement; warm queries reuse the new reader", async () => {
  const h = harness();
  const session = await h.start();
  assert.equal(await session.search("one"), 1);
  assert.equal(await session.search("two"), 1);
  assert.equal(h.readers.length, 1);
  const old = h.readers[0];
  old.hold = true;
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  h.onSelected(async () => {
    entered.resolve();
    await release.promise;
  });
  const selected = h.operations.selected(["Note.md"]);
  await old.revoked.promise;
  assert.equal(
    h.calls.some(([op]) => op === "selected"),
    false,
  );
  await assert.rejects(session.search("blocked"), /BUSY/u);
  await assert.rejects(h.start(), /BUSY/u);
  old.exited.resolve();
  await entered.promise;
  assert.equal(h.readers.length, 1);
  release.resolve();
  assert.deepEqual(await selected, { status: "updated" });
  assert.equal(h.readers.length, 2);
  assert.equal(await session.search("new"), 2);
  assert.equal(await session.original("hit"), 2);
  assert.equal(await session.search("warm"), 2);
  assert.equal(h.readers.length, 2);
  await session.close();
  assert.equal(
    await h.start().then(async (next) => {
      const id = await next.search("reopen");
      await next.close();
      return id;
    }),
    3,
  );
});

test("invalidation while awaiting reader retirement prevents selected writer and replacement launch", async () => {
  const h = harness(),
    session = await h.start();
  const old = h.readers[0];
  old.hold = true;
  let current = true;
  const updating = h.operations.selected(["Note.md"], () => current);
  const rejected = assert.rejects(updating, /REVOKED/u);
  await old.revoked.promise;
  current = false;
  old.exited.resolve();
  await rejected;
  assert.equal(
    h.calls.some(([op]) => op === "selected"),
    false,
  );
  assert.equal(h.readers.length, 1);
  await session.close();
});

test("closing during a selected write prevents replacement", async () => {
  const h = harness(),
    session = await h.start();
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  h.onSelected(async () => {
    entered.resolve();
    await release.promise;
  });
  const updating = h.operations.selected(["Note.md"]);
  const rejected = assert.rejects(updating, /REVOKED/u);
  await entered.promise;
  await session.close();
  await assert.rejects(h.start(), /BUSY/u);
  release.resolve();
  await rejected;
  assert.equal(h.readers.length, 1);
});

test("late replacement after logical revoke must retire before logical exit", async () => {
  const h = harness(),
    session = await h.start();
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  h.onLaunch(async () => {
    entered.resolve();
    await release.promise;
  });
  const updating = h.operations.selected(["Note.md"]);
  const rejected = assert.rejects(updating, /REVOKED/u);
  await entered.promise;
  let closed = false;
  const closing = session.close().then(() => {
    closed = true;
  });
  assert.equal(closed, false);
  await assert.rejects(h.start(), /BUSY/u);
  release.resolve();
  await rejected;
  await closing;
  assert.equal(h.readers.length, 2);
  assert(h.calls.some(([op, id]) => op === "revoke" && id === 2));
});

test("unproved reader retirement prevents the writer and retains ownership", async () => {
  const h = harness(),
    session = await h.start();
  const old = h.readers[0];
  old.hold = true;
  const updating = h.operations.selected(["Note.md"]);
  const rejected = assert.rejects(updating, /unretired/u);
  const unretired = assert.rejects(session.exited, /unretired/u);
  await old.revoked.promise;
  old.exited.reject(Error("unretired"));
  await rejected;
  await unretired;
  assert.equal(
    h.calls.some(([op]) => op === "selected"),
    false,
  );
  await assert.rejects(h.start(), /BUSY/u);
});

test("unexpected physical exit does not silently restart on a stale session", async () => {
  const h = harness(),
    session = await h.start();
  h.readers[0].exited.resolve();
  await session.exited;
  await assert.rejects(session.search("stale"), /REVOKED/u);
  assert.equal(h.readers.length, 1);
  const next = await h.start();
  assert.equal(await next.search("fresh"), 2);
  await next.close();
});

test("mixed logical session keeps its explicit mode across rotation and rejects reconcile with an owned reader", async () => {
  const h = harness(true);
  await h.operations.reconcile();
  const session = await h.start();
  assert.equal(session.mixed, true);
  assert.equal(session.searchMode, "named-mixed");
  await assert.rejects(h.operations.reconcile(), /BUSY/u);
  await h.operations.selected(["Source.pdf"]);
  assert.equal(session.mixed, true);
  assert.equal(await session.search("new"), 2);
  await assert.rejects(h.operations.reconcile(), /BUSY/u);
  await session.close();
  await h.operations.reconcile();
  assert.equal(h.calls.filter(([op]) => op === "reconcile").length, 2);
});

test("closing the owner holds its reservation until the live reader has retired", async () => {
  const h = harness(true),
    session = await h.start();
  const old = h.readers[0];
  old.hold = true;
  const closing = h.operations.close();
  assert.equal(h.operations.close(), closing);
  await old.revoked.promise;
  assert(!h.calls.some(([op]) => op === "owner-close"));
  await assert.rejects(h.start(), /CLOSED/u);
  await assert.rejects(h.operations.reconcile(), /CLOSED/u);
  await assert.rejects(h.operations.selected(["Source.pdf"]), /CLOSED/u);
  assert.throws(() => h.operations.verify(), /CLOSED/u);
  await assert.rejects(h.operations.verifyAsync(), /CLOSED/u);
  assert(!h.calls.some(([op]) => op === "verify" || op === "verifyAsync"));
  old.exited.resolve();
  await Promise.all([closing, session.exited]);
  assert.deepEqual(h.calls.at(-1), ["owner-close"]);
});

function holdNextReader(h) {
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers(),
    returned = Promise.withResolvers();
  h.onLaunch(async () => {
    entered.resolve();
    await release.promise;
  });
  h.onReader((reader) => {
    reader.hold = true;
    returned.resolve(reader);
  });
  return { entered, release, returned };
}

test("owner close during pending startup retires a late child before releasing the slot", async () => {
  const h = harness(true);
  const { entered, release, returned } = holdNextReader(h);
  const starting = h.start();
  const rejected = assert.rejects(starting, /REVOKED/u);
  await entered.promise;
  const closing = h.operations.close();
  assert(!h.calls.some(([op]) => op === "owner-close"));
  release.resolve();
  const late = await returned.promise;
  await late.revoked.promise;
  assert(!h.calls.some(([op]) => op === "owner-close"));
  await assert.rejects(h.start(), /CLOSED/u);
  late.exited.resolve();
  await Promise.all([closing, rejected]);
  assert.deepEqual(h.calls.at(-1), ["owner-close"]);
});

test("owner close refuses to release the slot on failed physical retirement", async () => {
  const h = harness(true),
    session = await h.start();
  const old = h.readers[0];
  old.hold = true;
  const closing = h.operations.close();
  const rejected = assert.rejects(closing, /unretired/u);
  const exited = assert.rejects(session.exited, /unretired/u);
  await old.revoked.promise;
  old.exited.reject(Error("unretired"));
  await Promise.all([rejected, exited]);
  assert.equal(h.operations.close(), closing);
  assert(!h.calls.some(([op]) => op === "owner-close"));
  await assert.rejects(h.start(), /CLOSED/u);
  assert.throws(() => h.operations.verify(), /CLOSED/u);
  await assert.rejects(h.operations.verifyAsync(), /CLOSED/u);
  assert(!h.calls.some(([op]) => op === "verify" || op === "verifyAsync"));
});

test("owner close during reader replacement waits for the replacement's late retirement", async () => {
  const h = harness(true),
    session = await h.start();
  const { entered, release, returned } = holdNextReader(h);
  const updating = h.operations.selected(["Source.pdf"]);
  const rejected = assert.rejects(updating, /REVOKED/u);
  await entered.promise;
  const closing = h.operations.close();
  release.resolve();
  const late = await returned.promise;
  await late.revoked.promise;
  assert(!h.calls.some(([op]) => op === "owner-close"));
  late.exited.resolve();
  await Promise.all([rejected, closing, session.exited]);
  assert.deepEqual(h.calls.at(-1), ["owner-close"]);
});

test("owner close discards a successful verification completed during pending retirement", async () => {
  const h = harness(true),
    session = await h.start();
  const old = h.readers[0];
  h.operations.verify();
  assert.equal(await h.operations.verifyAsync(), "token");
  old.hold = true;
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  h.onVerify(async () => {
    entered.resolve();
    await release.promise;
  });
  const rejected = assert.rejects(h.operations.verifyAsync(), /CLOSED/u);
  await entered.promise;
  const closing = h.operations.close();
  await old.revoked.promise;
  release.resolve();
  await rejected;
  assert(!h.calls.some(([op]) => op === "owner-close"));
  old.exited.resolve();
  await Promise.all([closing, session.exited]);
});

for (const method of ["search", "original"]) {
  test(`physical ${method} refuses reentrant composed closure before dispatch`, async () => {
    const h = harness(true);
    const session = await h.start();
    const reader = h.readers[0];
    reader.hold = true;
    let checks = 0,
      closing;
    const pending = session[method]("synthetic", () => {
      if (++checks === 2) closing = h.operations.close();
      return true;
    });
    await assert.rejects(pending, /REVOKED/u);
    assert.equal(checks, 2);
    assert(closing);
    assert(!h.calls.some(([op]) => op === method || op === "owner-close"));
    await reader.revoked.promise;
    reader.exited.resolve();
    await Promise.all([closing, session.exited]);
    assert.equal(h.calls.at(-1)[0], "owner-close");
  });
}
