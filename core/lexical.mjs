import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { MAX_SOURCE_BYTES, parseMarkdown } from "./markdown.mjs";

export const MAX_SOURCES = 10_000;
const MAX_CORPUS_BYTES = 32 * 1024 * 1024;
const MAX_RESULTS = 20;
const MAX_QUERY_CHARS = 256;
const ID = /^(?:g\d{2}|b\d{6})$/u;

export function isFixtureId(id) {
  return typeof id === "string" && ID.test(id);
}

function scopeOf(entry) {
  if (!entry || !isFixtureId(entry.id) || !["public", "restricted"].includes(entry.scope))
    throw Error("invalid-source-plan");
  return entry.scope;
}

function isAtom(value) {
  return (
    value === null ||
    typeof value === "boolean" ||
    (typeof value === "number" &&
      Number.isFinite(value) &&
      (!Number.isInteger(value) || Number.isSafeInteger(value))) ||
    (typeof value === "string" && value.length <= MAX_QUERY_CHARS)
  );
}

function isPredicate(predicate) {
  if (
    !predicate ||
    typeof predicate.key !== "string" ||
    !/^[A-Za-z_][\w-]{0,63}$/u.test(predicate.key) ||
    !isAtom(predicate.value)
  )
    return false;
  const { type, value } = predicate;
  if (type === "list") return true;
  if (type === "date") return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value);
  return type === (value === null ? "null" : typeof value);
}

function matches(properties, predicate) {
  if (predicate === null) return true;
  return properties.some(
    ({ key, type, value }) =>
      key === predicate.key &&
      type === predicate.type &&
      (type === "list" ? value.includes(predicate.value) : value === predicate.value),
  );
}

function validation(term, predicate, limit) {
  if (
    typeof term !== "string" ||
    term.length > MAX_QUERY_CHARS ||
    !term.trim() ||
    [...term].some((char) => char.charCodeAt(0) < 32)
  )
    throw Error("invalid-query");
  if (predicate !== null && !isPredicate(predicate)) throw Error("invalid-predicate");
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_RESULTS) throw Error("invalid-limit");
}

export function buildLexicalView(entries, read, admit) {
  if (!Array.isArray(entries) || entries.length > MAX_SOURCES) throw Error("source-count-limit");
  const sourceIds = new Set();
  for (const entry of entries) {
    scopeOf(entry);
    if (sourceIds.has(entry.id)) throw Error("duplicate-source");
    sourceIds.add(entry.id);
  }
  const sources = new Map();
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE VIRTUAL TABLE lexical USING fts5(
      body, source_id UNINDEXED, unit_id UNINDEXED, tokenize="unicode61 tokenchars '-_.'"
    );`);
    const insert = db.prepare("INSERT INTO lexical(body,source_id,unit_id) VALUES(?,?,?)");
    let bytes = 0;
    for (const input of entries) {
      const entry = Object.freeze({ id: input.id, scope: input.scope });
      if (!admit(entry)) continue;
      const raw = read(entry.id, MAX_SOURCE_BYTES);
      if (!(raw instanceof Uint8Array) || raw.length > MAX_SOURCE_BYTES)
        throw Error("source-limit");
      bytes += raw.length;
      if (bytes > MAX_CORPUS_BYTES) throw Error("corpus-byte-limit");
      const parsed = parseMarkdown(raw);
      const revision = createHash("sha256").update(raw).digest("hex");
      sources.set(entry.id, { entry, parsed, revision });
      for (const unit of parsed.units) insert.run(unit.excerpt, entry.id, unit.id);
    }
    const select = db.prepare(
      "SELECT source_id, unit_id FROM lexical WHERE lexical MATCH ? ORDER BY bm25(lexical),source_id,unit_id",
    );
    function search(term, predicate = null, limit = MAX_RESULTS) {
      validation(term, predicate, limit);
      const hits = [];
      for (const row of select.iterate('"' + term.replaceAll('"', '""') + '"')) {
        const { entry, parsed, revision } = sources.get(row.source_id);
        if (!admit(entry) || !matches(parsed.properties, predicate)) continue;
        const unit = parsed.units.find(({ id }) => id === row.unit_id);
        hits.push({ sourceId: entry.id, revision, ...unit });
        if (hits.length === limit) break;
      }
      return hits;
    }
    function describe(id) {
      const source = sources.get(id);
      if (!source || !admit(source.entry)) return null;
      return { revision: source.revision, ...structuredClone(source.parsed) };
    }
    return { search, describe, close: () => db.close() };
  } catch (error) {
    db.close();
    throw error;
  }
}
