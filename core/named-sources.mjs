import { MAX_SOURCES } from "./lexical.mjs";

const DIGEST = /^[0-9a-f]{64}$/u;
const GENERATION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

// One strict named-source index policy for both metadata reconciliation and current
// coverage. The latter runs in the same read transaction as eligible search.
export function bindNamedSources(db, scope, coordinates) {
  const columns = "id,path_key AS pathKey,rev AS revision,profile,outcome,generation";
  const indexed = db.prepare(`SELECT ${columns} FROM source WHERE scope=? ORDER BY id LIMIT ?`);
  const coverage = db.prepare(`SELECT ${columns},detail FROM source WHERE scope=? LIMIT ?`);
  const foreign = db.prepare("SELECT 1 FROM source WHERE scope<>? LIMIT 1");
  function checkScope() {
    if (foreign.get(scope)) throw Error("invalid-markdown-index");
  }
  function checkRow(row) {
    if (
      !coordinates.id(row.id) ||
      !coordinates.path(row.pathKey) ||
      row.profile !== coordinates.profile(row.pathKey) ||
      !DIGEST.test(row.revision) ||
      !GENERATION.test(row.generation)
    )
      throw Error("invalid-markdown-index");
  }
  function* checked(query) {
    checkScope();
    let count = 0;
    for (const row of query.iterate(scope, MAX_SOURCES + 1)) {
      if (++count > MAX_SOURCES) throw Error("invalid-markdown-index");
      checkRow(row);
      yield row;
    }
  }
  function checkedCoverage() {
    checkScope();
    const rows = coverage.all(scope, MAX_SOURCES + 1);
    if (rows.length > MAX_SOURCES) throw Error("invalid-markdown-index");
    for (const row of rows) checkRow(row);
    return rows;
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
    coverage: checkedCoverage,
    indexedRows: () => checked(indexed),
  };
}
