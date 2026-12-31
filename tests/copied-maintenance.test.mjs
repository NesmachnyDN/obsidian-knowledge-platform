import assert from "node:assert/strict";
import { serveMaintenance } from "../tools/internal/maintenance-worker-entry.mjs";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readInventoryFile as readInventory } from "../tools/fixture-inventory.mjs";
import { register } from "node:module";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { COPIED_CORPUS_PROFILE, PRACTICAL_COORDINATES } from "../core/source-coordinates.mjs";
import { emptyCopiedFormatOutcomes } from "../core/coverage-contract.mjs";
import { MD_SCALE_PROFILE } from "../core/extraction-profile.mjs";
import { MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES } from "../tools/fixture-child-protocol.mjs";
import { encodeFrame } from "../tools/internal/fixture-stdio-frames.mjs";
import { copiedMaintenanceReply } from "../tools/internal/copied-maintenance-reply.mjs";
import { reconcileCopiedWindow } from "../tools/internal/copied-maintenance-launcher.mjs";
import {
  admitCopiedMaintenanceHost,
  checkCopiedMaintenanceScope,
} from "../tools/internal/native-host.mjs";
import { withNativeRetirement } from "../tools/internal/native-writer-retirement.mjs";
import {
  ownMaintenanceChild,
  RetiredEnrollmentTimeout,
} from "../tools/internal/markdown-maintenance-child.mjs";
import {
  RESTRICTED_HARD_DEADLINE_MS,
  RESTRICTED_WORK_WINDOW_MS,
  validCopiedMaintenanceRequest,
  validMaintenanceReply,
} from "../tools/internal/markdown-maintenance-protocol.mjs";
import { cacheRoot } from "../tools/internal/ordinary-grant.mjs";
import { context, markdownCopy } from "./support/copied-corpus.mjs";
const token = "a".repeat(64);
const next = "b".repeat(64);
const request = { op: "reconcile", token };
const paused = { token: next, result: { status: "paused" } };
const outcomes = { pending: 0, complete: 2, partial: 0, empty: 1, failed: 0, unsupported: 0 };
const changes = { processed: 1, unchanged: 1, removed: 0, moved: 0 };
const reconciled = {
  token: next,
  result: {
    status: "reconciled",
    planned: 3,
    excluded: 1,
    oversized: 0,
    unsupported: 0,
    outcomes,
    changes,
    completeWithinPlan: true,
  },
};

function receipt() {
  return {
    token: next,
    changes: { ...changes },
    summary: {
      basis: PRACTICAL_COORDINATES.basis,
      planned: 3,
      excluded: 1,
      unplanned: 0,
      outcomes: { ...outcomes },
      freshness: { current: 3, stale: 0, unverified: 0 },
      completeWithinPlan: true,
    },
    oversized: 0,
    unsupported: 0,
  };
}

function valid(reply, input = request) {
  return validMaintenanceReply(reply, input, true, COPIED_CORPUS_PROFILE);
}

test("only the exact reconcile request and explicitly copied replies are admitted", () => {
  assert.equal(validCopiedMaintenanceRequest(request), true);
  for (const extra of [
    { op: "selected", paths: ["note.md"] },
    { paths: [] },
    { executable: "other" },
    { root: "/other" },
    { profile: COPIED_CORPUS_PROFILE },
    { adapters: {} },
    { token: next + "0" },
  ]) {
    const input = { ...request, ...extra };
    assert.equal(validCopiedMaintenanceRequest(input), false);
    assert.equal(valid(paused, input), false);
  }
  assert.deepEqual(copiedMaintenanceReply({ token: next, paused: true }, request), paused);
  assert.deepEqual(copiedMaintenanceReply(receipt(), request), reconciled);
  for (const reply of [paused, reconciled]) {
    assert.equal(valid(reply), true);
    assert.equal(validMaintenanceReply(reply, request), false);
    assert.equal(validMaintenanceReply(reply, request, true), false);
    assert.equal(validMaintenanceReply(reply, request, true, MD_SCALE_PROFILE), false);
    assert.equal(validMaintenanceReply(reply, request, false, COPIED_CORPUS_PROFILE), false);
    assert.equal(valid({ ...reply, path: "note.md" }), false);
    assert.equal(valid({ ...reply, token: "bad" }), false);
  }
  const markdown = { token: next, result: { outcomes, oversized: 0, unsupported: 0 } };
  assert.equal(validMaintenanceReply(markdown, request, true, MD_SCALE_PROFILE), true);
  assert.equal(valid(markdown), false);
  assert.equal(valid({ token: next, result: null }), false);
  assert.equal(valid({ token: next, result: { status: "paused", planned: 0 } }), false);
  assert.equal(valid({ error: "MAINTENANCE_FAILED", detail: "note.md" }), false);
});

test("copied format counts are exact, conserved, bounded and do not disclose new fields", () => {
  const format = emptyCopiedFormatOutcomes();
  format.Markdown.complete = 1;
  format.PDF.complete = 1;
  format.DOCX.empty = 1;
  const accepted = { ...reconciled, result: { ...reconciled.result, byFormat: format } };
  const input = receipt();
  input.summary.byFormat = format;
  assert.deepEqual(copiedMaintenanceReply(input, request), accepted);
  assert.equal(valid(accepted), true);
  assert.equal(valid(reconciled), true); // legacy aggregate-only remains unavailable by format
  for (const bad of [
    { ...format, privatePath: "note.md" },
    { ...format, PDF: { ...format.PDF, complete: 2 } },
    { ...format, Markdown: { ...format.Markdown, failed: -1 } },
    { ...format, DOCX: { ...format.DOCX, detail: "name.docx" } },
    { ...format, PDF: { ...format.PDF, complete: Number.MAX_SAFE_INTEGER } },
    null,
  ]) {
    assert.equal(valid({ ...accepted, result: { ...accepted.result, byFormat: bad } }), false);
    input.summary.byFormat = bad;
    assert.throws(() => copiedMaintenanceReply(input, request), /MAINTENANCE_FAILED/u);
  }
  assert.equal(validMaintenanceReply(accepted, request, true, MD_SCALE_PROFILE), false);
});

test("aggregate totals, exclusions, current coverage and per-window changes are checked", () => {
  const max = Number.MAX_SAFE_INTEGER;
  const result = reconciled.result;
  const check = (fields) => valid({ token: next, result: { ...result, ...fields } });
  for (const fields of [
    { status: "updated" },
    { completeWithinPlan: 1 },
    { completeWithinPlan: false },
    { planned: 4 },
    { excluded: -1 },
    { excluded: max },
    { oversized: 1, unsupported: 1, completeWithinPlan: false },
    { unsupported: 1 },
    { outcomes: { ...outcomes, other: 0 } },
    { outcomes: { ...outcomes, complete: 1, failed: 1 } },
    { changes: { ...changes, processed: 3 } },
    { changes: { ...changes, removed: max + 1 } },
    { changes: { ...changes, moved: 1 } },
    { changes: { ...changes, path: "note.md" } },
    { source: "note.md" },
  ])
    assert.equal(check(fields), false);
  for (const value of [-1, 0.5, "1", null, max + 1]) {
    assert.equal(check({ outcomes: { ...outcomes, failed: value } }), false);
    assert.equal(check({ changes: { ...changes, unchanged: value } }), false);
  }
  assert.equal(check({ unsupported: 1, completeWithinPlan: false }), true);
  assert.equal(
    check({ outcomes: { ...outcomes, complete: 1, partial: 1 }, completeWithinPlan: false }),
    true,
  );
  assert.equal(
    check({ planned: max, excluded: 0, outcomes: { ...outcomes, complete: max - 1 } }),
    true,
  );
  assert.equal(
    check({ planned: max, excluded: 0, outcomes: { ...outcomes, complete: max } }),
    false,
  );
  assert.equal(
    check({
      planned: 0,
      outcomes: { ...outcomes, complete: 0, empty: 0 },
      changes: { ...changes, processed: 0, unchanged: 0 },
      completeWithinPlan: false,
    }),
    true,
  );
});

test("projection rejects malformed owner receipts and never promotes cancellation to pause", () => {
  for (const bad of [
    { token: next, paused: false },
    { token: next, paused: true, error: "CLOSED" },
    { ...receipt(), path: "note.md" },
    { ...receipt(), summary: { ...receipt().summary, unplanned: 1 } },
    { ...receipt(), summary: { ...receipt().summary, basis: "other" } },
    {
      ...receipt(),
      summary: { ...receipt().summary, freshness: { current: 2, stale: 1, unverified: 0 } },
    },
    { ...receipt(), summary: { ...receipt().summary, completeWithinPlan: false } },
  ])
    assert.throws(() => copiedMaintenanceReply(bad, request), /MAINTENANCE_FAILED/u);
});

test("a real disposable copied grant outside the fixed scope is rejected before host admission", async (t) => {
  const { vault } = context(t);
  const { root } = await markdownCopy(vault);
  assert.throws(() => checkCopiedMaintenanceScope(root), /NATIVE_HOST_NOT_ADMITTED/u);
  assert.throws(() => admitCopiedMaintenanceHost(root), /NATIVE_HOST_NOT_ADMITTED/u);
  await assert.rejects(reconcileCopiedWindow({ op: "reconcile", token }), /BAD_REQUEST/u);
  await assert.rejects(reconcileCopiedWindow(token, { aborted: false }), /BAD_REQUEST/u);
  await assert.rejects(
    reconcileCopiedWindow(token, AbortSignal.abort(Error("private"))),
    /^Error: CLOSED$/u,
  );
});

function fakeChild(t) {
  return Object.assign(new EventEmitter(), {
    pid: 123,
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill: t.mock.fn(() => true),
  });
}

function transport(t, { populated = false, timeoutMs = RESTRICTED_HARD_DEADLINE_MS } = {}) {
  const child = fakeChild(t);
  const group = {
    empty: () => !populated,
    kill: t.mock.fn(() => {}),
  };
  const proxy = withNativeRetirement(child, group, { timeoutMs: 0 });
  const closed = t.mock.fn();
  proxy.once("close", closed);
  const owned = ownMaintenanceChild(proxy, request, {
    timeoutMs,
    ordinary: true,
    profile: COPIED_CORPUS_PROFILE,
  });
  const settled = t.mock.fn();
  owned.done.then(settled, settled);
  const send = (reply) => child.stdout.write(encodeFrame(reply, MAX_RESPONSE_BYTES));
  function retire(code = 0, signal = null) {
    child.emit("exit", code, signal);
    child.emit("close", code, signal);
  }
  return { child, group, proxy, closed, owned, settled, send, retire };
}

// Only the two test imports use doubles. The normal launcher and host above
// retain their production dependencies, including the real grant denial case.
const launcherUrl = new URL(
  "../tools/internal/copied-maintenance-launcher.mjs?test",
  import.meta.url,
);
const hostUrl = new URL("../tools/internal/native-host.mjs?test", import.meta.url);
const rotationUrl = new URL("../tools/internal/copied-rotation-proof.mjs?test", import.meta.url);
const loader = `
let routes;
export function initialize(data) {
  routes = data;
}
export function resolve(specifier, context, nextResolve) {
  const url = routes[context.parentURL]?.[specifier];
  return url ? { url, shortCircuit: true } : nextResolve(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(loader)}`, {
  data: {
    [launcherUrl.href]: {
      "node:child_process": import.meta.url,
      "./portable-worker.mjs": import.meta.url,
      "./native-host.mjs": hostUrl.href,
    },
    [hostUrl.href]: {
      "node:fs": import.meta.url,
      "./ordinary-grant.mjs": import.meta.url,
    },
    [rotationUrl.href]: {
      "node:fs": import.meta.url,
      "../fixture-inventory.mjs": import.meta.url,
      "./named-pilot-paths.mjs": import.meta.url,
      "./native-host.mjs": import.meta.url,
    },
  },
});

const vault = "/pilot/Copy";
const sources = "/pilot/Copy/Notes";
const node = new URL("../runtime/node", import.meta.url).pathname;
const mounts = [
  ["/scope", "/native-scope", "ro", "cgroup2"],
  ["/scope/okp-native-writer/cgroup.procs", "/writer.procs", "rw", "cgroup2"],
  ["/scope/okp-native-writer/cgroup.kill", "/writer.kill", "rw", "cgroup2"],
  ["/scope/okp-native-writer/cgroup.events", "/writer.events", "ro", "cgroup2"],
  ...["/native-rootfs", "/native-input", "/copied-native-authority.json", sources].map((path) => [
    "/",
    path,
    "ro",
    "tmpfs",
  ]),
]
  .map(
    ([root, path, mode, type], i) =>
      `${i + 1} 0 0:1 ${root} ${path} ${mode} - ${type} none ${mode}`,
  )
  .join("\n");

let fixture;
export { cacheRoot };
export function readGrant(root, profile) {
  assert.equal(root, cacheRoot(vault));
  assert.equal(profile, COPIED_CORPUS_PROFILE);
  return { vault, subtree: "Notes", sources, profile };
}
export function readFileSync(path) {
  const value = fixture.files.get(path);
  assert.notEqual(value, undefined, path);
  return value;
}
export function statfsSync(path) {
  if (path === "/tmp") return { type: 0x01021994, blocks: 1, bsize: 4096 };
  assert.ok(["/writer.procs", "/writer.kill", "/writer.events"].includes(path));
  return { type: 0x63677270 };
}
export function readdirSync(path) {
  assert.equal(path, "/native-input");
  return [];
}
export function lstatSync(path, options) {
  if (rotationControl) return fs.lstatSync(rotationPath(path), options);
  assert.equal(path, "/copied-native-authority.json");
  return { isFile: () => true, size: 1 };
}
export function writeFileSync(path, value) {
  if (rotationControl) return fs.writeFileSync(path, value);
  assert.equal(path, "/writer.kill");
  assert.equal(value, "1\n");
  fixture.kills++;
}
export function admitPortableWorker(root, selectedVault) {
  assert.equal(root, cacheRoot(vault));
  assert.equal(selectedVault, vault);
  return fixture.admission.promise;
}
export function checkPortableWorker(ticket, root) {
  assert.equal(ticket, fixture.ticket);
  assert.equal(root, cacheRoot(vault));
  return node;
}
export function spawn(...args) {
  return fixture.spawn(...args);
}

let rotationControl;

function rotationPath(path) {
  return path.startsWith("/pilot/control") ? path.replace("/pilot/control", rotationControl) : path;
}

export const { closeSync, constants, fstatSync, fsyncSync, readSync, renameSync, unlinkSync } = fs;
export { closeTemporaryPublication, unchanged } from "../tools/fixture-inventory.mjs";
export function openSync(path, ...args) {
  return fs.openSync(rotationPath(path), ...args);
}
export function realpathSync(path) {
  assert.equal(fs.realpathSync(rotationPath(path)), rotationPath(path));
  return path;
}
export function readInventoryFile(path, ...args) {
  return readInventory(rotationPath(path), ...args);
}
export function pilotPaths(root, profile) {
  assert.equal(profile, COPIED_CORPUS_PROFILE);
  return {
    root,
    sources: rotationControl,
    db: join(root, "index.sqlite"),
    grant: { stamp: token },
  };
}
export function requireCopiedNativeEnrollment(path) {
  assert.equal(path, sources);
}

test("worker rejects a substituted rotation file and preserves the replacement", async (t) => {
  const { armCopiedRotation, recordCopiedRotation } = await import(rotationUrl.href);
  const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "okp-rotation-")));
  rotationControl = join(root, "control");
  t.after(() => {
    rotationControl = undefined;
    fs.rmSync(root, { recursive: true, force: true });
  });
  fs.mkdirSync(rotationControl, { mode: 0o700 });
  const receipt = join(rotationControl, "token.json");
  const bytes = JSON.stringify({ root, token });
  fs.writeFileSync(receipt, bytes, { mode: 0o600 });
  fs.writeFileSync(join(root, "index.sqlite"), "");
  armCopiedRotation(root, token);
  let replacement;
  const prior = {
    root,
    token,
    profile: COPIED_CORPUS_PROFILE,
    checkCoordinates() {},
  };
  const staged = { stat: fs.statSync(receipt, { bigint: true }), digest: next };
  assert.throws(
    () =>
      recordCopiedRotation(prior, staged, () => {
        const name = fs
          .readdirSync(rotationControl)
          .find((item) => item.startsWith("rotation.json."));
        assert.ok(name);
        replacement = join(rotationControl, name);
        fs.renameSync(replacement, join(root, "original-stage"));
        fs.writeFileSync(replacement, "unique replacement", { flag: "wx", mode: 0o600 });
      }),
    /fixture-inventory-changed/u,
  );
  assert.equal(fs.readFileSync(replacement, "utf8"), "unique replacement");
  assert.equal(fs.existsSync(join(rotationControl, "rotation.json")), false);
  assert.equal(fs.readFileSync(receipt, "utf8"), bytes);
});

async function launcherFixture(t) {
  const { reconcileCopiedWindow: run } = await import(launcherUrl.href);
  const { admitCopiedMaintenanceHost: admit } = await import(hostUrl.href);
  const children = [];
  const ticket = {};
  const admission = Promise.withResolvers();
  const files = new Map([
    ["/proc/self/mountinfo", mounts],
    ["/native-scope/memory.max", "2147483648"],
    ["/native-scope/memory.swap.max", "0"],
    ["/native-scope/memory.swap.current", "0"],
    ["/native-scope/cpu.max", "200000 100000"],
    ["/native-scope/pids.max", "128"],
    ["/native-scope/cgroup.procs", String(process.pid)],
    ["/writer.procs", ""],
    ["/writer.events", "populated 0"],
  ]);
  const launch = t.mock.fn(() => {
    const child = fakeChild(t);
    if (!fixture.deferEnrollment) {
      files.set("/writer.procs", String(child.pid));
      files.set("/writer.events", "populated 1");
    }
    child.once("exit", () => {
      if (!fixture.retirementUnconfirmed) {
        files.set("/writer.procs", "");
        files.set("/writer.events", "populated 0");
      }
    });
    children.push(child);
    return child;
  });
  fixture = { files, ticket, admission, spawn: launch, kills: 0 };
  t.after(() => {
    fixture = undefined;
  });
  return { run, admit, children, files, launch, release: () => admission.resolve(ticket) };
}

test("fixed-scope parent admission rejects wrong membership and occupied writers before spawn", async (t) => {
  const { run, admit, files, launch, release } = await launcherFixture(t);
  const root = cacheRoot(vault);
  const pid = String(process.pid);
  release();
  assert.equal(admit(root).empty(), true);
  for (const [parent, writer, populated] of [
    ["", "", 0],
    ["", pid, 1],
    [pid, pid, 0],
    [pid, "", 1],
  ]) {
    files.set("/native-scope/cgroup.procs", parent);
    files.set("/writer.procs", writer);
    files.set("/writer.events", `populated ${populated}`);
    assert.throws(() => admit(root), /^Error: NATIVE_HOST_NOT_ADMITTED$/u);
    await assert.rejects(run(token), /^Error: MAINTENANCE_FAILED$/u);
    assert.equal(launch.mock.callCount(), 0);
  }
});

test("discovery transport requires the exact retirement barrier and waits for close", async (t) => {
  const { vault } = context(t);
  const { root } = await markdownCopy(vault);
  for (const mode of ["unchanged", "change"]) {
    const child = fakeChild(t);
    const input = Object.getOwnPropertyDescriptor(process, "stdin");
    const output = Object.getOwnPropertyDescriptor(process, "stdout");
    try {
      Object.defineProperty(process, "stdin", { value: child.stdin, configurable: true });
      Object.defineProperty(process, "stdout", { value: child.stdout, configurable: true });
      serveMaintenance(
        root,
        async (_, request, retire) => {
          if (mode === "change") await retire();
          return { token: request.token, result: { status: "paused" } };
        },
        true,
        true,
      );
    } finally {
      Object.defineProperty(process, "stdin", input);
      Object.defineProperty(process, "stdout", output);
    }
    child.stdout.on("end", () => child.emit("close", 0));
    const retire = t.mock.fn(async () => {});
    const { done } = ownMaintenanceChild(child, request, {
      ordinary: true,
      profile: COPIED_CORPUS_PROFILE,
      retire,
      timeoutMs: 5000,
    });
    assert.deepEqual(await done, { token, result: { status: "paused" } });
    assert.equal(retire.mock.callCount(), mode === "change" ? 1 : 0);
  }
});

test("discovery rejects unsolicited mutation, duplicate barriers and cancellation before approval", async (t) => {
  for (const fault of ["mutation", "duplicate", "cancel", "wrong token"]) {
    const child = fakeChild(t);
    const gate = Promise.withResolvers();
    const retire = t.mock.fn(() => gate.promise);
    const owned = ownMaintenanceChild(child, request, {
      ordinary: true,
      profile: COPIED_CORPUS_PROFILE,
      retire,
    });
    const frame = (value) => child.stdout.write(encodeFrame(value, MAX_RESPONSE_BYTES));
    const barrier = { op: "write", token };
    if (fault === "mutation") frame(reconciled);
    else if (fault === "wrong token") frame({ ...barrier, token: next });
    else {
      frame(barrier);
      if (fault === "duplicate") frame(barrier);
      else owned.cancel();
    }
    gate.resolve();
    child.emit("close", 1);
    await assert.rejects(owned.done, fault === "cancel" ? /CLOSED/u : /BAD_RESPONSE/u);
    assert.equal(child.stdin.writableEnded, false);
    assert.equal(retire.mock.callCount(), ["cancel", "duplicate"].includes(fault) ? 1 : 0);
  }
});

test("discovery with a partial second frame never sends write approval", async (t) => {
  const barrier = encodeFrame({ op: "write", token }, MAX_RESPONSE_BYTES);
  for (const tail of [
    barrier.subarray(0, 2),
    barrier.subarray(0, -1),
    Buffer.from([0, 0, 0, 2, 255]),
  ]) {
    const child = fakeChild(t);
    const gate = Promise.withResolvers();
    const retire = t.mock.fn(() => gate.promise);
    const { done } = ownMaintenanceChild(child, request, {
      ordinary: true,
      profile: COPIED_CORPUS_PROFILE,
      retire,
    });
    const discover = encodeFrame({ op: "discover", token }, MAX_REQUEST_BYTES);
    assert.deepEqual(child.stdin.read(), discover);
    child.stdout.write(Buffer.concat([barrier, tail]));
    assert.equal(retire.mock.callCount(), 1);
    gate.resolve();
    await gate.promise;
    const approval = child.stdin.read();
    child.emit("close", 1);
    await assert.rejects(done, /BAD_RESPONSE/u);
    assert.equal(approval, null);
    assert.equal(child.stdin.writableEnded, false);
  }
});

test("the exact enrolled child alone receives the request", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { run, children, files, release } = await launcherFixture(t);
  fixture.deferEnrollment = true;
  release();
  const operation = run(token);
  await Promise.resolve();
  const child = children[0];
  assert.equal(child.stdin.read(), null);
  files.set("/writer.procs", String(child.pid));
  t.mock.timers.tick(5);
  assert.equal(child.stdin.read(), null);
  files.set("/writer.events", "populated 1");
  t.mock.timers.tick(5);
  assert.deepEqual(child.stdin.read(), encodeFrame(request, MAX_REQUEST_BYTES));
  child.stdout.write(encodeFrame(paused, MAX_RESPONSE_BYTES));
  child.emit("exit", 0, null);
  child.emit("close", 0, null);
  assert.deepEqual(await operation, paused);
});

for (const reason of ["foreign member", "timeout", "cancellation"]) {
  test(`pre-enrollment ${reason} sends no bytes and waits for exact close`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { run, children, files, release } = await launcherFixture(t);
    fixture.deferEnrollment = true;
    const controller = new AbortController();
    let now = 0;
    t.mock.method(performance, "now", () => now);
    release();
    const operation = run(token, controller.signal);
    await Promise.resolve();
    const child = children[0];
    if (reason === "foreign member") {
      files.set("/writer.procs", "456");
      files.set("/writer.events", "populated 1");
    } else if (reason === "timeout") now = 5000;
    else controller.abort();
    t.mock.timers.tick(5);
    assert.equal(child.stdin.read(), null);
    assert.equal(child.kill.mock.callCount(), 1);
    await assert.rejects(run(token), /NATIVE_WRITER_BUSY/u);
    child.emit("exit", null, "SIGKILL");
    child.emit("close", null, "SIGKILL");
    await assert.rejects(operation, (error) => {
      assert.match(error.message, /CHILD_EXIT|TIMEOUT|CLOSED/u);
      assert.equal(error instanceof RetiredEnrollmentTimeout, reason === "timeout");
      return true;
    });
  });
}

test("enrollment timeout with forced descendant cleanup cannot authorize recovery", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { run, children, files, release } = await launcherFixture(t);
  fixture.deferEnrollment = true;
  let now = 0;
  t.mock.method(performance, "now", () => now);
  release();
  const operation = run(token);
  await Promise.resolve();
  const child = children[0];
  now = 5000;
  t.mock.timers.tick(5);
  assert.equal(child.stdin.read(), null);
  files.set("/writer.events", "populated 1");
  fixture.retirementUnconfirmed = true;
  child.emit("exit", null, "SIGKILL");
  files.set("/writer.events", "populated 0");
  child.emit("close", null, "SIGKILL");
  assert.equal(fixture.kills, 1);
  await assert.rejects(operation, (error) => {
    assert.equal(error.message, "TIMEOUT");
    assert.ok(!(error instanceof RetiredEnrollmentTimeout));
    return true;
  });
});

test("timeout after dispatch cannot authorize recovery even after clean retirement", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { run, children, release } = await launcherFixture(t);
  release();
  const operation = run(token);
  await Promise.resolve();
  const child = children[0];
  assert.ok(child.stdin.read());
  t.mock.timers.tick(RESTRICTED_HARD_DEADLINE_MS);
  child.emit("exit", null, "SIGKILL");
  child.emit("close", null, "SIGKILL");
  await assert.rejects(operation, (error) => {
    assert.equal(error.message, "TIMEOUT");
    assert.ok(!(error instanceof RetiredEnrollmentTimeout));
    return true;
  });
});

test("the launcher reserves admission through confirmed close and then admits the next window", async (t) => {
  const { run, children, launch, release } = await launcherFixture(t);
  const first = run(token);
  await assert.rejects(run(token), /^Error: NATIVE_WRITER_BUSY$/u);
  assert.equal(launch.mock.callCount(), 0);
  release();
  await Promise.resolve();
  assert.equal(launch.mock.callCount(), 1);
  const child = children[0];
  assert.deepEqual(child.stdin.read(), encodeFrame(request, MAX_REQUEST_BYTES));
  child.stdout.write(encodeFrame(paused, MAX_RESPONSE_BYTES));
  await assert.rejects(run(token), /^Error: NATIVE_WRITER_BUSY$/u);
  child.emit("exit", 0, null);
  await assert.rejects(run(token), /^Error: NATIVE_WRITER_BUSY$/u);
  assert.equal(launch.mock.callCount(), 1);
  child.emit("close", 0, null);
  assert.deepEqual(await first, paused);

  const second = run(next);
  await Promise.resolve();
  assert.equal(launch.mock.callCount(), 2);
  const retry = children[1];
  assert.deepEqual(
    retry.stdin.read(),
    encodeFrame({ op: "reconcile", token: next }, MAX_REQUEST_BYTES),
  );
  retry.stdout.write(encodeFrame(reconciled, MAX_RESPONSE_BYTES));
  retry.emit("exit", 0, null);
  retry.emit("close", 0, null);
  assert.deepEqual(await second, reconciled);
});

test("unconfirmed retirement keeps the launcher reserved even if the group later looks empty", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { run, children, files, launch, release } = await launcherFixture(t);
  release();
  const settled = t.mock.fn();
  const operation = run(token);
  operation.then(settled, settled);
  await Promise.resolve();
  assert.equal(launch.mock.callCount(), 1);
  const child = children[0];
  child.stdout.write(encodeFrame(paused, MAX_RESPONSE_BYTES));
  fixture.retirementUnconfirmed = true;
  files.set("/writer.events", "populated 1");
  child.emit("exit", 0, null);
  // Expire the retirement check before its first delay, without firing the child timer.
  let now = 0;
  t.mock.method(performance, "now", () => (now += 10_000));
  child.emit("close", 0, null);
  await Promise.resolve();
  assert.ok(fixture.kills > 0);
  assert.equal(child.kill.mock.callCount(), 1);
  await assert.rejects(operation, /NATIVE_RETIREMENT_UNCONFIRMED/u);
  files.set("/writer.events", "populated 0");
  await assert.rejects(run(next), /^Error: NATIVE_WRITER_BUSY$/u);
  assert.equal(launch.mock.callCount(), 1);
  assert.equal(settled.mock.callCount(), 1);
});

test("one bounded frame returns the rotated token only after exact child and group close", async (t) => {
  assert.equal(RESTRICTED_WORK_WINDOW_MS, 220_000);
  assert.equal(RESTRICTED_HARD_DEADLINE_MS, 240_000);
  for (const reply of [paused, reconciled]) {
    const run = transport(t);
    assert.deepEqual(run.child.stdin.read(), encodeFrame(request, MAX_REQUEST_BYTES));
    run.send(reply);
    run.child.emit("exit", 0, null);
    await Promise.resolve();
    assert.equal(run.settled.mock.callCount(), 0);
    assert.equal(run.closed.mock.callCount(), 0);
    run.child.emit("close", 0, null);
    assert.deepEqual(await run.owned.done, reply);
    assert.equal(run.closed.mock.callCount(), 1);
    assert.equal(run.group.kill.mock.callCount(), 0);
  }
});

test("extra frames, trailing bytes and abnormal exit discard a valid checkpoint", async (t) => {
  for (const tail of [encodeFrame(paused, MAX_RESPONSE_BYTES), Buffer.from([0])]) {
    const run = transport(t);
    run.send(paused);
    run.child.stdout.write(tail);
    run.retire();
    await assert.rejects(run.owned.done, /BAD_RESPONSE/u);
  }
  const run = transport(t);
  run.send(paused);
  run.retire(1);
  await assert.rejects(run.owned.done, /CHILD_EXIT/u);
});

test("hard cancellation waits for retirement even after a valid pause frame", async (t) => {
  const run = transport(t);
  run.send(paused);
  run.owned.cancel();
  assert.deepEqual(run.child.kill.mock.calls[0].arguments, ["SIGKILL"]);
  await Promise.resolve();
  assert.equal(run.settled.mock.callCount(), 0);
  assert.equal(run.closed.mock.callCount(), 0);
  run.retire(null, "SIGKILL");
  await assert.rejects(run.owned.done, /CLOSED/u);
});

test("the monotonic hard deadline wins even before the timer callback", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const run = transport(t);
  run.send(reconciled);
  now = RESTRICTED_HARD_DEADLINE_MS;
  run.retire();
  await assert.rejects(run.owned.done, /TIMEOUT/u);
});

test("an unretired group receives no close acknowledgement or token", async (t) => {
  const run = transport(t, { populated: true, timeoutMs: 1 });
  const failure = Promise.withResolvers();
  run.proxy.once("error", failure.resolve);
  run.send(paused);
  run.retire();
  assert.equal((await failure.promise).message, "NATIVE_RETIREMENT_UNCONFIRMED");
  assert.ok(run.group.kill.mock.callCount() > 0);
  assert.equal(run.closed.mock.callCount(), 0);
  assert.equal(run.settled.mock.callCount(), 0);
  // Let the owner's short timer expire without leaving a live timer in the test.
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(run.closed.mock.callCount(), 0);
  assert.equal(run.settled.mock.callCount(), 0);
});
