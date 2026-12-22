import { isMap, isScalar, isSeq, parseDocument } from "yaml";

import { isDeepStrictEqual } from "node:util";
import {
  MD_SCALE_DESCRIPTOR,
  MD_HEADER_BYTES,
  MD_SCALE_PROFILE,
  checkScaleDetail,
  checkedScaleUnit,
} from "./extraction-profile.mjs";
import { MAX_SOURCE_BYTES } from "./source-primitives.mjs";
export { MAX_SOURCE_BYTES } from "./source-primitives.mjs";
const MAX_HEADER_BYTES = MD_HEADER_BYTES;
const MAX_PROPERTIES = 64;
const MAX_UNITS = 128;
export { MD_SCALE_PROFILE };
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function scalar(node) {
  if (!isScalar(node) || node.tag || node.anchor) throw Error("unsupported-property");
  const value = typeof node.value === "bigint" ? Number(node.value) : node.value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw Error("unsupported-number");
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) throw Error("unsafe-integer");
  }
  if (value === null) return [null, "null"];
  if (
    typeof value === "string" &&
    node.type === "PLAIN" &&
    /^\d{4}-\d{2}-\d{2}$/u.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  )
    return [value, "date"];
  return [value, typeof value];
}

function property({ key, value }) {
  if (
    !isScalar(key) ||
    key.tag ||
    key.anchor ||
    typeof key.value !== "string" ||
    !/^[A-Za-z_][\w-]{0,63}$/u.test(key.value)
  )
    throw Error("unsupported-key");
  if (isSeq(value)) {
    if (value.tag || value.anchor || value.items.length > MAX_PROPERTIES)
      throw Error("unsupported-list");
    return { key: key.value, type: "list", value: value.items.map((item) => scalar(item)[0]) };
  }
  const [atom, type] = scalar(value);
  return { key: key.value, type, value: atom };
}

function properties(yaml) {
  if (Buffer.byteLength(yaml) > MAX_HEADER_BYTES)
    return { properties: [], reason: "frontmatter-limit" };
  if (yaml.trim() === "") return { properties: [] };
  if (/^%/mu.test(yaml)) return { properties: [], reason: "unsupported-directive" };
  try {
    const doc = parseDocument(yaml, { schema: "core", uniqueKeys: true, intAsBigInt: true });
    if (doc.errors.some((issue) => issue.code === "DUPLICATE_KEY"))
      return { properties: [], reason: "duplicate-frontmatter-key" };
    if (doc.errors.length || doc.warnings.length)
      return { properties: [], reason: "malformed-frontmatter" };
    if (
      !isMap(doc.contents) ||
      doc.contents.tag ||
      doc.contents.anchor ||
      doc.contents.items.length > MAX_PROPERTIES
    )
      return { properties: [], reason: "unsupported-frontmatter" };
    return { properties: doc.contents.items.map(property) };
  } catch {
    return { properties: [], reason: "unsupported-property" };
  }
}

function* lineEvidence(body, offset, firstLine) {
  let ordinal = 0;
  let line = firstLine;
  for (const [full, excerpt] of body.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/gu)) {
    if (!full) break;
    if (excerpt.trim()) {
      yield {
        id: "h" + ++ordinal,
        start: offset,
        end: offset + Buffer.byteLength(excerpt),
        line,
        excerpt,
      };
    }
    offset += Buffer.byteLength(full);
    line++;
  }
}

function evidence(body, offset, line, maxUnits) {
  const units = [];
  for (const unit of lineEvidence(body, offset, line)) {
    if (units.length === maxUnits) return null;
    units.push(unit);
  }
  return units;
}

function failed(reason) {
  return { outcome: "failed", reason, properties: [], units: [] };
}

function bodySpan(text, physicalLines) {
  let header = "";
  let body = text;
  let bytes = 0;
  let line = 1;
  if (/^\uFEFF?---\r?\n/u.test(text)) {
    // Scale delimiters use only physical line boundaries and true EOF.
    const block = physicalLines
      ? /^\uFEFF?---\r?\n([\s\S]*?)(?<=[\r\n])---(?:\r\n|\r|\n|$)/u.exec(text)
      : /^\uFEFF?---\r?\n([\s\S]*?)^---(?:\r?\n|$)/mu.exec(text);
    if (!block) return null;
    header = block[1];
    body = text.slice(block[0].length);
    bytes = Buffer.byteLength(block[0]);
    line += (block[0].match(physicalLines ? /\r\n|\r|\n/gu : /\n/gu) ?? []).length;
  }
  return { header, body, bytes, line };
}

function parseLines(raw, maxBytes, maxUnits, physicalLines) {
  if (raw.length > maxBytes) return failed("source-limit");
  let text;
  try {
    text = UTF8.decode(raw);
  } catch {
    return failed("invalid-utf8");
  }
  const span = bodySpan(text, physicalLines);
  if (!span)
    return { outcome: "partial", reason: "unclosed-frontmatter", properties: [], units: [] };
  const { header, body, bytes, line } = span;
  const parsed = properties(header);
  const units = evidence(body, bytes, line, maxUnits);
  if (!units) return failed("unit-limit");
  if (parsed.reason) return { outcome: "partial", ...parsed, units };
  return {
    outcome: units.length || parsed.properties.length ? "complete" : "empty",
    ...parsed,
    units,
  };
}

export function parseMarkdown(raw) {
  // Keep the historical v1 frontmatter recognition, line count and limits.
  return parseLines(raw, MAX_SOURCE_BYTES, MAX_UNITS, false);
}

// Explicit fixed-profile extraction, shared by the inactive candidate writer.
export function parseMarkdownScale(raw) {
  const parsed =
    raw instanceof Uint8Array
      ? parseLines(raw, MD_SCALE_DESCRIPTOR.maxBytes, MD_SCALE_DESCRIPTOR.maxUnits, true)
      : failed("invalid-source-bytes");
  return { profile: MD_SCALE_PROFILE, ...parsed };
}

// Only the trusted in-process parser supplies the Properties. Check its complete
// evidence stream against the immutable original before canonical publication.
export function checkedMarkdownScale(raw) {
  const { profile, units, outcome, ...detail } = parseMarkdownScale(raw);
  if (
    profile !== MD_SCALE_PROFILE ||
    !Array.isArray(units) ||
    units.length > MD_SCALE_DESCRIPTOR.maxUnits ||
    raw.length > MD_SCALE_DESCRIPTOR.maxBytes
  )
    throw Error("invalid-scale-result");
  checkScaleDetail(outcome, detail, units.length);
  verifyScaleCoverage(raw, units, outcome, detail.reason);
  return { units, outcome, ...detail };
}

function verifyScaleCoverage(raw, units, outcome, reason) {
  let text;
  try {
    text = UTF8.decode(raw);
  } catch {
    if (outcome === "failed" && reason === "invalid-utf8") return;
    throw Error("invalid-scale-coverage");
  }
  const span = bodySpan(text, true);
  if (!span) {
    if (outcome === "partial" && reason === "unclosed-frontmatter") return;
    throw Error("invalid-scale-coverage");
  }
  verifyScaleLines(span, raw.length, units, outcome, reason);
}

function verifyScaleLines(span, bytes, units, outcome, reason) {
  let count = 0;
  for (const expected of lineEvidence(span.body, span.bytes, span.line)) {
    if (++count > MD_SCALE_DESCRIPTOR.maxUnits) {
      if (outcome === "failed" && reason === "unit-limit") return;
      throw Error("invalid-scale-coverage");
    }
    if (
      outcome !== "failed" &&
      !isDeepStrictEqual(checkedScaleUnit(units[count - 1], bytes), expected)
    )
      throw Error("invalid-scale-coverage");
  }
  if (outcome === "failed" || reason === "unclosed-frontmatter" || count !== units.length)
    throw Error("invalid-scale-coverage");
}
