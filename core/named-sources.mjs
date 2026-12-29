import { isDeepStrictEqual } from "node:util";
import { MAX_SOURCES, lexicalReader } from "./lexical.mjs";
import {
  PropertyQueryError,
  propertyOutcome,
  prepareOwnedPropertyMemo,
} from "./property-query.mjs";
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
  MAX_MARKDOWN_BATCH,
  guardedCoordinates,
  SCALE_MARKDOWN_COORDINATES,
  PRACTICAL_COORDINATES,
  CANDIDATE_MIXED_COORDINATES,
  CANDIDATE_CORPUS_BYTES,
  corpusByteLimit,
  checkedPracticalEnvelope,
  checkedRestrictedOwner,
  checkOwnerConnection,
  BATCHED_PDF_SOURCE_BYTES,
} from "./source-coordinates.mjs";
import { MAX_SOURCE_BYTES } from "./source-primitives.mjs";
import { MD_SCALE_PROFILE, BATCHED_PDF_PROFILE } from "./extraction-profile.mjs";
import { exact } from "./evidence-shape.mjs";

const DIGEST = /^[0-9a-f]{64}$/u;
const GENERATION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

function restrictedProfileDenied(restricted, owner, profile) {
  return restricted && !owner?.mixed && profile !== MD_SCALE_PROFILE;
}

// One strict named-source index policy for both metadata reconciliation and current
// coverage. The latter runs in the same read transaction as eligible search.
export function bindNamedSources(db, scope, coordinates, envelope, owner) {
  checkOwnerConnection(db, owner);
  corpusByteLimit(coordinates, scope, envelope);
  const columns = "id,path_key AS pathKey,rev AS revision,profile,outcome,generation";
  const indexed = db.prepare(`SELECT ${columns} FROM source WHERE scope=? ORDER BY id LIMIT ?`);
  const detail =
    coordinates === PRACTICAL_COORDINATES
      ? "CASE WHEN outcome IN ('failed','partial') THEN detail END AS detail"
      : "detail";
  const coverage = db.prepare(`SELECT ${columns},${detail} FROM source WHERE scope=? LIMIT ?`);
  const restricted = coordinates === PRACTICAL_COORDINATES && scope === "restricted";
  const page =
    restricted &&
    db.prepare(
      `SELECT ${columns},${detail} FROM source WHERE scope=? AND id>? ORDER BY id LIMIT ?`,
    );
  const one =
    restricted && db.prepare(`SELECT ${columns},${detail} FROM source WHERE scope=? AND id=?`);
  const foreign = db.prepare("SELECT 1 FROM source WHERE scope<>? LIMIT 1");
  function checkRow(count, id, pathKey, revision, profile, generation) {
    if (
      (!owner && count > MAX_SOURCES) ||
      !coordinates.id(id) ||
      !coordinates.path(pathKey) ||
      profile !== coordinates.profile(pathKey) ||
      restrictedProfileDenied(restricted, owner, profile) ||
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
      ? scaleRows(db, scope, coordinates === PRACTICAL_COORDINATES, envelope, owner)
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
    let verified = false;
    try {
      const result = transaction(
        db,
        () => {
          verifyWrite();
          verified = true;
          return work();
        },
        true,
      );
      if (version.get().data_version !== before) throw Error("evidence-unavailable");
      return result;
    } catch (error) {
      // A rolled-back read callback (including work-window expiry) does not
      // invalidate a successful same-version proof. Guarded claim cleanup
      // can reuse it without starting new, expired validation work.
      if (!verified || version.get().data_version !== before) validatedVersion = undefined;
      throw error;
    }
  }
  function visitIndexed(visit) {
    return readSnapshot(() => {
      let after = "";
      for (;;) {
        const rows = page.all(scope, after, MAX_MARKDOWN_BATCH);
        if (!rows.length) return;
        after = rows.at(-1).id;
        for (const row of rows) visit(row);
      }
    });
  }
  return {
    owner,
    verifyWrite,
    readSnapshot,
    ...(restricted
      ? {
          indexedPage: (after) => readSnapshot(() => page.all(scope, after, MAX_MARKDOWN_BATCH)),
          indexedBatch: (ids) => {
            if (
              !Array.isArray(ids) ||
              ids.length > MAX_MARKDOWN_BATCH ||
              !ids.every(coordinates.id)
            )
              throw Error("invalid-markdown-batch");
            return readSnapshot(() => ids.map((id) => one.get(scope, id)));
          },
          visitIndexed,
        }
      : {}),
    indexed: () =>
      scale
        ? readSnapshot(() => [...checked(indexed, projectScaleIdentityRows)])
        : [...checked(indexed)],
    coverage: () => (scale ? coverage.all(scope, MAX_SOURCES + 1) : [...checked(coverage)]),
    eligibleIds,
  };
}

function checkCandidateRequest(markdown, admitted, query) {
  if (
    (markdown.owner
      ? admitted !== markdown.owner.admission
      : !(admitted instanceof Map) || admitted.size > MAX_SOURCES) ||
    (!exact(query, ["term", "predicate", "limit"]) &&
      !exact(query, ["term", "predicate", "limit", "selection"]))
  )
    throw Error("invalid-candidate-request");
}

// Candidate ranking is against the committed index, not a physical corpus
// observation. The only returned evidence has passed the original resolver.
export function bindVerifiedCandidates(db, storage, scope, markdown, resolve, coordinates) {
  const version = db.prepare("PRAGMA data_version");
  // At most one successful type derivation, from this read-only owner and
  // validated SQLite version. No source property values or query hits retained.
  let propertyMemo;
  return (admitted, query, readSource, verifyOriginals, withSpan = false) => {
    const previousMemo = propertyMemo;
    propertyMemo = undefined;
    checkCandidateRequest(markdown, admitted, query);
    const before = version.get().data_version;
    const practical = coordinates === PRACTICAL_COORDINATES;
    const owned = practical && markdown.owner;
    const memo = owned ? prepareOwnedPropertyMemo(previousMemo, before, admitted) : undefined;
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
        markdown.owner,
        owned
          ? (entries) => admitted.filterPage(entries.filter((entry) => entry.scope === scope))
          : undefined,
        memo?.resolve,
      );
      const selected = reader.search(
        query.term,
        query.predicate,
        query.limit,
        withSpan,
        query.selection ?? null,
      );
      const candidates = selected.hits ?? selected;
      const counts =
        practical && withSpan && query.selection?.kind === "sources"
          ? reader.phraseCounts(query.term, candidates)
          : null;
      if (version.get().data_version !== current) throw Error("evidence-unavailable");
      return { candidates, counts, window: selected.window };
    };
    const ranked = propertyOutcome(
      () => (practical ? markdown.readSnapshot(rank) : transaction(db, rank, true)),
      query.predicate?.type === "auto",
    );
    if (ranked instanceof PropertyQueryError) {
      verifyOriginals?.();
      if (version.get().data_version !== before) throw Error("evidence-unavailable");
      throw ranked;
    }
    const { candidates, counts, window } = ranked;
    const hits = practical
      ? verifyPracticalCandidates(candidates, readSource)
      : resolveCandidates(candidates, admitted, readSource, resolve);
    verifyOriginals?.();
    if (version.get().data_version !== before) throw Error("evidence-unavailable");
    propertyMemo = memo?.accepted();
    return {
      hits,
      withheld: candidates.length - hits.length,
      ...(window ? { window } : {}),
      ...(counts
        ? { matchCounts: hits.map(({ sourceId }) => ({ sourceId, ...counts.get(sourceId) })) }
        : {}),
    };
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

function validateNamedReadPath(path, scope) {
  if (!["public", "restricted"].includes(scope)) throw Error("invalid-scope");
  if (typeof path !== "string" || !path.endsWith(".sqlite") || !lstatSync(path).isFile())
    throw Error("invalid-fixture-db-path");
}

export function readNamedView(
  path,
  scope,
  coordinates,
  admission,
  practicalOwner = false,
  grant,
  restrictedGrant,
) {
  const owner = checkedRestrictedOwner(path, scope, coordinates, restrictedGrant);
  if (owner && (!practicalOwner || admission !== undefined))
    throw Error("invalid-restricted-owner");
  const envelope = checkedPracticalEnvelope(path, scope, grant);
  corpusByteLimit(coordinates, scope, envelope);
  validateNamedReadPath(path, scope);
  const candidate = coordinates === CANDIDATE_MIXED_COORDINATES;
  const scale = guardedCoordinates(coordinates);
  const opener = namedStorageOpener(coordinates);
  const db = opener(path, false, {
    readOnly: true,
    verifyOpen: owner?.authority.checkCoordinates,
  });
  try {
    verifyNamedReadStorage(db, scope);
    owner?.attach(db);
    const markdown = bindNamedSources(db, scope, coordinates, envelope, owner);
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
    ...(markdown.owner
      ? {}
      : { current: bindPracticalCoverage(db, storage, scope, coordinates, markdown) }),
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
