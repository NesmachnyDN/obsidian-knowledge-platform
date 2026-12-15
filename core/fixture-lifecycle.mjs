import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  checkedDocxResult,
  checkedPdfResult,
  DOCX_PROFILE,
  MD_PROFILE,
  PDF_PROFILE,
} from "./extraction-profile.mjs";
import { closeSync, lstatSync, openSync, unlinkSync } from "node:fs";

import {
  MAX_CORPUS_BYTES,
  MAX_SOURCES,
  checkedRead,
  lexicalReader,
  sourceDigest,
} from "./lexical.mjs";
import { bindStorage, openLexicalStorage, transaction } from "./storage/lexical-storage.mjs";
import { bindCurrentCoverage } from "./current-coverage.mjs";
import { bindFixtureMaintenance } from "./storage/fixture-repair.mjs";
import { bindFixtureAdmission } from "./fixture-admission.mjs";
import { bindFixtureWriter } from "./storage/shared-fixture-binding.mjs";
import { bindOriginalResolver, validMarkdownReference } from "./original-resolver.mjs";
import { parseMarkdown } from "./markdown.mjs";
import {
  FIXTURE_COORDINATES,
  MARKDOWN_COORDINATES,
  MIXED_COORDINATES,
  MAX_MARKDOWN_BATCH,
} from "./source-coordinates.mjs";
import { exact } from "./evidence-shape.mjs";
import { bindNamedSources } from "./named-sources.mjs";

export { MAX_MARKDOWN_BATCH } from "./source-coordinates.mjs";

const DIGEST = /^[0-9a-f]{64}$/u;
const GENERATION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

function checkSourceId(id, coordinates) {
  if (!coordinates.id(id)) throw Error("invalid-source-id");
}

function checkPath(path, coordinates) {
  if (!coordinates.path(path)) throw Error("invalid-source-id");
}

function checkProfilePath(path, coordinates, profile) {
  checkPath(path, coordinates);
  if (coordinates.profile && coordinates.profile(path) !== profile)
    throw Error("fixture-profile-mismatch");
}

function checkGeneration(generation) {
  if (typeof generation !== "string" || !GENERATION.test(generation))
    throw Error("invalid-generation");
}

function stagePath(storage, source, { id, scope, profile, boundWriter, pathKey, coordinates }) {
  if (source && source.scope !== scope) throw Error("fixture-scope-mismatch");
  if (boundWriter && source && source.path_key !== id) throw Error("invalid-binding");
  if (source && source.profile !== profile) throw Error("fixture-profile-mismatch");
  const target = pathKey ?? source?.path_key ?? id;
  checkProfilePath(target, coordinates, profile);
  if (source && source.path_key !== target) throw Error("fixture-path-mismatch");
  const occupied = storage.byPath(target);
  if (occupied && occupied.id !== id) throw Error("fixture-path-occupied");
  return target;
}

function checkExtractor(extractor, boundWriter, name) {
  if (extractor !== undefined && (typeof extractor !== "function" || boundWriter))
    throw Error(`invalid-${name}-extractor`);
}

function available(profile, pdfExtractor, docxExtractor) {
  return (
    profile === MD_PROFILE ||
    (profile === PDF_PROFILE && typeof pdfExtractor === "function") ||
    (profile === DOCX_PROFILE && typeof docxExtractor === "function")
  );
}

function preparePath(path, scope, create) {
  if (!["public", "restricted"].includes(scope)) throw Error("invalid-scope");
  if (typeof path !== "string" || !path.endsWith(".sqlite")) throw Error("invalid-fixture-db-path");
  if (create) closeSync(openSync(path, "wx", 0o600));
  else if (!lstatSync(path).isFile()) throw Error("invalid-fixture-db-path");
}

// Explicit fixture path and a trusted local directory, not arbitrary Vault discovery.
export function persistentFixtureView(path, scope, options) {
  return persistentView(path, scope, FIXTURE_COORDINATES, options);
}

// Trusted Markdown application core, not a filesystem or authorization adapter.
// The owner supplies stable UUIDs and the exact relative original reader.
export function persistentMarkdownView(path, scope, { create = false } = {}) {
  return persistentView(path, scope, MARKDOWN_COORDINATES, { create });
}

// Explicit named mixed synthetic writer; binary adapters are caller-admitted.
export function persistentNamedMixedView(
  path,
  scope,
  { create = false, pdfExtractor, docxExtractor } = {},
) {
  return persistentView(path, scope, MIXED_COORDINATES, { create, pdfExtractor, docxExtractor });
}

// A trusted, read-only current-evidence capability, not a discovery adapter.
// Do not expose raw search/describe or any mutation/maintenance operations.
// Verified candidates deliberately make no corpus-completeness claim.
export function readMarkdownView(path, scope) {
  return readNamedView(path, scope, MARKDOWN_COORDINATES);
}

export function readNamedMixedView(path, scope) {
  return readNamedView(path, scope, MIXED_COORDINATES);
}

function readNamedView(path, scope, coordinates) {
  preparePath(path, scope, false);
  const db = openLexicalStorage(path, false, { readOnly: true });
  try {
    bindFixtureWriter(db, scope, false, undefined);
    if (db.prepare("PRAGMA journal_mode").get().journal_mode !== "wal")
      throw Error("invalid-markdown-index");
    const markdown = bindNamedSources(db, scope, coordinates);
    const mdOnly = coordinates === MARKDOWN_COORDINATES;
    const storage = bindStorage(db);
    const { current, resolve } = bindReadOperations(
      db,
      storage,
      scope,
      undefined,
      coordinates,
      markdown,
    );
    return {
      current,
      ...(mdOnly
        ? { verifiedCandidates: bindVerifiedCandidates(db, storage, scope, markdown, resolve) }
        : {}),
      resolve(reference, readSource) {
        if (mdOnly && !validMarkdownReference(reference, coordinates))
          throw Error("invalid-evidence-reference");
        markdown.indexed();
        return resolve(reference, readSource);
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

// Candidate ranking is against the committed index, not a physical corpus
// observation. The only returned evidence has passed the original resolver.
function bindVerifiedCandidates(db, storage, scope, markdown, resolve) {
  return (admitted, query, readSource) => {
    if (
      !(admitted instanceof Map) ||
      admitted.size > MAX_SOURCES ||
      !exact(query, ["term", "predicate", "limit"])
    )
      throw Error("invalid-candidate-request");
    let candidates;
    db.exec("BEGIN");
    try {
      const eligible = new Set();
      for (const row of markdown.indexedRows())
        if (admitted.get(row.id) === row.pathKey && ["complete", "partial"].includes(row.outcome))
          eligible.add(row.id);
      const reader = lexicalReader(
        storage,
        (entry) => entry.scope === scope && eligible.has(entry.id),
        MARKDOWN_COORDINATES,
      );
      candidates = reader.search(query.term, query.predicate, query.limit);
    } finally {
      db.exec("ROLLBACK");
    }
    const hits = [];
    for (const candidate of candidates) {
      const { sourceId, sourcePath, revision, id, start, end } = candidate;
      if (admitted.get(sourceId) !== sourcePath) throw Error("invalid-markdown-index");
      try {
        const hit = resolve({ sourceId, revision, id, start, end }, (path, max) => {
          if (path !== sourcePath) throw Error("invalid-markdown-index");
          return readSource(path, max);
        });
        if (!isDeepStrictEqual(hit, candidate)) throw Error("invalid-markdown-index");
        hits.push(hit);
      } catch (error) {
        if (error.message !== "evidence-unavailable" && error.code !== "ENOENT") throw error;
      }
    }
    return { hits, withheld: candidates.length - hits.length };
  };
}

function persistentView(
  path,
  scope,
  coordinates,
  { create = false, boundWriter, pdfExtractor, docxExtractor } = {},
) {
  checkExtractor(pdfExtractor, boundWriter, "pdf");
  checkExtractor(docxExtractor, boundWriter, "docx");
  preparePath(path, scope, create);

  let db;
  try {
    db = openLexicalStorage(path, create);
    const view = bindPersistentView(db, scope, coordinates, {
      create,
      boundWriter,
      pdfExtractor,
      docxExtractor,
    });
    return view;
  } catch (error) {
    db?.close();
    if (create) unlinkSync(path);
    throw error;
  }
}

function bindReadOperations(db, storage, scope, boundWriter, coordinates, markdown) {
  const read = lexicalReader(storage, (entry) => entry.scope === scope, coordinates);
  return {
    ...read,
    resolve: bindOriginalResolver(db, storage, read, boundWriter, coordinates),
    current: bindCurrentCoverage(db, storage, scope, boundWriter, coordinates, markdown?.coverage),
  };
}

// The open/close boundary owns the connection; this binder owns its operations.
function bindPersistentView(
  db,
  scope,
  coordinates,
  { create, boundWriter, pdfExtractor, docxExtractor },
) {
  const bindingFence = bindFixtureWriter(db, scope, create, boundWriter);
  const storage = bindStorage(db);
  const markdown = coordinates.profile ? bindNamedSources(db, scope, coordinates) : null;
  if (coordinates === MIXED_COORDINATES) markdown.verifyWrite();
  function fence() {
    bindingFence();
    markdown?.verifyWrite();
  }
  const read = bindReadOperations(db, storage, scope, boundWriter, coordinates, markdown);
  function snapshot(id, generation, requireExtractor = false) {
    checkSourceId(id, coordinates);
    checkGeneration(generation);
    const source = storage.one(id);
    return source?.scope === scope &&
      source.generation === generation &&
      coordinates.path(source.path_key) &&
      (!coordinates.profile || coordinates.profile(source.path_key) === source.profile) &&
      (!boundWriter || source.path_key === id) &&
      (!requireExtractor || available(source.profile, pdfExtractor, docxExtractor))
      ? source
      : null;
  }
  const admission = bindFixtureAdmission(
    db,
    (id, generation) => snapshot(id, generation, true),
    fence,
  );
  const staging = bindStaging(db, storage, fence, {
    scope,
    coordinates,
    boundWriter,
    pdfExtractor,
    docxExtractor,
  });
  const extraction = bindExtraction(db, storage, admission, { scope, pdfExtractor, docxExtractor });
  function remove(id, generation) {
    return transaction(db, () => {
      fence();
      if (!snapshot(id, generation)) return false;
      storage.remove(id);
      return true;
    });
  }
  function rename(id, generation, target, readSource) {
    if (boundWriter) throw Error("invalid-binding");
    checkPath(target, coordinates);
    function eligible() {
      fence();
      const source = snapshot(id, generation);
      if (source && coordinates.profile && coordinates.profile(target) !== source.profile)
        throw Error("fixture-profile-mismatch");
      if (source?.path_key === target) throw Error("invalid-rename-target");
      return source && source.outcome !== "pending" && !storage.byPath(target) ? source : null;
    }
    const source = eligible();
    if (!source) return false;
    const raw = checkedRead((id, max) => readSource(id, max, source.profile), target);
    if (sourceDigest(raw) !== source.rev) throw Error("revision-mismatch");
    return transaction(db, () => {
      if (!eligible()) return false;
      const nextGeneration = randomUUID();
      storage.reconcileRename(id, target, nextGeneration);
      return { generation: nextGeneration, outcome: source.outcome };
    });
  }
  function revoke() {
    if (!boundWriter) throw Error("invalid-binding");
    transaction(db, () => {
      fence();
      db.exec("UPDATE fixture_binding SET epoch=NULL WHERE singleton=1");
    });
  }
  const view = {
    ...read,
    ...bindFixtureMaintenance(db, scope, boundWriter),
    stage: staging.stage,
    replace: extraction.replace,
    remove,
    rename,
    revoke,
    close: () => db.close(),
  };
  if (markdown) view.indexedSources = markdown.indexed;
  if (coordinates === MARKDOWN_COORDINATES)
    Object.assign(view, {
      stageMany: staging.stageMany,
      replaceMany: extraction.replaceMany,
    });
  if (coordinates === MIXED_COORDINATES) view.stageMixedMany = staging.stageMany;
  return view;
}

// Only trusted named views expose bounded grouped staging. Mixed extraction
// retains its single-source transaction boundary; flat fixtures stay unchanged.
function checkedBatch(entries, fields) {
  if (
    !Array.isArray(entries) ||
    entries.length === 0 ||
    entries.length > MAX_MARKDOWN_BATCH ||
    !Array.from(entries).every(
      (entry) => exact(entry, fields) && MARKDOWN_COORDINATES.id(entry.id),
    ) ||
    new Set(entries.map((entry) => entry.id)).size !== entries.length
  )
    throw Error("invalid-markdown-batch");
}

function bindStaging(
  db,
  storage,
  fence,
  { scope, coordinates, boundWriter, pdfExtractor, docxExtractor },
) {
  const count = db.prepare("SELECT count(*) AS total FROM source");
  function validate(id, revision, profile, pathKey) {
    if (pathKey !== undefined) checkPath(pathKey, coordinates);
    checkSourceId(id, coordinates);
    if (!available(profile, pdfExtractor, docxExtractor))
      throw Error("unavailable-extraction-profile");
    if (typeof revision !== "string" || !DIGEST.test(revision)) throw Error("invalid-revision");
    if (
      boundWriter &&
      (!Object.hasOwn(boundWriter.revisions, id) ||
        boundWriter.revisions[id].scope !== scope ||
        !boundWriter.revisions[id].allowed.includes(revision) ||
        (pathKey !== undefined && pathKey !== id))
    )
      throw Error("invalid-shared-revision");
  }
  function stageOne(id, revision, profile, pathKey) {
    fence();
    const source = storage.one(id);
    const target = stagePath(storage, source, {
      id,
      scope,
      profile,
      boundWriter,
      pathKey,
      coordinates,
    });
    if (source?.rev === revision) return { generation: source.generation, outcome: source.outcome };
    if (!source && count.get().total >= MAX_SOURCES) throw Error("source-count-limit");
    const generation = randomUUID();
    storage.stage(id, revision, scope, generation, profile, target);
    return { generation, outcome: "pending" };
  }
  return {
    stage(id, revision, profile = MD_PROFILE, pathKey) {
      validate(id, revision, profile, pathKey);
      return transaction(db, () => stageOne(id, revision, profile, pathKey));
    },
    stageMany(entries) {
      const mixed = coordinates === MIXED_COORDINATES;
      checkedBatch(
        entries,
        mixed ? ["id", "revision", "pathKey", "profile"] : ["id", "revision", "pathKey"],
      );
      const targets = mixed ? entries : entries.map((entry) => ({ ...entry, profile: MD_PROFILE }));
      for (const { id, revision, pathKey, profile } of targets) {
        checkPath(pathKey, coordinates);
        validate(id, revision, profile, pathKey);
      }
      return transaction(db, () =>
        targets.map(({ id, revision, profile, pathKey }) =>
          stageOne(id, revision, profile, pathKey),
        ),
      );
    },
  };
}

function bindExtraction(db, storage, admission, { scope, pdfExtractor, docxExtractor }) {
  const sum = db.prepare("SELECT coalesce(sum(bytes),0) AS total FROM source");
  function prepare(entry, readSource) {
    const { id, generation, claim } = entry;
    if (!admission.active(id, generation, claim)) return null;
    const raw = Buffer.from(checkedRead(readSource, claim.pathKey));
    if (!admission.active(id, generation, claim)) return null;
    if (sourceDigest(raw) !== claim.revision) throw Error("revision-mismatch");
    const parsed =
      claim.profile === PDF_PROFILE
        ? checkedPdfResult(pdfExtractor(raw), claim.revision)
        : claim.profile === DOCX_PROFILE
          ? checkedDocxResult(docxExtractor(raw), claim.revision)
          : parseMarkdown(raw);
    if (sourceDigest(raw) !== claim.revision) throw Error("revision-mismatch");
    return { ...entry, bytes: raw.length, parsed };
  }
  function commit(prepared) {
    return transaction(db, () => {
      if (!prepared.every(({ id, generation, claim }) => admission.active(id, generation, claim)))
        return false;
      if (
        sum.get().total + prepared.reduce((total, entry) => total + entry.bytes, 0) >
        MAX_CORPUS_BYTES
      )
        throw Error("corpus-byte-limit");
      for (const { id, generation, claim, bytes, parsed } of prepared)
        storage.complete(
          id,
          claim.revision,
          scope,
          generation,
          bytes,
          parsed,
          claim.profile,
          claim.pathKey,
        );
      return true;
    });
  }
  function releaseAll(claimed, failure) {
    let cleanup;
    for (const { id, generation, claim } of claimed) {
      try {
        admission.release(id, generation, claim, failure);
      } catch (error) {
        cleanup ??= error;
      }
    }
    if (cleanup) throw cleanup;
  }
  function apply(claimed, readSource) {
    if (!claimed) return false;
    let committed = false,
      failure;
    try {
      const prepared = [];
      for (const entry of claimed) {
        const result = prepare(entry, readSource);
        if (!result) return false;
        prepared.push(result);
      }
      committed = commit(prepared);
      return committed;
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      if (!committed) releaseAll(claimed, failure);
    }
  }
  return {
    replace(id, generation, readSource) {
      const claim = admission.acquire(id, generation);
      return apply(claim ? [{ id, generation, claim }] : null, readSource);
    },
    replaceMany(entries, readSource) {
      checkedBatch(entries, ["id", "generation"]);
      for (const { generation } of entries) checkGeneration(generation);
      return apply(admission.acquireMany(entries), readSource);
    },
  };
}
