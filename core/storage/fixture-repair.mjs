import { transaction } from "./lexical-storage.mjs";

function checkTable(db, table) {
  // Only fixed canonical tables, never a caller-provided identifier.
  const rows = db.prepare(`PRAGMA integrity_check('${table}')`).all();
  if (rows.length !== 1 || rows[0].integrity_check !== "ok")
    throw Error("canonical-integrity-failed");
}

// Explicit maintenance of a single-scope, unbound, owned synthetic index.
// An FTS rebuild reuses canonical evidence; no original reads or parsing.
export function bindFixtureMaintenance(db, scope, boundWriter, fence) {
  function checkIntegrity() {
    db.exec("INSERT INTO lexical(lexical,rank) VALUES('integrity-check',1)");
    return db.prepare("PRAGMA integrity_check").get().integrity_check === "ok";
  }
  function integrity() {
    if (!fence) return checkIntegrity();
    return transaction(db, () => {
      fence();
      return checkIntegrity();
    });
  }
  function repair() {
    if (boundWriter) throw Error("invalid-binding");
    return transaction(db, () => {
      fence?.();
      if (db.prepare("SELECT 1 FROM source WHERE scope<>? OR outcome='pending' LIMIT 1").get(scope))
        throw Error("repair-not-quiescent");
      checkTable(db, "source");
      checkTable(db, "evidence");
      if (db.prepare("PRAGMA foreign_key_check").get()) throw Error("canonical-integrity-failed");
      db.exec("INSERT INTO lexical(lexical) VALUES('rebuild')");
      db.exec("INSERT INTO lexical(lexical,rank) VALUES('integrity-check',1)");
      const rows = db.prepare("PRAGMA integrity_check").all();
      if (rows.length !== 1 || rows[0].integrity_check !== "ok")
        throw Error("index-integrity-failed");
      return true;
    });
  }
  return { integrity, repair };
}
