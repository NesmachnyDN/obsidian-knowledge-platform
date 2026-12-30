import {
  checkedDocxScaleExcerptBytes,
  DOCX_SCALE_PROFILE,
  DOCX_STORAGE_BYTES,
} from "../docx-scale-evidence.mjs";
import {
  checkedBatchedPdfUnit,
  checkScaleDetail,
  MD_SCALE_PROFILE,
  MD_SCALE_DESCRIPTOR,
} from "../extraction-profile.mjs";
import { exact } from "../evidence-shape.mjs";
import { validPendingAdmission } from "../admission-token.mjs";
import { checkedTerminal } from "../pdf-batched-wire.mjs";
import { descriptorForPath } from "../practical-profiles.mjs";
import { checkOwnerConnection } from "../source-coordinates.mjs";
import { MAX_SOURCES } from "../source-primitives.mjs";

function invalid() {
  throw Error("invalid-practical-evidence");
}

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function practicalUnit(row, profile = row.profile) {
  const locator = JSON.parse(row.locator);
  if (JSON.stringify(locator) !== row.locator) invalid();
  const excerpt = UTF8.decode(row.excerpt);
  if (profile === DOCX_SCALE_PROFILE) return { id: row.id, locator, excerpt, label: row.label };
  return checkedBatchedPdfUnit({ id: row.id, locator, excerpt });
}

function checkPdf(source, detail, rows, descriptor) {
  if (
    !exact(detail, ["properties", "pages", "reason", "unitCount", "excerpt_bytes"]) ||
    !Array.isArray(detail.properties) ||
    detail.properties.length ||
    !Number.isInteger(detail.pages) ||
    detail.pages < 0 ||
    detail.pages > descriptor.maxPages
  )
    invalid();
  let ordinal = 0,
    count = 0,
    bytes = 0;
  for (const row of rows) {
    const { locator, excerpt } = row;
    count++;
    const next = (locator.page - 1) * 65536 + locator.line;
    if (next <= ordinal || locator.page > detail.pages) invalid();
    ordinal = next;
    bytes += Buffer.byteLength(excerpt);
  }
  const totals = { pages: detail.pages, units: count, excerpt_bytes: bytes };
  checkedTerminal(
    {
      kind: "terminal",
      profile: source.profile,
      revision: source.rev,
      outcome: source.outcome,
      reason: detail.reason,
      pages: detail.pages,
      units: detail.unitCount,
      excerpt_bytes: detail.excerpt_bytes,
    },
    totals,
    true,
  );
}

function* checkedBinaryRows(reads, source, descriptor, progress, signal) {
  let count = 0;
  for (const row of reads.proofRows(source.id, source.bytes, descriptor)) {
    if (++count % 256 === 0) {
      if (progress) progress.check();
      else signal?.throwIfAborted();
    }
    yield practicalUnit(reads.evidence(row), source.profile);
  }
}

function checkBinary(reads, source, descriptor, detail, progress, signal) {
  const rows = checkedBinaryRows(reads, source, descriptor, progress, signal);
  if (source.bytes === 0) invalid();
  if (source.profile === DOCX_SCALE_PROFILE) {
    if (!exact(detail, ["properties", "reasons", "unitCount", "excerpt_bytes"])) invalid();
    const units = Array.from(rows);
    const { unitCount, excerpt_bytes, ...metadata } = detail;
    const bytes = checkedDocxScaleExcerptBytes(
      {
        ...metadata,
        revision: source.rev,
        profile: source.profile,
        outcome: source.outcome,
        units,
      },
      source.rev,
    );
    if (unitCount !== units.length || bytes !== excerpt_bytes) invalid();
  } else checkPdf(source, detail, rows, descriptor);
}

function checkSourceEvidence(reads, source, count, owner, progress) {
  const detail = JSON.parse(source.detail);
  if (JSON.stringify(detail) !== source.detail) invalid();
  if (source.outcome === "pending") {
    if (
      source.detail !== "{}" &&
      !validPendingAdmission(
        detail,
        source.scope === "restricted" && (source.profile === MD_SCALE_PROFILE || owner?.mixed),
      )
    )
      invalid();
  } else if (source.profile === MD_SCALE_PROFILE)
    checkScaleDetail(
      source.outcome,
      detail,
      count.get(source.id, MD_SCALE_DESCRIPTOR.maxUnits + 1).n,
    );
  else
    checkBinary(reads, source, descriptorForPath(source.path_key), detail, progress, owner?.signal);
}

// Page by physical rows, including sparse and negative rowids. Keep the
// endpoints exact across the full SQLite integer range and never read bodies here.
export function invalidEvidencePage(db, signal, bad, ...parameters) {
  const page = db.prepare("SELECT rowid FROM evidence WHERE rowid>=? ORDER BY rowid LIMIT 256");
  page.setReadBigInts(true);
  let first = -(1n << 63n);
  for (;;) {
    signal?.throwIfAborted();
    const rows = page.all(first);
    if (!rows.length) return false;
    const last = rows.at(-1).rowid;
    if (bad.get(first, last, ...parameters)) return true;
    if (last === (1n << 63n) - 1n) return false;
    first = last + 1n;
  }
}

function verifyBinaryMetadata(db, signal) {
  // Validate physical column types and lengths before projecting even one binary row.
  const bad = db.prepare(`SELECT 1 FROM evidence e CROSS JOIN source s ON s.id=e.source
    WHERE e.rowid BETWEEN ? AND ? AND s.profile<>? AND (s.outcome NOT IN ('partial','complete') OR typeof(e.unit)<>'text'
    OR typeof(e.body)<>'text' OR octet_length(e.body)>${DOCX_STORAGE_BYTES.body} OR typeof(e.locator)<>'text'
    OR octet_length(e.locator)>CASE WHEN s.profile=? THEN ${DOCX_STORAGE_BYTES.locator} ELSE 512 END
    OR octet_length(e.unit)>CASE WHEN s.profile=? THEN ${DOCX_STORAGE_BYTES.unit} ELSE 12 END
    OR e.start IS NOT NULL OR e.end IS NOT NULL OR e.line IS NOT NULL
    OR CASE WHEN s.profile=? THEN typeof(e.label)<>'text' OR octet_length(e.label)>${DOCX_STORAGE_BYTES.label} ELSE e.label IS NOT NULL END) LIMIT 1`);
  if (
    invalidEvidencePage(
      db,
      signal,
      bad,
      MD_SCALE_PROFILE,
      DOCX_SCALE_PROFILE,
      DOCX_SCALE_PROFILE,
      DOCX_SCALE_PROFILE,
    )
  )
    invalid();
}

export function verifyPracticalRows(db, reads, owner) {
  checkOwnerConnection(db, owner);
  verifyBinaryMetadata(db, owner?.signal);
  if (
    db
      .prepare(
        "SELECT 1 FROM source WHERE outcome='pending' AND detail<>'{}' GROUP BY detail HAVING count(*)>1 LIMIT 1",
      )
      .get()
  )
    invalid();
  const count = db.prepare(
    "SELECT count(*) AS n FROM (SELECT rowid FROM evidence WHERE source=? LIMIT ?)",
  );
  // Only the first writer snapshot can resume. A peer-triggered revalidation
  // on this connection must start from the beginning.
  const progress = owner?.initialProof?.();
  if (progress) owner.initialProof = undefined;
  const sources = progress
    ? db.prepare("SELECT id FROM source WHERE id>? ORDER BY id").iterate(progress.cursor ?? "")
    : db.prepare("SELECT id FROM source LIMIT ?").iterate(owner ? -1 : MAX_SOURCES + 1);
  for (const { id } of sources) {
    if (progress) progress.check();
    else owner?.signal?.throwIfAborted();
    checkSourceEvidence(reads, reads.one(id), count, owner, progress);
    if (progress) progress.cursor = id;
  }
  if (progress) {
    progress.check();
    progress.complete();
  }
  return progress;
}
