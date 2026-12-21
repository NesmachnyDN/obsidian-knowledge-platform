import { isMap, isScalar, isSeq, parseDocument } from "yaml";

import { MAX_SOURCE_BYTES } from "./source-primitives.mjs";
export { MAX_SOURCE_BYTES } from "./source-primitives.mjs";
const MAX_HEADER_BYTES = 8 * 1024;
const MAX_PROPERTIES = 64;
const MAX_UNITS = 128;
export const MD_SCALE_PROFILE = "markdown-yaml-2.9.1-lines-scale-v2";
const MAX_SCALE_SOURCE_BYTES = 1024 * 1024;
const MAX_SCALE_UNITS = 16_384;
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

function evidence(body, offset, firstLine, maxUnits) {
  const units = [];
  let line = firstLine;
  for (const [full, excerpt] of body.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/gu)) {
    if (!full) break;
    if (excerpt.trim()) {
      if (units.length === maxUnits) return null;
      units.push({
        id: "h" + (units.length + 1),
        start: offset,
        end: offset + Buffer.byteLength(excerpt),
        line,
        excerpt,
      });
    }
    offset += Buffer.byteLength(full);
    line++;
  }
  return units;
}

function failed(reason) {
  return { outcome: "failed", reason, properties: [], units: [] };
}

function parseLines(raw, maxBytes, maxUnits, headerLineBreaks) {
  if (raw.length > maxBytes) return failed("source-limit");
  let text;
  try {
    text = UTF8.decode(raw);
  } catch {
    return failed("invalid-utf8");
  }
  let header = "";
  let body = text;
  let bytes = 0;
  let line = 1;
  if (/^\uFEFF?---\r?\n/u.test(text)) {
    const block = /^\uFEFF?---\r?\n([\s\S]*?)^---(?:\r?\n|$)/mu.exec(text);
    if (!block)
      return { outcome: "partial", reason: "unclosed-frontmatter", properties: [], units: [] };
    header = block[1];
    body = text.slice(block[0].length);
    bytes = Buffer.byteLength(block[0]);
    line += (block[0].match(headerLineBreaks) ?? []).length;
  }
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
  // Keep the historical v1 header line count and limits.
  return parseLines(raw, MAX_SOURCE_BYTES, MAX_UNITS, /\n/gu);
}

// Explicit extraction-only candidate; no source admission or route registration.
export function parseMarkdownScale(raw) {
  const parsed =
    raw instanceof Uint8Array
      ? parseLines(raw, MAX_SCALE_SOURCE_BYTES, MAX_SCALE_UNITS, /\r\n|\r|\n/gu)
      : failed("invalid-source-bytes");
  return { profile: MD_SCALE_PROFILE, ...parsed };
}
