import { closeSync, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { storageLocator } from "../evidence-locator.mjs";
import { DOCX_SCALE_PROFILE, DOCX_STORAGE_BYTES } from "../docx-scale-evidence.mjs";
import { V8_PROFILES } from "../practical-profiles.mjs";
import {
  bindScaleReads,
  boundedText,
  MATCH_ROWS,
  verifyScaleSourceMetadata,
} from "./scale-reads.mjs";
export {
  scaleIdentityRows,
  projectScaleIdentityRows,
  verifyScaleSourceMetadata,
} from "./scale-reads.mjs";
import {
  BATCHED_PDF_PROFILE,
  DOCX_PROFILE,
  MD_PROFILE,
  PDF_PROFILE,
  V7_PROFILES,
} from "../extraction-profile.mjs";

const FORMAT_ID = 0x4f4b5031;
const FORMAT_VERSION = 5;
const CREATE_SQL = readFileSync(new URL("./schema/0005-index.sql", import.meta.url), "utf8");

export function openLexicalStorage(path, create, { readOnly = false } = {}) {
  return openStorage(path, create, readOnly, FORMAT_VERSION, CREATE_SQL);
}

// Separate owned candidate file. Never migrate, truncate or replace an existing index.
export function openCandidateLexicalStorage(path, create, { readOnly = false } = {}) {
  return openOwnedCandidate(path, create, readOnly, 6);
}

export function openScaleLexicalStorage(path, create, { readOnly = false } = {}) {
  return openOwnedCandidate(path, create, readOnly, 7);
}

export function openPracticalStorage(
  path,
  create,
  { readOnly = false, onCreate, verifyOpen } = {},
) {
  return openOwnedCandidate(path, create, readOnly, 8, { onCreate, verifyOpen });
}

function openOwnedCandidate(path, create, readOnly, version, { onCreate, verifyOpen } = {}) {
  if (typeof path !== "string" || !path.endsWith(".sqlite")) throw Error("invalid-candidate-path");
  if (!create) {
    if (!lstatSync(path).isFile()) throw Error("invalid-candidate-path");
    return openStorage(path, false, readOnly, version, undefined, verifyOpen);
  }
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
  const fd = openSync(path, "wx", 0o600);
  try {
    verifyOpen = onCreate?.(fstatSync(fd, { bigint: true })) ?? verifyOpen;
  } finally {
    closeSync(fd);
  }
  const sql = readFileSync(
    new URL(`./schema/000${version === 8 ? 7 : version}-index.sql`, import.meta.url),
    "utf8",
  );
  return openStorage(path, true, false, version, sql, verifyOpen);
}

function openStorage(path, create, readOnly, version, sql, verifyOpen) {
  if (create && readOnly) throw Error("readonly-create");
  const db = new DatabaseSync(path, { readOnly });
  try {
    verifyOpen?.();
    db.exec("PRAGMA foreign_keys=ON");
    if (create) {
      db.exec("PRAGMA journal_mode=WAL");
      transaction(db, () => {
        db.exec(sql);
        if (version >= 7) {
          const profiles = version === 8 ? V8_PROFILES : V7_PROFILES;
          const insert = db.prepare("INSERT INTO extraction_profile(profile,contract) VALUES(?,?)");
          for (const { profile, contract } of profiles) insert.run(profile, contract);
          verifyProfileRegistry(db, profiles);
        }
        db.exec(`PRAGMA application_id=${FORMAT_ID}; PRAGMA user_version=${version};`);
      });
      verifyRequiredSchema(db);
    } else verifyFormat(db, version);
    if (version === 8) verifyPracticalStorage(db);
    if (version === 7) {
      verifyScaleLexicalStorage(db);
      verifyScaleSourceMetadata(db);
    }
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
  if (version >= 7) verifyProfileRegistry(db, version === 8 ? V8_PROFILES : V7_PROFILES);
}

export function verifyScaleLexicalStorage(db) {
  verifyGuardedFormat(db, 7);
}
export function verifyPracticalStorage(db) {
  verifyGuardedFormat(db, 8);
}

function verifyGuardedFormat(db, version) {
  verifyFormat(db, version);
  if (
    db.prepare("PRAGMA encoding").get().encoding !== "UTF-8" ||
    db.prepare("PRAGMA journal_mode").get().journal_mode !== "wal" ||
    db.prepare("SELECT 1 FROM sqlite_schema WHERE name='fixture_binding'").get()
  )
    throw Error("invalid-scale-index");
}

// Obtain the exact autoindexes and FTS5 shadow DDL from SQLite itself,
// alongside the six tracked statements, without reading any index data.
let practicalLayout;
function canonicalPracticalLayout() {
  const reference = new DatabaseSync(":memory:");
  try {
    reference.exec(readFileSync(new URL("./schema/0007-index.sql", import.meta.url), "utf8"));
    const objects = reference.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema");
    objects.setReturnArrays(true);
    return objects.all();
  } finally {
    reference.close();
  }
}

export function verifyPracticalLayout(db) {
  practicalLayout ??= canonicalPracticalLayout();
  // Compare exact object identities and DDL inside SQLite, including NULL
  // autoindex SQL. Malformed persisted schema text stays out of JavaScript.
  const exists = db.prepare(
    "SELECT 1 FROM sqlite_schema WHERE type=? AND name=? AND tbl_name=? AND sql IS ?",
  );
  if (
    db.prepare("SELECT count(*) AS n FROM sqlite_schema").get().n !== practicalLayout.length ||
    !practicalLayout.every((object) => exists.get(...object))
  )
    throw Error("invalid-practical-schema");
}

function verifyProfileRegistry(db, profiles) {
  const foreign = db
    .prepare(
      `SELECT count(*)=1 AND sum("table"='extraction_profile' AND "from"='profile' AND "to"='profile')=1 AS valid
    FROM pragma_foreign_key_list('source')`,
    )
    .get();
  if (
    !foreign.valid ||
    !db
      .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='extraction_profile'")
      .get()
  )
    throw Error("invalid-profile-registry");
  const rows = db
    .prepare(
      `SELECT ${boundedText("profile", Math.max(...profiles.map(({ profile }) => Buffer.byteLength(profile))))},
      ${boundedText("contract", Math.max(...profiles.map(({ contract }) => Buffer.byteLength(contract))))}
      FROM extraction_profile LIMIT ?`,
    )
    .all(profiles.length + 1);
  if (
    rows.length !== profiles.length ||
    !profiles.every(({ profile, contract }) =>
      rows.some(
        (row) =>
          row.profile !== null &&
          row.contract !== null &&
          Buffer.from(row.profile).equals(Buffer.from(profile)) &&
          Buffer.from(row.contract).equals(Buffer.from(contract)),
      ),
    )
  )
    throw Error("invalid-profile-registry");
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

export function transaction(db, work, readOnly = false) {
  db.exec(readOnly ? "BEGIN" : "BEGIN IMMEDIATE");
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

// Both routes use the same canonical FTS order and membership.
function bindOrdinaryReads(db) {
  const one = db.prepare("SELECT * FROM source WHERE id=?");
  const byPath = db.prepare("SELECT id FROM source WHERE path_key=?");
  // Read canonical TEXT as bytes: Node SQLite's TEXT conversion stops at embedded NUL.
  const describe =
    db.prepare(`SELECT source.rev,source.scope,source.outcome,source.detail,source.profile,source.path_key,source.bytes,
    evidence.unit AS id,evidence.start,evidence.end,evidence.line,evidence.locator,evidence.label,CAST(evidence.body AS BLOB) AS excerpt
    FROM source LEFT JOIN evidence ON evidence.source=source.id WHERE source.id=? ORDER BY evidence.rowid`);
  const selectedUnit =
    db.prepare(`SELECT source.rev,source.scope,source.outcome,source.profile,source.path_key,source.bytes,source.detail,
    evidence.unit AS id,evidence.start,evidence.end,evidence.line,evidence.locator,evidence.label,CAST(evidence.body AS BLOB) AS excerpt
    FROM source JOIN evidence ON evidence.source=source.id WHERE source.id=? AND evidence.unit=?`);
  const search = db.prepare(`
    SELECT source.id AS sourceId, source.rev AS revision, source.scope, source.detail, source.profile, source.path_key, source.bytes, source.outcome,
      evidence.unit AS id, evidence.start, evidence.end, evidence.line, evidence.locator, evidence.label, CAST(evidence.body AS BLOB) AS excerpt
    ${MATCH_ROWS}`);
  return {
    one: (id) => one.get(id),
    byPath: (pathKey) => byPath.get(pathKey),
    describe: (id) => describe.all(id),
    unit: (id, unit) => selectedUnit.get(id, unit),
    search: (term) => search.iterate(term),
  };
}

export function bindStorage(
  db,
  scale = [7, 8].includes(db.prepare("PRAGMA user_version").get().user_version),
) {
  const scaleRead = scale
    ? bindScaleReads(db, db.prepare("PRAGMA user_version").get().user_version === 8)
    : undefined;
  const reads = scaleRead
    ? { one: scaleRead.one, byPath: scaleRead.byPath, scaleRead }
    : bindOrdinaryReads(db);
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
  const remove = db.prepare("DELETE FROM source WHERE id=?");
  const movePath = db.prepare("UPDATE source SET path_key=?,generation=? WHERE id=?");
  function finish(id, rev, scope, generation, bytes, outcome, detail, profile, pathKey) {
    const json = JSON.stringify(detail);
    if (profile === DOCX_SCALE_PROFILE && Buffer.byteLength(json) > DOCX_STORAGE_BYTES.detail)
      throw Error("INVALID_DOCX_SCALE_EVIDENCE");
    if (
      upsert.run(id, pathKey, rev, scope, generation, profile, bytes, outcome, json).changes !== 1
    )
      throw Error("source-profile-or-revision-mismatch");
  }
  function insertUnit(id, profile, unit) {
    if (
      [PDF_PROFILE, BATCHED_PDF_PROFILE, DOCX_PROFILE, DOCX_SCALE_PROFILE].includes(profile) !==
        Object.hasOwn(unit, "locator") ||
      [DOCX_PROFILE, DOCX_SCALE_PROFILE].includes(profile) !== Object.hasOwn(unit, "label")
    )
      throw Error("profile-locator-mismatch");
    insert.run(id, unit.id, ...storageLocator(unit, profile), unit.excerpt, unit.label ?? null);
  }
  return {
    ...reads,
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
    remove: (id) => remove.run(id),
  };
}
