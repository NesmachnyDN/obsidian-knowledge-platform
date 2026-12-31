import { countSourcePhrases } from "./phrase-count.mjs";
import { DOCX_STORAGE_BYTES } from "../docx-scale-evidence.mjs";
import { MAX_SOURCES } from "../source-primitives.mjs";
import {
  checkOwnerConnection,
  corpusByteLimit,
  PRACTICAL_COORDINATES,
  SCALE_MARKDOWN_COORDINATES,
} from "../source-coordinates.mjs";
import { MD_SCALE_DESCRIPTOR, SCALE_DETAIL_BYTES } from "../extraction-profile.mjs";
import { V8_PROFILES } from "../practical-profiles.mjs";
import { admitsHighlight } from "../highlight-work.mjs";
import { invalidEvidencePage, verifyPracticalRows } from "./practical-proof.mjs";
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
const MIXED_IDENTITY_LIMITS = Object.freeze({
  ...SCALE_IDENTITY_LIMITS,
  profile: Math.max(...V8_PROFILES.map((p) => p.profile.length)),
});
const MIXED_SOURCE_LIMITS = Object.freeze({ ...MIXED_IDENTITY_LIMITS, detail: SCALE_DETAIL_BYTES });
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function boundedText(column, bytes) {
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
  // Fatal UTF-8 rejects noncanonical encodings and ignoreBOM preserves the BOM.
  if (decoded.includes("\0")) throw Error(error);
  return decoded;
}
function readSourceText(row, limits) {
  for (const field of Object.keys(limits))
    row[field] = exactText(row[field], "invalid-scale-index");
  return row;
}

// MD proof scans metadata. The mixed proof additionally checks bounded binary
// evidence on first use and after peer commits. Neither proof opens originals.
function verifyScaleMetadataBounds(db, mixed, scope, envelope, owner) {
  checkOwnerConnection(db, owner);
  const limit = corpusByteLimit(
    mixed ? PRACTICAL_COORDINATES : SCALE_MARKDOWN_COORDINATES,
    scope,
    envelope,
  );
  const invalidText = Object.entries(mixed ? MIXED_SOURCE_LIMITS : SCALE_SOURCE_LIMITS)
    .map(
      ([field, limit]) =>
        `typeof(${field})<>'text' OR octet_length(${field})>${limit} OR instr(${field},char(0))`,
    )
    .join(" OR ");
  const profiles = mixed && (!owner || owner.mixed) ? V8_PROFILES : [MD_SCALE_DESCRIPTOR];
  const compatible = profiles
    .map(() => "(profile=? AND substr(path_key,-length(?))=? AND bytes<=?)")
    .join(" OR ");
  const binaryDetailLimit = mixed
    ? `OR (profile<>'${MD_SCALE_DESCRIPTOR.profile}' AND octet_length(detail)>${DOCX_STORAGE_BYTES.detail})`
    : "";
  const bad = db.prepare(`SELECT 1 FROM source WHERE ${invalidText}
    OR NOT (${compatible})
    ${binaryDetailLimit}
    OR typeof(bytes)<>'integer' OR bytes<0 OR (outcome='pending' AND bytes<>0)
    OR outcome NOT IN ('pending','complete','partial','empty','failed')
    OR scope NOT IN ('public','restricted') LIMIT 1`);
  if (
    bad.get(
      ...profiles.flatMap(({ profile, suffix, maxBytes }) => [profile, suffix, suffix, maxBytes]),
    )
  )
    throw Error("invalid-scale-index");
  const totals = db
    .prepare("SELECT count(*) AS sources,coalesce(sum(bytes),0) AS bytes FROM source")
    .get();
  if (
    !Number.isSafeInteger(totals.sources) ||
    !Number.isSafeInteger(totals.bytes) ||
    (!owner && (totals.sources > MAX_SOURCES || totals.bytes > limit))
  )
    throw Error("invalid-scale-index");
  return verifyBoundScaleEvidence(db, mixed, owner);
}

function verifyBoundScaleEvidence(db, mixed, owner) {
  owner?.signal?.throwIfAborted();
  verifyScaleEvidenceMetadata(db, owner?.signal, mixed);
  owner?.signal?.throwIfAborted();
  if (mixed) return verifyPracticalRows(db, bindScaleReads(db, true), owner);
}

// Bounded identity rows, consumed by the existing named-source proof/inventory.
export function* scaleIdentityRows(db, scope, mixed = false, envelope, owner) {
  const initial = verifyScaleMetadataBounds(db, mixed, scope, envelope, owner);
  yield* projectScaleIdentityRows(db, scope, mixed, envelope, owner, initial);
}

// Only use the projection inside an already validated snapshot.
export function* projectScaleIdentityRows(db, scope, mixed = false, _envelope, owner, initial) {
  checkOwnerConnection(db, owner);
  const limits = mixed ? MIXED_IDENTITY_LIMITS : SCALE_IDENTITY_LIMITS;
  const query = db.prepare(
    `SELECT ${textColumns(limits)} FROM source WHERE (? IS NULL OR scope=?) ORDER BY id LIMIT ?`,
  );
  for (const row of query.iterate(scope, scope, owner ? -1 : MAX_SOURCES + 1)) {
    if (initial) initial.checkIdentityWindow();
    else owner?.signal?.throwIfAborted();
    const {
      id,
      path_key,
      rev,
      profile,
      outcome,
      generation,
      scope: storedScope,
    } = readSourceText(row, limits);
    if (scope !== null && storedScope !== scope) throw Error("invalid-scale-index");
    yield { id, pathKey: path_key, revision: rev, profile, outcome, generation };
  }
  initial?.identityPressure(false);
}

export function verifyScaleSourceMetadata(db) {
  for (const _row of scaleIdentityRows(db, null)) {
    // The low-level opener also refuses lossy persisted identity bytes.
  }
}

function verifyScaleEvidenceMetadata(db, signal, mixed) {
  const { maxUnits } = MD_SCALE_DESCRIPTOR;
  // Comparing the original unit bytes to their canonical ASCII construction
  // catches malformed UTF-8, NUL suffixes, noncanonical numbers and aliases.
  // lineEvidence retains each entire nonblank line. Line one starts at byte zero;
  // between adjacent physical lines only the one- or two-byte delimiter is absent.
  const ordinal = "CAST(substr(e.unit,2) AS INTEGER)";
  const range = mixed ? "e.rowid BETWEEN ? AND ? AND " : "";
  const bad = db.prepare(`SELECT 1 FROM evidence e LEFT JOIN source s ON s.id=e.source
    LEFT JOIN evidence p ON p.source=e.source AND p.unit='h'||(${ordinal}-1)
    WHERE ${range}(s.id IS NULL OR (s.profile=? AND (typeof(e.unit)<>'text' OR octet_length(e.unit)>6
    OR ${ordinal} NOT BETWEEN 1 AND ?
    OR CAST(e.unit AS BLOB)<>CAST('h'||${ordinal} AS BLOB)
    OR e.locator IS NOT NULL OR e.label IS NOT NULL OR typeof(e.body)<>'text'
    OR typeof(e.start)<>'integer' OR typeof(e.end)<>'integer' OR typeof(e.line)<>'integer'
    OR e.start<0 OR e.end<=e.start OR e.end>s.bytes OR e.line<${ordinal} OR e.line>e.start+1
    OR (e.line=1 AND e.start<>0) OR octet_length(e.body)<>e.end-e.start OR s.outcome NOT IN ('complete','partial')
    OR (${ordinal}>1 AND (p.rowid IS NULL OR p.rowid>=e.rowid OR e.start<=p.end OR e.line<=p.line
    OR e.line-p.line>e.start-p.end OR (e.line=p.line+1 AND e.start-p.end>2)))))) LIMIT 1`);
  // The bounded v7 inventory uses one range proof and one grouped proof per snapshot.
  // The v8 owner needs cooperative checks across an unrestricted source count.
  if (!mixed) {
    const aggregate = db.prepare(`SELECT 1 FROM evidence e JOIN source s ON s.id=e.source
    WHERE s.profile=? GROUP BY e.source HAVING count(*)>? OR sum(octet_length(e.body))>s.bytes
    OR max(${ordinal})<>count(*) LIMIT 1`);
    if (
      bad.get(MD_SCALE_DESCRIPTOR.profile, maxUnits) ||
      aggregate.get(MD_SCALE_DESCRIPTOR.profile, maxUnits)
    )
      throw Error("invalid-scale-evidence");
    return;
  }
  if (invalidEvidencePage(db, signal, bad, MD_SCALE_DESCRIPTOR.profile, maxUnits))
    throw Error("invalid-scale-evidence");

  // Aggregate each Markdown source independently. The extra row proves overflow
  // even for a damaged index. Never group the entire evidence table in one call.
  const aggregate = db.prepare(`SELECT count(*) AS units, sum(octet_length(e.body)) AS bytes,
    max(${ordinal}) AS last FROM (SELECT unit,body FROM evidence WHERE source=? LIMIT ?) e`);
  for (const source of db.prepare("SELECT id,bytes,profile FROM source ORDER BY id").iterate()) {
    signal?.throwIfAborted();
    if (source.profile !== MD_SCALE_DESCRIPTOR.profile) continue;
    const { units, bytes, last } = aggregate.get(source.id, maxUnits + 1);
    if (units > maxUnits || bytes > source.bytes || (units && last !== units))
      throw Error("invalid-scale-evidence");
  }
}

const MATCH_FILTER = `FROM lexical JOIN evidence ON evidence.rowid=lexical.rowid
    JOIN source ON source.id=evidence.source
    WHERE lexical MATCH ? AND source.outcome IN ('complete','partial')`;
const MATCH_ORDER = `ORDER BY bm25(lexical),source.id,evidence.unit`;
export const MATCH_ROWS = `${MATCH_FILTER} ${MATCH_ORDER}`;

// Invalid UTF-8 bytes are unambiguous delimiters in a BLOB containing
// canonical UTF-8. Reconcile *all* bytes: FTS5 highlight can omit text
// around an embedded NUL. Such output proves no display coordinates.
function markedSpan(marked, body) {
  let index = 0,
    position = 0,
    start = null,
    best = null;
  for (const byte of marked) {
    if (byte === 0xff) {
      if (start !== null) return null;
      start = position;
    } else if (byte === 0xfe) {
      if (start === null || start === position) return null;
      if (!best || position - start < best[1] - best[0]) best = [start, position];
      start = null;
    } else {
      if (byte !== body[index++]) return null;
      if (byte < 0x80 || byte >= 0xc0) position += byte >= 0xf0 ? 2 : 1;
    }
  }
  return index === body.length && start === null ? best : null;
}

function titleContains(path, term) {
  const name = path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]*$/u, "");
  return Number(name.normalize("NFKC").toLowerCase().includes(term));
}

function bindTitleRanking(db) {
  db.function("okp_title_match", { deterministic: true, directOnly: true }, titleContains);
  return db.prepare(`WITH titles AS MATERIALIZED (
    SELECT id,okp_title_match(path_key,?) AS title_rank FROM source
    WHERE outcome IN ('complete','partial'))
    SELECT source.id AS sourceId,evidence.rowid FROM lexical
    JOIN evidence ON evidence.rowid=lexical.rowid
    JOIN source ON source.id=evidence.source JOIN titles ON titles.id=source.id
    WHERE lexical MATCH ? AND source.outcome IN ('complete','partial')
    ORDER BY titles.title_rank DESC,bm25(lexical),source.id,evidence.unit`);
}

function decodeEvidence(unit, locator, label, excerpt, start, end, line) {
  if (!(excerpt instanceof Uint8Array)) throw Error("invalid-scale-evidence");
  return {
    id: exactText(unit, "invalid-scale-evidence"),
    start,
    end,
    line,
    excerpt,
    locator: locator == null ? null : exactText(locator, "invalid-scale-evidence"),
    label: label == null ? null : exactText(label, "invalid-scale-evidence"),
  };
}

export function bindScaleReads(db, mixed = false) {
  const limits = mixed ? MIXED_SOURCE_LIMITS : SCALE_SOURCE_LIMITS;
  const bytesColumn = mixed ? "CASE WHEN typeof(bytes)='integer' THEN bytes END AS bytes" : "bytes";
  const one = db.prepare(`SELECT ${textColumns(limits)},${bytesColumn} FROM source WHERE id=?`);
  const path = db.prepare(
    `SELECT ${boundedText("id", SCALE_IDENTITY_LIMITS.id)} FROM source WHERE path_key=?`,
  );
  // Select canonical property metadata once; the reader still checks admission
  // and validates the bounded source detail before considering its type.
  const metadata =
    mixed &&
    db.prepare(`SELECT ${textColumns(limits)},${bytesColumn}
    FROM source WHERE outcome IN ('complete','partial') AND EXISTS (
      SELECT 1 FROM json_each(source.detail,'$.properties') AS property
      WHERE json_extract(property.value,'$.key')=?) LIMIT ?`);
  function* propertySources(key, owner) {
    let count = 0;
    for (const row of metadata.iterate(key, owner ? -1 : MAX_SOURCES + 1)) {
      owner?.signal?.throwIfAborted();
      if (!owner && ++count > MAX_SOURCES) throw Error("invalid-scale-index");
      yield readSourceText(row, limits);
    }
  }
  const propertyLimits = {
    id: MIXED_SOURCE_LIMITS.id,
    path_key: MIXED_SOURCE_LIMITS.path_key,
    scope: MIXED_SOURCE_LIMITS.scope,
    profile: MIXED_SOURCE_LIMITS.profile,
    outcome: MIXED_SOURCE_LIMITS.outcome,
    property: SCALE_DETAIL_BYTES,
  };
  // Only called by the restricted reader within its already fully validated
  // readSnapshot. Read the one requested property, not the other metadata.
  const projected =
    mixed &&
    db.prepare(`SELECT ${textColumns(propertyLimits)} FROM (
      SELECT source.id,source.path_key,source.scope,source.profile,source.outcome,
        property.value AS property
      FROM source JOIN json_each(source.detail,'$.properties') AS property
      WHERE source.outcome IN ('complete','partial') AND json_extract(property.value,'$.key')=?
    )`);
  function* propertyEntries(key, owner) {
    if (!owner) throw Error("invalid-restricted-owner");
    checkOwnerConnection(db, owner);
    for (const row of projected.iterate(key)) {
      owner.signal?.throwIfAborted();
      yield readSourceText(row, propertyLimits);
    }
  }
  const binaryFields = `${boundedText("unit", DOCX_STORAGE_BYTES.unit)},${boundedText("locator", DOCX_STORAGE_BYTES.locator)},${boundedText("label", DOCX_STORAGE_BYTES.label)},CASE WHEN typeof(body)='text' AND octet_length(body)<=${DOCX_STORAGE_BYTES.body} THEN CAST(body AS BLOB) END AS excerpt`;
  const fields = mixed
    ? `${binaryFields},start,end,line`
    : `${boundedText("unit", 6)},start,end,line,CASE WHEN locator IS NULL AND label IS NULL AND typeof(body)='text' AND octet_length(body)<=${MD_SCALE_DESCRIPTOR.maxBytes} AND octet_length(body)=end-start THEN CAST(body AS BLOB) END AS excerpt`;
  const all = db.prepare(`SELECT ${fields} FROM evidence WHERE source=? ORDER BY rowid LIMIT ?`);
  const selected = db.prepare(`SELECT ${fields} FROM evidence WHERE source=? AND unit=?`);
  const matched = db.prepare(`SELECT source.id AS sourceId,evidence.rowid ${MATCH_ROWS}`);
  let titleRanked;
  const matchedSource = db.prepare(
    `SELECT source.id AS sourceId,evidence.rowid ${MATCH_FILTER} AND source.id=? ${MATCH_ORDER}`,
  );
  const hit = db.prepare(`SELECT ${fields} FROM evidence WHERE rowid=?`);
  // node:sqlite binds JS numbers as REAL. FTS5 needs an INTEGER rowid constraint.
  const highlight =
    mixed &&
    db.prepare(`SELECT CAST(highlight(lexical,0,
    CAST(x'ff' AS TEXT),CAST(x'fe' AS TEXT)) AS BLOB) AS marked
    FROM lexical WHERE rowid=CAST(? AS INTEGER) AND lexical MATCH ?`);
  const budget = db.prepare(
    "SELECT count(*) AS units, coalesce(sum(octet_length(body)),0) AS bytes FROM (SELECT body FROM evidence WHERE source=? LIMIT ?)",
  );
  function evidence(row) {
    if (!row) return undefined;
    if (Array.isArray(row)) return decodeEvidence(...row);
    const { unit, locator, label, excerpt, start, end, line } = row;
    return decodeEvidence(unit, locator, label, excerpt, start, end, line);
  }
  function checkedBudget(id, bytes, descriptor) {
    const count = budget.get(id, descriptor.maxUnits + 1);
    if (
      !Number.isSafeInteger(bytes) ||
      bytes < 0 ||
      bytes > descriptor.maxBytes ||
      count.units > descriptor.maxUnits ||
      count.bytes > (descriptor.maxExcerpts ?? bytes)
    )
      throw Error("invalid-scale-evidence");
    return count;
  }
  function* rows(id, bytes, descriptor = MD_SCALE_DESCRIPTOR) {
    checkedBudget(id, bytes, descriptor);
    for (const row of all.iterate(id, descriptor.maxUnits + 1)) yield evidence(row);
  }
  let proof;
  function proofRows(id, bytes, descriptor) {
    // The binary metadata sweep already requires null Markdown coordinates.
    // Keep the bounded byte projection and avoid named rows during full proof.
    if (!proof) {
      proof = db.prepare(
        `SELECT ${binaryFields} FROM evidence WHERE source=? ORDER BY rowid LIMIT ?`,
      );
      proof.setReturnArrays(true);
    }
    const count = checkedBudget(id, bytes, descriptor);
    // Materialize only small sources. Larger sources retain streaming bounds.
    const limit = descriptor.maxUnits + 1;
    return count.units <= 256 && count.bytes <= 1024 ** 2
      ? proof.all(id, limit)
      : proof.iterate(id, limit);
  }
  return {
    one(id) {
      const row = one.get(id);
      return row && readSourceText(row, limits);
    },
    byPath(key) {
      const row = path.get(key);
      return row && { id: exactText(row.id, "invalid-scale-index") };
    },
    rows,
    proofRows,
    evidence,
    describe: (id, bytes, descriptor) => Array.from(rows(id, bytes, descriptor)),
    selected: (id, unit) => evidence(selected.get(id, unit)),
    ...(mixed
      ? {
          matchSpan: (rowid, expression, body) =>
            admitsHighlight(body)
              ? markedSpan(highlight.get(rowid, expression).marked, body)
              : "span-resource-limit",
        }
      : {}),
    ...(mixed
      ? {
          propertySources,
          propertyEntries,
          phraseCounts: (phrases, ids) => countSourcePhrases(db, phrases, ids),
        }
      : {}),
    matches(term, sourceId, titleTerm) {
      if (sourceId !== undefined) return matchedSource.iterate(term, sourceId);
      if (mixed && titleTerm !== undefined) {
        titleRanked ??= bindTitleRanking(db);
        return titleRanked.iterate(titleTerm, term);
      }
      return matched.iterate(term);
    },
    hit: (rowid) => evidence(hit.get(rowid)),
  };
}
