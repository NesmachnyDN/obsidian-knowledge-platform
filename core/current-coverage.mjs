// Plan-relative freshness, not physical discovery or a second canonical store.
import { exact } from "./evidence-shape.mjs";
import { MD_PROFILE, PDF_PROFILE, DOCX_PROFILE } from "./extraction-profile.mjs";
import { lexicalReader, MAX_SOURCES } from "./lexical.mjs";
import { FIXTURE_COORDINATES } from "./source-coordinates.mjs";

const profiles = new Set([MD_PROFILE, PDF_PROFILE, DOCX_PROFILE, null]);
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

function checkedPlan(plan, coordinates) {
  const named = coordinates !== FIXTURE_COORDINATES;
  if (
    !exact(plan, ["sources", "excluded"]) ||
    !Array.isArray(plan.sources) ||
    !currentCountsWithinBounds(plan.sources.length, plan.excluded, named ? plan.sources.length : 0)
  )
    throw Error("invalid-current-plan");
  const ids = new Set(),
    paths = new Set();
  let absent = 0;
  const sources = Array.from(plan.sources, (entry) => {
    if (
      !exact(entry, ["id", "pathKey", "revision", "profile"]) ||
      !coordinates.id(entry.id) ||
      !coordinates.path(entry.pathKey) ||
      (entry.revision !== null &&
        (typeof entry.revision !== "string" || !/^[0-9a-f]{64}$/u.test(entry.revision))) ||
      !profiles.has(entry.profile) ||
      (coordinates.profile && coordinates.profile(entry.pathKey) !== entry.profile) ||
      ids.has(entry.id) ||
      paths.has(entry.pathKey)
    )
      throw Error("invalid-current-source");
    ids.add(entry.id);
    paths.add(entry.pathKey);
    if (entry.revision === null) absent++;
    return { ...entry };
  });
  if (named && !currentCountsWithinBounds(sources.length, plan.excluded, absent))
    throw Error("invalid-current-plan");
  return { sources, excluded: plan.excluded, ids };
}

function reasonCode(value) {
  return typeof value === "string" && /^[a-z][a-z0-9-]{0,63}$/u.test(value);
}

function diagnostics(row) {
  const { reason, reasons } = JSON.parse(row.detail);
  if (reasonCode(reason) && reasons === undefined) return { reason };
  if (
    reason === undefined &&
    Array.isArray(reasons) &&
    reasons.length > 0 &&
    reasons.length <= 16 &&
    reasons.every(reasonCode)
  )
    return { reasons };
  throw Error("invalid-current-diagnostics");
}

function classify(entry, row) {
  if (entry.profile === null)
    return {
      outcome: "unsupported",
      freshness: row ? "stale" : "unverified",
      reason: "no-supported-profile",
    };
  if (entry.revision === null)
    return { outcome: "pending", freshness: "unverified", reason: "revision-unverified" };
  if (!row) return { outcome: "pending", freshness: "unverified", reason: "index-missing" };
  if (
    row.revision !== entry.revision ||
    row.pathKey !== entry.pathKey ||
    row.profile !== entry.profile
  )
    return { outcome: "pending", freshness: "stale", reason: "identity-mismatch" };
  if (row.outcome === "pending")
    return { outcome: "pending", freshness: "unverified", reason: "processing-pending" };
  if (!["complete", "partial", "empty", "failed"].includes(row.outcome))
    throw Error("invalid-current-outcome");
  return {
    outcome: row.outcome,
    freshness: "current",
    ...(["partial", "failed"].includes(row.outcome) ? diagnostics(row) : {}),
  };
}

export function completeWithinPlan(planned, unplanned, outcomes, freshness) {
  return (
    planned > 0 &&
    unplanned === 0 &&
    outcomes.complete + outcomes.empty === planned &&
    freshness.current === planned
  );
}

function summarize(plan, rows, basis, includeSources) {
  const indexed = new Map();
  let unplanned = 0;
  for (const row of rows) {
    indexed.set(row.id, row);
    if (!plan.ids.has(row.id)) unplanned++;
  }
  const counts = Object.fromEntries(CURRENT_OUTCOMES.map((outcome) => [outcome, 0]));
  const fresh = Object.fromEntries(CURRENT_FRESHNESS.map((state) => [state, 0]));
  const eligible = new Set();
  const sources = [];
  for (const entry of plan.sources) {
    const status = classify(entry, indexed.get(entry.id));
    counts[status.outcome]++;
    fresh[status.freshness]++;
    if (status.freshness === "current" && ["complete", "partial"].includes(status.outcome))
      eligible.add(entry.id);
    if (includeSources) sources.push({ ...entry, ...status });
  }
  return {
    sources,
    eligible,
    summary: {
      basis,
      planned: plan.sources.length,
      excluded: plan.excluded,
      unplanned,
      outcomes: counts,
      freshness: fresh,
      completeWithinPlan: completeWithinPlan(plan.sources.length, unplanned, counts, fresh),
    },
  };
}

export function bindCurrentCoverage(
  db,
  storage,
  scope,
  boundWriter,
  coordinates = FIXTURE_COORDINATES,
  readRows,
) {
  if (!readRows) {
    const rows = db.prepare(
      "SELECT id,path_key AS pathKey,rev AS revision,profile,outcome,detail FROM source WHERE scope=?",
    );
    readRows = () => rows.all(scope);
  }
  return (input, query = null) => {
    if (boundWriter) throw Error("invalid-binding");
    const plan = checkedPlan(input, coordinates);
    if (query !== null && !exact(query, ["term", "predicate", "limit"]))
      throw Error("invalid-current-query");
    db.exec("BEGIN");
    try {
      const { sources, eligible, summary } = summarize(
        plan,
        readRows(),
        coordinates.basis,
        query === null,
      );
      if (query === null) return { summary, sources };
      const read = lexicalReader(
        storage,
        (entry) => entry.scope === scope && eligible.has(entry.id),
        coordinates,
      );
      return { summary, hits: read.search(query.term, query.predicate, query.limit) };
    } finally {
      db.exec("ROLLBACK");
    }
  };
}
