import assert from "node:assert/strict";
import { MD_SCALE_PROFILE } from "../core/extraction-profile.mjs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import test from "node:test";
import {
  bindMarkdownMaintenance,
  bindNamedMixedMaintenance,
} from "../tools/internal/markdown-maintenance.mjs";
import { ownMaintenanceChild } from "../tools/internal/markdown-maintenance-child.mjs";
import { executeMarkdownMaintenance } from "../tools/internal/markdown-maintenance-operation.mjs";
import {
  validMaintenanceRequest,
  validMaintenanceReply,
  validMaintenanceOutcomes,
  reconciliationRequired,
} from "../tools/internal/markdown-maintenance-protocol.mjs";
import { encodeFrame, frameReader } from "../tools/internal/fixture-stdio-frames.mjs";
import { MAX_RESPONSE_BYTES, supportedRuntime } from "../tools/fixture-child-protocol.mjs";

import { startMixedMaintenancePeer } from "./support/markdown-maintenance.mjs";
import { controlledMaintenanceChild } from "./support/mixed-maintenance-peer.mjs";
import { setup, pdfPath, docxPath } from "./support/named-mixed-pilot.mjs";

const token = "a".repeat(64);
const request = { op: "selected", token, paths: ["Note.md"] };
const reply = {
  token,
  result: {
    status: "updated",
    corpusFreshness: "unverified",
    completeWithinPlan: false,
    changes: { processed: 1, unchanged: 0 },
  },
};
function controlledChild(t) {
  const child = controlledMaintenanceChild();
  t.after(() => child.emit("close", 0, null));
  return child;
}
function childHarness(t, timeout) {
  const child = controlledChild(t);
  const operation = ownMaintenanceChild(child, request, { timeoutMs: timeout });
  operation.done.catch(() => {});
  return {
    child,
    operation,
    send: (value) => child.stdout.write(encodeFrame(value, MAX_RESPONSE_BYTES)),
  };
}

test(
  "maintenance rejects the development runtime before inspecting any root",
  { skip: supportedRuntime() },
  () => {
    assert.throws(() => bindMarkdownMaintenance(null), /INCOMPATIBLE/u);
  },
);
test("operation validates malformed and oversized requests before authority access", () => {
  for (const value of [
    null,
    {},
    { ...request, op: "shell" },
    { ...request, extra: true },
    { ...request, token: "wrong" },
    { ...request, paths: ["../Note.md"] },
    { ...request, paths: ["Note.md", "Note.md"] },
    { ...request, paths: Array.from({ length: 16 }, (_, i) => `${i}${"a".repeat(250)}.md`) },
  ]) {
    assert.equal(validMaintenanceRequest(value), false);
    assert.throws(() => executeMarkdownMaintenance(null, value), /BAD_REQUEST/u);
  }
  assert(validMaintenanceRequest(request));
  assert(validMaintenanceRequest({ op: "reconcile", token }));
});
test("reply validation preserves exact selected coverage and counts", () => {
  assert(validMaintenanceReply(reply, request));
  assert(validMaintenanceReply({ token, result: reconciliationRequired() }, request));
  assert(validMaintenanceReply({ token, result: null }, { op: "reconcile", token }));
  for (const value of [
    null,
    {},
    { error: "private text" },
    { ...reply, extra: 1 },
    { ...reply, token: "b".repeat(64) },
    { token, result: { ...reply.result, completeWithinPlan: true } },
    { token, result: { ...reply.result, changes: { processed: 2, unchanged: 0 } } },
    { token, result: "x".repeat(MAX_RESPONSE_BYTES) },
  ])
    assert.equal(validMaintenanceReply(value, request), false);
});
test("selected extraction failures are bounded and exclusive to restricted scale maintenance", () => {
  const result = { ...reconciliationRequired(), status: "failed", failed: 1 };
  const valid = (value) =>
    validMaintenanceReply({ token, result: value }, request, true, MD_SCALE_PROFILE);
  assert(valid(result));
  assert(!validMaintenanceReply({ token, result }, request, true));
  assert(!validMaintenanceReply({ token, result }, request, false, MD_SCALE_PROFILE));
  assert(
    !validMaintenanceReply({ token: "b".repeat(64), result }, request, true, MD_SCALE_PROFILE),
  );
  for (const failed of [0, -1, 1.5, 2, "1"]) assert(!valid({ ...result, failed }));
  assert(!valid({ ...result, changes: reply.result.changes }));
  assert(!valid({ ...result, completeWithinPlan: true }));
  assert(!valid({ ...result, corpusFreshness: "current" }));
});

test("ordinary-only full outcome receipt has exactly bounded scoped counters", () => {
  const request = { op: "reconcile", token };
  const outcomes = { complete: 3, empty: 1, partial: 1, pending: 0, failed: 1, unsupported: 0 };
  const full = { token, result: { outcomes, oversized: 2 } };
  assert(validMaintenanceReply(full, request, true));
  assert(validMaintenanceOutcomes(outcomes, 6));
  assert.equal(validMaintenanceOutcomes(outcomes, 5), false);
  assert.equal(validMaintenanceReply(full, request), false);
  assert.equal(validMaintenanceReply({ token, result: null }, request, true), false);
  for (const bad of [
    { ...outcomes, sourcePath: "private" },
    { ...outcomes, complete: undefined },
    { ...outcomes, complete: -1 },
    { ...outcomes, complete: 1.5 },
    { ...outcomes, complete: 10000 },
  ]) {
    assert.equal(
      validMaintenanceReply({ token, result: { outcomes: bad, oversized: 0 } }, request, true),
      false,
    );
  }
  for (const oversized of [-1, 1.5, 9995, undefined, "2"])
    assert.equal(
      validMaintenanceReply({ token, result: { outcomes, oversized } }, request, true),
      false,
    );
  assert(validMaintenanceReply({ token, result: { outcomes, oversized: 9994 } }, request, true));
  assert(
    validMaintenanceOutcomes(Object.fromEntries(Object.keys(outcomes).map((key) => [key, 0])), 0),
  );
});
test("only the restricted scale full route can return an explicitly incomplete receipt", () => {
  const request = { op: "reconcile", token };
  const pause = { token, result: reconciliationRequired() };
  assert(validMaintenanceReply(pause, request, true, MD_SCALE_PROFILE));
  assert.equal(validMaintenanceReply(pause, request, true), false);
  assert.equal(validMaintenanceReply(pause, request, false, MD_SCALE_PROFILE), false);
  for (const result of [
    { ...pause.result, completeWithinPlan: true },
    { ...pause.result, outcomes: {} },
    { ...pause.result, corpusFreshness: "current" },
  ])
    assert.equal(validMaintenanceReply({ token, result }, request, true, MD_SCALE_PROFILE), false);
});
test("successful reply does not settle until actual child close", async (t) => {
  const { child, operation, send } = childHarness(t);
  let settled = false;
  operation.done.then(() => {
    settled = true;
  });
  send(reply);
  await Promise.resolve();
  assert.equal(settled, false);
  child.emit("close", 0, null);
  assert.deepEqual(await operation.done, reply);
  assert.deepEqual(child.kills, []);
});
for (const { closeAt, cancel = false, error } of [
  { closeAt: 59_999 },
  { closeAt: 60_000, error: "TIMEOUT" },
  { closeAt: 60_001, error: "TIMEOUT" },
  { closeAt: 60_001, cancel: true, error: "CLOSED" },
]) {
  test(`maintenance close at ${closeAt} ms returns ${error ?? "success"}`, async (t) => {
    let now = 0;
    t.mock.method(performance, "now", () => now);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { child, operation, send } = childHarness(t);
    let settled = false;
    operation.done
      .finally(() => {
        settled = true;
      })
      .catch(() => {});
    now = 59_999;
    send(reply);
    if (cancel) operation.cancel();
    await Promise.resolve();
    assert.equal(settled, false);
    // Let monotonic time advance independently of the overdue timer callback.
    now = closeAt;
    await Promise.resolve();
    assert.equal(settled, false);
    const kills = cancel ? ["SIGKILL"] : [];
    assert.deepEqual(child.kills, kills);
    child.emit("close", 0, null);
    if (error) await assert.rejects(operation.done, { message: error });
    else assert.deepEqual(await operation.done, reply);
    t.mock.timers.tick(60_001);
    assert.deepEqual(child.kills, kills);
  });
}
for (const fault of [
  "duplicate",
  "malformed",
  "oversized",
  "truncated",
  "error",
  "stdin",
  "stdout",
  "exit",
  "signal",
  "cancel",
  "timeout",
  "worker-error",
]) {
  test(`maintenance ${fault} waits for retirement and returns only a fixed error`, async (t) => {
    const { child, operation, send } = childHarness(t, fault === "timeout" ? 1 : 60_000);
    let settled = false;
    operation.done.catch(() => {
      settled = true;
    });
    if (fault === "duplicate") {
      send(reply);
      send(reply);
    }
    if (fault === "malformed") send({ secret: "not disclosed" });
    if (fault === "worker-error") send({ error: "MAINTENANCE_FAILED" });
    if (fault === "oversized") child.stdout.write(Buffer.from([0, 2, 0, 0]));
    if (fault === "truncated") child.stdout.write(Buffer.from([0, 0]));
    if (fault === "error") child.emit("error", Error("private path"));
    if (["stdin", "stdout"].includes(fault)) child[fault].emit("error", Error("private text"));
    if (fault === "cancel") operation.cancel();
    if (fault === "timeout") await new Promise((resolve) => setTimeout(resolve, 10));
    if (fault === "signal") send(reply);
    await Promise.resolve();
    assert.equal(settled, false);
    child.emit("close", fault === "exit" ? 1 : 0, fault === "signal" ? "SIGKILL" : null);
    await assert.rejects(
      operation.done,
      /^(Error: )?(BAD_RESPONSE|CHILD_EXIT|CLOSED|TIMEOUT|MAINTENANCE_FAILED)$/u,
    );
    if (!["truncated", "exit", "signal"].includes(fault)) assert(child.kills.includes("SIGKILL"));
  });
}
test(
  "fixed worker refuses unsupported runtime with a bounded reply",
  { skip: supportedRuntime() },
  async () => {
    const worker = fileURLToPath(
      new URL("../tools/markdown-maintenance-worker.mjs", import.meta.url),
    );
    const child = spawn(process.execPath, [worker], { env: {}, stdio: ["pipe", "pipe", "ignore"] });
    const messages = [];
    const reader = frameReader(
      MAX_RESPONSE_BYTES,
      (message) => messages.push(message),
      () => assert.fail("bad frame"),
    );
    child.stdout.on("data", reader.push);
    child.stdin.end();
    await new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
    reader.end();
    assert.deepEqual(messages, [{ error: "INCOMPATIBLE" }]);
  },
);

test("response byte flood and request encoding failure still retire before rejection", async (t) => {
  const h = childHarness(t);
  h.child.stdout.write(Buffer.alloc(MAX_RESPONSE_BYTES + 5));
  assert.deepEqual(h.child.kills, ["SIGKILL"]);
  h.child.emit("close", 0, null);
  await assert.rejects(h.operation.done, /BAD_RESPONSE/u);
  const other = childHarness(t);
  other.operation.cancel();
  other.child.emit("close", 0, null);
  await assert.rejects(other.operation.done, /CLOSED/u);
  const bad = ownMaintenanceChild(other.child, { text: "x".repeat(MAX_RESPONSE_BYTES) });
  other.child.emit("close", 0, null);
  await assert.rejects(bad.done, /BAD_REQUEST/u);
});

test(
  "mixed factory cannot reenter maintenance or mutate the validated selection",
  { skip: !supportedRuntime() },
  async (t) => {
    const f = setup(t);
    f.refresh();
    const paths = [pdfPath];
    let starts = 0,
      nested;
    const start = () => {
      if (++starts === 1) {
        nested = Promise.all([
          assert.rejects(ops.reconcile(), /BUSY/u),
          assert.rejects(ops.selected([docxPath]), /BUSY/u),
        ]);
        paths.push(docxPath);
      }
      return startMixedMaintenancePeer(f.root);
    };
    const ops = bindNamedMixedMaintenance(f.root, start);
    t.after(() => ops.close());
    const result = await ops.selected(paths);
    await nested;
    assert.equal(starts, 1);
    assert.deepEqual(result.changes, { processed: 0, unchanged: 1 });
    assert.deepEqual((await ops.selected([pdfPath, docxPath])).changes, {
      processed: 0,
      unchanged: 2,
    });
  },
);

test(
  "mixed close during factory startup cancels the adopted child and holds the owner",
  { skip: !supportedRuntime() },
  async (t) => {
    const f = setup(t);
    f.refresh();
    const child = controlledChild(t);
    let closing;
    const start = () => {
      closing = ops.close();
      assert.equal(ops.close(), closing);
      return child;
    };
    const ops = bindNamedMixedMaintenance(f.root, start);
    const rejected = assert.rejects(ops.reconcile(), /MAINTENANCE_FAILED/u);
    assert.equal(ops.close(), closing);
    assert.deepEqual(child.kills, ["SIGKILL"]);
    assert.equal(child.stdin.readableLength, 0, "no request may be dispatched after startup close");
    let retired = false;
    void closing.then(() => {
      retired = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(retired, false);
    assert.throws(() => bindNamedMixedMaintenance(f.root, start), /BUSY/u);
    assert.throws(() => bindMarkdownMaintenance(f.root), /BUSY/u);
    child.emit("close", null, "SIGKILL");
    await Promise.all([closing, rejected]);
    const next = bindNamedMixedMaintenance(f.root, start);
    t.after(() => next.close());
    assert.equal(ops.close(), closing);
    assert.throws(() => bindNamedMixedMaintenance(f.root, start), /BUSY/u);
  },
);

test(
  "mixed factory throw during close releases only the failed startup reservation",
  { skip: !supportedRuntime() },
  async (t) => {
    const f = setup(t);
    f.refresh();
    let closing;
    const start = () => {
      closing = ops.close();
      throw Error("synthetic factory failure");
    };
    const ops = bindNamedMixedMaintenance(f.root, start);
    await assert.rejects(ops.reconcile(), /^Error: MAINTENANCE_FAILED$/u);
    await closing;
    assert.equal(ops.close(), closing);
    const next = bindNamedMixedMaintenance(f.root, () => startMixedMaintenancePeer(f.root));
    t.after(() => next.close());
    assert.deepEqual((await next.selected([pdfPath])).changes, { processed: 0, unchanged: 1 });
  },
);

test(
  "mixed asynchronous spawn error retires before ownership is reusable",
  { skip: !supportedRuntime() },
  async (t) => {
    const f = setup(t);
    f.refresh();
    let child,
      exited = false;
    const ops = bindNamedMixedMaintenance(f.root, () => {
      child = spawn(join(f.root, "absent-executable"), [], { stdio: ["pipe", "pipe", "ignore"] });
      child.once("close", () => {
        exited = true;
      });
      return child;
    });
    t.after(() => ops.close());
    const rejected = assert.rejects(ops.reconcile(), /MAINTENANCE_FAILED/u);
    const closing = ops.close();
    assert.throws(() => bindNamedMixedMaintenance(f.root, () => child), /BUSY/u);
    await Promise.all([closing, rejected]);
    assert(exited);
    const next = bindNamedMixedMaintenance(f.root, () => startMixedMaintenancePeer(f.root));
    await next.close();
  },
);

test("unstarted maintenance child is never signalled and waits for close", async (t) => {
  for (const pid of [undefined, 0]) {
    const child = controlledChild(t);
    child.pid = pid;
    const operation = ownMaintenanceChild(child, request, { cancelled: true });
    const rejected = assert.rejects(operation.done, /CLOSED/u);
    child.emit("error", Error("synthetic spawn error"));
    assert.deepEqual(child.kills, []);
    assert.equal(child.stdin.readableLength, 0);
    child.emit("close", null, null);
    await rejected;
  }
});
