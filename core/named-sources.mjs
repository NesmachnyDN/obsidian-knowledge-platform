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
  const indexed = db.prepare(`SELECT ${columns} FROM source WHERE scope=? ORDER BY id LIMIT ?`);
  const coverage = db.prepare(`SELECT ${columns},detail FROM source WHERE scope=? LIMIT ?`);
  const foreign = db.prepare("SELECT 1 FROM source WHERE scope<>? LIMIT 1");
  function* checked(query) {
    if (foreign.get(scope)) throw Error("invalid-markdown-index");
    let count = 0;
    for (const row of query.iterate(scope, MAX_SOURCES + 1)) {
      if (
        ++count > MAX_SOURCES ||
        !coordinates.id(row.id) ||
        !coordinates.path(row.pathKey) ||
        row.profile !== coordinates.profile(row.pathKey) ||
        !DIGEST.test(row.revision) ||
        !GENERATION.test(row.generation)
      )
        throw Error("invalid-markdown-index");
      yield row;
    }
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
    indexedRows: () => checked(indexed),
  };
}

// Candidate ranking is against the committed index, not a physical corpus
// observation. The only returned evidence has passed the original resolver.
export function bindVerifiedCandidates(db, storage, scope, markdown, resolve, coordinates) {
  const version = db.prepare("PRAGMA data_version");
  return (admitted, query, readSource) => {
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
      const eligible = new Set();
      for (const row of markdown.indexedRows())
        if (admitted.get(row.id) === row.pathKey && ["complete", "partial"].includes(row.outcome))
          eligible.add(row.id);
      const reader = lexicalReader(
        storage,
        (entry) => entry.scope === scope && eligible.has(entry.id),
        coordinates,
      );
      candidates = reader.search(query.term, query.predicate, query.limit);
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
    if (version.get().data_version !== before) throw Error("evidence-unavailable");
    return { hits, withheld: candidates.length - hits.length };
  };
}
