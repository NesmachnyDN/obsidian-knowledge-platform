import { randomUUID } from "node:crypto";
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
import { bindStorage, openLexicalStorage, transaction } from "./lexical-storage.mjs";
import { bindCurrentCoverage } from "./current-coverage.mjs";
import { bindFixtureMaintenance } from "./fixture-repair.mjs";
import { bindFixtureAdmission } from "./fixture-admission.mjs";
import { bindFixtureWriter } from "./shared-fixture-binding.mjs";
import { bindOriginalResolver } from "./original-resolver.mjs";
import { parseMarkdown } from "./markdown.mjs";
import { FIXTURE_COORDINATES, MARKDOWN_COORDINATES } from "./source-coordinates.mjs";

const DIGEST = /^[0-9a-f]{64}$/u;
const GENERATION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

function checkSourceId(id, coordinates) {
  if (!coordinates.id(id)) throw Error("invalid-source-id");
}

function checkPath(path, coordinates) {
  if (!coordinates.path(path)) throw Error("invalid-source-id");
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
  checkPath(target, coordinates);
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
    if (coordinates === MARKDOWN_COORDINATES) view.indexedSources = bindMarkdownSources(db, scope);
    return view;
  } catch (error) {
    db?.close();
    if (create) unlinkSync(path);
    throw error;
  }
}

// Scoped, bounded coordinates for reconciling a derived index against its owner catalog.
// This is not a second registry; no excerpts, detail or other scope rows are returned.
function bindMarkdownSources(db, scope) {
  const query = db.prepare(
    "SELECT id,path_key AS pathKey,rev AS revision,profile,outcome,generation FROM source WHERE scope=? ORDER BY id LIMIT ?",
  );
  const foreign = db.prepare("SELECT 1 FROM source WHERE scope<>? LIMIT 1");
  return () => {
    if (foreign.get(scope)) throw Error("invalid-markdown-index");
    const rows = query.all(scope, MAX_SOURCES + 1);
    if (
      rows.length > MAX_SOURCES ||
      rows.some(
        (row) =>
          !MARKDOWN_COORDINATES.id(row.id) ||
          !MARKDOWN_COORDINATES.path(row.pathKey) ||
          row.profile !== MD_PROFILE ||
          !DIGEST.test(row.revision) ||
          !GENERATION.test(row.generation),
      )
    )
      throw Error("invalid-markdown-index");
    return rows;
  };
}

// The open/close boundary owns the connection; this binder owns its operations.
function bindPersistentView(
  db,
  scope,
  coordinates,
  { create, boundWriter, pdfExtractor, docxExtractor },
) {
  const fence = bindFixtureWriter(db, scope, create, boundWriter);
  const storage = bindStorage(db);
  const count = db.prepare("SELECT count(*) AS total FROM source");
  const sum = db.prepare("SELECT coalesce(sum(bytes),0) AS total FROM source");
  const read = lexicalReader(storage, (entry) => entry.scope === scope, coordinates);
  function snapshot(id, generation, requireExtractor = false) {
    checkSourceId(id, coordinates);
    checkGeneration(generation);
    const source = storage.one(id);
    return source?.scope === scope &&
      source.generation === generation &&
      coordinates.path(source.path_key) &&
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
  function stage(id, revision, profile = MD_PROFILE, pathKey) {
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
    return transaction(db, () => {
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
      if (source?.rev === revision)
        return { generation: source.generation, outcome: source.outcome };
      if (!source && count.get().total >= MAX_SOURCES) throw Error("source-count-limit");
      const generation = randomUUID();
      storage.stage(id, revision, scope, generation, profile, target);
      return { generation, outcome: "pending" };
    });
  }
  function extract(id, generation, readSource, claim) {
    if (!admission.active(id, generation, claim)) return false;
    const raw = Buffer.from(checkedRead(readSource, claim.pathKey));
    if (!admission.active(id, generation, claim)) return false;
    if (sourceDigest(raw) !== claim.revision) throw Error("revision-mismatch");
    const parsed =
      claim.profile === PDF_PROFILE
        ? checkedPdfResult(pdfExtractor(raw), claim.revision)
        : claim.profile === DOCX_PROFILE
          ? checkedDocxResult(docxExtractor(raw), claim.revision)
          : parseMarkdown(raw);
    if (sourceDigest(raw) !== claim.revision) throw Error("revision-mismatch");
    return transaction(db, () => {
      if (!admission.active(id, generation, claim)) return false;
      if (sum.get().total + raw.length > MAX_CORPUS_BYTES) throw Error("corpus-byte-limit");
      storage.complete(
        id,
        claim.revision,
        scope,
        generation,
        raw.length,
        parsed,
        claim.profile,
        claim.pathKey,
      );
      return true;
    });
  }
  function replace(id, generation, readSource) {
    const claim = admission.acquire(id, generation);
    if (!claim) return false;
    let committed;
    try {
      committed = extract(id, generation, readSource, claim);
    } catch (failure) {
      admission.release(id, generation, claim, failure);
      throw failure;
    }
    if (!committed) admission.release(id, generation, claim);
    return committed;
  }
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
  Object.assign(read, {
    resolve: bindOriginalResolver(db, storage, read, boundWriter, coordinates),
    current: bindCurrentCoverage(db, storage, scope, boundWriter, coordinates),
    ...bindFixtureMaintenance(db, scope, boundWriter),
  });
  return { ...read, stage, replace, remove, rename, revoke, close: () => db.close() };
}
