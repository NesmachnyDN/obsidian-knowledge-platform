import { isDeepStrictEqual } from "node:util";
import { MAX_SOURCES, lexicalReader } from "./lexical.mjs";
import { evidenceReference } from "./original-reference.mjs";
import { lstatSync } from "node:fs";
import { bindCurrentCoverage } from "./current-coverage.mjs";
import {
  bindOriginalResolver,
  validMarkdownReference,
  verifyOriginal,
  matchesMarkdown,
} from "./original-resolver.mjs";
import { bindFixtureWriter } from "./storage/shared-fixture-binding.mjs";
import {
  bindStorage,
  openLexicalStorage,
  openCandidateLexicalStorage,
  verifyLexicalStorage,
  verifyCandidateLexicalStorage,
  openScaleLexicalStorage,
  openPracticalStorage,
  verifyScaleLexicalStorage,
  verifyPracticalStorage,
  verifyPracticalLayout,
  scaleIdentityRows,
  projectScaleIdentityRows,
  transaction,
} from "./storage/lexical-storage.mjs";
import {
  MARKDOWN_COORDINATES,
  guardedCoordinates,
  SCALE_MARKDOWN_COORDINATES,
  PRACTICAL_COORDINATES,
  CANDIDATE_MIXED_COORDINATES,
  CANDIDATE_CORPUS_BYTES,
  corpusByteLimit,
  checkedPracticalEnvelope,
  BATCHED_PDF_SOURCE_BYTES,
} from "./source-coordinates.mjs";
import { MAX_SOURCE_BYTES } from "./source-primitives.mjs";
import { MD_SCALE_PROFILE, BATCHED_PDF_PROFILE } from "./extraction-profile.mjs";
import { exact } from "./evidence-shape.mjs";

const DIGEST = /^[0-9a-f]{64}$/u;
const GENERATION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

// One strict named-source index policy for both metadata reconciliation and current
// coverage. The latter runs in the same read transaction as eligible search.
export function bindNamedSources(db, scope, coordinates, envelope) {
  corpusByteLimit(coordinates, scope, envelope);
  const columns = "id,path_key AS pathKey,rev AS revision,profile,outcome,generation";
  const indexedSql = `SELECT ${columns} FROM source WHERE scope=? ORDER BY id LIMIT ?`;
  const indexed = db.prepare(indexedSql);
  const detail =
    coordinates === PRACTICAL_COORDINATES
      ? "CASE WHEN outcome IN ('failed','partial') THEN detail END AS detail"
      : "detail";
  const coverage = db.prepare(`SELECT ${columns},${detail} FROM source WHERE scope=? LIMIT ?`);
  const foreign = db.prepare("SELECT 1 FROM source WHERE scope<>? LIMIT 1");
  function checkRow(count, id, pathKey, revision, profile, generation) {
    if (
      count > MAX_SOURCES ||
      !coordinates.id(id) ||
      !coordinates.path(pathKey) ||
      profile !== coordinates.profile(pathKey) ||
      (coordinates === PRACTICAL_COORDINATES &&
        scope === "restricted" &&
        profile !== MD_SCALE_PROFILE) ||
      !DIGEST.test(revision) ||
      !GENERATION.test(generation)
    )
      throw Error("invalid-markdown-index");
  }
  const scale = guardedCoordinates(coordinates);
  function checkScopeAndBudget() {
    if (foreign.get(scope)) throw Error("invalid-markdown-index");
    if (coordinates === CANDIDATE_MIXED_COORDINATES) {
      const bad = db.prepare(
        "SELECT 1 FROM source WHERE typeof(bytes)<>'integer' OR bytes<0 OR bytes>CASE WHEN profile=? THEN ? ELSE ? END OR (outcome='pending' AND bytes<>0) LIMIT 1",
      );
      const total = db.prepare("SELECT coalesce(sum(bytes),0) AS total FROM source").get().total;
      if (
        bad.get(BATCHED_PDF_PROFILE, BATCHED_PDF_SOURCE_BYTES, MAX_SOURCE_BYTES) ||
        !Number.isSafeInteger(total) ||
        total > CANDIDATE_CORPUS_BYTES
      )
        throw Error("invalid-markdown-index");
    }
  }
  function* checked(query, scaleRows = scaleIdentityRows) {
    checkScopeAndBudget();
    let count = 0;
    for (const row of scale
      ? scaleRows(db, scope, coordinates === PRACTICAL_COORDINATES, envelope)
      : query.iterate(scope, MAX_SOURCES + 1)) {
      checkRow(++count, row.id, row.pathKey, row.revision, row.profile, row.generation);
      yield row;
    }
  }
  function eligibleIds(admitted) {
    checkScopeAndBudget();
    // Eligibility is a set. Scan the source table without UUID ordering;
    // canonical FTS ranking supplies the ordering of disclosed hits.
    // Bound the bytes materialized by the bulk metadata scan even for malformed
    // rows. The canonical coordinate and digest checks below still validate
    // every row; oversized metadata is refused (or ineligible for outcome).
    // Allow twice the UTF-8 byte limit for SQLite databases encoded as UTF-16.
    const rows = db.prepare(`SELECT
      CASE WHEN octet_length(id)<=72 THEN id END,
      CASE WHEN octet_length(path_key)<=2048 THEN path_key END,
      CASE WHEN octet_length(rev)<=128 THEN rev END,
      CASE WHEN octet_length(profile)<=128 THEN profile END,
      CASE WHEN octet_length(outcome)<=16 THEN outcome END,
      CASE WHEN octet_length(generation)<=72 THEN generation END
      FROM source WHERE scope=? LIMIT ?`);
    rows.setReturnArrays(true);
    const eligible = new Set();
    let count = 0;
    for (const [id, pathKey, revision, profile, outcome, generation] of rows.all(
      scope,
      MAX_SOURCES + 1,
    )) {
      checkRow(++count, id, pathKey, revision, profile, generation);
      if (admitted.get(id) === pathKey && (outcome === "complete" || outcome === "partial"))
        eligible.add(id);
    }
    return eligible;
  }
  // Same-connection writes preserve the validated invariant. Other connections
  // invalidate this proof, including peers opened while the index was empty.
  const version = db.prepare("PRAGMA data_version");
  let validatedVersion;
  function verifyWrite() {
    if (coordinates === PRACTICAL_COORDINATES) verifyPracticalStorage(db);
    else if (scale) verifyScaleLexicalStorage(db);
    const current = version.get().data_version;
    if (current === validatedVersion) return;
    if (coordinates === PRACTICAL_COORDINATES) verifyPracticalLayout(db);
    for (const _row of checked(indexed)) {
      // Exhaust the strict validator without materializing another catalogue.
    }
    validatedVersion = current;
  }
  function readSnapshot(work) {
    const before = version.get().data_version;
    try {
      const result = transaction(
        db,
        () => {
          verifyWrite();
          return work();
        },
        true,
      );
      if (version.get().data_version !== before) throw Error("evidence-unavailable");
      return result;
    } catch (error) {
      validatedVersion = undefined;
      throw error;
    }
  }
  return {
    verifyWrite,
    readSnapshot,
    indexed: () =>
      scale
        ? readSnapshot(() => [...checked(indexed, projectScaleIdentityRows)])
        : [...checked(indexed)],
    coverage: () => (scale ? coverage.all(scope, MAX_SOURCES + 1) : [...checked(coverage)]),
    eligibleIds,
  };
}

// Candidate ranking is against the committed index, not a physical corpus
// observation. The only returned evidence has passed the original resolver.
export function bindVerifiedCandidates(db, storage, scope, markdown, resolve, coordinates) {
  const version = db.prepare("PRAGMA data_version");
  return (admitted, query, readSource, verifyOriginals, withSpan = false) => {
    if (
      !(admitted instanceof Map) ||
      admitted.size > MAX_SOURCES ||
      !exact(query, ["term", "predicate", "limit"])
    )
      throw Error("invalid-candidate-request");
    const before = version.get().data_version;
    const practical = coordinates === PRACTICAL_COORDINATES;
    const rank = () => {
      const current = version.get().data_version;
      if (current !== before) throw Error("evidence-unavailable");
      const eligible = practical ? undefined : markdown.eligibleIds(admitted, current);
      const reader = lexicalReader(
        storage,
        (entry) =>
          entry.scope === scope &&
          (practical ? admitted.get(entry.id) === entry.pathKey : eligible.has(entry.id)),
        coordinates,
      );
      const candidates = reader.search(query.term, query.predicate, query.limit, withSpan);
      if (version.get().data_version !== current) throw Error("evidence-unavailable");
      return candidates;
    };
    const candidates = practical ? markdown.readSnapshot(rank) : transaction(db, rank, true);
    const hits = practical
      ? verifyPracticalCandidates(candidates, readSource)
      : resolveCandidates(candidates, admitted, readSource, resolve);
    verifyOriginals?.();
    if (version.get().data_version !== before) throw Error("evidence-unavailable");
    return { hits, withheld: candidates.length - hits.length };
  };
}

function verifyPracticalCandidates(candidates, readSource) {
  const sources = Map.groupBy(candidates, (hit) => hit.sourceId);
  const accepted = new Set();
  for (const group of sources.values()) {
    try {
      const raw = verifyOriginal(group[0], readSource);
      for (const hit of group) {
        if (hit.profile !== MD_SCALE_PROFILE || matchesMarkdown(raw, hit)) accepted.add(hit);
      }
    } catch (error) {
      if (error.message !== "evidence-unavailable" && error.code !== "ENOENT") throw error;
    }
  }
  return candidates.filter((hit) => accepted.has(hit));
}

function resolveCandidates(candidates, admitted, readSource, resolve) {
  const hits = [];
  for (const candidate of candidates) {
    const { sourceId, sourcePath } = candidate;
    if (admitted.get(sourceId) !== sourcePath) throw Error("invalid-markdown-index");
    try {
      const selected = (path, max) => {
        if (path !== sourcePath) throw Error("invalid-markdown-index");
        return readSource(path, max);
      };
      selected.digest = (path) => {
        if (path !== sourcePath) throw Error("invalid-markdown-index");
        return readSource.digest(path);
      };
      const hit = resolve(evidenceReference(candidate), selected);
      if (!isDeepStrictEqual(hit, candidate)) throw Error("invalid-markdown-index");
      hits.push(hit);
    } catch (error) {
      if (error.message !== "evidence-unavailable" && error.code !== "ENOENT") throw error;
    }
  }
  return hits;
}

function verifiedEligibility(db, scope, markdown, admission, candidate) {
  let proof;
  return {
    eligibleIds(_admitted, version) {
      if (proof?.version !== version) {
        (candidate ? verifyCandidateLexicalStorage : verifyLexicalStorage)(db);
        verifyNamedReadStorage(db, scope);
        proof = { version, ids: markdown.eligibleIds(admission) };
      }
      return proof.ids;
    },
  };
}

function verifyNamedReadStorage(db, scope) {
  bindFixtureWriter(db, scope, false, undefined);
  if (db.prepare("PRAGMA journal_mode").get().journal_mode !== "wal")
    throw Error("invalid-markdown-index");
}

export function namedStorageOpener(coordinates) {
  if (coordinates === PRACTICAL_COORDINATES) return openPracticalStorage;
  if (coordinates === SCALE_MARKDOWN_COORDINATES) return openScaleLexicalStorage;
  if (coordinates === CANDIDATE_MIXED_COORDINATES) return openCandidateLexicalStorage;
  return openLexicalStorage;
}

export function readNamedView(path, scope, coordinates, admission, practicalOwner = false, grant) {
  const envelope = checkedPracticalEnvelope(path, scope, grant);
  corpusByteLimit(coordinates, scope, envelope);
  if (!["public", "restricted"].includes(scope)) throw Error("invalid-scope");
  if (typeof path !== "string" || !path.endsWith(".sqlite") || !lstatSync(path).isFile())
    throw Error("invalid-fixture-db-path");
  const candidate = coordinates === CANDIDATE_MIXED_COORDINATES;
  const scale = guardedCoordinates(coordinates);
  const opener = namedStorageOpener(coordinates);
  const db = opener(path, false, {
    readOnly: true,
  });
  try {
    verifyNamedReadStorage(db, scope);
    const markdown = bindNamedSources(db, scope, coordinates, envelope);
    const mdOnly = coordinates === MARKDOWN_COORDINATES;
    const storage = bindStorage(db, scale);
    if (scale) {
      markdown.readSnapshot(() => {});
      const operations =
        coordinates === PRACTICAL_COORDINATES && (practicalOwner || admission)
          ? bindPracticalNamedReads(db, storage, scope, coordinates, markdown)
          : bindReadOperations(db, storage, scope, undefined, coordinates, markdown);
      return { ...operations, close: () => db.close() };
    }
    const { current, resolve } = bindReadOperations(
      db,
      storage,
      scope,
      undefined,
      coordinates,
      markdown,
    );
    return {
      current,
      verifiedCandidates: bindVerifiedCandidates(
        db,
        storage,
        scope,
        admission ? verifiedEligibility(db, scope, markdown, admission, candidate) : markdown,
        resolve,
        coordinates,
      ),
      resolve(reference, readSource) {
        if (mdOnly && !validMarkdownReference(reference, coordinates))
          throw Error("invalid-evidence-reference");
        markdown.indexed();
        return resolve(reference, readSource);
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

export function bindReadOperations(db, storage, scope, boundWriter, coordinates, markdown) {
  const read = lexicalReader(storage, (entry) => entry.scope === scope, coordinates);
  if (guardedCoordinates(coordinates)) {
    return {
      search: (...args) => markdown.readSnapshot(() => read.search(...args)),
      describe: (id) => markdown.readSnapshot(() => read.describe(id)),
      selected: (id, unit) => markdown.readSnapshot(() => read.selected(id, unit)),
    };
  }
  return {
    ...read,
    resolve: bindOriginalResolver(db, storage, read, boundWriter, coordinates),
    current: bindCurrentCoverage(db, storage, scope, boundWriter, coordinates, markdown?.coverage),
  };
}

export function bindPracticalCoverage(db, storage, scope, coordinates, markdown) {
  return bindCurrentCoverage(
    db,
    storage,
    scope,
    undefined,
    coordinates,
    markdown.coverage,
    markdown.readSnapshot,
  );
}

function bindPracticalNamedReads(db, storage, scope, coordinates, markdown) {
  const read = lexicalReader(storage, (entry) => entry.scope === scope, coordinates);
  return {
    current: bindPracticalCoverage(db, storage, scope, coordinates, markdown),
    resolve: bindOriginalResolver(db, storage, read, undefined, coordinates, markdown.readSnapshot),
    verifiedCandidates: bindVerifiedCandidates(
      db,
      storage,
      scope,
      markdown,
      undefined,
      coordinates,
    ),
  };
}
