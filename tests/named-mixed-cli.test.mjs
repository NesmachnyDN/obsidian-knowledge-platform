import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { EventEmitter } from "node:events";
import { setImmediate as turn } from "node:timers/promises";
import { test } from "node:test";
import { completeMixedCli } from "./support/named-mixed-pilot.mjs";

// Emulate Node's returned ChildProcess on failure, not a real PID. The
// callback may precede close. A rejection must wait for retirement.
function simulatedCli(t, { stdin = null, pid, clock = () => 0, state = {} } = {}) {
  const child = Object.assign(new EventEmitter(), {
    stdin,
    pid,
    exitCode: null,
    signalCode: null,
    killed: false,
    kill(signal) {
      assert.equal(signal, "SIGKILL");
      this.killed = true;
    },
    ...state,
  });
  let callback,
    settled = false;
  const result = completeMixedCli(
    (_options, cb) => {
      callback = cb;
      return child;
    },
    "{}",
    clock,
  );
  void result.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  t.after(() => child.emit("close"));
  return { child, result, callback: (...args) => callback(...args), settled: () => settled };
}

test("failed spawn with missing stdin preserves the spawn error until close", async (t) => {
  for (const code of ["EMFILE", "ENFILE"]) {
    const c = simulatedCli(t);
    const failure = Object.assign(Error("descriptor exhaustion"), { code });
    c.callback(failure);
    await turn();
    assert.equal(c.settled(), false);
    assert.equal(c.child.killed, false);
    c.child.emit("close", -1, null);
    await assert.rejects(c.result, (error) => error === failure);
  }
});

test("missing stdin fails closed even when callback reports success", async (t) => {
  const c = simulatedCli(t);
  c.callback(null, "valid");
  c.child.emit("close", 0, null);
  await assert.rejects(c.result, /CLI stdin unavailable/u);
});

test("CLI stream setup failure retires the owned child and preserves both failures", async (t) => {
  const stdin = new EventEmitter();
  const setup = Error("stdin setup failed");
  stdin.end = () => {
    throw setup;
  };
  const c = simulatedCli(t, { stdin, pid: 123 });
  const killed = Error("child killed");
  assert(c.child.killed);
  c.callback(killed);
  await turn();
  assert(!c.settled());
  c.child.emit("close", null, "SIGKILL");
  await assert.rejects(
    c.result,
    (error) =>
      error instanceof AggregateError &&
      error.errors.includes(setup) &&
      error.errors.includes(killed),
  );
});

test("early child exit with EPIPE cannot be accepted as successful output", async (t) => {
  const stdin = new EventEmitter();
  stdin.end = () => {};
  const c = simulatedCli(t, { stdin });
  const failure = Object.assign(Error("broken pipe"), { code: "EPIPE" });
  c.callback(null, "valid");
  stdin.emit("error", failure);
  await turn();
  assert(!c.settled());
  c.child.emit("close", 0, null);
  await assert.rejects(c.result, (error) => error === failure);
});

test("CLI accepts only completion strictly before the absolute deadline", async (t) => {
  for (const [at, accepted] of [
    [4999, true],
    [5000, false],
    [5001, false],
  ]) {
    let now = 0;
    const stdin = new EventEmitter();
    stdin.end = () => {};
    const c = simulatedCli(t, { stdin, clock: () => now });
    now = 4990;
    c.callback(null, "valid");
    await turn();
    assert(!c.settled());
    now = at;
    c.child.emit("close", 0, null);
    if (accepted) assert.equal(await c.result, "valid");
    else await assert.rejects(c.result, /CLI deadline exceeded/u);
  }
});

function realCli(script) {
  let child,
    closed = false;
  const result = completeMixedCli((options, callback) => {
    child = execFile(process.execPath, ["-e", script], options, callback);
    child.once("close", () => {
      closed = true;
    });
    return child;
  }, "{}");
  return { result, closed: () => closed, child: () => child };
}

test("real bounded CLI completion handles success, nonzero, signal and output overflow", async () => {
  for (const [script, expected] of [
    ["process.stdout.write('ok')", "ok"],
    ["process.exitCode=7", null],
    ["process.kill(process.pid,'SIGTERM')", null],
    ["process.stdout.write('x'.repeat(1024*1024+1))", null],
    ["process.stderr.write('x'.repeat(1024*1024+1))", null],
  ]) {
    const c = realCli(script);
    if (expected !== null) assert.equal(await c.result, expected);
    else await assert.rejects(c.result);
    assert(c.closed());
  }
});

test("real failed spawn reports ENOENT only after close", async () => {
  let closed = false;
  const result = completeMixedCli((options, callback) => {
    const child = execFile("/proc/self/fd/-1", [], options, callback);
    child.once("close", () => {
      closed = true;
    });
    return child;
  }, "{}");
  await assert.rejects(result, (error) =>
    (error.errors ?? [error]).some((cause) => cause.code === "ENOENT"),
  );
  assert(closed);
});

test("real CLI deadline kills and awaits the child, even with no output", async () => {
  const c = realCli("setInterval(()=>{},1000)");
  await assert.rejects(c.result, (error) =>
    (error.errors ?? [error]).some((cause) => cause.message === "CLI deadline exceeded"),
  );
  assert(c.closed());
  assert.equal(c.child().signalCode, "SIGKILL");
});

test("synchronous CLI launch failure preserves the original without claiming a child", async () => {
  const failure = Object.assign(Error("launch failed"), { code: "ENFILE" });
  await assert.rejects(
    completeMixedCli(() => {
      throw failure;
    }, "{}"),
    (error) => error === failure,
  );
});

test("CLI stop never signals an absent, invalid or retired PID", async (t) => {
  for (const state of [
    { pid: undefined },
    { pid: 0 },
    { pid: -1 },
    { pid: 1.5 },
    { pid: NaN },
    { pid: Number.MAX_SAFE_INTEGER + 1 },
    { pid: 123, exitCode: 0 },
    { pid: 123, signalCode: "SIGTERM" },
    { pid: 123, killed: true },
  ]) {
    let calls = 0;
    const c = simulatedCli(t, {
      state: {
        ...state,
        kill() {
          calls++;
        },
      },
    });
    const failure = Error("no live child");
    c.callback(failure);
    await turn();
    assert.equal(c.settled(), false);
    assert.equal(calls, 0);
    c.child.emit("close", -1, null);
    await assert.rejects(c.result, (error) => error === failure);
  }
});

test("failed owned-child deadline signal cannot produce success before close", async (t) => {
  const signalFailure = Error("kill threw");
  for (const failByThrow of [true, false]) {
    const signaled = Promise.withResolvers();
    const stdin = new EventEmitter();
    stdin.end = () => {};
    let signals = 0,
      first = true;
    const c = simulatedCli(t, {
      stdin,
      pid: 123,
      clock() {
        const at = first ? 0 : 5000;
        first = false;
        return at;
      },
      state: {
        kill(signal) {
          assert.equal(signal, "SIGKILL");
          signals++;
          signaled.resolve();
          if (failByThrow) throw signalFailure;
          return false;
        },
      },
    });
    await signaled.promise;
    assert.equal(signals, 1);
    c.callback(null, "valid");
    await turn();
    assert(!c.settled());
    c.child.emit("close", 0, null);
    await assert.rejects(c.result, (error) => {
      if (!failByThrow) return error.message === "CLI deadline exceeded";
      return (
        error instanceof AggregateError &&
        error.errors[0] === signalFailure &&
        error.errors[1]?.message === "CLI deadline exceeded" &&
        error.errors.length === 2
      );
    });
  }
});

test("distinct callback and late stdin errors are both preserved after retirement", async (t) => {
  const stdin = new EventEmitter();
  stdin.end = () => {};
  const c = simulatedCli(t, { stdin });
  const primary = Error("child execution failed"),
    late = Error("late stdin failure");
  c.callback(primary);
  stdin.emit("error", late);
  await turn();
  assert(!c.settled());
  c.child.emit("close", 1, null);
  await assert.rejects(
    c.result,
    (error) =>
      error instanceof AggregateError &&
      error.errors.length === 2 &&
      error.errors[0] === late &&
      error.errors[1] === primary,
  );
});
