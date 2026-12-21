import { closeSync, lstatSync, openSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { storageLocator } from "../evidence-locator.mjs";
import { MAX_SOURCES, MAX_CORPUS_BYTES } from "../source-primitives.mjs";
import {
  BATCHED_PDF_PROFILE,
  DOCX_PROFILE,
  MD_PROFILE,
  PDF_PROFILE,
  V7_PROFILES,
  MD_SCALE_DESCRIPTOR,
  SCALE_DETAIL_BYTES,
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

function openOwnedCandidate(path, create, readOnly, version) {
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
    ? readFileSync(new URL(`./schema/000${version}-index.sql`, import.meta.url), "utf8")
    : undefined;
  return openStorage(path, create, readOnly, version, sql);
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
        if (version === 7) {
          const insert = db.prepare("INSERT INTO extraction_profile(profile,contract) VALUES(?,?)");
          for (const { profile, contract } of V7_PROFILES) insert.run(profile, contract);
          verifyProfileRegistry(db);
        }
        db.exec(`PRAGMA application_id=${FORMAT_ID}; PRAGMA user_version=${version};`);
      });
      verifyRequiredSchema(db);
    } else verifyFormat(db, version);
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
  if (version === 7) verifyProfileRegistry(db);
}

export function verifyScaleLexicalStorage(db) {
  verifyFormat(db, 7);
  if (
    db.prepare("PRAGMA encoding").get().encoding !== "UTF-8" ||
    db.prepare("PRAGMA journal_mode").get().journal_mode !== "wal" ||
    db.prepare("SELECT 1 FROM sqlite_schema WHERE name='fixture_binding'").get()
  )
    throw Error("invalid-scale-index");
}

// v7 is always created as UTF-8. Bound values in SQL before SQLite transfers
// them to JS; byte-equivalent decoding is shared by the proof and per-row reads.
const SCALE_IDENTITY_LIMITS = Object.freeze({
  id: 36,
  path_key: 1024,
  rev: 64,
  scope: 10,
  generation: 36,
  profile: Buffer.byteLength(MD_SCALE_DESCRIPTOR.profile),
  outcome: 8,
});
const SCALE_SOURCE_LIMITS = Object.freeze({ ...SCALE_IDENTITY_LIMITS, detail: SCALE_DETAIL_BYTES });
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function boundedText(column, bytes) {
  return `CASE WHEN typeof(${column})='text' AND octet_length(${column})<=${bytes} THEN CAST(${column} AS BLOB) END AS ${column}`;
}
function textColumns(limits) {
  return Object.entries(limits)
    .map(([field, bytes]) => boundedText(field, bytes))
    .join(",");
}
function exactText(value, error) {
  if (!(value instanceof Uint8Array)) throw Error(error);
  let decoded;
  try {
    decoded = UTF8.decode(value);
  } catch {
    throw Error(error);
  }
  if (decoded.includes("\0") || !Buffer.from(decoded).equals(Buffer.from(value)))
    throw Error(error);
  return decoded;
}
function readSourceText(row, limits) {
  for (const field of Object.keys(limits))
    row[field] = exactText(row[field], "invalid-scale-index");
  return row;
}

// Only source/evidence metadata is inspected on open or after a peer commit;
// no canonical excerpt or original is materialized by this proof.
function verifyScaleMetadataBounds(db) {
  const { profile, suffix, maxBytes } = MD_SCALE_DESCRIPTOR;
  const invalidText = Object.entries(SCALE_SOURCE_LIMITS)
    .map(
      ([field, limit]) =>
        `typeof(${field})<>'text' OR octet_length(${field})>${limit} OR instr(${field},char(0))`,
    )
    .join(" OR ");
  const bad = db.prepare(`SELECT 1 FROM source WHERE ${invalidText}
    OR profile<>? OR substr(path_key,-length(?))<>?
    OR typeof(bytes)<>'integer' OR bytes<0 OR bytes>? OR (outcome='pending' AND bytes<>0)
    OR outcome NOT IN ('pending','complete','partial','empty','failed')
    OR scope NOT IN ('public','restricted') LIMIT 1`);
  if (bad.get(profile, suffix, suffix, maxBytes)) throw Error("invalid-scale-index");
  const totals = db
    .prepare("SELECT count(*) AS sources,coalesce(sum(bytes),0) AS bytes FROM source")
    .get();
  if (
    totals.sources > MAX_SOURCES ||
    !Number.isSafeInteger(totals.bytes) ||
    totals.bytes > MAX_CORPUS_BYTES
  )
    throw Error("invalid-scale-index");
  verifyScaleEvidenceMetadata(db);
}

// Bounded identity rows, consumed by the existing named-source proof/inventory.
export function* scaleIdentityRows(db, scope) {
  verifyScaleMetadataBounds(db);
  yield* projectScaleIdentityRows(db, scope);
}

// Only use the projection inside an already validated snapshot.
export function* projectScaleIdentityRows(db, scope) {
  const query = db.prepare(
    `SELECT ${textColumns(SCALE_IDENTITY_LIMITS)} FROM source WHERE (? IS NULL OR scope=?) ORDER BY id LIMIT ?`,
  );
  for (const row of query.iterate(scope, scope, MAX_SOURCES + 1)) {
    const {
      id,
      path_key,
      rev,
      profile,
      outcome,
      generation,
      scope: storedScope,
    } = readSourceText(row, SCALE_IDENTITY_LIMITS);
    if (scope !== null && storedScope !== scope) throw Error("invalid-scale-index");
    yield { id, pathKey: path_key, revision: rev, profile, outcome, generation };
  }
}

export function verifyScaleSourceMetadata(db) {
  for (const _row of scaleIdentityRows(db, null)) {
    // The low-level opener also refuses lossy persisted identity bytes.
  }
}

function verifyScaleEvidenceMetadata(db) {
  const { maxUnits } = MD_SCALE_DESCRIPTOR;
  // Comparing the original unit bytes to their canonical ASCII construction
  // catches malformed UTF-8, NUL suffixes, noncanonical numbers and aliases.
  const ordinal = "CAST(substr(e.unit,2) AS INTEGER)";
  const bad = db.prepare(`SELECT 1 FROM evidence e LEFT JOIN source s ON s.id=e.source
    LEFT JOIN evidence p ON p.source=e.source AND p.unit='h'||(${ordinal}-1)
    WHERE s.id IS NULL OR typeof(e.unit)<>'text' OR octet_length(e.unit)>6
    OR ${ordinal} NOT BETWEEN 1 AND ?
    OR CAST(e.unit AS BLOB)<>CAST('h'||${ordinal} AS BLOB)
    OR e.locator IS NOT NULL OR e.label IS NOT NULL OR typeof(e.body)<>'text'
    OR typeof(e.start)<>'integer' OR typeof(e.end)<>'integer' OR typeof(e.line)<>'integer'
    OR e.start<0 OR e.end<=e.start OR e.end>s.bytes OR e.line<${ordinal} OR e.line>e.start+1
    OR octet_length(e.body)<>e.end-e.start OR s.outcome NOT IN ('complete','partial')
    OR (${ordinal}>1 AND (p.rowid IS NULL OR p.rowid>=e.rowid OR e.start<=p.end OR e.line<=p.line)) LIMIT 1`);
  const aggregate = db.prepare(`SELECT 1 FROM evidence e JOIN source s ON s.id=e.source
    GROUP BY e.source HAVING count(*)>? OR sum(octet_length(e.body))>s.bytes
    OR max(${ordinal})<>count(*) LIMIT 1`);
  if (bad.get(maxUnits) || aggregate.get(maxUnits)) throw Error("invalid-scale-evidence");
}

function verifyProfileRegistry(db) {
  const foreign = db.prepare("PRAGMA foreign_key_list(source)").all();
  if (
    !db
      .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='extraction_profile'")
      .get() ||
    foreign.length !== 1 ||
    foreign[0].table !== "extraction_profile" ||
    foreign[0].from !== "profile" ||
    foreign[0].to !== "profile"
  )
    throw Error("invalid-profile-registry");
  const rows = db
    .prepare(
      `SELECT ${boundedText("profile", Math.max(...V7_PROFILES.map(({ profile }) => Buffer.byteLength(profile))))},
      ${boundedText("contract", Math.max(...V7_PROFILES.map(({ contract }) => Buffer.byteLength(contract))))}
      FROM extraction_profile LIMIT ?`,
    )
    .all(V7_PROFILES.length + 1);
  if (
    rows.length !== V7_PROFILES.length ||
    !V7_PROFILES.every(
      ({ profile, contract }, i) =>
        rows[i].profile !== null &&
        rows[i].contract !== null &&
        Buffer.from(rows[i].profile).equals(Buffer.from(profile)) &&
        Buffer.from(rows[i].contract).equals(Buffer.from(contract)),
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
const MATCH_ROWS = `FROM lexical JOIN evidence ON evidence.rowid=lexical.rowid
    JOIN source ON source.id=evidence.source
    WHERE lexical MATCH ? AND source.outcome IN ('complete','partial')
    ORDER BY bm25(lexical),source.id,evidence.unit`;

function bindScaleReads(db) {
  const one = db.prepare(`SELECT ${textColumns(SCALE_SOURCE_LIMITS)},bytes FROM source WHERE id=?`);
  const path = db.prepare(
    `SELECT ${boundedText("id", SCALE_IDENTITY_LIMITS.id)} FROM source WHERE path_key=?`,
  );
  const fields = `${boundedText("unit", 6)},start,end,line,CASE WHEN locator IS NULL AND label IS NULL AND typeof(body)='text' AND octet_length(body)<=${MD_SCALE_DESCRIPTOR.maxBytes} AND octet_length(body)=end-start THEN CAST(body AS BLOB) END AS excerpt`;
  const all = db.prepare(`SELECT ${fields} FROM evidence WHERE source=? ORDER BY rowid LIMIT ?`);
  const selected = db.prepare(`SELECT ${fields} FROM evidence WHERE source=? AND unit=?`);
  const matched = db.prepare(`SELECT source.id AS sourceId,evidence.rowid ${MATCH_ROWS}`);
  const hit = db.prepare(`SELECT ${fields} FROM evidence WHERE rowid=?`);
  const budget = db.prepare(
    "SELECT count(*) AS units, coalesce(sum(octet_length(body)),0) AS bytes FROM evidence WHERE source=?",
  );
  function evidence(row) {
    if (!row) return undefined;
    const { unit, excerpt, ...locator } = row;
    if (!(excerpt instanceof Uint8Array)) throw Error("invalid-scale-evidence");
    return {
      id: exactText(unit, "invalid-scale-evidence"),
      ...locator,
      excerpt,
      locator: null,
      label: null,
    };
  }
  return {
    one(id) {
      const row = one.get(id);
      return row && readSourceText(row, SCALE_SOURCE_LIMITS);
    },
    byPath(key) {
      const row = path.get(key);
      return row && { id: exactText(row.id, "invalid-scale-index") };
    },
    describe(id, bytes) {
      const count = budget.get(id);
      if (
        !Number.isSafeInteger(bytes) ||
        bytes < 0 ||
        bytes > MD_SCALE_DESCRIPTOR.maxBytes ||
        count.units > MD_SCALE_DESCRIPTOR.maxUnits ||
        count.bytes > bytes
      )
        throw Error("invalid-scale-evidence");
      return all.all(id, MD_SCALE_DESCRIPTOR.maxUnits + 1).map(evidence);
    },
    selected: (id, unit) => evidence(selected.get(id, unit)),
    matches: (term) => matched.iterate(term),
    hit: (rowid) => evidence(hit.get(rowid)),
  };
}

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
  scale = db.prepare("PRAGMA user_version").get().user_version === 7,
) {
  const scaleRead = scale ? bindScaleReads(db) : undefined;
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
