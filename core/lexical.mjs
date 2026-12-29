import { DOCX_SCALE_PROFILE } from "./docx-scale-evidence.mjs";
import { resolveProperty, validAutoProperty } from "./property-query.mjs";
import { practicalUnit } from "./storage/practical-proof.mjs";
import { descriptorForPath } from "./practical-profiles.mjs";
import { checkedDocxUnit } from "./docx-evidence.mjs";
import { readLocator } from "./evidence-locator.mjs";
import {
  BATCHED_PDF_PROFILE,
  checkedBatchedPdfUnit,
  DOCX_PROFILE,
  PDF_PROFILE,
  profileFields,
  MD_SCALE_PROFILE,
  MD_SCALE_DESCRIPTOR,
  checkedScaleUnit,
  checkScaleDetail,
} from "./extraction-profile.mjs";
import { bindStorage, openLexicalStorage, transaction } from "./storage/lexical-storage.mjs";

import { parseMarkdown } from "./markdown.mjs";
import { MAX_SOURCES, MAX_CORPUS_BYTES, sourceDigest, checkedRead } from "./source-primitives.mjs";
import {
  FIXTURE_COORDINATES,
  MAX_MARKDOWN_BATCH,
  PRACTICAL_COORDINATES,
  isFixtureId,
  validSearchSelection,
} from "./source-coordinates.mjs";
export { isFixtureId } from "./source-coordinates.mjs";

export { MAX_SOURCES, MAX_CORPUS_BYTES, sourceDigest, checkedRead } from "./source-primitives.mjs";
const MAX_RESULTS = 20;
const MAX_QUERY_CHARS = 256;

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

function readUnit(row) {
  if (row.profile === DOCX_SCALE_PROFILE) return practicalUnit(row);
  if (
    [PDF_PROFILE, BATCHED_PDF_PROFILE, DOCX_PROFILE].includes(row.profile) !==
      (row.locator !== null) ||
    (row.profile === DOCX_PROFILE) !== (row.label !== null)
  )
    throw Error("profile-locator-mismatch");
  const unit = {
    id: row.id,
    ...readLocator(row),
    excerpt: Buffer.from(row.excerpt).toString("utf8"),
  };
  if (row.profile === MD_SCALE_PROFILE) {
    if (!Buffer.from(unit.excerpt).equals(Buffer.from(row.excerpt)))
      throw Error("invalid-scale-evidence");
    return checkedScaleUnit(unit, row.bytes);
  }
  if (row.profile === BATCHED_PDF_PROFILE) return checkedBatchedPdfUnit(unit);
  return row.profile === DOCX_PROFILE ? checkedDocxUnit({ ...unit, label: row.label }) : unit;
}

function scaleDetail(row, count) {
  let detail;
  try {
    detail = JSON.parse(row.detail);
  } catch {
    throw Error("invalid-scale-detail");
  }
  if (row.profile === MD_SCALE_PROFILE) checkScaleDetail(row.outcome, detail, count);
  return detail;
}

function describedScaleUnits(rows, source) {
  if (rows.length > MD_SCALE_DESCRIPTOR.maxUnits) throw Error("invalid-scale-evidence");
  const units = [];
  let end = -1,
    line = 0;
  for (const row of rows) {
    const unit = readUnit({ ...row, profile: source.profile, bytes: source.bytes });
    if (unit.id !== `h${units.length + 1}` || unit.start <= end || unit.line <= line)
      throw Error("invalid-scale-evidence");
    units.push(unit);
    end = unit.end;
    line = unit.line;
  }
  if (source.outcome === "pending" && units.length) throw Error("invalid-scale-evidence");
  return units;
}

function pathFields(id, pathKey, coordinates) {
  if (!coordinates.id(id) || !coordinates.path(pathKey)) throw Error("invalid-fixture-path");
  return id === pathKey ? {} : { sourcePath: pathKey };
}

// Preserve the identifier tokenizer; recognize one sentence-final period only
// for a plain single-word query. No user-controlled MATCH operators.
function searchPhrases(term) {
  return /^\p{L}[\p{L}\p{M}]*$/u.test(term) ? [term, term + "."] : [term];
}

function matchExpression(term) {
  const quoted = searchPhrases(term).map((phrase) => '"' + phrase.replaceAll('"', '""') + '"');
  return quoted.length === 1 ? quoted[0] : "(" + quoted.join(" OR ") + ")";
}

// The operational reader evicts decisions as it ranks. A cache miss repeats
// the same lookup within the read transaction, preserving ranking and filters.
function* scaleCandidates(storage, admit, expression, predicate, owner, selection) {
  const decisions = new Map();
  for (const { sourceId, rowid } of storage.scaleRead.matches(
    expression,
    selection.sourceId,
    selection.titleTerm,
  )) {
    if (!selection.visit()) break;
    if (!selection.includes(sourceId)) continue;
    if (!decisions.has(sourceId)) {
      if (owner && decisions.size === MAX_RESULTS) decisions.delete(decisions.keys().next().value);
      if (decisions.size >= MAX_SOURCES) throw Error("invalid-scale-index");
      const source = storage.one(sourceId);
      if (!source) throw Error("invalid-scale-index");
      const { rev: revision, scope, profile, path_key, bytes } = source;
      const detail = scaleDetail(source, 1);
      const accepted =
        admit({ id: sourceId, scope, pathKey: path_key }) && matches(detail.properties, predicate);
      decisions.set(sourceId, accepted ? { revision, profile, path_key, bytes } : null);
    }
    const source = decisions.get(sourceId);
    if (source && selection.take(sourceId)) {
      if (selection.full) yield null;
      else yield { sourceId, rowid, ...source, ...storage.scaleRead.hit(rowid) };
    }
  }
}

function* ordinaryCandidates(storage, admit, expression, predicate, _owner, selection) {
  for (const { scope, detail, ...hit } of storage.search(expression)) {
    if (!selection.includes(hit.sourceId) || !admit({ id: hit.sourceId, scope })) continue;
    if (
      (predicate === null || matches(JSON.parse(detail).properties, predicate)) &&
      selection.take(hit.sourceId)
    )
      yield hit;
  }
}

// Explicit modes are local to the same admitted search. Keep the legacy flat
// mode and exact locator projection unchanged; the group page is bounded by
// unique sources before materializing duplicate excerpts.
function candidateSelection(request, coordinates, titleTerm, limit, signal) {
  if (request !== null && !validSearchSelection(request, coordinates.id))
    throw Error("invalid-search-selection");
  const sources = request?.kind === "sources";
  const within = request?.kind === "source";
  const shown = new Set();
  let skip = request?.offset ?? 0;
  const sourceId = within ? request.sourceId : undefined;
  const offset = skip;
  let visited = 0;
  let total = 0;
  const counting = request?.count === true;
  return {
    sourceId,
    capped: false,
    get full() {
      return total > offset + limit;
    },
    visit() {
      signal?.throwIfAborted();
      if (counting && ++visited > 120_000) this.capped = true;
      // The count budget is not the page-selection budget. After it is exhausted,
      // continue only the ranked work needed by the equivalent legacy page.
      return !this.capped || total < offset + limit;
    },
    window() {
      // A short counted page beyond the cutoff implies natural exhaustion:
      // visit never stops while the requested legacy page still needs rows.
      const exact = !this.capped || total < offset + limit;
      return {
        kind: request.kind,
        offset,
        total,
        exact,
        hasPrevious: offset > 0,
        hasNext: total > offset + limit ? true : exact ? false : null,
      };
    },
    titleTerm: sources ? titleTerm : undefined,
    includes: (id) => (!sources || !shown.has(id)) && (!within || id === sourceId),
    take(id) {
      if (sources) shown.add(id);
      total++;
      if (skip > 0) {
        skip--;
        return false;
      }
      return true;
    },
  };
}

function projectedProperty(row, key) {
  let property;
  try {
    property = JSON.parse(row.property);
  } catch {
    throw Error("invalid-scale-detail");
  }
  if (property?.key !== key) throw Error("invalid-scale-detail");
  // The full canonical detail was validated inside the reader snapshot.
  // Recheck the selected MD property with the same typed metadata contract.
  if (row.profile === MD_SCALE_PROFILE)
    checkScaleDetail(row.outcome, { properties: [property] }, 1);
  return property;
}

function* admittedPropertyPages(storage, admitPage, owner, key) {
  let page = [];
  function* properties() {
    owner.signal?.throwIfAborted();
    for (const { row } of admitPage(page)) {
      owner.signal?.throwIfAborted();
      yield projectedProperty(row, key);
    }
  }
  for (const row of storage.scaleRead.propertyEntries(key, owner)) {
    owner.signal?.throwIfAborted();
    page.push({ id: row.id, scope: row.scope, pathKey: row.path_key, row });
    if (page.length === MAX_MARKDOWN_BATCH) {
      yield* properties();
      page = [];
    }
  }
  if (page.length) yield* properties();
  owner.signal?.throwIfAborted();
}

function* admittedProperties(storage, admit, owner, key, admitPage) {
  if (admitPage) {
    yield* admittedPropertyPages(storage, admitPage, owner, key);
    return;
  }
  for (const row of storage.scaleRead.propertySources(key, owner)) {
    owner?.signal?.throwIfAborted();
    if (!admit({ id: row.id, scope: row.scope, pathKey: row.path_key })) continue;
    yield* scaleDetail(row, 1).properties;
  }
  owner?.signal?.throwIfAborted();
}

function validateAutomatic(predicate, coordinates, storage) {
  if (
    coordinates !== PRACTICAL_COORDINATES ||
    !storage.scaleRead?.propertySources ||
    !validAutoProperty(predicate)
  )
    throw Error("invalid-predicate");
}

function validateQuery(term, predicate, limit, withSpan, coordinates, storage, automatic) {
  if (automatic) validateAutomatic(predicate, coordinates, storage);
  validation(term, automatic ? null : predicate, limit);
  if (withSpan && coordinates !== PRACTICAL_COORDINATES) throw Error("invalid-projection");
}

function validateCountProjection(counting, storage, coordinates, withSpan, limit) {
  if (counting && (!storage.scaleRead || coordinates !== PRACTICAL_COORDINATES))
    throw Error("invalid-search-selection");
  if (withSpan && limit > 5 && (!counting || ![10, 20].includes(limit)))
    throw Error("invalid-projection");
}

function searchHit(hit, coordinates, withSpan, storage, expression) {
  return {
    sourceId: hit.sourceId,
    ...pathFields(hit.sourceId, hit.path_key, coordinates),
    revision: hit.revision,
    ...profileFields(hit.profile),
    ...readUnit(hit),
    ...(withSpan
      ? { matchSpan: storage.scaleRead.matchSpan(hit.rowid, expression, hit.excerpt) }
      : {}),
  };
}

function searchResult(hits, selection, counting) {
  if (!counting) return hits;
  const window = selection.window();
  if (window.offset > window.total || (window.offset > 0 && !hits.length))
    throw Error("evidence-unavailable");
  return { hits, window };
}

export function lexicalReader(
  storage,
  admit,
  coordinates = FIXTURE_COORDINATES,
  owner,
  admitPage,
  resolveAutomatic = resolveProperty,
) {
  function search(term, predicate = null, limit = MAX_RESULTS, withSpan = false, request = null) {
    const automatic = predicate?.type === "auto";
    validateQuery(term, predicate, limit, withSpan, coordinates, storage, automatic);
    const counting = request?.count === true;
    validateCountProjection(counting, storage, coordinates, withSpan, limit);
    const hits = [];
    const candidates = storage.scaleRead ? scaleCandidates : ordinaryCandidates;
    const expression = matchExpression(term);
    const selection = candidateSelection(
      request,
      coordinates,
      withSpan ? term.normalize("NFKC").toLowerCase() : undefined,
      limit,
      owner?.signal,
    );
    if (automatic)
      predicate = resolveAutomatic(
        predicate,
        admittedProperties(storage, admit, owner, predicate.key, admitPage),
      );
    for (const hit of candidates(storage, admit, expression, predicate, owner, selection)) {
      if (hit === null) continue;
      hits.push(searchHit(hit, coordinates, withSpan, storage, expression));
      if (!counting && hits.length === limit) break;
    }
    return searchResult(hits, selection, counting);
  }
  function describe(id) {
    const rows = storage.scaleRead ? null : storage.describe(id);
    const source = storage.scaleRead ? storage.one(id) : rows[0];
    if (!source || !admit({ id, scope: source.scope })) return null;
    const { rev, outcome, profile } = source;
    const fields = {
      revision: rev,
      ...pathFields(id, source.path_key, coordinates),
      outcome,
      ...profileFields(profile),
    };
    if (storage.scaleRead) {
      const rows = storage.scaleRead.describe(id, source.bytes, descriptorForPath(source.path_key));
      const units =
        profile === MD_SCALE_PROFILE
          ? describedScaleUnits(rows, source)
          : rows.map((row) => readUnit({ ...row, profile }));
      return {
        ...fields,
        ...(outcome === "pending" ? { properties: [] } : scaleDetail(source, units.length)),
        units,
      };
    }
    return {
      ...fields,
      ...(outcome === "pending" ? { properties: [] } : JSON.parse(source.detail)),
      units: rows.filter((row) => row.id !== null).map(readUnit),
    };
  }
  function selected(id, unit) {
    const source = storage.scaleRead ? storage.one(id) : storage.unit(id, unit);
    if (!source || !admit({ id, scope: source.scope })) return null;
    const row = storage.scaleRead ? storage.scaleRead.selected(id, unit) : source;
    if (!row) return null;
    if (storage.scaleRead) scaleDetail(source, 1);
    return {
      revision: source.rev,
      ...pathFields(id, source.path_key, coordinates),
      outcome: source.outcome,
      ...profileFields(source.profile),
      units: [readUnit({ ...row, profile: source.profile, bytes: source.bytes })],
    };
  }
  function phraseCounts(term, hits) {
    return storage.scaleRead.phraseCounts(
      searchPhrases(term),
      hits.map((hit) => hit.sourceId),
    );
  }
  return { search, describe, selected, phraseCounts };
}

export function buildLexicalView(entries, read, admit) {
  if (!Array.isArray(entries) || entries.length > MAX_SOURCES) throw Error("source-count-limit");
  const sourceIds = new Set();
  for (const entry of entries) {
    scopeOf(entry);
    if (sourceIds.has(entry.id)) throw Error("duplicate-source");
    sourceIds.add(entry.id);
  }
  const db = openLexicalStorage(":memory:", true);
  try {
    const storage = bindStorage(db);
    transaction(db, () => {
      let bytes = 0;
      for (const input of entries) {
        const { id, scope } = input;
        if (!admit(Object.freeze({ id, scope }))) continue;
        const raw = checkedRead(read, id);
        bytes += raw.length;
        if (bytes > MAX_CORPUS_BYTES) throw Error("corpus-byte-limit");
        storage.complete(id, sourceDigest(raw), scope, "", raw.length, parseMarkdown(raw));
      }
    });
    return { ...lexicalReader(storage, admit), close: () => db.close() };
  } catch (error) {
    db.close();
    throw error;
  }
}
