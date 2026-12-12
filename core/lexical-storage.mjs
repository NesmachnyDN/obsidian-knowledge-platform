import { DatabaseSync } from "node:sqlite";

import { storageLocator } from "./evidence-locator.mjs";
import { DOCX_PROFILE, MD_PROFILE, PDF_PROFILE } from "./extraction-profile.mjs";

const FORMAT_ID = 0x4f4b5031;
const FORMAT_VERSION = 5;

export function openLexicalStorage(path, create, { readOnly = false } = {}) {
  if (create && readOnly) throw Error("readonly-create");
  const db = new DatabaseSync(path, { readOnly });
  try {
    db.exec("PRAGMA foreign_keys=ON");
    if (create) {
      db.exec(`PRAGMA journal_mode=WAL;
        PRAGMA application_id=${FORMAT_ID}; PRAGMA user_version=${FORMAT_VERSION};
        CREATE TABLE source (
          id TEXT PRIMARY KEY, path_key TEXT NOT NULL UNIQUE, rev TEXT NOT NULL, scope TEXT NOT NULL, generation TEXT NOT NULL,
          bytes INTEGER NOT NULL, outcome TEXT NOT NULL, detail TEXT NOT NULL,
          profile TEXT NOT NULL CHECK (profile IN ('${MD_PROFILE}','${PDF_PROFILE}','${DOCX_PROFILE}'))
        );
        CREATE TABLE evidence (
          rowid INTEGER PRIMARY KEY, source TEXT NOT NULL REFERENCES source(id) ON DELETE CASCADE,
          unit TEXT NOT NULL, start INTEGER, end INTEGER, line INTEGER, locator TEXT,
          body TEXT NOT NULL, label TEXT, UNIQUE(source, unit),
          CHECK ((locator IS NULL AND start IS NOT NULL AND end IS NOT NULL AND line IS NOT NULL
                  AND start >= 0 AND end > start AND line >= 1)
              OR (locator IS NOT NULL AND start IS NULL AND end IS NULL AND line IS NULL))
        );
        CREATE VIRTUAL TABLE lexical USING fts5(
          body, content='evidence', content_rowid='rowid', tokenize="unicode61 tokenchars '-_.'"
        );
        CREATE TRIGGER evidence_insert AFTER INSERT ON evidence BEGIN
          INSERT INTO lexical(rowid,body) VALUES(new.rowid,new.body);
        END;
        CREATE TRIGGER evidence_delete AFTER DELETE ON evidence BEGIN
          INSERT INTO lexical(lexical,rowid,body) VALUES('delete',old.rowid,old.body);
        END;`);
    } else if (
      db.prepare("PRAGMA application_id").get().application_id !== FORMAT_ID ||
      db.prepare("PRAGMA user_version").get().user_version !== FORMAT_VERSION
    ) {
      throw Error("unrecognized-index");
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function transaction(db, work) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function bindStorage(db) {
  const one = db.prepare("SELECT * FROM source WHERE id=?");
  const byPath = db.prepare("SELECT id FROM source WHERE path_key=?");
  const stage =
    db.prepare(`INSERT INTO source(id,path_key,rev,scope,generation,profile,bytes,outcome,detail)
    VALUES(?,?,?,?,?,?,0,'pending','{}') ON CONFLICT(id) DO UPDATE SET rev=excluded.rev,
    generation=excluded.generation, bytes=0, outcome='pending', detail='{}'
    WHERE source.scope=excluded.scope AND source.profile=excluded.profile AND source.path_key=excluded.path_key`);
  const eraseEvidence = db.prepare("DELETE FROM evidence WHERE source=?");
  const upsert =
    db.prepare(`INSERT INTO source(id,path_key,rev,scope,generation,profile,bytes,outcome,detail)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET bytes=excluded.bytes,
    outcome=excluded.outcome, detail=excluded.detail
    WHERE source.rev=excluded.rev AND source.scope=excluded.scope
    AND source.generation=excluded.generation AND source.profile=excluded.profile
    AND source.path_key=excluded.path_key`);
  const insert = db.prepare(`INSERT INTO evidence(source,unit,start,end,line,locator,body,label)
    VALUES(?,?,?,?,?,?,?,?)`);
  // Read canonical TEXT as bytes: Node SQLite's TEXT conversion stops at embedded NUL.
  const describe =
    db.prepare(`SELECT source.rev,source.scope,source.outcome,source.detail,source.profile,source.path_key,
    evidence.unit AS id,evidence.start,evidence.end,evidence.line,evidence.locator,evidence.label,CAST(evidence.body AS BLOB) AS excerpt
    FROM source LEFT JOIN evidence ON evidence.source=source.id WHERE source.id=? ORDER BY evidence.rowid`);
  const remove = db.prepare("DELETE FROM source WHERE id=?");
  const movePath = db.prepare("UPDATE source SET path_key=?,generation=? WHERE id=?");
  const search = db.prepare(`
    SELECT source.id AS sourceId, source.rev AS revision, source.scope, source.detail, source.profile, source.path_key,
      evidence.unit AS id, evidence.start, evidence.end, evidence.line, evidence.locator, evidence.label, CAST(evidence.body AS BLOB) AS excerpt
    FROM lexical JOIN evidence ON evidence.rowid=lexical.rowid
    JOIN source ON source.id=evidence.source
    WHERE lexical MATCH ? AND source.outcome IN ('complete','partial')
    ORDER BY bm25(lexical),source.id,evidence.unit`);
  return {
    one: (id) => one.get(id),
    byPath: (pathKey) => byPath.get(pathKey),
    stage(id, rev, scope, generation, profile = MD_PROFILE, pathKey = id) {
      if (stage.run(id, pathKey, rev, scope, generation, profile).changes !== 1)
        throw Error("source-profile-or-scope-mismatch");
      eraseEvidence.run(id);
    },
    complete(id, rev, scope, generation, bytes, parsed, profile = MD_PROFILE, pathKey = id) {
      const { units, outcome, ...detail } = parsed;
      if (
        upsert.run(
          id,
          pathKey,
          rev,
          scope,
          generation,
          profile,
          bytes,
          outcome,
          JSON.stringify(detail),
        ).changes !== 1
      )
        throw Error("source-profile-or-revision-mismatch");
      for (const unit of units) {
        if (
          [PDF_PROFILE, DOCX_PROFILE].includes(profile) !== Object.hasOwn(unit, "locator") ||
          (profile === DOCX_PROFILE) !== Object.hasOwn(unit, "label")
        )
          throw Error("profile-locator-mismatch");
        insert.run(id, unit.id, ...storageLocator(unit, profile), unit.excerpt, unit.label ?? null);
      }
    },
    reconcileRename(id, target, generation) {
      if (movePath.run(target, generation, id).changes !== 1) throw Error("missing-source");
    },
    describe: (id) => describe.all(id),
    remove: (id) => remove.run(id),
    search: (term) => search.iterate(term),
  };
}
