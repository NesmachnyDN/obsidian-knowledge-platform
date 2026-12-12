import { pdfLocator } from "./evidence-locator.mjs";

export const MD_PROFILE = "markdown-yaml-2.9.1-lines-v1";
export const PDF_PROFILE = "pdf-poppler-24.02.0-noble.11-native-lines-v1";
const MAX_RESULT_BYTES = 1024 * 1024;

function exact(value, fields) {
  return (
    value !== null &&
    typeof value === "object" &&
    Object.keys(value).length === fields.length &&
    fields.every((key) => Object.hasOwn(value, key))
  );
}

function checkedUnit(unit) {
  if (
    !exact(unit, ["id", "locator", "excerpt"]) ||
    typeof unit.excerpt !== "string" ||
    !unit.excerpt ||
    Buffer.byteLength(unit.excerpt) > MAX_RESULT_BYTES
  )
    throw Error("invalid-pdf-evidence");
  const locator = pdfLocator(unit.locator);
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
  const units = value.units.map(checkedUnit);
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
  return profile === PDF_PROFILE ? { profile } : {};
}
