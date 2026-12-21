import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  checkedDocxResult,
  checkedPdfResult,
  DOCX_PROFILE,
  MD_PROFILE,
  MD_SCALE_PROFILE,
  PDF_PROFILE,
  BATCHED_PDF_PROFILE,
} from "./extraction-profile.mjs";
import { closeSync, lstatSync, openSync, unlinkSync } from "node:fs";

import { MAX_CORPUS_BYTES, MAX_SOURCES, checkedRead, sourceDigest } from "./lexical.mjs";
import {
  bindCorpusCommit,
  bindStorage,
  openCandidateLexicalStorage,
  openLexicalStorage,
  openScaleLexicalStorage,
  transaction,
} from "./storage/lexical-storage.mjs";
import { bindFixtureMaintenance } from "./storage/fixture-repair.mjs";
import { bindFixtureAdmission } from "./fixture-admission.mjs";
import { bindFixtureWriter } from "./storage/shared-fixture-binding.mjs";
import { checkedScaleRead } from "./source-primitives.mjs";
import { checkedMarkdownScale, parseMarkdown } from "./markdown.mjs";
import {
  FIXTURE_COORDINATES,
  MARKDOWN_COORDINATES,
  SCALE_MARKDOWN_COORDINATES,
  MIXED_COORDINATES,
  CANDIDATE_MIXED_COORDINATES,
  CANDIDATE_CORPUS_BYTES,
  MAX_MARKDOWN_BATCH,
  isNamedSourceId,
} from "./source-coordinates.mjs";
import { exact } from "./evidence-shape.mjs";
import { bindNamedSources, bindReadOperations, readNamedView } from "./named-sources.mjs";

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

function available(profile, pdfExtractor, docxExtractor, coordinates) {
  if (coordinates === SCALE_MARKDOWN_COORDINATES) return profile === MD_SCALE_PROFILE;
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

// Inactive v7 core-only entry point: one source per claim and publication.
export function persistentScaleMarkdownView(path, scope, { create = false } = {}) {
  return persistentView(path, scope, SCALE_MARKDOWN_COORDINATES, { create });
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
export function persistentCandidateMixedView(path, scope, { create = false, docxExtractor } = {}) {
  return persistentView(path, scope, CANDIDATE_MIXED_COORDINATES, { create, docxExtractor });
}

export function readCandidateMixedView(path, scope) {
  return readNamedView(path, scope, CANDIDATE_MIXED_COORDINATES);
}

export function readScaleMarkdownView(path, scope) {
  return readNamedView(path, scope, SCALE_MARKDOWN_COORDINATES);
}

export function readMarkdownView(path, scope) {
  return readNamedView(path, scope, MARKDOWN_COORDINATES);
}

export function readNamedMixedView(path, scope) {
  return readNamedView(path, scope, MIXED_COORDINATES);
}

// The physical authority owns this read-only connection and private admission.
export function readAdmittedNamedCandidates(path, scope, coordinates, sources) {
  if (!Array.isArray(sources) || sources.length > MAX_SOURCES)
    throw Error("invalid-candidate-request");
  const admission = new Map(sources.map(({ id, pathKey }) => [id, pathKey]));
  let view = readNamedView(path, scope, coordinates, admission);
  function close() {
    view?.close();
    view = undefined;
  }
  return {
    search(query, read, verify) {
      if (!view) throw Error("REVOKED");
      try {
        return view.verifiedCandidates(admission, query, read, () => verify());
      } catch (error) {
        close();
        throw error;
      }
    },
    close,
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
  const opener =
    coordinates === SCALE_MARKDOWN_COORDINATES
      ? openScaleLexicalStorage
      : coordinates === CANDIDATE_MIXED_COORDINATES
        ? openCandidateLexicalStorage
        : openLexicalStorage;
  const candidate = opener !== openLexicalStorage;
  if (!["public", "restricted"].includes(scope)) throw Error("invalid-scope");
  if (!candidate) preparePath(path, scope, create);

  let db;
  try {
    db = opener(path, create);
    const view = bindPersistentView(db, scope, coordinates, {
      create,
      boundWriter,
      pdfExtractor,
      docxExtractor,
    });
    return view;
  } catch (error) {
    db?.close();
    if (create && !candidate) unlinkSync(path);
    throw error;
  }
}

// The open/close boundary owns the connection; this binder owns its operations.
function bindPersistentView(
  db,
  scope,
  coordinates,
  { create, boundWriter, pdfExtractor, docxExtractor },
) {
  const bindingFence = bindFixtureWriter(db, scope, create, boundWriter);
  const scale = coordinates === SCALE_MARKDOWN_COORDINATES;
  const storage = bindStorage(db, scale);
  const markdown = coordinates.profile ? bindNamedSources(db, scope, coordinates) : null;
  if (scale) markdown.readSnapshot(() => {});
  else if (coordinates !== MARKDOWN_COORDINATES) markdown?.verifyWrite();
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
      (!requireExtractor || available(source.profile, pdfExtractor, docxExtractor, coordinates))
      ? source
      : null;
  }
  const admission = bindFixtureAdmission(
    db,
    (id, generation) => snapshot(id, generation, true),
    fence,
    scale,
  );
  const staging = bindStaging(db, storage, fence, {
    scope,
    coordinates,
    boundWriter,
    pdfExtractor,
    docxExtractor,
  });
  const extraction = bindExtraction(db, storage, admission, {
    scope,
    pdfExtractor,
    docxExtractor,
    corpusBytes:
      coordinates === CANDIDATE_MIXED_COORDINATES ? CANDIDATE_CORPUS_BYTES : MAX_CORPUS_BYTES,
  });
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
    const revision =
      source.profile === BATCHED_PDF_PROFILE
        ? readSource.digest(target)
        : sourceDigest(
            readForProfile(source.profile)(
              (id, max) => readSource(id, max, source.profile),
              target,
            ),
          );
    if (revision !== source.rev) throw Error("revision-mismatch");
    return transaction(db, () => {
      const current = eligible();
      if (!current || (scale && !isDeepStrictEqual(current, source))) return false;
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
    ...bindFixtureMaintenance(db, scope, boundWriter, scale ? fence : undefined),
    stage: staging.stage,
    replace: extraction.replace,
    remove,
    rename,
    revoke,
    close: () => db.close(),
  };
  if (markdown) {
    const mixed = coordinates !== MARKDOWN_COORDINATES;
    view.indexedSources = markdown.indexed;
    if (!scale) {
      view[mixed ? "stageMixedMany" : "stageMany"] = staging.stageMany;
      view[mixed ? "replaceMarkdownMany" : "replaceMany"] = extraction.replaceMany;
    }
  }
  return view;
}

// Named staging and Markdown-only completion share the existing bound and UUID shape.
function checkedBatch(entries, fields) {
  if (
    !Array.isArray(entries) ||
    entries.length === 0 ||
    entries.length > MAX_MARKDOWN_BATCH ||
    !Array.from(entries).every((entry) => exact(entry, fields) && isNamedSourceId(entry.id)) ||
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
    if (
      !(coordinates === CANDIDATE_MIXED_COORDINATES && profile === BATCHED_PDF_PROFILE) &&
      !available(profile, pdfExtractor, docxExtractor, coordinates)
    )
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
    stage(
      id,
      revision,
      profile = coordinates === SCALE_MARKDOWN_COORDINATES ? MD_SCALE_PROFILE : MD_PROFILE,
      pathKey,
    ) {
      validate(id, revision, profile, pathKey);
      return transaction(db, () => stageOne(id, revision, profile, pathKey));
    },
    stageMany(entries) {
      const mixed = coordinates !== MARKDOWN_COORDINATES;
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

function readForProfile(profile) {
  return profile === MD_SCALE_PROFILE ? checkedScaleRead : checkedRead;
}

function extract(raw, claim, pdfExtractor, docxExtractor) {
  if (claim.profile === MD_SCALE_PROFILE) return checkedMarkdownScale(raw);
  if (claim.profile === PDF_PROFILE) return checkedPdfResult(pdfExtractor(raw), claim.revision);
  if (claim.profile === DOCX_PROFILE) return checkedDocxResult(docxExtractor(raw), claim.revision);
  return parseMarkdown(raw);
}

function bindExtraction(
  db,
  storage,
  admission,
  { scope, pdfExtractor, docxExtractor, corpusBytes },
) {
  const commitWithinBudget = bindCorpusCommit(db, corpusBytes);
  function prepare(entry, readSource) {
    const { id, generation, claim } = entry;
    if (!admission.active(id, generation, claim)) return null;
    const raw = Buffer.from(readForProfile(claim.profile)(readSource, claim.pathKey));
    if (!admission.active(id, generation, claim)) return null;
    if (sourceDigest(raw) !== claim.revision) throw Error("revision-mismatch");
    const parsed = extract(raw, claim, pdfExtractor, docxExtractor);
    if (sourceDigest(raw) !== claim.revision) throw Error("revision-mismatch");
    return { ...entry, bytes: raw.length, parsed };
  }
  function commit(prepared) {
    return commitWithinBudget(
      prepared.reduce((total, entry) => total + entry.bytes, 0),
      () => prepared.every(({ id, generation, claim }) => admission.active(id, generation, claim)),
      () => {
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
      },
    );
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
      return apply(admission.acquireMarkdownMany(entries), readSource);
    },
  };
}
