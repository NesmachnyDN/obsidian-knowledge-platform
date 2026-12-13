import { exact, VERSION, validLocator, validReply } from "../fixture-child-protocol.mjs";
import { MAX_SOURCE_BYTES } from "../../core/markdown.mjs";
import { MAX_SOURCES } from "../../core/lexical.mjs";

import {
  CURRENT_OUTCOMES,
  CURRENT_FRESHNESS,
  completeWithinPlan,
} from "../../core/current-coverage.mjs";
function count(n) {
  return Number.isSafeInteger(n) && n >= 0 && n <= MAX_SOURCES;
}
function counts(value, keys, total) {
  return (
    exact(value, keys) &&
    keys.every((key) => count(value[key])) &&
    keys.reduce((sum, key) => sum + value[key], 0) === total
  );
}
function validSummary(s, planned) {
  return (
    exact(s, [
      "basis",
      "planned",
      "excluded",
      "unplanned",
      "outcomes",
      "freshness",
      "completeWithinPlan",
    ]) &&
    s.basis === "trusted-synthetic-plan" &&
    s.planned === planned &&
    count(s.excluded) &&
    count(s.unplanned) &&
    planned + s.excluded <= MAX_SOURCES &&
    counts(s.outcomes, CURRENT_OUTCOMES, planned) &&
    counts(s.freshness, CURRENT_FRESHNESS, planned) &&
    s.completeWithinPlan === completeWithinPlan(planned, s.unplanned, s.outcomes, s.freshness)
  );
}

export function hitValid(hit, byId) {
  const entry = byId.get(hit?.sourceId);
  if (!entry || entry.extension !== ".md") return false;
  const moved = entry.pathKey !== entry.id;
  return (
    exact(hit, [
      "sourceId",
      "revision",
      "id",
      "start",
      "end",
      "line",
      "excerpt",
      ...(moved ? ["sourcePath"] : []),
    ]) &&
    (!moved || hit.sourcePath === entry.pathKey) &&
    typeof hit.revision === "string" &&
    /^[a-f0-9]{64}$/u.test(hit.revision) &&
    validLocator(hit, MAX_SOURCE_BYTES)
  );
}

export function observedReply(binding) {
  const byId = new Map([...binding.admitted.values()].map((entry) => [entry.id, entry]));
  return (message, op, id, scope, limit) => {
    if (op === "close" || message.ok === false) return validReply(message, op, id, scope, limit);
    return (
      exact(message, ["v", "id", "ok", "result"]) &&
      message.v === VERSION &&
      message.id === id &&
      message.ok === true &&
      exact(message.result, ["summary", "hits"]) &&
      validSummary(message.result.summary, byId.size) &&
      Array.isArray(message.result.hits) &&
      message.result.hits.length <= limit &&
      message.result.hits.every((hit) => hitValid(hit, byId))
    );
  };
}
