import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { COPIED_CORPUS_PROFILE } from "../core/source-coordinates.mjs";
import { MAX_RESPONSE_BYTES } from "../tools/fixture-child-protocol.mjs";
import { encodeFrame } from "../tools/internal/fixture-stdio-frames.mjs";
import { ownMaintenanceChild } from "../tools/internal/markdown-maintenance-child.mjs";
import {
  copiedMaintenanceReply,
  phaseLimit,
  writerPhases,
} from "../tools/internal/copied-maintenance-reply.mjs";
import {
  validCopiedMaintenanceRequest,
  validMaintenanceReply,
  restrictedWorkBudget,
} from "../tools/internal/markdown-maintenance-protocol.mjs";
import { writeCopiedCorpus } from "../tools/internal/candidate-named-mixed.mjs";
import { discoverCopied } from "../tools/internal/copied-discovery.mjs";
import { openCopiedCorpusReader } from "../tools/internal/copied-corpus.mjs";
import { context, markdownCopy } from "./support/copied-corpus.mjs";
import { reconciled } from "./support/copied-operational-result.mjs";

const token = "a".repeat(64);
const request = { op: "reconcile", token };
const reply = { token, result: reconciled };
const frame = (value) => encodeFrame(value, MAX_RESPONSE_BYTES);
const vector = Array(8).fill(1);

function project(clock, product = reply) {
  const phases = writerPhases(clock);
  for (let i = 0; i < 7; i++) phases.mark();
  return phases.project(frame(product), product);
}

test("eight ordered phase intervals fit the original frame ceiling or fall back exactly", () => {
  let clock = 0;
  const inline = project(() => clock++);
  assert.deepEqual(inline, frame({ ...reply, writerUsV1: vector }));
  const paused = { token, result: { status: "paused" } };
  assert.deepEqual(
    project(() => clock++, paused),
    frame(paused),
  );
  const near = { result: "x".repeat(MAX_RESPONSE_BYTES - 15) };
  assert.equal(frame(near).length, MAX_RESPONSE_BYTES + 2);
  assert.deepEqual(
    project(() => clock++, near),
    frame(near),
  );
  assert.throws(() => project(() => clock++, { result: near.result + "xxx" }), /FRAME_LIMIT/u);
  for (const bad of [
    () => --clock,
    () => {
      throw Error("clock");
    },
    () => (clock += phaseLimit),
    () => NaN,
  ])
    assert.deepEqual(project(bad), frame(reply));
  assert.deepEqual(writerPhases().project(frame(reply), reply), frame(reply));
});

function receive(message, options = {}, code = 0) {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
  });
  const samples = [];
  const owned = ownMaintenanceChild(child, request, {
    enrolled: () => true,
    ordinary: true,
    profile: COPIED_CORPUS_PROFILE,
    measure: (sample) => samples.push(sample),
    ...options,
  });
  child.stdout.write(frame(message));
  assert.deepEqual(samples, []);
  child.emit("close", code, null);
  return { done: owned.done, samples };
}

test("only the opted-in enrolled copied parent separates the exact extension after retirement", async (t) => {
  let clock = 0n;
  t.mock.method(process.hrtime, "bigint", () => (clock += 10_000n));
  const inline = { ...reply, writerUsV1: vector };
  const { done, samples } = receive(inline);
  assert.deepEqual(await done, reply);
  assert.deepEqual(samples, [[...vector, 10, 10]]);
  assert.equal(validMaintenanceReply(inline, request, true, COPIED_CORPUS_PROFILE), false);
  assert.equal(validCopiedMaintenanceRequest({ ...request, writerUsV1: vector }), false);
  for (const options of [
    { measure: undefined },
    { ordinary: false },
    { profile: undefined },
    { enrolled: undefined },
  ])
    await assert.rejects(receive(inline, options).done, /BAD_RESPONSE/u);
  for (const invalid of [
    { ...inline, extra: 1 },
    { ...reply, writerUsV2: vector },
    { ...inline, result: { ...reconciled, extra: 1 } },
    { ...inline, token: "bad" },
    { error: "BAD_REQUEST", writerUsV1: vector },
  ])
    await assert.rejects(receive(invalid).done, /BAD_RESPONSE/u);
  await assert.rejects(receive(inline, {}, 1).done, /CHILD_EXIT/u);
  assert.deepEqual(
    await receive(inline, {
      measure: () => {
        throw Error("sink");
      },
    }).done,
    reply,
  );
});

test("absent, malformed, unsupported and excessive durations preserve canonical product validation", async (t) => {
  let clock = 0n;
  t.mock.method(process.hrtime, "bigint", () => (clock += 10_000n));
  const paused = { token, result: { status: "paused" } };
  const interrupted = receive({ ...paused, writerUsV1: vector });
  assert.deepEqual(await interrupted.done, paused);
  assert.deepEqual(interrupted.samples, []);
  for (const value of [
    undefined,
    null,
    {},
    "1",
    [1],
    [...vector, 0],
    ...[-1, 0.5, NaN, Number.MAX_SAFE_INTEGER, 4, phaseLimit].map((v) => [v, ...vector.slice(1)]),
  ]) {
    const { done, samples } = receive({ ...reply, writerUsV1: value });
    assert.deepEqual(await done, reply);
    assert.deepEqual(samples, []);
    await assert.rejects(
      receive({ ...reply, token: "bad", writerUsV1: value }).done,
      /BAD_RESPONSE/u,
    );
  }
});

test("parent clock fault or regression discards only the observation", async (t) => {
  for (const ticks of [[10n, 9n], [1n, 100000n, 0n], [1n]]) {
    const clock = t.mock.method(process.hrtime, "bigint", () => ticks.shift());
    const { done, samples } = receive({ ...reply, writerUsV1: vector });
    clock.mock.restore();
    assert.deepEqual(await done, reply);
    assert.deepEqual(samples, []);
  }
});

test("synthetic copied writer preserves committed evidence and counted search across projection", async (t) => {
  const { vault, notes } = context(t);
  writeFileSync(join(notes, "a.md"), "MARKER");
  const { root, token, run } = await markdownCopy(vault);
  const initial = await run(token);
  const input = { op: "reconcile", token: initial.token };
  const search = () => {
    const reader = openCopiedCorpusReader(root, input.token);
    try {
      return reader.search(
        {
          term: "MARKER",
          predicate: null,
          limit: 5,
          selection: { kind: "sources", offset: 0, count: true },
        },
        "verified",
        true,
      );
    } finally {
      reader.close();
    }
  };
  const expected = search();
  const control = copiedMaintenanceReply(await run(input.token), input);
  let clock = 0;
  const phases = writerPhases(() => clock++);
  phases.mark();
  phases.mark();
  const result = await writeCopiedCorpus(
    root,
    input.token,
    undefined,
    restrictedWorkBudget(),
    { batchedPdfExtractor: assert.fail, docxExtractor: assert.fail },
    discoverCopied,
    false,
    assert.fail,
    undefined,
    phases.mark,
  );
  const product = copiedMaintenanceReply(result, input);
  assert.deepEqual(frame(product), frame(control));
  assert.deepEqual(
    phases.project(frame(product), product),
    frame({ ...control, writerUsV1: vector }),
  );
  assert.equal(expected.window.total, 1);
  assert.deepEqual(search(), expected);
});
