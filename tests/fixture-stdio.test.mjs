import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { actualRuntime, supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { startSyntheticPluginWorker } from "../tools/fixture-synthetic-launcher.mjs";
import { fixturePipe } from "../tools/internal/fixture-stdio-channel.mjs";
import { encodeFrame, frameReader } from "../tools/internal/fixture-stdio-frames.mjs";
import { bindFramedFixtureChild } from "../tools/internal/fixture-stdio-session.mjs";

const load = (name) =>
  JSON.parse(readFileSync(new URL("./fixtures/" + name + ".json", import.meta.url)));
const plans = load("p1a5/p1a4-plans");
const expected = load("p1a5/p1a4-expected");
const seeds = load("p1a/seed");
const runtime = actualRuntime();
const worker = fileURLToPath(new URL("../tools/fixture-stdio-worker.mjs", import.meta.url));
const peer = fileURLToPath(new URL("./support/fixture-stdio-test-peer.mjs", import.meta.url));
const request = { v: 1, id: 1, op: "search", input: { term: "ERR-42", predicate: null, limit: 5 } };
const query = ({ term, predicate }) => ({ term, predicate: predicate ?? null, limit: 5 });

function directory(t, scope) {
  const root = mkdtempSync("/tmp/okp-child-fixture-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const { id, scope: allowed } of plans[scope].sources) {
    const path = join(root, id + ".md");
    if (scope !== allowed) symlinkSync(join(root, "denied-absent"), path);
    else
      writeFileSync(
        path,
        id === "g99" ? "alpha\0beta\n" : seeds.find((row) => row.source_id === id).utf8,
      );
  }
  return root;
}

function launch(t, root, scope, path = supportedRuntime() ? worker : peer, execArgv = []) {
  const child = spawn(process.execPath, [...execArgv, path, root, scope], {
    env: { LANG: "C.UTF-8" },
    stdio: ["pipe", "pipe", "ignore"],
  });
  t.after(() => child.kill("SIGKILL"));
  return child;
}

function inspectOutput(child) {
  const messages = [];
  let fault = false;
  const reader = frameReader(
    65_536,
    (message) => {
      messages.push(message);
      child.emit("fixture-frame", message);
    },
    () => {
      fault = true;
    },
  );
  child.stdout.on("data", reader.push);
  child.stdout.on("end", reader.end);
  return { messages, fault: () => fault };
}

function fixtureHashes(root, scope) {
  return plans[scope].sources
    .filter((row) => row.scope === scope)
    .map(({ id }) =>
      createHash("sha256")
        .update(readFileSync(join(root, id + ".md")))
        .digest("hex"),
    );
}

test("actual pipe fragmentation/coalescing: ordered responses and prior exact locator", async (t) => {
  const root = directory(t, "public");
  const child = launch(t, root, "public");
  const output = inspectOutput(child);
  const ended = once(child, "close");
  await once(child, "fixture-frame");
  const first = encodeFrame(request, 4096);
  const result = once(child, "fixture-frame");
  child.stdin.write(first.subarray(0, 2));
  await new Promise((resolve) => setImmediate(resolve));
  child.stdin.write(first.subarray(2));
  await result;
  child.stdin.write(encodeFrame({ v: 1, id: 2, op: "close" }, 4096));
  assert.equal((await ended)[0], 0);
  assert.equal(output.fault(), false);
  assert.deepEqual(output.messages[0], { v: 1, id: 0, ok: true, ready: true, ...runtime });
  assert.deepEqual(output.messages[1], { v: 1, id: 1, ok: true, hits: expected.public[0] });
  assert.deepEqual(output.messages[2], { v: 1, id: 2, ok: true, closed: true });
});

test("accepted close retires coalesced work without opening a fixture source", async (t) => {
  const root = directory(t, "public");
  const sentinel = join(root, "fixture-read-count");
  const preload = join(root, "observe-synthetic-opens.mjs");
  writeFileSync(
    preload,
    `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const original = fs.openSync;
    fs.openSync = function(path, ...args) {
      if (typeof path === "string" && path.startsWith(${JSON.stringify(root + "/g")}) && path.endsWith(".md"))
        fs.appendFileSync(${JSON.stringify(sentinel)}, "read");
      return original.call(this, path, ...args);
    };
    syncBuiltinESMExports();
  `,
  );
  const child = launch(t, root, "public", undefined, ["--import", preload]);
  const observed = inspectOutput(child);
  await once(child, "fixture-frame");
  const ended = once(child, "close");
  child.stdin.write(
    Buffer.concat([
      encodeFrame({ v: 1, id: 1, op: "close" }, 4096),
      encodeFrame({ ...request, id: 2 }, 4096),
    ]),
  );
  assert.equal((await ended)[0], 0);
  assert.deepEqual(observed.messages, [
    { v: 1, id: 0, ok: true, ready: true, ...runtime },
    { v: 1, id: 1, ok: true, closed: true },
  ]);
  assert.throws(() => readFileSync(sentinel), { code: "ENOENT" });
});

test("coalesced actual pipe data emits independent bounded frames in order", async (t) => {
  const packed = Buffer.concat([encodeFrame({ id: 1 }, 4096), encodeFrame({ id: 2 }, 4096)]);
  const child = spawn(
    process.execPath,
    [
      "-e",
      `process.stdout.write(Buffer.from(${JSON.stringify(packed.toString("base64"))},"base64"))`,
    ],
    { env: { LANG: "C.UTF-8" }, stdio: ["ignore", "pipe", "ignore"] },
  );
  t.after(() => child.kill());
  const output = inspectOutput(child);
  await once(child, "close");
  assert.deepEqual(output.messages, [{ id: 1 }, { id: 2 }]);
  assert.equal(output.fault(), false);
});

test("bounded decoder fails oversized, zero, truncated, malformed and invalid UTF-8 once", () => {
  const make = () => {
    const hits = [];
    let faults = 0;
    const reader = frameReader(
      12,
      (x) => hits.push(x),
      () => {
        faults++;
      },
    );
    return { reader, hits, faults: () => faults };
  };
  for (const frame of [
    Buffer.from([255, 255, 255, 255]),
    Buffer.alloc(4),
    Buffer.from([0, 0, 0]),
    Buffer.from([0, 0, 0, 8, 123]),
    Buffer.from([0, 0, 0, 1, 255]),
    Buffer.from([0, 0, 0, 1, 123]),
  ]) {
    const unit = make();
    unit.reader.push(frame);
    unit.reader.end();
    unit.reader.push(encodeFrame({ x: 1 }, 12));
    assert.deepEqual(unit.hits, []);
    assert.equal(unit.faults(), 1);
  }
  assert.throws(() => encodeFrame({ x: "x".repeat(12) }, 12), /FRAME_LIMIT/u);
  const valid = make();
  const packed = Buffer.concat([encodeFrame({ x: 1 }, 12), encodeFrame({ x: 2 }, 12)]);
  for (const slice of [packed.subarray(0, 3), packed.subarray(3, 10), packed.subarray(10)])
    valid.reader.push(slice);
  valid.reader.end();
  assert.deepEqual(valid.hits, [{ x: 1 }, { x: 2 }]);
  assert.equal(valid.faults(), 0);
});

test("oversize header and truncated EOF on actual worker pipes yield no location", async (t) => {
  for (const bad of [
    Buffer.from([0, 0, 16, 1]),
    Buffer.from([0, 0, 0, 8, 123]),
    Buffer.from([0, 0, 0]),
  ]) {
    const root = directory(t, "public");
    rmSync(join(root, "g01.md"));
    const child = launch(t, root, "public");
    const inspected = inspectOutput(child);
    await once(child, "fixture-frame");
    const ended = once(child, "close");
    child.stdin.end(bad);
    assert.equal((await ended)[0], 0);
    assert.deepEqual(inspected.messages, [{ v: 1, id: 0, ok: true, ready: true, ...runtime }]);
    assert.equal(inspected.fault(), false);
  }
});

test("stdio owner closes on backpressure rather than enqueueing a second frame", () => {
  const input = new PassThrough();
  const sink = new Writable({
    highWaterMark: 1,
    write(_chunk, _encoding, callback) {
      callback();
    },
  });
  const pipe = fixturePipe(input, sink, 4096, 4096);
  const signals = [];
  pipe.on("disconnect", () => signals.push("disconnect"));
  pipe.on("message", (x) => signals.push(x));
  pipe.send({ v: 1 });
  pipe.send({ v: 2 });
  assert.deepEqual(signals, ["disconnect", null]);
  assert.equal(input.destroyed, true);
});

for (const [cause, bytes, code] of [
  ["EOF", undefined, "CHILD_EXIT"],
  ["truncated EOF", Buffer.from([0, 0, 0, 8, 123]), "BAD_RESPONSE"],
  ["malformed frame", Buffer.from([0, 0, 0, 1, 123]), "BAD_RESPONSE"],
  ["reentrant EOF", undefined, "CHILD_EXIT"],
  ["reentrant malformed frame", Buffer.from([0, 0, 0, 1, 123]), "BAD_RESPONSE"],
  ["child error", undefined, "CHILD_EXIT"],
  ["physical close", undefined, "CHILD_EXIT"],
]) {
  test(`framed owner preserves ${cause} outcome and physical exit fence`, async () => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    const signals = [];
    const reentrant = cause.startsWith("reentrant");
    child.kill = (signal) => {
      signals.push(signal);
      if (reentrant) child.emit("close");
    };
    const session = bindFramedFixtureChild(child, "public", { expectedRuntime: runtime });
    const outcomes = [];
    session.onTerminal(() => {
      throw Error("observer");
    });
    session.onTerminal((failed) => outcomes.push(failed));
    let exited = false;
    void session.exited.then(() => {
      exited = true;
    });
    child.stdout.write(encodeFrame({ v: 1, id: 0, ok: true, ready: true, ...runtime }, 4096));
    await session.ready;
    const pending = session.search(request.input);
    void pending.catch(() => {});
    try {
      if (cause === "physical close") child.emit("close");
      else if (cause === "child error") child.emit("error", Error("interrupted"));
      else {
        const disconnected = once(child.stdout, "close");
        child.stdout.end(bytes);
        await disconnected;
      }
      assert(session.failed());
      await assert.rejects(pending, { message: code });
      assert.deepEqual(outcomes, [true]);
      assert.deepEqual(signals, cause === "physical close" ? [] : ["SIGTERM"]);
      assert.equal(exited, reentrant || cause === "physical close");
      session.revoke();
      session.onTerminal((failed) => outcomes.push(failed));
    } finally {
      child.emit("close");
      await session.exited;
    }
    assert.deepEqual(outcomes, [true, true]);
    assert.deepEqual(signals, cause === "physical close" ? [] : ["SIGTERM"]);
  });
}

test("all exact fixture results via framed sessions; untouched source bytes and scope", async (t) => {
  t.diagnostic(
    `Node ${runtime.node} / SQLite ${runtime.sqlite} via ${supportedRuntime() ? "pinned stdio worker" : "generic test-only peer"}`,
  );
  for (const scope of ["public", "restricted"]) {
    const root = directory(t, scope);
    const before = fixtureHashes(root, scope);
    const session = bindFramedFixtureChild(launch(t, root, scope), scope, {
      expectedRuntime: runtime,
    });
    await session.ready;
    const answers = [];
    for (const q of plans[scope].queries) answers.push(await session.search(query(q)));
    assert.deepEqual(answers, expected[scope]);
    const cli = JSON.parse(
      execFileSync(process.execPath, ["tools/fixture-search.mjs", "--synthetic-root", root], {
        input: JSON.stringify({ ...plans[scope], queries: plans[scope].queries.map(query) }),
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
        timeout: 5000,
      }),
    );
    assert.deepEqual(answers, cli.queries);
    await session.close();
    await session.exited;
    assert.deepEqual(fixtureHashes(root, scope), before);
  }
});

test("runtime and scope refuse before missing note; closed requests expose no byte locator", async (t) => {
  const root = directory(t, "public");
  rmSync(join(root, "g01.md"));
  const preload = join(root, "bad-runtime.mjs");
  writeFileSync(
    preload,
    'Object.defineProperties(process.versions, { node: { value: "22.23.2" }, sqlite: { value: "3.51.3" } });',
  );
  const mismatch = launch(t, root, "public", worker, ["--import", preload]);
  const incompatible = bindFramedFixtureChild(mismatch, "public", { expectedRuntime: runtime });
  await assert.rejects(incompatible.ready, /^Error: INCOMPATIBLE$/u);
  await incompatible.exited;
  const badScope = bindFramedFixtureChild(launch(t, root, "other"), "public", {
    expectedRuntime: runtime,
  });
  await assert.rejects(badScope.ready, /^Error: BAD_REQUEST$/u);
  await badScope.exited;
  const empty = bindFramedFixtureChild(launch(t, root, "public"), "public", {
    expectedRuntime: runtime,
  });
  await empty.ready;
  await assert.rejects(empty.search(request.input), /^Error: BAD_REQUEST$/u);
  await empty.close();
  await assert.rejects(startSyntheticPluginWorker("outside"), /^Error: BAD_REQUEST$/u);
  await assert.rejects(startSyntheticPluginWorker("public"), /^Error: INCOMPATIBLE$/u);
});

test("scope revocation during request returns no result and reaps only the owned child", async (t) => {
  const root = directory(t, "public");
  const child = launch(t, root, "public");
  const session = bindFramedFixtureChild(child, "public", { expectedRuntime: runtime });
  await session.ready;
  session.revoke();
  await assert.rejects(session.search(request.input), /^Error: REVOKED$/u);
  await session.exited;
  const fresh = bindFramedFixtureChild(launch(t, root, "public"), "public", {
    expectedRuntime: runtime,
  });
  await fresh.ready;
  const pending = fresh.search(request.input);
  fresh.revoke();
  await assert.rejects(pending, /^Error: REVOKED$/u);
  await fresh.exited;
  assert.ok(child.exitCode !== null || child.signalCode !== null);
});

test("framed owned worker missing readiness is retired and reaped without fallback", async (t) => {
  const child = spawn(
    process.execPath,
    [
      "-e",
      'process.stdout.write(Buffer.from([0,0])); process.on("SIGTERM",()=>{}); process.stdin.resume();',
    ],
    { env: { LANG: "C.UTF-8" }, stdio: ["pipe", "pipe", "ignore"] },
  );
  t.after(() => child.kill("SIGKILL"));
  // The incomplete header is an actual readiness barrier and never allocates a payload.
  const session = bindFramedFixtureChild(child, "public", {
    expectedRuntime: runtime,
    readyMs: 500,
    graceMs: 20,
  });
  await once(child.stdout, "data");
  await assert.rejects(session.ready, /^Error: TIMEOUT$/u);
  await session.exited;
  assert.equal(child.signalCode, "SIGKILL");
});
