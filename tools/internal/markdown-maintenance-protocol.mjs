import { MARKDOWN_COORDINATES, MAX_MARKDOWN_BATCH } from "../../core/source-coordinates.mjs";
import { MAX_SOURCES } from "../../core/source-primitives.mjs";
import { CURRENT_OUTCOMES } from "../../core/coverage-contract.mjs";
import {
  exact,
  sizeWithin,
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
} from "../fixture-child-protocol.mjs";

export const reconciliationRequired = () => ({
  status: "reconciliation-required",
  corpusFreshness: "unverified",
  completeWithinPlan: false,
});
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
// Full ordinary-owner reconciliation has already computed these scoped counts.
export function validMaintenanceOutcomes(counts, expected) {
  if (!exact(counts, CURRENT_OUTCOMES)) return false;
  const values = CURRENT_OUTCOMES.map((key) => counts[key]);
  if (!values.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= MAX_SOURCES)) return false;
  const total = values.reduce((sum, n) => sum + n, 0);
  return total <= MAX_SOURCES && (expected === undefined || total === expected);
}

export function validMaintenanceOversized(oversized, catalogued) {
  return (
    Number.isSafeInteger(oversized) &&
    oversized >= 0 &&
    Number.isSafeInteger(catalogued) &&
    catalogued >= 0 &&
    oversized + catalogued <= MAX_SOURCES
  );
}

function validFullResult(result, ordinary) {
  if (!ordinary) return result === null;
  return (
    exact(result, ["outcomes", "oversized"]) &&
    validMaintenanceOutcomes(result.outcomes) &&
    validMaintenanceOversized(
      result.oversized,
      Object.values(result.outcomes).reduce((a, b) => a + b, 0),
    )
  );
}

export function validMaintenanceReply(reply, request, ordinary = false) {
  if (!sizeWithin(reply, MAX_RESPONSE_BYTES)) return false;
  if (exact(reply, ["error"]))
    return ["INCOMPATIBLE", "BAD_REQUEST", "MAINTENANCE_FAILED"].includes(reply.error);
  if (!exact(reply, ["token", "result"]) || !validToken(reply.token)) return false;
  if (request.op === "reconcile") return validFullResult(reply.result, ordinary);
  return validSelectedResult(reply, request);
}

function validSelectedResult(reply, request) {
  const r = reply.result;
  if (
    reply.token !== request.token ||
    r?.corpusFreshness !== "unverified" ||
    r.completeWithinPlan !== false
  )
    return false;
  if (r.status === "reconciliation-required")
    return exact(r, ["status", "corpusFreshness", "completeWithinPlan"]);
  return (
    exact(r, ["status", "corpusFreshness", "completeWithinPlan", "changes"]) &&
    r.status === "updated" &&
    exact(r.changes, ["processed", "unchanged"]) &&
    Object.values(r.changes).every((n) => Number.isSafeInteger(n) && n >= 0) &&
    r.changes.processed + r.changes.unchanged === request.paths.length
  );
}
