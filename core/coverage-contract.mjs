// Shared coverage vocabulary and bounds; no index access.
import { exactJsonRecord } from "./evidence-shape.mjs";
import { MAX_NAMED_ENTRIES, MAX_SOURCES } from "./source-primitives.mjs";

export const CURRENT_OUTCOMES = Object.freeze([
  "pending",
  "complete",
  "partial",
  "empty",
  "failed",
  "unsupported",
]);
// Only the copied operational projection: fixed admitted formats and outcome counts.
export const COPIED_FORMATS = Object.freeze(["Markdown", "PDF", "DOCX"]);
export function emptyCopiedFormatOutcomes() {
  return Object.fromEntries(
    COPIED_FORMATS.map((format) => [
      format,
      Object.fromEntries(CURRENT_OUTCOMES.map((outcome) => [outcome, 0])),
    ]),
  );
}
export function validCopiedFormatOutcomes(byFormat, outcomes) {
  const count = (value) => Number.isSafeInteger(value) && value >= 0;
  return (
    exactJsonRecord(byFormat, COPIED_FORMATS) &&
    exactJsonRecord(outcomes, CURRENT_OUTCOMES) &&
    CURRENT_OUTCOMES.every((outcome) => count(outcomes[outcome])) &&
    count(CURRENT_OUTCOMES.reduce((sum, outcome) => sum + outcomes[outcome], 0)) &&
    COPIED_FORMATS.every(
      (format) =>
        exactJsonRecord(byFormat[format], CURRENT_OUTCOMES) &&
        CURRENT_OUTCOMES.every((outcome) => count(byFormat[format][outcome])),
    ) &&
    CURRENT_OUTCOMES.every((outcome) => {
      const total = COPIED_FORMATS.reduce((sum, format) => sum + byFormat[format][outcome], 0);
      return count(total) && count(outcomes[outcome]) && total === outcomes[outcome];
    })
  );
}
export const CURRENT_FRESHNESS = Object.freeze(["current", "stale", "unverified"]);

// A named catalogue can retain absent identities until the owner reconciles
// it. Those identities count toward catalogue capacity, not physical files.
export function currentCountsWithinBounds(planned, excluded, absent = 0, named = false) {
  const entryLimit = named ? MAX_NAMED_ENTRIES : MAX_SOURCES;
  return (
    Number.isSafeInteger(planned) &&
    planned >= 0 &&
    planned <= MAX_SOURCES &&
    Number.isSafeInteger(excluded) &&
    excluded >= 0 &&
    excluded <= entryLimit &&
    Number.isSafeInteger(absent) &&
    absent >= 0 &&
    absent <= planned &&
    planned - absent + excluded <= entryLimit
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
