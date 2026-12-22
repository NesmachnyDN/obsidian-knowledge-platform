import { exact } from "./evidence-shape.mjs";
// Bounded structural evidence from the reviewed synthetic DOCX profile only.
export const DOCX_PROFILE = "docx-zip-xml-structural-v1";
const MAIN = "word/document.xml";
const MAX_BYTES = 1024 * 1024;
export const DOCX_PARTIAL_REASONS = Object.freeze([
  "unsupported-paragraph-content",
  "unsupported-table-structure",
  "unsupported-cell-content",
  "unsupported-block-content",
  "furniture-placement-unqualified",
  "unreferenced-furniture",
  "unsupported-package-content",
  "empty-content-unverified",
]);
const PARTIAL = new Set(DOCX_PARTIAL_REASONS);

function index(value, max) {
  return Number.isSafeInteger(value) && value >= 0 && value <= max;
}

function cellRange(value) {
  if (value === null) return null;
  if (
    !Array.isArray(value) ||
    value.length !== 4 ||
    !value.slice(0, 2).every((n) => index(n, 50000)) ||
    !value.slice(2).every((n) => index(n, 128)) ||
    value[1] !== value[0] + 1 ||
    value[2] >= value[3]
  )
    throw Error("invalid-docx-locator");
  return [...value];
}

export function docxLocator(value) {
  if (
    !exact(value, ["kind", "part", "path", "startChar", "endChar", "cellRange"]) ||
    value.kind !== "docx-structure" ||
    typeof value.part !== "string" ||
    (value.part !== MAIN && !/^word\/(?:header|footer)[1-9]\d{0,4}\.xml$/u.test(value.part)) ||
    !Array.isArray(value.path) ||
    !value.path.every((n) => index(n, 49999)) ||
    value.startChar !== 0 ||
    !index(value.endChar, MAX_BYTES) ||
    value.endChar === 0
  )
    throw Error("invalid-docx-locator");
  const cell = cellRange(value.cellRange);
  const depth = value.part === MAIN ? 2 : 1;
  if (value.path.length !== depth + (cell === null ? 0 : 3)) throw Error("invalid-docx-locator");
  return { ...value, path: [...value.path], cellRange: cell };
}

export function checkedDocxUnit(unit) {
  if (
    !exact(unit, ["id", "locator", "label", "excerpt"]) ||
    typeof unit.excerpt !== "string" ||
    !unit.excerpt.trim() ||
    !unit.excerpt.isWellFormed() ||
    [...unit.excerpt].some(
      (char) => char.charCodeAt(0) < 32 && !["\t", "\n", "\r"].includes(char),
    ) ||
    Buffer.byteLength(unit.excerpt) > MAX_BYTES
  )
    throw Error("invalid-docx-evidence");
  const locator = docxLocator(unit.locator);
  const labels = locator.part === MAIN ? ["text", "heading", "list_item"] : ["furniture"];
  if (
    unit.id !== `${locator.part}:${locator.path.join(".")}` ||
    !labels.includes(unit.label) ||
    [...unit.excerpt].length !== locator.endChar
  )
    throw Error("invalid-docx-evidence");
  return { id: unit.id, locator, label: unit.label, excerpt: unit.excerpt };
}

function validOutcome({ outcome, reasons, units }) {
  if (outcome === "failed")
    return units.length === 0 && reasons.length === 1 && reasons[0] === "invalid-or-unsafe-docx";
  if (outcome === "complete") return units.length > 0 && reasons.length === 0;
  return (
    outcome === "partial" &&
    reasons.length > 0 &&
    reasons.every((reason, i) => PARTIAL.has(reason) && (i === 0 || reasons[i - 1] < reason)) &&
    reasons.includes("empty-content-unverified") === (units.length === 0)
  );
}

function after(path, previous) {
  for (let i = 0; i < Math.min(path.length, previous.length); i++) {
    if (path[i] !== previous[i]) return path[i] > previous[i];
  }
  return path.length > previous.length;
}

function checkedOrder(units) {
  const parts = new Set();
  let previous;
  let bytes = 0;
  for (const unit of units) {
    const { part, path } = unit.locator;
    bytes += Buffer.byteLength(unit.excerpt);
    if (bytes > MAX_BYTES) throw Error("invalid-docx-evidence");
    if (previous?.part === part) {
      if (!after(path, previous.path)) throw Error("invalid-docx-evidence");
    } else {
      if (parts.has(part) || (part === MAIN && parts.size)) throw Error("invalid-docx-evidence");
      parts.add(part);
    }
    previous = unit.locator;
  }
}

export function checkedDocxResult(value, revision) {
  if (
    !exact(value, ["revision", "profile", "outcome", "reasons", "properties", "units"]) ||
    value.revision !== revision ||
    value.profile !== DOCX_PROFILE ||
    !Array.isArray(value.properties) ||
    value.properties.length !== 0 ||
    !Array.isArray(value.units) ||
    value.units.length > 128 ||
    !Array.isArray(value.reasons) ||
    value.reasons.length > PARTIAL.size ||
    !validOutcome(value)
  )
    throw Error("invalid-docx-result");
  const units = value.units.map(checkedDocxUnit);
  checkedOrder(units);
  return { outcome: value.outcome, reasons: [...value.reasons], properties: [], units };
}
