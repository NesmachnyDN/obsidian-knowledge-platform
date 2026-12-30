import { DOCX_PARTIAL_REASONS } from "./docx-evidence.mjs";
import { enumerableData, exactJsonRecord } from "./evidence-shape.mjs";

export const DOCX_SCALE_PROFILE = "docx-zip-xml-structural-scale-v2";
export const MAX_DOCX_SCALE_REPLY = 24 * 1024 ** 2;
const MAX_EXCERPTS = 4 * 1024 ** 2;
export const DOCX_STORAGE_BYTES = Object.freeze({
  unit: 640,
  locator: 2048,
  label: 16,
  body: MAX_EXCERPTS,
  detail: 1024,
});
const MAX_UNITS = 8192;
export const DOCX_SCALE_DESCRIPTOR = Object.freeze({
  profile: DOCX_SCALE_PROFILE,
  contract: "structural-xml-scale-v2",
  suffix: ".docx",
  maxBytes: 32 * 1024 ** 2,
  maxUnits: MAX_UNITS,
  maxExcerpts: MAX_EXCERPTS,
});
const MAX_GRID_WIDTH = 128;
const MAIN = "word/document.xml";
const PARTIAL = new Set(DOCX_PARTIAL_REASONS);
// Exact known_part XML names in worker/docx_package.py that can contain
// referenced furniture. MAIN and [Content_Types].xml cannot be furniture.
const KNOWN_XML_PARTS = new Set([
  "word/styles.xml",
  "word/stylesWithEffects.xml",
  "word/settings.xml",
  "word/webSettings.xml",
  "word/fontTable.xml",
  "word/numbering.xml",
  "docProps/core.xml",
  "docProps/app.xml",
  "word/theme/theme1.xml",
]);
// Exact DocxError/refusal_reason codes in the scale producer and shared admission.
const FAILED = new Set([
  "active-content-type",
  "active-part",
  "active-relationship",
  "archive-compression-mismatch",
  "archive-crc-or-size-mismatch",
  "archive-header-mismatch",
  "archive-limit",
  "archive-member-limit",
  "archive-overlap",
  "archive-overlap-or-prefix",
  "archive-size-mismatch",
  "archive-unlisted-data",
  "empty-xml",
  "excerpt-limit",
  "external-or-invalid-relationship",
  "invalid-archive-directory",
  "invalid-archive-extra",
  "invalid-content-type-default",
  "invalid-content-type-target",
  "invalid-content-types",
  "invalid-document",
  "invalid-document-root",
  "invalid-encoding",
  "invalid-furniture-reference",
  "invalid-image-reference",
  "invalid-image-signature",
  "invalid-image-target",
  "invalid-main-content-type",
  "invalid-or-unsafe-docx",
  "invalid-relationship",
  "invalid-relationship-part",
  "invalid-relationship-reference",
  "invalid-relationships",
  "malformed-archive",
  "malformed-xml",
  "misnamed-relationships",
  "missing-package-reference",
  "part-content-type-mismatch",
  "relationship-escapes-package",
  "retained-xml-limit",
  "source-limit",
  "unit-limit",
  "unsafe-archive-entry",
  "unsafe-part-name",
  "unsafe-xml",
  "unsupported-archive-zip64",
  "unsupported-part",
  "unsupported-xml-encoding",
  "xml-byte-limit",
  "xml-limit",
]);

function invalid() {
  throw Error("INVALID_DOCX_SCALE_EVIDENCE");
}

export function exactRevision(value) {
  return typeof value === "string" && value.length === 64 && /^[0-9a-f]{64}$/u.test(value);
}

function index(value, max) {
  return Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0) && value <= max;
}

// The producer supports referenced hdr/ftr roots even in nonconventional OPC
// XML parts. Their canonical safe ASCII names may contain quotes or spaces.
function validPart(part) {
  if (typeof part !== "string" || part.length > 255) return false;
  const lower = part.toLowerCase();
  return (
    lower.endsWith(".xml") &&
    !/[^\x20-\x7e]|[\\:%?#]/u.test(part) &&
    part.split("/").every((component) => component && component !== "." && component !== "..") &&
    !["vbaproject", "activex", "/embeddings/", "vbadata"].some((term) => lower.includes(term)) &&
    lower !== "[content_types].xml" &&
    (part === MAIN || lower !== MAIN)
  );
}

// Adapter results have not necessarily passed through JSON. A hole must not
// skip validation or borrow its value from the prototype.
function denseArray(value, maxLength, validSlot) {
  if (
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype ||
    value.length > maxLength ||
    Reflect.ownKeys(value).length !== value.length + 1
  )
    return false;
  for (let i = 0; i < value.length; i++) {
    if (!enumerableData(value, i) || (validSlot && !validSlot(value[i], i))) return false;
  }
  return true;
}

function validCell(range, path) {
  return (
    denseArray(range, 4, (n, i) => index(n, i < 2 ? 100000 : MAX_GRID_WIDTH)) &&
    range.length === 4 &&
    range[1] === range[0] + 1 &&
    range[0] <= path.at(-3) &&
    range[2] < range[3] &&
    (path.at(-2) !== 0 || range[2] === 0)
  );
}

export function checkDocxScaleLocator(locator) {
  if (
    !exactJsonRecord(locator, ["kind", "part", "path", "startChar", "endChar", "cellRange"]) ||
    locator.kind !== "docx-structure" ||
    !validPart(locator.part) ||
    !denseArray(locator.path, 61, (n) => index(n, 99999)) ||
    !Object.is(locator.startChar, 0) ||
    !index(locator.endChar, MAX_EXCERPTS) ||
    locator.endChar === 0
  )
    invalid();
  const { part, path, cellRange } = locator;
  const depth = path.length - (part === MAIN ? 2 : 1);
  if (cellRange === null ? depth !== 0 : depth < 3 || depth % 3 || !validCell(cellRange, path))
    invalid();
}

function checkExcerpt(excerpt, endChar) {
  // Match Python str.strip on XML 1.0 text, including NEL and excluding BOM.
  if (
    typeof excerpt !== "string" ||
    !excerpt.isWellFormed() ||
    !/[^\t\n\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/u.test(excerpt)
  )
    invalid();
  const bytes = Buffer.byteLength(excerpt);
  if (bytes > MAX_EXCERPTS) invalid();
  // Well-formed UTF-16 has exactly one high surrogate per supplementary scalar.
  let count = excerpt.length;
  for (let i = 0; i < excerpt.length; i++) {
    const code = excerpt.charCodeAt(i);
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code >= 0xfffe) invalid();
    if (code >= 0xd800 && code <= 0xdbff) count--;
  }
  if (count !== endChar) invalid();
  return bytes;
}

export function checkedDocxScaleUnitBytes(unit) {
  if (!exactJsonRecord(unit, ["id", "locator", "label", "excerpt"])) invalid();
  checkDocxScaleLocator(unit.locator);
  const { part, path, endChar } = unit.locator;
  const labels = part === MAIN ? ["text", "heading", "list_item"] : ["furniture"];
  if (
    unit.id !== part + ":" + path.join(".") ||
    !labels.includes(unit.label) ||
    Buffer.byteLength(unit.id) > DOCX_STORAGE_BYTES.unit ||
    Buffer.byteLength(unit.label) > DOCX_STORAGE_BYTES.label
  )
    invalid();
  return checkExcerpt(unit.excerpt, endChar);
}

function checkOutcome({ outcome, reasons, units }) {
  if (outcome === "failed") {
    if (units.length || reasons.length !== 1 || !FAILED.has(reasons[0])) invalid();
  } else if (outcome === "complete") {
    if (!units.length || reasons.length) invalid();
  } else if (
    outcome !== "partial" ||
    !reasons.length ||
    reasons.length > PARTIAL.size ||
    !reasons.every((reason, i) => PARTIAL.has(reason) && (!i || reasons[i - 1] < reason)) ||
    reasons.includes("empty-content-unverified") !== (units.length === 0)
  )
    invalid();
}

function strictlyAfter(path, previous) {
  for (let i = 0; i < Math.min(path.length, previous.length); i++) {
    if (path[i] !== previous[i]) return path[i] > previous[i];
  }
  // A paragraph is a leaf; neither duplicate nor ancestor/descendant is valid.
  return false;
}

function tableRow(table, index) {
  const prior = table.row;
  if (prior?.index === index) return prior;
  // Every observed physical row consumes an ordinal. Unobserved elements
  // between rows may be omitted rows or table properties.
  table.row = {
    index,
    minOrdinal: prior ? prior.minOrdinal + 1 : 0,
    maxOrdinal: prior ? prior.maxOrdinal + index - prior.index : index,
  };
  return table.row;
}

function tableCell(row, index) {
  const prior = row.cell;
  if (prior?.index === index) return prior;
  // Each observed cell consumes at least one column, even if all its
  // evidence belongs to nested tables. Physical gaps may be properties
  // or cells without evidence; only adjacent known cells force continuity.
  const minStart = prior ? (prior.range?.[3] ?? prior.minStart + 1) : 0;
  if (minStart >= MAX_GRID_WIDTH) invalid();
  const exactStart =
    index === 0 || (prior?.range && index === prior.index + 1) ? minStart : undefined;
  row.cell = { index, minStart, exactStart };
  return row.cell;
}

function checkTableCell(row, index, range) {
  const cell = tableCell(row, index);
  if (range === null) return;
  if (
    range[0] < row.minOrdinal ||
    range[0] > row.maxOrdinal ||
    range[2] < cell.minStart ||
    (cell.exactStart !== undefined && range[2] !== cell.exactStart) ||
    (cell.range && range.some((n, i) => n !== cell.range[i]))
  )
    invalid();
  row.minOrdinal = row.maxOrdinal = range[0];
  cell.range = range;
}

function checkTable(tables, { part, path, cellRange: range }) {
  if (range === null) return;
  // Paths arrive in original XML order. Keep only the current table at
  // each nesting depth, and account for every enclosing row and cell.
  for (let offset = part === MAIN ? 2 : 1, level = 0; offset < path.length; offset += 3, level++) {
    const key = path.slice(0, offset).join(".");
    if (tables[level]?.key !== key) tables[level] = { key };
    const row = tableRow(tables[level], path[offset]);
    checkTableCell(row, path[offset + 1], offset === path.length - 3 ? range : null);
  }
}

function checkPart(parts, part, path, reasons) {
  if (parts.has(part.toLowerCase()) || parts.size >= 1024) invalid();
  if (part === MAIN) {
    if (parts.size || (path[0] !== 0 && !reasons.includes("unsupported-package-content")))
      invalid();
  } else if (
    !reasons.includes("furniture-placement-unqualified") ||
    (!KNOWN_XML_PARTS.has(part) &&
      !/^word\/(header|footer)[1-9][0-9]*\.xml$/u.test(part) &&
      !reasons.includes("unsupported-package-content"))
  )
    invalid();
  parts.add(part.toLowerCase());
}

function checkUnits(units, reasons) {
  let bytes = 0,
    previous;
  const parts = new Set();
  const tables = [];
  for (const unit of units) {
    bytes += checkedDocxScaleUnitBytes(unit);
    if (bytes > MAX_EXCERPTS) invalid();
    const { part, path } = unit.locator;
    if (part === previous?.part) {
      if (!strictlyAfter(path, previous.path) || (part === MAIN && path[0] !== previous.path[0]))
        invalid();
    } else {
      checkPart(parts, part, path, reasons);
      tables.length = 0;
    }
    checkTable(tables, unit.locator);
    previous = unit.locator;
  }
  return bytes;
}

// Bound container depth and structural token allocation before JSON.parse,
// even for invalid frames with vast arrays or deeply nested objects.
function checkJsonShape(text) {
  let depth = 0,
    tokens = 0,
    quoted = false;
  const delta = { "{": 1, "[": 1, "}": -1, "]": -1, ",": 0, ":": 0 };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === "\\") i++;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (Object.hasOwn(delta, char)) {
      depth += delta[char];
      if (++tokens > 128 * MAX_UNITS + 1024 || depth > 5 || depth < 0) invalid();
    }
  }
  if (depth || quoted) invalid();
}

// The parser owns the only object graph returned; no partially validated units
// are visible to the caller. Compact JSON equality also rejects duplicate keys,
// BOM, alternate numeric spellings and extra whitespace/frames.
export function checkedDocxScaleFrame(frame, revision) {
  if (
    !Buffer.isBuffer(frame) ||
    !frame.length ||
    frame.length > MAX_DOCX_SCALE_REPLY ||
    !exactRevision(revision)
  )
    invalid();
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(frame);
  checkJsonShape(text);
  const value = JSON.parse(text);
  checkedDocxScaleExcerptBytes(value, revision);
  if (JSON.stringify(value) !== text) invalid();
  return value;
}

export function checkedDocxScaleExcerptBytes(value, revision) {
  if (
    !exactJsonRecord(value, ["revision", "profile", "outcome", "reasons", "properties", "units"]) ||
    !exactRevision(revision) ||
    value.revision !== revision ||
    value.profile !== DOCX_SCALE_PROFILE ||
    !denseArray(value.properties, 0) ||
    !denseArray(value.units, MAX_UNITS) ||
    !denseArray(value.reasons, PARTIAL.size)
  )
    invalid();
  checkOutcome(value);
  return checkUnits(value.units, value.reasons);
}
