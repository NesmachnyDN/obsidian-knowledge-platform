import assert from "node:assert/strict";
import { execFileSync, fork, spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { startFixtureChild } from "../tools/fixture-child-client.mjs";
import { actualRuntime, supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { bindOwnedFixtureChild } from "../tools/internal/fixture-child-session.mjs";

const testJson = (name) =>
  JSON.parse(readFileSync(new URL("./fixtures/" + name + ".json", import.meta.url)));
const plans = testJson("p1a5/p1a4-plans");
const expected = testJson("p1a5/p1a4-expected");
const seeds = testJson("p1a/seed");
const ready = { v: 1, id: 0, ok: true, ready: true, node: "22.24.0", sqlite: "3.54.1" };
const observed = actualRuntime();
const realReady = { ...ready, ...observed };
const publicWorker = fileURLToPath(new URL("../tools/fixture-child-worker.mjs", import.meta.url));
const testPeer = fileURLToPath(new URL("./support/fixture-child-test-peer.mjs", import.meta.url));
const input = { term: "ERR-42", predicate: null, limit: 5 };
const actualQuery = (spec) => ({ term: spec.term, predicate: spec.predicate ?? null, limit: 5 });
const validResult = { v: 1, id: 1, ok: true, hits: expected.public[0] };

function fixtureDirectory(t, scope) {
  const root = mkdtempSync("/tmp/okp-child-fixture-");
  t.after(() => rmSync(root, { force: true, recursive: true }));
  for (const { id, scope: sourceScope } of plans[scope].sources) {
    const path = join(root, id + ".md");
    if (sourceScope !== scope) {
      // If the denied file is ever opened via the reader, no-follow or ENOENT fails the search.
      symlinkSync(join(root, "unreadable-denied-source"), path);
    } else {
      writeFileSync(
        path,
        id === "g99" ? "alpha\0beta\n" : seeds.find((row) => row.source_id === id).utf8,
      );
    }
  }
  return root;
}

function rawWorker(t, root, scope, peer = supportedRuntime() ? publicWorker : testPeer) {
  const child = fork(peer, [root, scope], {
    execPath: process.execPath,
    execArgv: [],
    env: { LANG: "C.UTF-8" },
    cwd: root,
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  t.after(() => child.kill());
  return child;
}

function realSession(t, root, scope) {
  if (supportedRuntime()) return startFixtureChild(root, scope);
  return bindOwnedFixtureChild(rawWorker(t, root, scope), scope, { expectedRuntime: observed });
}

function control(t, opts) {
  const child = new EventEmitter();
  const messages = [];
  const signals = [];
  child.kill = (signal) => {
    signals.push(signal);
  };
  child.send = (message) => {
    messages.push(message);
  };
  const session = bindOwnedFixtureChild(child, "public", opts);
  t.after(() => child.emit("close"));
  return { child, messages, signals, session };
}

test("P01/P02/P03/P04: real local child equals all nine exact scoped frozen results and closes", async (t) => {
  t.diagnostic(
    `Node ${observed.node} / SQLite ${observed.sqlite}; ${supportedRuntime() ? "pinned public launcher" : "test-only generic transport peer"}`,
  );
  for (const scope of ["public", "restricted"]) {
    const root = fixtureDirectory(t, scope);
    const child = realSession(t, root, scope);
    await child.ready;
    assert.equal(child.cancel(), false);
    const results = [];
    for (const query of plans[scope].queries) results.push(await child.search(actualQuery(query)));
    assert.deepEqual(results, expected[scope]);
    const cli = JSON.parse(
      execFileSync(process.execPath, ["tools/fixture-search.mjs", "--synthetic-root", root], {
        input: JSON.stringify({ ...plans[scope], queries: plans[scope].queries.map(actualQuery) }),
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
        timeout: 5000,
      }),
    );
    assert.deepEqual(cli.queries, expected[scope]);
    assert.deepEqual(results, cli.queries);
    await child.close();
    await child.exited;
    await assert.rejects(child.search(input), /^(?:Error: )?CLOSED$/u);
  }
});

test("generic test-only peer uses the same scoped transport without a public launcher override", async (t) => {
  const root = fixtureDirectory(t, "restricted");
  const child = rawWorker(t, root, "restricted", testPeer);
  const session = bindOwnedFixtureChild(child, "restricted", { expectedRuntime: observed });
  await session.ready;
  assert.deepEqual(await session.search(input), expected.restricted[0]);
  await session.close();
});

test("N01/N02/N03/N04/N05: no premature queue, wrong runtime, malformed send, or second in-flight query", async (t) => {
  const c = control(t);
  await assert.rejects(c.session.search(input), /NOT_READY/u);
  assert.deepEqual(c.messages, []);
  c.child.emit("message", ready);
  await c.session.ready;
  for (const bad of [
    { ...input, path: "/not-a-fixture" },
    { ...input, op: "system" },
    { ...input, limit: 6 },
    { ...input, term: "x".repeat(4097) },
    { ...input, predicate: { key: "version", type: "number", value: {} } },
  ])
    await assert.rejects(c.session.search(bad), /BAD_REQUEST/u);
  assert.deepEqual(c.messages, []);
  const first = c.session.search(input);
  await assert.rejects(c.session.search(input), /BUSY/u);
  assert.equal(c.messages.length, 1);
  c.child.emit("message", validResult);
  assert.deepEqual(await first, validResult.hits);

  const incompatible = control(t);
  incompatible.child.emit("message", { ...ready, node: "bad" });
  await assert.rejects(incompatible.session.ready, /INCOMPATIBLE/u);
  assert.deepEqual(incompatible.messages, []);
  assert.deepEqual(incompatible.signals, ["SIGTERM"]);
  for (const mismatch of [{ node: "22.23.2" }, { sqlite: "3.51.3" }]) {
    const retired = control(t);
    retired.child.emit("message", { ...ready, ...mismatch });
    await assert.rejects(retired.session.ready, /INCOMPATIBLE/u);
    assert.deepEqual(retired.messages, []);
    assert.deepEqual(retired.signals, ["SIGTERM"]);
  }
});

test("worker also rejects raw unknown operations/path-shaped messages on the inherited channel", async (t) => {
  const root = fixtureDirectory(t, "public");
  const child = rawWorker(t, root, "public");
  assert.deepEqual((await once(child, "message"))[0], realReady);
  for (const [id, packet] of [
    [1, { op: "unknown" }],
    [2, { op: "search", input, path: "/not-a-fixture" }],
    [3, { op: "search", input: { ...input, limit: 21 } }],
  ]) {
    child.send({ v: 1, id, ...packet });
    assert.deepEqual((await once(child, "message"))[0], {
      v: 1,
      id,
      ok: false,
      error: "BAD_REQUEST",
    });
  }
  const exited = once(child, "exit");
  child.send({ v: 1, id: 4, op: "close" });
  assert.deepEqual((await once(child, "message"))[0], { v: 1, id: 4, ok: true, closed: true });
  await exited;
});

test("N06/N12: invalid, unsolicited, oversized or path-echo replies cannot expose data", async (t) => {
  for (const reply of [
    { ...validResult, id: 9 },
    { ...validResult, v: 9 },
    { ...validResult, hits: ["z".repeat(66_000)] },
    { v: 1, id: 1, ok: false, error: "/example/private/path\nstack or query" },
    { ...validResult, hits: [{ ...validResult.hits[0], revision: "f".repeat(64) }] },
  ]) {
    const c = control(t);
    c.child.emit("message", ready);
    await c.session.ready;
    const pending = c.session.search(input);
    c.child.emit("message", reply);
    await assert.rejects(pending, /^(?:Error: )?BAD_RESPONSE$/u);
    assert.deepEqual(c.signals, ["SIGTERM"]);
  }
  const unsolicited = control(t);
  unsolicited.child.emit("message", ready);
  await unsolicited.session.ready;
  unsolicited.child.emit("message", validResult);
  await assert.rejects(unsolicited.session.search(input), /CLOSED/u);
});

test("N07/N08/N09/N10/N11: deadline, late reply, owned retirement, cancellation and explicit restart", async (t) => {
  const notReady = control(t, { readyMs: 8, graceMs: 8 });
  await assert.rejects(notReady.session.ready, /TIMEOUT/u);
  assert.deepEqual(notReady.messages, []);
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.deepEqual(notReady.signals, ["SIGTERM", "SIGKILL"]);

  const stalled = control(t, { requestMs: 8 });
  stalled.child.emit("message", ready);
  await stalled.session.ready;
  const before = stalled.session.search(input);
  await assert.rejects(before, /TIMEOUT/u);
  stalled.child.emit("message", validResult);
  assert.equal(stalled.messages.length, 1);
  await assert.rejects(stalled.session.search(input), /CLOSED/u);

  const fresh = realSession(t, fixtureDirectory(t, "public"), "public");
  await fresh.ready;
  const whileOldReplies = fresh.search({ ...input, term: "not-present" });
  stalled.child.emit("message", validResult);
  assert.deepEqual(await whileOldReplies, []);
  assert.deepEqual(await fresh.search(input), expected.public[0]);
  await fresh.close();

  const cancelled = control(t);
  cancelled.child.emit("message", ready);
  await cancelled.session.ready;
  const cancelledResult = cancelled.session.search(input);
  assert.equal(cancelled.session.cancel(), true);
  await assert.rejects(cancelledResult, /CANCELLED/u);
  assert.deepEqual(cancelled.signals, ["SIGTERM"]);

  const dead = control(t);
  dead.child.emit("message", ready);
  await dead.session.ready;
  const deadResult = dead.session.search(input);
  dead.child.emit("close");
  await assert.rejects(deadResult, /CHILD_EXIT/u);
  assert.deepEqual(dead.signals, []);
});

test("owned real stalled child that ignores SIGTERM is reaped after grace", async (t) => {
  const child = spawn(
    process.execPath,
    [
      "-e",
      `
    process.on("SIGTERM", () => {});
    process.on("message", () => {});
    process.send(${JSON.stringify(ready)});
  `,
    ],
    { env: { LANG: "C.UTF-8" }, stdio: ["ignore", "ignore", "ignore", "ipc"] },
  );
  t.after(() => child.kill("SIGKILL"));
  const ended = once(child, "close");
  const session = bindOwnedFixtureChild(child, "public", { requestMs: 20, graceMs: 20 });
  await session.ready;
  await assert.rejects(session.search(input), /TIMEOUT/u);
  assert.equal((await ended)[1], "SIGKILL");
  await session.exited;
});

test("superseded runtime worker and launcher reject before opening missing fixture path", async (t) => {
  const root = fixtureDirectory(t, "public");
  const preload = join(root, "synthetic-incompatible.mjs");
  writeFileSync(
    preload,
    'Object.defineProperties(process.versions, { node: { value: "22.23.2" }, sqlite: { value: "3.51.3" } });',
  );
  const launcher = new URL("../tools/fixture-child-client.mjs", import.meta.url).href;
  const child = spawn(
    process.execPath,
    ["--import", preload, publicWorker, join(root, "absent"), "public"],
    { cwd: root, env: { LANG: "C.UTF-8" }, stdio: ["ignore", "ignore", "ignore", "ipc"] },
  );
  t.after(() => child.kill());
  const ended = once(child, "close");
  assert.deepEqual((await once(child, "message"))[0], {
    v: 1,
    id: 0,
    ok: false,
    error: "INCOMPATIBLE",
  });
  await ended;

  const launcherProbe = spawn(
    process.execPath,
    [
      "--import",
      preload,
      "--input-type=module",
      "-e",
      `
    import { startFixtureChild } from ${JSON.stringify(launcher)};
    try { startFixtureChild("/tmp/okp-child-fixture-absent", "public"); process.exitCode = 2; }
    catch (error) { console.log(error.message); }
  `,
    ],
    { env: { LANG: "C.UTF-8" }, stdio: ["ignore", "pipe", "ignore"] },
  );
  const launched = once(launcherProbe, "close");
  let report = "";
  launcherProbe.stdout.on("data", (chunk) => {
    report += chunk;
  });
  assert.equal((await launched)[0], 0);
  assert.equal(report.trim(), "INCOMPATIBLE");
});

test("N07: actual worker is ready with a missing admitted source; timeout never materializes it", async (t) => {
  const root = fixtureDirectory(t, "public");
  rmSync(join(root, "g01.md"));
  const child = rawWorker(t, root, "public");
  // Deliberately withhold this actual ready event from the session to impose a readiness deadline.
  // An eager read would already have produced BAD_REQUEST instead of this successful ready.
  assert.deepEqual((await once(child, "message"))[0], realReady);
  const timed = bindOwnedFixtureChild(child, "public", { expectedRuntime: observed, readyMs: 20 });
  await assert.rejects(timed.search(input), /NOT_READY/u);
  await assert.rejects(timed.ready, /TIMEOUT/u);
  await timed.exited;
});

test("fixture bootstrap rejects tampered bytes and hides the synthetic path", async (t) => {
  const root = fixtureDirectory(t, "public");
  writeFileSync(join(root, "g01.md"), "tampered synthetic bytes");
  const child = realSession(t, root, "public");
  await child.ready;
  await assert.rejects(child.search(input), /^(?:Error: )?BAD_REQUEST$/u);
  await child.close();
  await child.exited;
  const expectedError = supportedRuntime() ? /BAD_REQUEST/u : /INCOMPATIBLE/u;
  assert.throws(() => startFixtureChild("not-absolute", "public"), expectedError);
  assert.throws(() => startFixtureChild("/tmp", "public"), expectedError);
});
