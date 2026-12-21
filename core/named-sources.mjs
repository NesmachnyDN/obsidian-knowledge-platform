import { isDeepStrictEqual } from "node:util";
import { MAX_SOURCES, lexicalReader } from "./lexical.mjs";
import { evidenceReference } from "./original-reference.mjs";
import { exact } from "./evidence-shape.mjs";

const DIGEST = /^[0-9a-f]{64}$/u;
const GENERATION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

// One strict named-source index policy for both metadata reconciliation and current
// coverage. The latter runs in the same read transaction as eligible search.
export function bindNamedSources(db, scope, coordinates) {
  const columns = "id,path_key AS pathKey,rev AS revision,profile,outcome,generation";
  const indexedSql = `SELECT ${columns} FROM source WHERE scope=? ORDER BY id LIMIT ?`;
  const indexed = db.prepare(indexedSql);
  const coverage = db.prepare(`SELECT ${columns},detail FROM source WHERE scope=? LIMIT ?`);
  const foreign = db.prepare("SELECT 1 FROM source WHERE scope<>? LIMIT 1");
  function checkRow(count, id, pathKey, revision, profile, generation) {
    if (
      count > MAX_SOURCES ||
      !coordinates.id(id) ||
      !coordinates.path(pathKey) ||
      profile !== coordinates.profile(pathKey) ||
      !DIGEST.test(revision) ||
      !GENERATION.test(generation)
    )
      throw Error("invalid-markdown-index");
  }
  function* checked(query) {
    if (foreign.get(scope)) throw Error("invalid-markdown-index");
    let count = 0;
    for (const row of query.iterate(scope, MAX_SOURCES + 1)) {
      checkRow(++count, row.id, row.pathKey, row.revision, row.profile, row.generation);
      yield row;
    }
  }
  function eligibleIds(admitted) {
    if (foreign.get(scope)) throw Error("invalid-markdown-index");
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
    const current = version.get().data_version;
    if (current === validatedVersion) return;
    for (const _row of checked(indexed)) {
      // Exhaust the strict validator without materializing another catalogue.
    }
    validatedVersion = current;
  }
  return {
    verifyWrite,
    indexed: () => [...checked(indexed)],
    coverage: () => [...checked(coverage)],
    eligibleIds,
  };
}

// Candidate ranking is against the committed index, not a physical corpus
// observation. The only returned evidence has passed the original resolver.
export function bindVerifiedCandidates(db, storage, scope, markdown, resolve, coordinates) {
  const version = db.prepare("PRAGMA data_version");
  return (admitted, query, readSource, verifyOriginals) => {
    if (
      !(admitted instanceof Map) ||
      admitted.size > MAX_SOURCES ||
      !exact(query, ["term", "predicate", "limit"])
    )
      throw Error("invalid-candidate-request");
    const before = version.get().data_version;
    let candidates;
    db.exec("BEGIN");
    try {
      const current = version.get().data_version;
      if (current !== before) throw Error("evidence-unavailable");
      const eligible = markdown.eligibleIds(admitted, current);
      const reader = lexicalReader(
        storage,
        (entry) => entry.scope === scope && eligible.has(entry.id),
        coordinates,
      );
      candidates = reader.search(query.term, query.predicate, query.limit);
      if (version.get().data_version !== current) throw Error("evidence-unavailable");
    } finally {
      db.exec("ROLLBACK");
    }
    const hits = [];
    for (const candidate of candidates) {
      const { sourceId, sourcePath } = candidate;
      if (admitted.get(sourceId) !== sourcePath) throw Error("invalid-markdown-index");
      try {
        const hit = resolve(evidenceReference(candidate), (path, max) => {
          if (path !== sourcePath) throw Error("invalid-markdown-index");
          return readSource(path, max);
        });
        if (!isDeepStrictEqual(hit, candidate)) throw Error("invalid-markdown-index");
        hits.push(hit);
      } catch (error) {
        if (error.message !== "evidence-unavailable" && error.code !== "ENOENT") throw error;
      }
    }
    // A later candidate read could otherwise invalidate an earlier hit or its
    // ranking/Properties snapshot through a concurrent index commit.
    verifyOriginals?.();
    if (version.get().data_version !== before) throw Error("evidence-unavailable");
    return { hits, withheld: candidates.length - hits.length };
  };
}
