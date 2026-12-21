import { exact } from "./evidence-shape.mjs";
import { DOCX_PROFILE } from "./docx-evidence.mjs";
export { DOCX_PROFILE, checkedDocxResult } from "./docx-evidence.mjs";
import { batchedPdfLocator, pdfLocator } from "./evidence-locator.mjs";

export const MD_PROFILE = "markdown-yaml-2.9.1-lines-v1";
export const BATCHED_PDF_PROFILE = "pdf-poppler-24.02.0-noble.11-native-lines-batched-v2";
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

function checkedLineUnit(unit, maxBytes, checkLocator) {
  if (
    !exact(unit, ["id", "locator", "excerpt"]) ||
    typeof unit.excerpt !== "string" ||
    !unit.excerpt ||
    Buffer.byteLength(unit.excerpt) > maxBytes
  )
    throw Error("invalid-pdf-evidence");
  const locator = checkLocator(unit.locator);
  const words = unit.excerpt.split(" ");
  if (
    unit.id !== `p${locator.page}l${locator.line}` ||
    locator.startWord !== 0 ||
    locator.endWord !== words.length ||
    words.some(
      (word) => !word || /\s/u.test(word) || [...word].some((char) => char.charCodeAt(0) < 32),
    )
  )
    throw Error("invalid-pdf-evidence");
  return { id: unit.id, locator, excerpt: unit.excerpt };
}

export function checkedPdfUnit(unit) {
  return checkedLineUnit(unit, MAX_RESULT_BYTES, pdfLocator);
}

export function checkedBatchedPdfUnit(unit) {
  const checked = checkedLineUnit(unit, 4 * MAX_RESULT_BYTES, batchedPdfLocator);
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
  return [PDF_PROFILE, DOCX_PROFILE].includes(profile) ? { profile } : {};
}
