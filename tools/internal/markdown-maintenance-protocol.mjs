import {
  COPIED_CORPUS_PROFILE,
  MARKDOWN_COORDINATES,
  MAX_MARKDOWN_BATCH,
} from "../../core/source-coordinates.mjs";
import { MD_SCALE_PROFILE } from "../../core/extraction-profile.mjs";
import { MAX_SOURCES } from "../../core/source-primitives.mjs";
import {
  CURRENT_OUTCOMES,
  completeWithinPlan,
  validCopiedFormatOutcomes,
} from "../../core/coverage-contract.mjs";
import {
  exact,
  sizeWithin,
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
} from "../fixture-child-protocol.mjs";

// Leave time for guarded claim cleanup and worker retirement before the
// parent hard deadline. A monotonic check also works inside synchronous SQLite
// and filesystem loops, where a timer-based AbortSignal cannot fire.
export const RESTRICTED_HARD_DEADLINE_MS = 240_000;
export const RESTRICTED_WORK_WINDOW_MS = RESTRICTED_HARD_DEADLINE_MS - 20_000;
export class RestrictedWorkWindowExpired extends Error {}
export function restrictedWorkBudget(signal) {
  const deadline = performance.now() + RESTRICTED_WORK_WINDOW_MS;
  return Object.freeze({
    get aborted() {
      return signal?.aborted ?? false;
    },
    addEventListener(...args) {
      signal?.addEventListener(...args);
    },
    removeEventListener(...args) {
      signal?.removeEventListener(...args);
    },
    throwIfAborted() {
      signal?.throwIfAborted();
      if (performance.now() >= deadline)
        throw new RestrictedWorkWindowExpired("maintenance-window-expired");
    },
  });
}

export const reconciliationRequired = () => ({
  status: "reconciliation-required",
  corpusFreshness: "unverified",
  completeWithinPlan: false,
});
export function isReconciliationRequired(result) {
  return (
    exact(result, ["status", "corpusFreshness", "completeWithinPlan"]) &&
    result.status === "reconciliation-required" &&
    result.corpusFreshness === "unverified" &&
    result.completeWithinPlan === false
  );
}
export const validToken = (token) => typeof token === "string" && /^[a-f0-9]{64}$/u.test(token);
export function validPaths(paths, coordinates = MARKDOWN_COORDINATES) {
  return (
    Array.isArray(paths) &&
    paths.length > 0 &&
    paths.length <= MAX_MARKDOWN_BATCH &&
    Array.from(paths).every(coordinates.path) &&
    new Set(paths).size === paths.length
  );
}
export function validMaintenanceRequest(request, coordinates = MARKDOWN_COORDINATES) {
  return (
    exact(request, ["op", "token", ...(request?.op === "selected" ? ["paths"] : [])]) &&
    validToken(request.token) &&
    sizeWithin(request, MAX_REQUEST_BYTES) &&
    (request.op === "reconcile" ||
      (request.op === "selected" && validPaths(request.paths, coordinates)))
  );
}
export function validCopiedMaintenanceRequest(request) {
  return request?.op === "reconcile" && validMaintenanceRequest(request);
}

// A separate exact request leaves the original single-frame contract intact.
export function validCopiedDiscovery(request) {
  return exact(request, ["op", "token"]) && request.op === "discover" && validToken(request.token);
}

export function validWriteBarrier(frame, token) {
  return exact(frame, ["op", "token"]) && frame.op === "write" && frame.token === token;
}

// The ordinary copied reply has already passed exact shape validation.
export function validReadOnlyReply({ token, result }, expected) {
  return (
    token === expected &&
    (result.status === "paused" ||
      (result.changes.unchanged === result.planned && result.changes.removed === 0))
  );
}

// Full ordinary-owner reconciliation has already computed these scoped counts.
function countLimit(profile) {
  return profile === MD_SCALE_PROFILE || profile === COPIED_CORPUS_PROFILE
    ? Number.MAX_SAFE_INTEGER
    : MAX_SOURCES;
}

export function validMaintenanceOutcomes(counts, expected, profile) {
  const limit = countLimit(profile);
  if (!exact(counts, CURRENT_OUTCOMES)) return false;
  const values = CURRENT_OUTCOMES.map((key) => counts[key]);
  if (!values.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= limit)) return false;
  const total = values.reduce((sum, n) => sum + n, 0);
  return total <= limit && (expected === undefined || total === expected);
}

export function validMaintenanceOversized(oversized, catalogued, profile) {
  return (
    Number.isSafeInteger(oversized) &&
    oversized >= 0 &&
    Number.isSafeInteger(catalogued) &&
    catalogued >= 0 &&
    oversized + catalogued <= countLimit(profile)
  );
}

function validFullResult(result, ordinary, profile) {
  if (!ordinary) return result === null;
  const practical = profile === MD_SCALE_PROFILE;
  if (practical && isReconciliationRequired(result)) return true;
  const keys = practical ? ["outcomes", "oversized", "unsupported"] : ["outcomes", "oversized"];
  if (!exact(result, keys) || !validMaintenanceOutcomes(result.outcomes, undefined, profile))
    return false;
  const total = Object.values(result.outcomes).reduce((a, b) => a + b, 0);
  return (
    validMaintenanceOversized(result.oversized, total, profile) &&
    (!practical || validMaintenanceOversized(result.unsupported, result.oversized + total, profile))
  );
}

function validCopiedChanges(changes, planned) {
  if (!exact(changes, ["processed", "unchanged", "removed", "moved"])) return false;
  return (
    Object.values(changes).every((count) => Number.isSafeInteger(count) && count >= 0) &&
    changes.moved === 0 &&
    changes.processed + changes.unchanged <= planned
  );
}

function validCopiedResult(result) {
  if (exact(result, ["status"])) return result.status === "paused";
  if (
    !exact(result, [
      "status",
      "planned",
      "excluded",
      "oversized",
      "unsupported",
      "outcomes",
      ...(Object.hasOwn(result ?? {}, "byFormat") ? ["byFormat"] : []),
      "changes",
      "completeWithinPlan",
    ]) ||
    result.status !== "reconciled"
  )
    return false;
  const { planned, excluded, oversized, unsupported, outcomes, changes } = result;
  const profile = COPIED_CORPUS_PROFILE;
  if (
    !validMaintenanceOutcomes(outcomes, planned, profile) ||
    (Object.hasOwn(result, "byFormat") && !validCopiedFormatOutcomes(result.byFormat, outcomes)) ||
    !validMaintenanceOversized(excluded, planned, profile) ||
    !validMaintenanceOversized(unsupported, oversized, profile) ||
    unsupported + oversized > excluded ||
    !validCopiedChanges(changes, planned)
  )
    return false;
  // The restricted owner verifies all planned identities as current before disclosure.
  const complete =
    oversized === 0 &&
    unsupported === 0 &&
    completeWithinPlan(planned, 0, outcomes, { current: planned });
  return result.completeWithinPlan === complete;
}

export function validMaintenanceReply(reply, request, ordinary = false, profile) {
  if (!sizeWithin(reply, MAX_RESPONSE_BYTES)) return false;
  const copied = profile === COPIED_CORPUS_PROFILE;
  if (copied && (ordinary !== true || !validCopiedMaintenanceRequest(request))) return false;
  if (exact(reply, ["error"]))
    return ["INCOMPATIBLE", "BAD_REQUEST", "MAINTENANCE_FAILED"].includes(reply.error);
  if (!exact(reply, ["token", "result"]) || !validToken(reply.token)) return false;
  if (copied) return validCopiedResult(reply.result);
  if (request.op === "reconcile") return validFullResult(reply.result, ordinary, profile);
  return validSelectedResult(reply, request, ordinary && profile === MD_SCALE_PROFILE);
}

function validSelectedResult(reply, request, restricted) {
  const r = reply.result;
  if (
    reply.token !== request.token ||
    r?.corpusFreshness !== "unverified" ||
    r.completeWithinPlan !== false
  )
    return false;
  if (r.status === "reconciliation-required") return isReconciliationRequired(r);
  if (r.status === "failed")
    return (
      restricted &&
      exact(r, ["status", "corpusFreshness", "completeWithinPlan", "failed"]) &&
      Number.isSafeInteger(r.failed) &&
      r.failed > 0 &&
      r.failed <= request.paths.length
    );
  return (
    exact(r, ["status", "corpusFreshness", "completeWithinPlan", "changes"]) &&
    r.status === "updated" &&
    exact(r.changes, ["processed", "unchanged"]) &&
    Object.values(r.changes).every((n) => Number.isSafeInteger(n) && n >= 0) &&
    r.changes.processed + r.changes.unchanged === request.paths.length
  );
}
