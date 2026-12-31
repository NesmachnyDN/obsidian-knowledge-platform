import { spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { PassThrough } from "node:stream";
import {
  armCopiedTrial,
  claimCopiedTrial,
  childPhases,
  observePhases,
  phaseLaunch,
} from "../tools/internal/copied-phases.mjs";
import { bindMarkdownReadChannel } from "../tools/internal/markdown-read-channel.mjs";
import { COPIED_CORPUS_PROFILE } from "../core/source-coordinates.mjs";
import { VERSION } from "../tools/fixture-child-protocol.mjs";
import { withNativeRetirement } from "../tools/internal/native-writer-retirement.mjs";
import { ownMaintenanceChild } from "../tools/internal/markdown-maintenance-child.mjs";
import { encodeFrame } from "../tools/internal/fixture-stdio-frames.mjs";

import { load } from "./support/copied-operational-result.mjs";
import { createRequire } from "node:module";
import { hostHarness } from "./support/pilot-host-harness.mjs";
import { presentPractical } from "../tools/internal/practical-presentation.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  captureAdmissionState,
  context,
  markdownCopy,
  preparePrivateCopy,
} from "./support/copied-corpus.mjs";
import { writeCopiedCorpus } from "../tools/internal/candidate-named-mixed.mjs";
import { discoverCopied } from "../tools/internal/copied-discovery.mjs";
import { restrictedWorkBudget } from "../tools/internal/markdown-maintenance-protocol.mjs";
import { copiedMaintenanceReply } from "../tools/internal/copied-maintenance-reply.mjs";
import { openCopiedCorpusReader } from "../tools/internal/copied-corpus.mjs";

test("copied writer marks admission, discovery, publication, reconciliation and cleanup in order", async (t) => {
  const { vault, notes } = context(t);
  writeFileSync(join(notes, "a.md"), "MARKER");
  const { root, token } = await markdownCopy(vault);
  const marks = [];
  const adapters = { batchedPdfExtractor: assert.fail, docxExtractor: assert.fail };
  const receipt = await writeCopiedCorpus(
    root,
    token,
    undefined,
    restrictedWorkBudget(),
    adapters,
    discoverCopied,
    false,
    undefined,
    undefined,
    (phase) => marks.push(phase),
  );
  assert.deepEqual(marks, ["admission", "discovery", "publication", "reconcile", "cleanup"]);
  assert.notEqual(receipt.token, token);
});

const require = createRequire(import.meta.url);
const root = "/pilot/Architecture-Knowledge-Pilot";
const phases = [
  "request",
  "adapters",
  "admission",
  "discovery",
  "publication",
  "reconcile",
  "cleanup",
  "reply",
];
const query = {
  term: "MARKER",
  predicate: null,
  limit: 5,
  selection: { kind: "sources", offset: 0, count: true },
};
function clock() {
  let time = 0;
  return () => ++time;
}
function measure(role, times, marks) {
  const records = [];
  const mark = childPhases(
    role,
    () => times.shift(),
    (record) => records.push(record),
  );
  for (const phase of marks) mark?.(phase);
  return records;
}
function unpack(record) {
  assert.equal(record.length, 32);
  return Array.from({ length: 8 }, (_, index) => record.readUInt32LE(index * 4));
}

test("single fixed record, per-phase deltas and excluded reader idle time", () => {
  const [writer] = measure("writer", [0, 1, 3, 6, 10, 15, 21, 28, 36], [...phases, "reply"]);
  assert.deepEqual(unpack(writer), [1, 2, 3, 4, 5, 6, 7, 8]);
  const [reader] = measure(
    "reader",
    [0, 1, 3, 6, 99999999, 100000003],
    ["entry", "open", "ready", "submit", "search"],
  );
  assert.deepEqual(unpack(reader), [1, 2, 3, 4, 0, 0, 0, 0]);
  const [paused] = measure(
    "writer",
    [0, 1, 3, 6, 10, 15, 21],
    ["request", "adapters", "admission", "paused", "cleanup", "reply"],
  );
  assert.deepEqual(unpack(paused), [1, 2, 3, 4, 0, 0, 5, 6]);
  assert.deepEqual(measure("writer", [1, 0], phases), []);
  assert.deepEqual(measure("writer", [0, 1, NaN], phases), []);
  assert.deepEqual(measure("writer", [0, 1, 2, 3, 4, 5, 6, 7, 240000001], phases), []);
  assert.deepEqual(measure("reader", [0, 1, 2, 3, 4], ["entry", "open", "ready", "search"]), []);
  assert.equal(
    childPhases("writer", () => assert.fail()),
    undefined,
  );
  let attempts = 0;
  const blocked = childPhases("writer", clock(), () => {
    attempts++;
    throw Error("EAGAIN");
  });
  for (const phase of [...phases, ...phases]) blocked(phase);
  assert.equal(attempts, 1);
});

function pipe(trial, role) {
  const child = new EventEmitter();
  const stream = new PassThrough();
  child.stdio = [null, null, null, stream];
  observePhases(child, trial, role);
  return { child, stream };
}

test("fixed descriptor delivery is one record or unknown on unsupported hosts", async () => {
  const take = armCopiedTrial();
  const trial = claimCopiedTrial();
  const options = phaseLaunch(
    { env: { LANG: "C.UTF-8" }, stdio: ["ignore", "ignore", "ignore"] },
    trial,
    "writer",
  );
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import { workerPhases } from "./tools/internal/copied-phases.mjs";
    if (workerPhases("reader") !== undefined) process.exitCode = 1;
    const mark = workerPhases("writer");
    if (process.env.OKP_COPIED_PHASES !== undefined) process.exitCode = 1;
    for (const phase of ${JSON.stringify(phases)}) mark?.(phase);
  `,
    ],
    options,
  );
  observePhases(child, trial, "writer");
  assert.deepEqual(await once(child, "close"), [0, null]);
  trial.window();
  if (trial.active()) {
    trial.record("reader", [1, 2, 3, 4]);
    trial.begin("submit");
    trial.begin("display");
    trial.display();
  }
  const result = take();
  if (result !== "unknown") assert.equal(result.windows, 1);
});

test("retirement and reply remain independent of missing EOF and diagnostic pressure", async () => {
  const token = "a".repeat(64);
  const request = { op: "reconcile", token };
  const reply = { token, result: { status: "paused" } };
  for (const mode of ["disabled", "complete", "late", "pressure", "crash", "cancel"]) {
    const take = mode === "disabled" ? undefined : armCopiedTrial(clock());
    const trial = claimCopiedTrial();
    const child = Object.assign(new EventEmitter(), {
      pid: 1,
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      kill: () => true,
    });
    const group = { empty: () => true, kill: assert.fail };
    const proxy = withNativeRetirement(child, group);
    const stream = new PassThrough();
    child.stdio = [child.stdin, child.stdout, null, stream];
    observePhases(child, trial, "writer");
    trial?.begin("spawnToDispatch");
    const owned = ownMaintenanceChild(proxy, request, {
      trial,
      ordinary: true,
      profile: COPIED_CORPUS_PROFILE,
      enrolled: () => true,
    });
    assert.deepEqual(child.stdin.read(), encodeFrame(request, 1024 * 1024));
    if (trial) {
      stream.emit("data", Buffer.alloc(mode === "pressure" ? 64 : 32));
      if (mode !== "late") stream.emit("end");
    }
    child.stdout.write(encodeFrame(reply, 1024 * 1024));
    if (mode === "cancel") owned.cancel();
    child.emit("exit", 0, null);
    if (trial) assert.equal(stream.destroyed, true);
    child.emit("close", mode === "crash" ? 1 : 0, null);
    if (mode === "crash" || mode === "cancel")
      await assert.rejects(owned.done, /CHILD_EXIT|CLOSED/u);
    else assert.deepEqual(await owned.done, reply);
    if (trial) {
      trial.window();
      assert.equal(trial.active(), mode === "complete");
      assert.equal(take(), "unknown");
    }
  }
});

test("private launch, exact bounded aggregation, one-shot release and expiry", () => {
  const options = { env: { LANG: "C.UTF-8" }, stdio: ["pipe", "pipe", "ignore"] };
  assert.equal(phaseLaunch(options, undefined, "writer"), options);
  assert.equal(claimCopiedTrial(), undefined);
  const take = armCopiedTrial(clock());
  assert.throws(() => armCopiedTrial(), /TRIAL_BUSY/u);
  const trial = claimCopiedTrial();
  assert.equal(claimCopiedTrial(), undefined);
  assert.deepEqual(phaseLaunch(options, trial, "writer"), {
    env: { LANG: "C.UTF-8", OKP_COPIED_PHASES: "writer" },
    stdio: [...options.stdio, "pipe"],
  });
  const writer = Buffer.alloc(32);
  writer.writeUInt32LE(240000000);
  for (let i = 0; i < 2; i++) {
    const { stream } = pipe(trial, "writer");
    stream.emit("data", writer.subarray(0, 8));
    stream.emit("data", writer.subarray(8));
    stream.emit("end");
    trial.window();
  }
  const { stream } = pipe(trial, "reader");
  const reader = Buffer.alloc(32);
  reader.writeUInt32LE(30000000, 0);
  reader.writeUInt32LE(30000000, 12);
  stream.emit("data", reader);
  stream.emit("end");
  trial.empty();
  trial.begin("submit");
  trial.begin("display");
  trial.display();
  const result = take();
  assert.equal(result.windows, 2);
  assert.equal(result["writer.request"], 480000000);
  assert.equal(result["reader.search"], 30000000);
  assert.equal(result.emptyRetirements, 1);
  assert.equal(result.submit, 3);
  assert.equal(result.startup, 5);
  assert.equal(take(), "unknown");
  assert.equal(trial.active(), false);
  assert.equal(armCopiedTrial(() => NaN)(), "unknown");
  const expired = armCopiedTrial(clock());
  const abandoned = claimCopiedTrial();
  abandoned.fail();
  assert.equal(expired(), "unknown");
});

test("host clock faults during a span, duplicate records and retirement discard the trial", () => {
  for (const invalid of [-1, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    const ticks = [1, 2, 3, invalid];
    const take = armCopiedTrial(() => ticks.shift());
    const trial = claimCopiedTrial();
    trial.begin("plan");
    trial.end("plan");
    assert.equal(trial.active(), false);
    assert.equal(take(), "unknown");
  }
  const take = armCopiedTrial(clock());
  const trial = claimCopiedTrial();
  for (let i = 0; i < 2; i++) {
    const { stream } = pipe(trial, "writer");
    stream.emit("data", Buffer.alloc(32));
    stream.emit("end");
  }
  assert.equal(trial.active(), false);
  assert.equal(take(), "unknown");
});

test("incomplete, excessive, duplicate, inconsistent and late records fail only diagnostics", () => {
  const bad = Buffer.alloc(32);
  bad.writeUInt32LE(30000001, 12);
  const reserved = Buffer.alloc(32);
  reserved.writeUInt32LE(1, 28);
  const tooLarge = Buffer.alloc(32);
  tooLarge.writeUInt32LE(240000000);
  tooLarge.writeUInt32LE(1, 4);
  for (const [role, bytes] of [
    ["writer", Buffer.alloc(31)],
    ["writer", Buffer.alloc(33)],
    ["writer", Buffer.alloc(64)],
    ["reader", bad],
    ["reader", reserved],
    ["writer", tooLarge],
  ]) {
    const take = armCopiedTrial(clock());
    const trial = claimCopiedTrial();
    const { stream } = pipe(trial, role);
    stream.emit("data", bytes);
    stream.emit("end");
    assert.equal(trial.active(), false);
    assert.equal(take(), "unknown");
  }
  const take = armCopiedTrial(clock());
  const trial = claimCopiedTrial();
  const { stream, child } = pipe(trial, "writer");
  stream.emit("data", Buffer.alloc(32));
  child.emit("exit");
  assert.equal(stream.destroyed, true);
  trial.window();
  assert.equal(take(), "unknown");
  const missing = armCopiedTrial(clock());
  observePhases({}, claimCopiedTrial(), "writer");
  assert.equal(missing(), "unknown");
  const failed = armCopiedTrial(clock());
  pipe(claimCopiedTrial(), "reader").stream.emit("error", Error("private"));
  assert.equal(failed(), "unknown");
});

function read(root, token, mark, input = query) {
  const channel = new EventEmitter();
  const frames = [];
  channel.send = (message) => frames.push(encodeFrame(message, 1024 * 1024));
  channel.disconnect = () => channel.emit("disconnect");
  mark?.("entry");
  bindMarkdownReadChannel(channel, root, COPIED_CORPUS_PROFILE, token, true, true, mark);
  try {
    channel.emit("message", { v: VERSION, id: 1, op: "search", input });
    return frames;
  } finally {
    channel.disconnect();
  }
}

test("one canonical fixture preserves frames, counted order, withholding and authority on diagnostic failure", async (t) => {
  const { vault, notes } = context(t);
  const file = join(notes, "a.md");
  writeFileSync(file, "MARKER");
  writeFileSync(join(notes, "b.md"), "MARKER");
  const { root, token, run } = await markdownCopy(vault);
  const current = (await run(token)).token;
  const pinned = captureAdmissionState(root);
  const request = { op: "reconcile", token: current };
  const adapters = { batchedPdfExtractor: assert.fail, docxExtractor: assert.fail };
  const reconcile = async (mark) => {
    mark?.("request");
    mark?.("adapters");
    const result = await writeCopiedCorpus(
      root,
      current,
      undefined,
      restrictedWorkBudget(),
      adapters,
      discoverCopied,
      false,
      async () => assert.fail(),
      undefined,
      mark,
    );
    const reply = copiedMaintenanceReply(result, request);
    mark?.("reply");
    return encodeFrame(reply, 1024 * 1024);
  };
  const expected = await reconcile();
  const frames = read(root, current);
  const reader = openCopiedCorpusReader(root, current);
  try {
    assert.equal(reader.search(query, "verified", true).window.total, 2);
  } finally {
    reader.close();
  }
  for (const mode of ["enabled", "blocked", "clock"]) {
    const records = [];
    const send = (record) => {
      if (mode === "blocked") throw Error("EAGAIN");
      records.push(unpack(record));
    };
    const time = mode === "clock" ? () => assert.fail() : clock();
    assert.deepEqual(await reconcile(childPhases("writer", time, send)), expected);
    assert.deepEqual(read(root, current, childPhases("reader", time, send)), frames);
    pinned();
    assert.deepEqual(
      records,
      mode === "enabled"
        ? [
            [1, 1, 1, 1, 0, 1, 1, 1],
            [1, 1, 1, 1, 0, 0, 0, 0],
          ]
        : [],
    );
  }
  const uncounted = { ...query, selection: { kind: "sources", offset: 0 } };
  const unexpected = [];
  const mark = childPhases("reader", clock(), (record) => unexpected.push(record));
  assert.deepEqual(read(root, current, mark, uncounted), read(root, current, undefined, uncounted));
  writeFileSync(file, "CHANGED");
  const stale = read(root, current);
  assert.deepEqual(
    read(
      root,
      current,
      childPhases("reader", clock(), () => {}),
    ),
    stale,
  );
  assert.notDeepEqual(stale, frames);
  assert.deepEqual(
    read(
      root,
      token,
      childPhases("reader", clock(), (record) => unexpected.push(record)),
    ),
    read(root, token),
  );
  assert.deepEqual(unexpected, []);
  pinned();
});

function bindFixture(copy, getToken, start) {
  return async (_, trial) => {
    const exit = Promise.withResolvers();
    const bound = getToken();
    const sourceRoot = "/pilot/Copy/Notes";
    const operations = {
      vault: root,
      scope: "restricted",
      profile: COPIED_CORPUS_PROFILE,
      sourceRoot,
      check() {
        assert.equal(getToken(), bound);
      },
      close() {},
      pinGeneration: () => operations.check,
      pinFile() {
        return operations.check;
      },
    };
    return {
      operations,
      async start() {
        start();
        const reader = openCopiedCorpusReader(copy.root, bound);
        return {
          scope: "restricted",
          profile: COPIED_CORPUS_PROFILE,
          searchMode: COPIED_CORPUS_PROFILE,
          sourceRoot,
          ready: Promise.resolve(),
          exited: exit.promise,
          revoke() {
            reader.close();
            exit.resolve();
          },
          async search(query) {
            const result = presentPractical(reader.search(query, "verified", true));
            if (trial?.active()) trial.record("reader", [1, 2, 3, 4]);
            return result;
          },
        };
      },
    };
  };
}

test("desktop discovery serves a guarded query through the real copied registration and modal", async (t) => {
  const { vault, notes } = context(t);
  const file = join(notes, "a.md");
  writeFileSync(file, "FIRST");
  writeFileSync(join(notes, "b.md"), "KEEP");
  const copy = await preparePrivateCopy(vault);
  const host = hostHarness({ sources: notes });
  host.root = root;
  host.plugin.app.vault.configDir = ".obsidian";
  const adapters = { batchedPdfExtractor: assert.fail, docxExtractor: assert.fail };
  let token = copy.token,
    starts = 0;
  const entered = Promise.withResolvers();
  const gate = Promise.withResolvers();
  const publication = Promise.withResolvers();
  const published = Promise.withResolvers();
  const receipt = {
    readReceipt: () => token,
    pinReceipt: () => token,
    async publishReceipt(old, next) {
      assert.equal(old, token);
      if (starts) {
        published.resolve();
        await publication.promise;
      }
      token = next;
    },
  };
  const bind = bindFixture(
    copy,
    () => token,
    () => starts++,
  );
  const coordinator = load("copied-index-coordinator", {
    "../../tools/internal/markdown-maintenance-protocol.mjs": {
      ...require("../tools/internal/markdown-maintenance-protocol.mjs"),
      validMaintenanceReply: (reply, request, ...args) =>
        require("../tools/internal/markdown-maintenance-protocol.mjs").validMaintenanceReply(
          reply,
          structuredClone(request),
          ...args,
        ),
    },
    "../../tools/internal/copied-maintenance-launcher.mjs": {
      async reconcileCopiedWindow(current, signal, retire, trial) {
        const result = await writeCopiedCorpus(
          copy.root,
          current,
          undefined,
          restrictedWorkBudget(signal),
          adapters,
          discoverCopied,
          false,
          retire &&
            (async () => {
              if (starts) {
                entered.resolve();
                await gate.promise;
              }
              await retire();
            }),
        );
        if (trial?.active()) {
          trial.record("writer", [1, 2, 3, 4, 5, 6, 7, 8]);
          trial.window();
        }
        return copiedMaintenanceReply(result, { op: "reconcile", token: current });
      },
    },
  });
  const { createCopiedOperationalOwner } = load("copied-operational-owner", {
    "./copied-read.cjs": {
      checkCopiedMapping: async () => () => {},
      copiedSnapshot: () => ({
        proof: { root: copy.root, token, observed: token },
        grant: { stamp: "grant" },
      }),
      bindCopiedRead: bind,
    },
    "./copied-operational-receipt.cjs": { createCopiedOperationalReceipt: () => receipt },
    "./copied-index-coordinator.cjs": coordinator,
    "../../tools/fixture-inventory.mjs": { unchanged: assert.equal },
  });
  let tick = 0;
  const take = armCopiedTrial(() => ++tick);
  const owner = await createCopiedOperationalOwner(host.CaptureModal, host.plugin, host.Notice);
  t.after(async () => {
    gate.resolve();
    publication.resolve();
    await owner.dispose();
  });
  await owner.resume();
  await owner.searchIn(host.CaptureModal);
  const modal = host.modal;
  modal.input.value = "FIRST";
  await modal.search();
  assert.equal(modal.hits[0].sourcePath, "a.md");
  const timing = take();
  assert.equal(timing.windows, 1);
  assert.equal(timing.emptyRetirements, 2);
  assert.equal(timing["reader.search"], 4);
  assert.ok(timing.startup > timing.rebind && timing.submit > timing.readyWait);
  writeFileSync(file, "SECOND");
  const run = owner.start();
  await Promise.race([entered.promise, run]);
  assert.equal(owner.snapshot().phase, "discovering");
  modal.input.value = "KEEP";
  await modal.search();
  assert.equal(modal.hits[0].sourcePath, "b.md");
  assert.match(modal.coverage.textContent, /unverified/u);
  modal.input.value = "FIRST";
  await modal.search();
  assert.deepEqual(modal.hits, []);
  gate.resolve();
  await Promise.race([published.promise, run]);
  assert.equal(modal.closed, true);
  assert.equal(owner.checkAdmission(), false);
  publication.resolve();
  await run;
  await owner.searchIn(host.CaptureModal);
  host.modal.input.value = "SECOND";
  await host.modal.search();
  assert.equal(host.modal.hits[0].sourcePath, "a.md");
  assert.equal(starts, 2);
});
