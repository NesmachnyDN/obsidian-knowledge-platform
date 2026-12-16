// Shared coverage vocabulary and bounds; no index access.
import { MAX_SOURCES } from "./source-primitives.mjs";

export const CURRENT_OUTCOMES = Object.freeze([
  "pending",
  "complete",
  "partial",
  "empty",
  "failed",
  "unsupported",
]);
export const CURRENT_FRESHNESS = Object.freeze(["current", "stale", "unverified"]);

// A named catalogue can retain absent identities until the owner reconciles
// it. Those identities count toward catalogue capacity, not physical files.
export function currentCountsWithinBounds(planned, excluded, absent = 0) {
  return (
    Number.isSafeInteger(planned) &&
    planned >= 0 &&
    planned <= MAX_SOURCES &&
    Number.isSafeInteger(excluded) &&
    excluded >= 0 &&
    excluded <= MAX_SOURCES &&
    Number.isSafeInteger(absent) &&
    absent >= 0 &&
    absent <= planned &&
    planned - absent + excluded <= MAX_SOURCES
  );
}

export function completeWithinPlan(planned, unplanned, outcomes, freshness) {
  return (
    planned > 0 &&
    unplanned === 0 &&
    outcomes.complete + outcomes.empty === planned &&
    freshness.current === planned
  );
}
