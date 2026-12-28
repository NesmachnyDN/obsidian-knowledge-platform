import { COPIED_CORPUS_PROFILE, PRACTICAL_COORDINATES } from "../../core/source-coordinates.mjs";
import { CURRENT_FRESHNESS, CURRENT_OUTCOMES } from "../../core/coverage-contract.mjs";
import { exact } from "../fixture-child-protocol.mjs";
import { validMaintenanceReply } from "./markdown-maintenance-protocol.mjs";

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
