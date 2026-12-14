import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { bindMarkdownMaintenance } from "../tools/internal/markdown-maintenance.mjs";
import { ownMaintenanceChild } from "../tools/internal/markdown-maintenance-child.mjs";
import { executeMarkdownMaintenance } from "../tools/internal/markdown-maintenance-operation.mjs";
import {
  validMaintenanceRequest,
  validMaintenanceReply,
  reconciliationRequired,
} from "../tools/internal/markdown-maintenance-protocol.mjs";
import { encodeFrame, frameReader } from "../tools/internal/fixture-stdio-frames.mjs";
import { MAX_RESPONSE_BYTES, supportedRuntime } from "../tools/fixture-child-protocol.mjs";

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
function childHarness(t, timeout) {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kills: [],
  });
  child.kill = (signal) => {
    child.kills.push(signal);
    return true;
  };
  const operation = ownMaintenanceChild(child, request, timeout);
  operation.done.catch(() => {});
  t.after(() => child.emit("close", 0, null));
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
