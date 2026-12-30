import { DOCX_SCALE_PROFILE } from "./docx-scale-evidence.mjs";
import { exact } from "./evidence-shape.mjs";
import { DOCX_PROFILE } from "./docx-evidence.mjs";
export { DOCX_PROFILE, checkedDocxResult } from "./docx-evidence.mjs";
import { BATCHED_PDF_PROFILE, batchedPdfLocator, pdfLocator } from "./evidence-locator.mjs";

export const MD_PROFILE = "markdown-yaml-2.9.1-lines-v1";
export { BATCHED_PDF_PROFILE };
export const MD_HEADER_BYTES = 8 * 1024;
export const MD_SCALE_PROFILE = "markdown-yaml-2.9.1-lines-scale-v2";
// Trusted static registry for v7. The contract identity binds the fixed descriptor;
// SQL metadata is only a compatibility assertion, never an adapter selector.
export const MD_SCALE_DESCRIPTOR = Object.freeze({
  profile: MD_SCALE_PROFILE,
  contract: "markdown-line-evidence-v1",
  suffix: ".md",
  locator: "utf8-line",
  maxBytes: 1024 * 1024,
  maxUnits: 16_384,
  maxHeaderBytes: MD_HEADER_BYTES,
});
export const V7_PROFILES = Object.freeze([MD_SCALE_DESCRIPTOR]);
// Escaping up to six bytes per header byte, at most 64*64 atoms with up
// to 32 bytes of numeric/JSON overhead each, 64 property wrappers/keys
// at 128 bytes each, and 256 bytes for the outer envelope/reason.
export const SCALE_DETAIL_BYTES =
  6 * MD_SCALE_DESCRIPTOR.maxHeaderBytes + 64 * 64 * 32 + 64 * 128 + 256;
export const PDF_PROFILE = "pdf-poppler-24.02.0-noble.11-native-lines-v1";
// The existing fixed profile names are also the sole named-format mapping.
export function sourceProfile(path, mixed = false) {
  if (typeof path !== "string") return null;
  if (path.endsWith(".md")) return MD_PROFILE;
  if (mixed && path.endsWith(".pdf")) return PDF_PROFILE;
  if (mixed && path.endsWith(".docx")) return DOCX_PROFILE;
  return null;
}

const MAX_RESULT_BYTES = 1024 * 1024;
export const BATCHED_PDF_UNIT_BYTES = 4 * MAX_RESULT_BYTES;

function checkedLineUnit(unit, maxBytes, checkLocator) {
  if (
    !exact(unit, ["id", "locator", "excerpt"]) ||
    typeof unit.excerpt !== "string" ||
    !unit.excerpt ||
    Buffer.byteLength(unit.excerpt) > maxBytes
  )
    throw Error("invalid-pdf-evidence");
  const locator = checkLocator(unit.locator);
  // Count ASCII separators without allocating words or arrays of code points.
  let words = 1;
  for (let i = 0; i < unit.excerpt.length; i++) {
    const code = unit.excerpt.charCodeAt(i);
    if (code < 32) throw Error("invalid-pdf-evidence");
    if (code === 32) words++;
  }
  if (
    unit.id !== `p${locator.page}l${locator.line}` ||
    locator.startWord !== 0 ||
    locator.endWord !== words ||
    /^ | $|  |[^ \S]/u.test(unit.excerpt)
  )
    throw Error("invalid-pdf-evidence");
  return { id: unit.id, locator, excerpt: unit.excerpt };
}

export function checkedPdfUnit(unit) {
  return checkedLineUnit(unit, MAX_RESULT_BYTES, pdfLocator);
}

export function checkedBatchedPdfUnit(unit) {
  const checked = checkedLineUnit(unit, BATCHED_PDF_UNIT_BYTES, batchedPdfLocator);
  // Python treats NEL as whitespace; ECMAScript \s does not. Keep v2 aligned with the producer.
  if (!checked.excerpt.isWellFormed() || checked.excerpt.includes("\u0085"))
    throw Error("invalid-pdf-evidence");
  return checked;
}

function validOutcome({ outcome, reason, units }) {
  if (outcome === "failed")
    return units.length === 0 && ["source-limit", "native-extraction-failed"].includes(reason);
  if (outcome !== "partial") return false;
  return units.length
    ? reason === "native-text-only"
    : ["image-without-native-text", "no-native-text-unverified"].includes(reason);
}

export function checkedPdfResult(value, revision) {
  if (
    !exact(value, ["revision", "profile", "outcome", "reason", "properties", "units"]) ||
    value.revision !== revision ||
    value.profile !== PDF_PROFILE ||
    !Array.isArray(value.properties) ||
    value.properties.length !== 0 ||
    !Array.isArray(value.units) ||
    value.units.length > 128 ||
    !validOutcome(value)
  )
    throw Error("invalid-pdf-result");
  const units = value.units.map(checkedPdfUnit);
  let previous = 0;
  let bytes = 0;
  for (const unit of units) {
    const ordinal = (unit.locator.page - 1) * 65536 + unit.locator.line;
    bytes += Buffer.byteLength(unit.excerpt);
    if (ordinal <= previous || bytes > MAX_RESULT_BYTES) throw Error("invalid-pdf-evidence");
    previous = ordinal;
  }
  return { outcome: value.outcome, reason: value.reason, properties: [], units };
}

export function profileFields(profile) {
  return [
    PDF_PROFILE,
    BATCHED_PDF_PROFILE,
    DOCX_PROFILE,
    DOCX_SCALE_PROFILE,
    MD_SCALE_PROFILE,
  ].includes(profile)
    ? { profile }
    : {};
}

const SCALE_PARTIAL_REASONS = new Set([
  "frontmatter-limit",
  "unsupported-directive",
  "duplicate-frontmatter-key",
  "malformed-frontmatter",
  "unsupported-frontmatter",
  "unsupported-property",
  "unclosed-frontmatter",
]);

function propertyAtom(value) {
  return (
    value === null ||
    typeof value === "boolean" ||
    (typeof value === "string" &&
      Buffer.byteLength(value) <= 6 * MD_SCALE_DESCRIPTOR.maxHeaderBytes) ||
    (typeof value === "number" &&
      Number.isFinite(value) &&
      (!Number.isInteger(value) || Number.isSafeInteger(value)))
  );
}

function scaleProperty(property) {
  if (
    !exact(property, ["key", "type", "value"]) ||
    typeof property.key !== "string" ||
    !/^[A-Za-z_][\w-]{0,63}$/u.test(property.key)
  )
    return false;
  const { type, value } = property;
  if (type === "list")
    return Array.isArray(value) && value.length <= 64 && value.every(propertyAtom);
  if (type === "date")
    return (
      typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}$/u.test(value) &&
      !Number.isNaN(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value
    );
  return propertyAtom(value) && type === (value === null ? "null" : typeof value);
}

// Validate the canonical outcome and typed metadata without accessing originals.
export function checkScaleDetail(outcome, detail, count) {
  const reasoned = outcome === "partial" || outcome === "failed";
  if (
    !exact(detail, reasoned ? ["properties", "reason"] : ["properties"]) ||
    !Array.isArray(detail.properties) ||
    detail.properties.length > 64 ||
    !detail.properties.every(scaleProperty) ||
    new Set(detail.properties.map(({ key }) => key)).size !== detail.properties.length ||
    (reasoned && detail.properties.length !== 0)
  )
    throw Error("invalid-scale-detail");
  checkScaleOutcome(outcome, detail, count);
  // Count serialized bytes incrementally to avoid constructing an oversized
  // aggregate even when this validator receives an invalid in-memory object.
  let bytes = Buffer.byteLength(JSON.stringify({ ...detail, properties: [] }));
  for (const [i, property] of detail.properties.entries()) {
    bytes += Buffer.byteLength(JSON.stringify(property)) + Number(i > 0);
    if (bytes > SCALE_DETAIL_BYTES) throw Error("invalid-scale-detail");
  }
}

function checkScaleOutcome(outcome, { reason, properties }, count) {
  if (outcome === "failed" && ["invalid-utf8", "unit-limit"].includes(reason) && count === 0)
    return;
  if (
    outcome === "partial" &&
    SCALE_PARTIAL_REASONS.has(reason) &&
    (reason !== "unclosed-frontmatter" || count === 0)
  )
    return;
  if (outcome === "empty" && count === 0 && properties.length === 0) return;
  if (outcome === "complete" && (count > 0 || properties.length > 0)) return;
  throw Error("invalid-scale-outcome");
}

export function validScaleAddress({ id, start, end, line }, bytes = MD_SCALE_DESCRIPTOR.maxBytes) {
  const ordinal =
    typeof id === "string" && /^h[1-9][0-9]{0,4}$/u.test(id) ? Number(id.slice(1)) : 0;
  return (
    ordinal > 0 &&
    ordinal <= MD_SCALE_DESCRIPTOR.maxUnits &&
    [bytes, start, end, line].every(Number.isSafeInteger) &&
    bytes <= MD_SCALE_DESCRIPTOR.maxBytes &&
    start >= 0 &&
    end > start &&
    end <= bytes &&
    line >= ordinal &&
    line <= start + 1
  );
}

export function checkedScaleUnit(unit, bytes) {
  if (
    !exact(unit, ["id", "start", "end", "line", "excerpt"]) ||
    !Number.isSafeInteger(bytes) ||
    !validScaleAddress(unit, bytes)
  )
    throw Error("invalid-scale-evidence");
  checkScaleExcerpt(unit);
  return unit;
}

function checkScaleExcerpt(unit) {
  if (
    typeof unit.excerpt !== "string" ||
    !unit.excerpt.isWellFormed() ||
    !unit.excerpt.trim() ||
    /[\r\n]/u.test(unit.excerpt) ||
    Buffer.byteLength(unit.excerpt) !== unit.end - unit.start
  )
    throw Error("invalid-scale-evidence");
}
