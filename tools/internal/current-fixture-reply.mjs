import {
  exact,
  VERSION,
  validLocator,
  validReply,
  sizeWithin,
  MAX_RESPONSE_BYTES,
} from "../fixture-child-protocol.mjs";
import { MAX_SOURCE_BYTES, MAX_SOURCES } from "../../core/source-primitives.mjs";
import { isPropertyCode } from "../../core/property-query.mjs";
import {
  checkedPdfUnit,
  checkedBatchedPdfUnit,
  BATCHED_PDF_PROFILE,
  DOCX_PROFILE,
  MD_PROFILE,
  MD_SCALE_PROFILE,
  PDF_PROFILE,
} from "../../core/extraction-profile.mjs";
import { checkedDocxUnit } from "../../core/docx-evidence.mjs";
import { fixtureProfile } from "../fixture-inventory.mjs";
import { extname } from "node:path";
import {
  COPIED_CORPUS_PROFILE,
  PRACTICAL_COORDINATES,
  SCALE_MARKDOWN_COORDINATES,
  FIXTURE_COORDINATES,
  MARKDOWN_COORDINATES,
  MIXED_COORDINATES,
  CANDIDATE_MIXED_COORDINATES,
} from "../../core/source-coordinates.mjs";
import { validPracticalHit, uniquePracticalHits } from "./practical-presentation.mjs";
import { validateMarkdownCatalog } from "./markdown-catalog.mjs";

import {
  CURRENT_OUTCOMES,
  CURRENT_FRESHNESS,
  completeWithinPlan,
  currentCountsWithinBounds,
} from "../../core/coverage-contract.mjs";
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
function validSummary(s, planned, basis) {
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
    s.basis === basis &&
    s.planned === planned &&
    count(s.unplanned) &&
    counts(s.outcomes, CURRENT_OUTCOMES, planned) &&
    counts(s.freshness, CURRENT_FRESHNESS, planned) &&
    // The named reply has aggregate counters, not the absent-path set.
    // The owner enforces exact physical capacity; only a feasible number of
    // pending/unverified identities can account for absent planned paths.
    currentCountsWithinBounds(
      planned,
      s.excluded,
      basis === FIXTURE_COORDINATES.basis
        ? 0
        : Math.min(s.freshness.unverified, s.outcomes.pending),
      basis !== FIXTURE_COORDINATES.basis,
    ) &&
    s.completeWithinPlan === completeWithinPlan(planned, s.unplanned, s.outcomes, s.freshness)
  );
}

export function hitValid(hit, byId, mixed = false) {
  const entry = byId.get(hit?.sourceId);
  if (!entry) return false;
  if (mixed === PRACTICAL_COORDINATES) return validPracticalHit(hit, entry.pathKey);
  const profile =
    mixed === CANDIDATE_MIXED_COORDINATES
      ? mixed.profile(entry.pathKey)
      : fixtureProfile(entry.extension, mixed);
  const moved = entry.pathKey !== entry.id;
  const base = ["sourceId", "revision", "id", "excerpt", ...(moved ? ["sourcePath"] : [])];
  if (
    profile === null ||
    (moved && hit.sourcePath !== entry.pathKey) ||
    typeof hit.revision !== "string" ||
    !/^[a-f0-9]{64}$/u.test(hit.revision)
  )
    return false;
  if (profile === MD_PROFILE)
    return exact(hit, [...base, "start", "end", "line"]) && validLocator(hit, MAX_SOURCE_BYTES);
  return typedHitValid(hit, profile, base);
}

function typedHitValid(hit, profile, base) {
  const pdf = profile === PDF_PROFILE || profile === BATCHED_PDF_PROFILE;
  if (
    hit.profile !== profile ||
    !exact(hit, [...base, "profile", "locator", ...(pdf ? [] : ["label"])])
  )
    return false;
  try {
    const { id, locator, excerpt, label } = hit;
    if (profile === BATCHED_PDF_PROFILE) checkedBatchedPdfUnit({ id, locator, excerpt });
    else if (profile === PDF_PROFILE) checkedPdfUnit({ id, locator, excerpt });
    else if (profile === DOCX_PROFILE) checkedDocxUnit({ id, locator, excerpt, label });
    else return false;
    return true;
  } catch {
    return false;
  }
}

function validCandidateResult(result, limit) {
  return (
    exact(result, ["basis", "corpusFreshness", "completeWithinPlan", "hits", "withheld"]) &&
    result.basis === "verified-index-candidates" &&
    result.corpusFreshness === "unverified" &&
    result.completeWithinPlan === false &&
    count(result.withheld) &&
    result.hits.length + result.withheld <= limit
  );
}

export function checkedMarkdownSearchMode(mode) {
  if (mode !== "strict" && mode !== "verified") throw Error("invalid-search-mode");
  return mode;
}

function validControlReply(message, op, id, scope, limit, mixed) {
  return (
    (mixed &&
      op === "search" &&
      exact(message, ["v", "id", "ok", "error"]) &&
      message.v === VERSION &&
      message.id === id &&
      message.ok === false &&
      message.error === "RESULT_LIMIT") ||
    validReply(message, op, id, scope, limit)
  );
}

function validObservedResult(result, byId, basis, mode, limit) {
  return mode === "verified"
    ? validCandidateResult(result, limit)
    : exact(result, ["summary", "hits"]) && validSummary(result.summary, byId.size, basis);
}

function bindReply(
  byId,
  basis,
  mode = "strict",
  mixed = false,
  streamed = SCALE_MARKDOWN_COORDINATES,
) {
  return (message, op, id, scope, limit) => {
    if (!message || typeof message !== "object") return false;
    if (op === "close" || message.ok === false)
      return validControlReply(message, op, id, scope, limit, mixed);
    return (
      exact(message, ["v", "id", "ok", "result"]) &&
      message.v === VERSION &&
      message.id === id &&
      message.ok === true &&
      Array.isArray(message.result?.hits) &&
      validObservedResult(message.result, byId, basis, mode, limit) &&
      message.result.hits.length <= limit &&
      (mixed !== PRACTICAL_COORDINATES || uniquePracticalHits(message.result.hits)) &&
      message.result.hits.every((hit) =>
        byId
          ? hitValid(hit, byId, mixed)
          : streamed.id(hit?.sourceId) &&
            streamed.path(hit.sourcePath) &&
            validPracticalHit(hit, hit.sourcePath),
      )
    );
  };
}

export function observedReply(binding) {
  const byId = new Map([...binding.admitted.values()].map((entry) => [entry.id, entry]));
  return bindReply(byId, FIXTURE_COORDINATES.basis, "strict", binding.mixed);
}

// The caller obtains this catalogue from the owning named authority, never
// from a response. Capture its coordinates so later caller mutations cannot
// broaden admission. Framing and full source freshness remain separate checks.
export function markdownObservedReply(sources, mode = "strict", scope = "public") {
  checkedMarkdownSearchMode(mode);
  if (scope !== "public" && scope !== "restricted") throw Error("invalid-scope");
  return namedObservedReply(sources, MARKDOWN_COORDINATES, mode, scope);
}
export function namedMixedObservedReply(sources, mode = "strict") {
  checkedMarkdownSearchMode(mode);
  return namedObservedReply(sources, MIXED_COORDINATES, mode);
}

export {
  isNamedMixedSearchMode,
  isCandidateMixedSearchMode,
  isPracticalSearchMode,
  isVerifiedSearchMode,
} from "./mixed-pilot-mode.mjs";
import {
  isPracticalSearchMode,
  isCandidateMixedSearchMode,
  isNamedMixedSearchMode,
} from "./mixed-pilot-mode.mjs";
export function mixedSearchCoordinates(mode) {
  if (isPracticalSearchMode(mode)) return PRACTICAL_COORDINATES;
  return isCandidateMixedSearchMode(mode)
    ? CANDIDATE_MIXED_COORDINATES
    : isNamedMixedSearchMode(mode);
}
// The asynchronous host checks exact membership before delivery. Framing
// validates the admitted path, evidence shape and locator for each hit.
function validMatchCounts(counts, hits) {
  return (
    Array.isArray(counts) &&
    counts.length === hits.length &&
    counts.every(
      (entry, i) =>
        exact(entry, ["sourceId", "count", "complete"]) &&
        entry.sourceId === hits[i]?.sourceId &&
        Number.isSafeInteger(entry.count) &&
        entry.count > 0 &&
        typeof entry.complete === "boolean",
    )
  );
}

function validWindowBounds(offset, total) {
  return (
    Number.isSafeInteger(offset) &&
    offset >= 0 &&
    offset <= 100_000 &&
    Number.isSafeInteger(total) &&
    total >= offset &&
    total <= 120_000
  );
}

function validWindow(window, result, limit) {
  if (!exact(window, ["kind", "offset", "total", "exact", "hasPrevious", "hasNext"])) return false;
  const { kind, offset, total, exact: complete, hasPrevious, hasNext } = window;
  const consumed = result.hits.length + result.withheld;
  return (
    ["sources", "source", "fragments"].includes(kind) &&
    validWindowBounds(offset, total) &&
    typeof complete === "boolean" &&
    hasPrevious === offset > 0 &&
    consumed === Math.min(limit, total - offset) &&
    (complete || consumed === limit) &&
    (offset === 0 || consumed > 0) &&
    hasNext === (total > offset + limit ? true : complete ? false : null)
  );
}

function validCopiedSearchReply(message, op, id, scope, limit, validate) {
  const { originalStamps, matchCounts, window, ...result } = message.result ?? {};
  if (
    !Array.isArray(result.hits) ||
    !Array.isArray(originalStamps) ||
    originalStamps.length !== result.hits.length ||
    !originalStamps.every((stamp) => typeof stamp === "string" && /^[a-f0-9]{64}$/u.test(stamp))
  )
    return false;
  return (
    validate({ ...message, result }, op, id, scope, limit) &&
    (matchCounts === undefined || validMatchCounts(matchCounts, result.hits)) &&
    (window === undefined || validWindow(window, result, limit))
  );
}

export function streamedPracticalReply(profile = MD_SCALE_PROFILE) {
  if (![MD_SCALE_PROFILE, COPIED_CORPUS_PROFILE].includes(profile)) throw Error("REVOKED");
  const validate = bindReply(
    undefined,
    PRACTICAL_COORDINATES.basis,
    "verified",
    PRACTICAL_COORDINATES,
    profile === COPIED_CORPUS_PROFILE ? PRACTICAL_COORDINATES : SCALE_MARKDOWN_COORDINATES,
  );
  return (message, op, id, scope, limit) => {
    if (
      scope !== "restricted" ||
      !["search", "close"].includes(op) ||
      !sizeWithin(message, MAX_RESPONSE_BYTES)
    )
      return false;
    if (
      profile === COPIED_CORPUS_PROFILE &&
      op === "search" &&
      message?.ok === false &&
      isPropertyCode(message.error)
    )
      return (
        exact(message, ["v", "id", "ok", "error"]) && message.v === VERSION && message.id === id
      );
    if (profile !== COPIED_CORPUS_PROFILE || op !== "search" || message?.ok !== true)
      return validate(message, op, id, scope, limit);
    return validCopiedSearchReply(message, op, id, scope, limit, validate);
  };
}

export function restrictedPracticalObservedReply(sources) {
  validateMarkdownCatalog({ version: 1, sources }, SCALE_MARKDOWN_COORDINATES);
  return namedObservedReply(sources, PRACTICAL_COORDINATES, "verified", "restricted");
}
export function practicalMixedObservedReply(sources, mode) {
  return namedObservedReply(sources, PRACTICAL_COORDINATES, checkedMarkdownSearchMode(mode));
}
export function candidateMixedObservedReply(sources, mode = "strict") {
  checkedMarkdownSearchMode(mode);
  return namedObservedReply(sources, CANDIDATE_MIXED_COORDINATES, mode);
}
function namedObservedReply(sources, coordinates, mode, expectedScope = "public") {
  const rows = validateMarkdownCatalog({ version: 1, sources }, coordinates);
  const byId = new Map(
    rows.map(({ id, pathKey }) => [id, { id, pathKey, extension: extname(pathKey) }]),
  );
  const validate = bindReply(
    byId,
    coordinates.basis,
    mode,
    coordinates === PRACTICAL_COORDINATES || coordinates === CANDIDATE_MIXED_COORDINATES
      ? coordinates
      : coordinates === MIXED_COORDINATES,
  );
  return (message, op, id, scope, limit) =>
    scope === expectedScope &&
    ["search", "close"].includes(op) &&
    message !== null &&
    typeof message === "object" &&
    sizeWithin(message, MAX_RESPONSE_BYTES) &&
    validate(message, op, id, scope, limit);
}
