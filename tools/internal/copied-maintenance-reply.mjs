import { COPIED_CORPUS_PROFILE, PRACTICAL_COORDINATES } from "../../core/source-coordinates.mjs";
import { CURRENT_FRESHNESS, CURRENT_OUTCOMES } from "../../core/coverage-contract.mjs";
import { encodeFrame } from "./fixture-stdio-frames.mjs";
import { MAX_RESPONSE_BYTES, exact } from "../fixture-child-protocol.mjs";
import {
  RESTRICTED_HARD_DEADLINE_MS,
  validMaintenanceReply,
} from "./markdown-maintenance-protocol.mjs";

export const phaseLimit = RESTRICTED_HARD_DEADLINE_MS * 1000;

export function phaseTime() {
  try {
    const us = Number(process.hrtime.bigint() / 1000n);
    if (Number.isSafeInteger(us) && us >= 0) return us;
  } catch {
    // A failed clock invalidates only the sample.
  }
}

export function validPhases(vector, elapsed) {
  return (
    Array.isArray(vector) &&
    vector.length === 8 &&
    Number.isSafeInteger(elapsed) &&
    vector.every((value) => Number.isSafeInteger(value) && value >= 0 && value <= phaseLimit) &&
    vector.reduce((sum, value) => sum + value, 0) <= Math.min(elapsed, phaseLimit)
  );
}

export function writerPhases(clock = phaseTime) {
  const vector = [];
  let previous, failed;
  function mark() {
    try {
      const now = clock();
      if (!Number.isSafeInteger(now) || now < 0 || now < previous || vector.length >= 8) {
        failed = true;
        return;
      }
      if (previous !== undefined) vector.push(now - previous);
      previous = now;
    } catch {
      failed = true;
    }
  }
  mark();
  return {
    mark,
    project(frame, reply) {
      if (!reply.result || reply.result.status === "paused") return frame;
      mark();
      if (failed || !validPhases(vector, phaseLimit)) return frame;
      try {
        return encodeFrame({ ...reply, writerUsV1: vector }, MAX_RESPONSE_BYTES);
      } catch {
        return frame;
      }
    },
  };
}

function reconciled(receipt) {
  if (!exact(receipt, ["token", "changes", "summary", "oversized", "unsupported"]))
    throw Error("MAINTENANCE_FAILED");
  const { summary, changes, oversized, unsupported } = receipt;
  if (
    !exact(summary, [
      "basis",
      "planned",
      "excluded",
      "unplanned",
      "outcomes",
      ...(Object.hasOwn(summary ?? {}, "byFormat") ? ["byFormat"] : []),
      "freshness",
      "completeWithinPlan",
    ]) ||
    summary.basis !== PRACTICAL_COORDINATES.basis ||
    summary.unplanned !== 0 ||
    !exact(summary.freshness, CURRENT_FRESHNESS) ||
    summary.freshness.current !== summary.planned ||
    summary.freshness.stale !== 0 ||
    summary.freshness.unverified !== 0 ||
    !exact(summary.outcomes, CURRENT_OUTCOMES)
  )
    throw Error("MAINTENANCE_FAILED");
  return {
    status: "reconciled",
    planned: summary.planned,
    excluded: summary.excluded,
    oversized,
    unsupported,
    outcomes: summary.outcomes,
    ...(Object.hasOwn(summary, "byFormat") ? { byFormat: summary.byFormat } : {}),
    changes,
    completeWithinPlan: summary.completeWithinPlan,
  };
}

export function copiedMaintenanceReply(receipt, request) {
  const result =
    exact(receipt, ["token", "paused"]) && receipt.paused === true
      ? { status: "paused" }
      : reconciled(receipt);
  const reply = { token: receipt.token, result };
  if (!validMaintenanceReply(reply, request, true, COPIED_CORPUS_PROFILE))
    throw Error("MAINTENANCE_FAILED");
  return reply;
}
