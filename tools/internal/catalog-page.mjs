// Bounded reads of the existing sealed catalogue identity proof.
import { MAX_MARKDOWN_BATCH } from "../../core/source-coordinates.mjs";

export function identityPages(db, check, table) {
  const page = db.prepare(
    `SELECT id,path_key AS pathKey FROM temp.${table} WHERE path_key>? ORDER BY path_key LIMIT ?`,
  );
  return function* () {
    let after = "";
    for (;;) {
      check();
      const rows = page.all(after, MAX_MARKDOWN_BATCH);
      if (!rows.length) return;
      after = rows.at(-1).pathKey;
      yield* rows;
    }
  };
}

// Check the same physical authority at both ends of a bounded page.
export function bindIdentityPageFilter(db, table, ready, validId) {
  const placeholders = Array(MAX_MARKDOWN_BATCH).fill("?").join(",");
  const lookup = db.prepare(
    `SELECT id,path_key AS pathKey FROM temp.${table} WHERE id IN (${placeholders})`,
  );
  return (entries) => {
    if (!Array.isArray(entries) || entries.length > MAX_MARKDOWN_BATCH)
      throw Error("invalid-catalog-proof");
    ready();
    const ids = entries.map(({ id }) => {
      if (!validId(id)) throw Error("invalid-markdown-catalog");
      return id;
    });
    const rows = new Map(
      lookup
        .all(...ids, ...Array(MAX_MARKDOWN_BATCH - ids.length).fill(null))
        .map(({ id, pathKey }) => [id, pathKey]),
    );
    const admitted = entries.filter(({ id, pathKey }) => rows.has(id) && rows.get(id) === pathKey);
    ready();
    return admitted;
  };
}
