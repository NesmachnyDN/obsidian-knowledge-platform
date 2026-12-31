import { openCopiedCorpusReader } from "../../tools/internal/copied-corpus.mjs";
import { presentPractical } from "../../tools/internal/practical-presentation.mjs";
import { COPIED_CORPUS_PROFILE } from "../../core/source-coordinates.mjs";
import {
  writerPhases,
  copiedMaintenanceReply,
  phaseLimit,
} from "../../tools/internal/copied-maintenance-reply.mjs";
import { encodeFrame } from "../../tools/internal/fixture-stdio-frames.mjs";
import { writeCopiedCorpus } from "../../tools/internal/candidate-named-mixed.mjs";
import { discoverCopied } from "../../tools/internal/copied-discovery.mjs";
import assert from "node:assert/strict";
import { RetiredEnrollmentTimeout } from "../../tools/internal/markdown-maintenance-child.mjs";
import * as protocol from "../../tools/internal/markdown-maintenance-protocol.mjs";

export const reconciled = {
  status: "reconciled",
  planned: 1,
  excluded: 0,
  oversized: 0,
  unsupported: 0,
  outcomes: { pending: 0, complete: 1, partial: 0, empty: 0, failed: 0, unsupported: 0 },
  changes: { processed: 1, unchanged: 0, removed: 0, moved: 0 },
  completeWithinPlan: true,
};

export function loadCoordinator(load, launcher) {
  return load("copied-index-coordinator", {
    // Normalize only the VM request prototype, preserving the real validator.
    "../../tools/internal/markdown-maintenance-protocol.mjs": {
      ...protocol,
      validMaintenanceReply: (reply, request, ...args) =>
        protocol.validMaintenanceReply(reply, structuredClone(request), ...args),
    },
    "../../tools/internal/copied-maintenance-launcher.mjs": launcher,
  });
}

export function testCoordinator(load, state, calls) {
  const complete = reconciled;
  return loadCoordinator(load, {
    async reconcileCopiedWindow(token, signal, retire, measure) {
      if (state.discovery) {
        calls.push("discovery");
        state.entered.resolve();
        await state.discovery.promise;
        if (state.unchanged) {
          measure?.(windowSample);
          return {
            token,
            result: { ...complete, changes: { ...complete.changes, processed: 0, unchanged: 1 } },
          };
        }
      }
      await retire();
      assert.equal(token, state.token);
      assert.notEqual(state.writer, true);
      state.writer = true;
      calls.push("window");
      state.entered?.resolve();
      await state.window?.promise;
      if (state.workerFailure) throw Error("private");
      state.writer = false;
      if (state.enrollmentTimeout) throw new RetiredEnrollmentTimeout("TIMEOUT");
      if (!state.missing) measure?.(windowSample);
      if (state.failedReply) return { error: "MAINTENANCE_FAILED" };
      return { token: state.nextToken ?? "b".repeat(64), result: state.result ?? complete };
    },
  });
}

const windowSample = [1, 2, 3, 4, 5, 6, 7, 8, 40, 10];

export function trialClock() {
  let tick = 0;
  return {
    phaseLimit,
    phaseTime: () => (tick += 100),
    expire: () => {
      tick += phaseLimit;
    },
  };
}

export function modalReader(root, copy, current, onStart) {
  return async () => {
    const exit = Promise.withResolvers();
    const bound = current();
    const sourceRoot = "/pilot/Copy/Notes";
    const operations = {
      vault: root,
      scope: "restricted",
      profile: COPIED_CORPUS_PROFILE,
      sourceRoot,
      check() {
        assert.equal(current(), bound);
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
        onStart();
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
            return presentPractical(reader.search(query, "verified", true));
          },
        };
      },
    };
  };
}

export function measuredWriter(t, root, latePause) {
  const adapters = { batchedPdfExtractor: assert.fail, docxExtractor: assert.fail };
  const receipts = [];
  let interrupt = latePause;
  return {
    receipts,
    async reconcileCopiedWindow(token, signal, retire, measure) {
      const budget = protocol.restrictedWorkBudget(signal);
      let tick = 0,
        clock;
      const phases = writerPhases(() => ++tick);
      phases.mark();
      phases.mark();
      // Expire the real work budget after the reconciliation mark, before memo retirement.
      const checkFrames = () => {
        if (measure && interrupt) {
          interrupt = false;
          clock = t.mock.method(performance, "now", () => Number.MAX_SAFE_INTEGER);
        }
      };
      const result = await writeCopiedCorpus(
        root,
        token,
        undefined,
        budget,
        adapters,
        discoverCopied,
        false,
        retire,
        checkFrames,
        phases.mark,
      ).finally(() => clock?.mock.restore());
      const reply = copiedMaintenanceReply(result, { op: "reconcile", token });
      if (measure) {
        receipts.push(reply);
        const frame = encodeFrame(reply, 65536);
        const projected = phases.project(frame, reply);
        if (reply.result.status === "paused") {
          assert.equal(tick, 8);
          assert.deepEqual(projected, frame);
        }
        const { writerUsV1, ...product } = JSON.parse(projected.subarray(4));
        assert.deepEqual(product, reply);
        if (writerUsV1) measure([...writerUsV1, 40, 10]);
      }
      return reply;
    },
  };
}

export function assertTrial(samples, expected) {
  assert.deepEqual(samples, expected);
  for (const sample of samples) {
    assert.ok(sample.slice(1, 9).reduce((sum, us) => sum + us, 0) <= sample[9]);
    assert.ok(sample[9] + sample[10] + sample[15] <= sample[16]);
    assert.ok(sample[12] + sample[14] <= sample[16]);
  }
}
