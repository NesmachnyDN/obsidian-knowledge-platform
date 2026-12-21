import { closeSync, lstatSync, openSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { storageLocator } from "../evidence-locator.mjs";
import {
  BATCHED_PDF_PROFILE,
  DOCX_PROFILE,
  MD_PROFILE,
  PDF_PROFILE,
} from "../extraction-profile.mjs";

const FORMAT_ID = 0x4f4b5031;
const FORMAT_VERSION = 5;
const CREATE_SQL = readFileSync(new URL("./schema/0005-index.sql", import.meta.url), "utf8");

export function openLexicalStorage(path, create, { readOnly = false } = {}) {
  return openStorage(path, create, readOnly, FORMAT_VERSION, CREATE_SQL);
}

// Separate owned candidate file. Never migrate, truncate or replace an existing index.
export function openCandidateLexicalStorage(path, create, { readOnly = false } = {}) {
  if (typeof path !== "string" || !path.endsWith(".sqlite")) throw Error("invalid-candidate-path");
  if (create) {
    if (readOnly) throw Error("readonly-create");
    for (const suffix of ["-wal", "-shm", "-journal"]) {
      try {
        lstatSync(path + suffix);
      } catch (error) {
        if (error.code === "ENOENT") continue;
        throw error;
      }
      throw Error("candidate-sidecar-exists");
    }
    closeSync(openSync(path, "wx", 0o600));
  } else if (!lstatSync(path).isFile()) throw Error("invalid-candidate-path");
  const sql = create
    ? readFileSync(new URL("./schema/0006-index.sql", import.meta.url), "utf8")
    : undefined;
  return openStorage(path, create, readOnly, 6, sql);
}

function openStorage(path, create, readOnly, version, sql) {
  if (create && readOnly) throw Error("readonly-create");
  const db = new DatabaseSync(path, { readOnly });
  try {
    db.exec("PRAGMA foreign_keys=ON");
    if (create) {
      db.exec("PRAGMA journal_mode=WAL");
      transaction(db, () => {
        db.exec(sql);
        db.exec(`PRAGMA application_id=${FORMAT_ID}; PRAGMA user_version=${version};`);
      });
      verifyRequiredSchema(db);
    } else verifyFormat(db, version);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function verifyLexicalStorage(db) {
  verifyFormat(db, FORMAT_VERSION);
}

export function verifyCandidateLexicalStorage(db) {
  verifyFormat(db, 6);
}

function verifyFormat(db, version) {
  if (
    db.prepare("PRAGMA application_id").get().application_id !== FORMAT_ID ||
    db.prepare("PRAGMA user_version").get().user_version !== version
  )
    throw Error("unrecognized-index");
  verifyRequiredSchema(db);
}

function verifyRequiredSchema(db) {
  const required = db
    .prepare(
      `SELECT count(*) AS count FROM sqlite_schema WHERE
    (type='table' AND name IN ('source','evidence','lexical')) OR
    (type='trigger' AND name IN ('evidence_insert','evidence_delete'))`,
    )
    .get();
  if (required.count !== 5) throw Error("incomplete-index-schema");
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

// Only lifecycle completion increases local source.bytes. Staging and deletion
// can reduce it; claims, rename and FTS maintenance leave it unchanged. Keep a
// conservative upper bound, not a second accounting store. Peer commits are
// fenced by data_version sampled inside the same immediate transaction.
export function bindCorpusCommit(db, maxBytes) {
  const sum = db.prepare("SELECT coalesce(sum(bytes),0) AS total FROM source");
  const version = db.prepare("PRAGMA data_version");
  let bound;
  return (bytes, eligible, write) => {
    let candidate;
    const committed = transaction(db, () => {
      if (!eligible()) return false;
      const current = version.get().data_version;
      const total =
        bound?.version === current && bound.total + bytes <= maxBytes
          ? bound.total
          : sum.get().total;
      if (!Number.isSafeInteger(total) || total < 0 || total + bytes > maxBytes)
        throw Error("corpus-byte-limit");
      write();
      candidate = { version: current, total: total + bytes };
      return true;
    });
    // Never publish speculative credit or charge after rollback. A peer can
    // commit after this transaction, but the next version check invalidates it.
    if (committed) bound = candidate;
    return committed;
  };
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
  const selectedUnit =
    db.prepare(`SELECT source.rev,source.scope,source.outcome,source.profile,source.path_key,
    evidence.unit AS id,evidence.start,evidence.end,evidence.line,evidence.locator,evidence.label,CAST(evidence.body AS BLOB) AS excerpt
    FROM source JOIN evidence ON evidence.source=source.id WHERE source.id=? AND evidence.unit=?`);
  const remove = db.prepare("DELETE FROM source WHERE id=?");
  const movePath = db.prepare("UPDATE source SET path_key=?,generation=? WHERE id=?");
  const search = db.prepare(`
    SELECT source.id AS sourceId, source.rev AS revision, source.scope, source.detail, source.profile, source.path_key,
      evidence.unit AS id, evidence.start, evidence.end, evidence.line, evidence.locator, evidence.label, CAST(evidence.body AS BLOB) AS excerpt
    FROM lexical JOIN evidence ON evidence.rowid=lexical.rowid
    JOIN source ON source.id=evidence.source
    WHERE lexical MATCH ? AND source.outcome IN ('complete','partial')
    ORDER BY bm25(lexical),source.id,evidence.unit`);
  function finish(id, rev, scope, generation, bytes, outcome, detail, profile, pathKey) {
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
  }
  function insertUnit(id, profile, unit) {
    if (
      [PDF_PROFILE, BATCHED_PDF_PROFILE, DOCX_PROFILE].includes(profile) !==
        Object.hasOwn(unit, "locator") ||
      (profile === DOCX_PROFILE) !== Object.hasOwn(unit, "label")
    )
      throw Error("profile-locator-mismatch");
    insert.run(id, unit.id, ...storageLocator(unit, profile), unit.excerpt, unit.label ?? null);
  }
  return {
    one: (id) => one.get(id),
    byPath: (pathKey) => byPath.get(pathKey),
    stage(id, rev, scope, generation, profile = MD_PROFILE, pathKey = id) {
      if (stage.run(id, pathKey, rev, scope, generation, profile).changes !== 1)
        throw Error("source-profile-or-scope-mismatch");
      eraseEvidence.run(id);
    },
    finish,
    insertUnit,
    complete(id, rev, scope, generation, bytes, parsed, profile = MD_PROFILE, pathKey = id) {
      const { units, outcome, ...detail } = parsed;
      finish(id, rev, scope, generation, bytes, outcome, detail, profile, pathKey);
      for (const unit of units) insertUnit(id, profile, unit);
    },
    reconcileRename(id, target, generation) {
      if (movePath.run(target, generation, id).changes !== 1) throw Error("missing-source");
    },
    describe: (id) => describe.all(id),
    unit: (id, unit) => selectedUnit.get(id, unit),
    remove: (id) => remove.run(id),
    search: (term) => search.iterate(term),
  };
}
