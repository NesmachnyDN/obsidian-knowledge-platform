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
export function bindIdentityPageFilter(ready, findPath) {
  return (entries) => {
    if (!Array.isArray(entries) || entries.length > MAX_MARKDOWN_BATCH)
      throw Error("invalid-catalog-proof");
    ready();
    const admitted = entries.filter(({ id, pathKey }) => {
      const found = findPath(id);
      return found !== undefined && found === pathKey;
    });
    ready();
    return admitted;
  };
}
