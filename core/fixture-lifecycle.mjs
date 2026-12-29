import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  checkedDocxResult,
  checkedPdfResult,
  DOCX_PROFILE,
  MD_SCALE_PROFILE,
  PDF_PROFILE,
  BATCHED_PDF_PROFILE,
} from "./extraction-profile.mjs";
import { closeSync, lstatSync, openSync, unlinkSync } from "node:fs";
import { MAX_SOURCES, checkedRead, sourceDigest } from "./lexical.mjs";
import {
  bindCorpusCommit,
  bindStorage,
  openLexicalStorage,
  transaction,
} from "./storage/lexical-storage.mjs";
import { bindFixtureMaintenance } from "./storage/fixture-repair.mjs";
import { bindFixtureAdmission, hasPendingClaim } from "./fixture-admission.mjs";
import { bindFixtureWriter } from "./storage/shared-fixture-binding.mjs";
import {
  bindPracticalPublication,
  ownedPracticalView,
  replayAdapters,
} from "./practical-publication.mjs";
import { checkedScaleRead } from "./source-primitives.mjs";
import { checkedMarkdownScale, parseMarkdown } from "./markdown.mjs";
import {
  FIXTURE_COORDINATES,
  MARKDOWN_COORDINATES,
  SCALE_MARKDOWN_COORDINATES,
  PRACTICAL_COORDINATES,
  guardedCoordinates,
  MIXED_COORDINATES,
  CANDIDATE_MIXED_COORDINATES,
  corpusByteLimit,
  checkedPracticalEnvelope,
  checkedRestrictedOwner,
} from "./source-coordinates.mjs";
import {
  bindPracticalCoverage,
  bindNamedSources,
  bindReadOperations,
  readNamedView,
  namedStorageOpener,
} from "./named-sources.mjs";
import {
  available,
  checkSourceId,
  checkPath,
  checkGeneration,
  bindStaging,
  checkedBatch,
} from "./fixture-staging.mjs";

export { MAX_MARKDOWN_BATCH } from "./source-coordinates.mjs";

function checkExtractor(extractor, boundWriter, name) {
  if (extractor !== undefined && (typeof extractor !== "function" || boundWriter))
    throw Error(`invalid-${name}-extractor`);
}

function observedRenameRevision(target, readSource, source, coordinates) {
  const observed = readSource.observe(target, coordinates.maxBytes(target));
  if (observed?.bytes !== source.bytes) throw Error("revision-mismatch");
  return observed.revision;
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
export function persistentMarkdownView(path, scope, { create = false, verifyWrite } = {}) {
  if (verifyWrite !== undefined && typeof verifyWrite !== "function")
    throw Error("invalid-write-fence");
  return persistentView(path, scope, MARKDOWN_COORDINATES, { create, verifyWrite });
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

export function persistentPracticalView(path, scope, options = {}) {
  const { pdfExtractor, docxExtractor, envelope, verifyWrite, syntheticReplay } = options;
  if (verifyWrite !== undefined && typeof verifyWrite !== "function")
    throw Error("invalid-write-fence");
  if (scope === "restricted" && (pdfExtractor !== undefined || docxExtractor !== undefined))
    throw Error("unavailable-extraction-profile");
  const adapters =
    syntheticReplay === undefined
      ? { pdfExtractor, docxExtractor }
      : replayAdapters(scope, syntheticReplay, pdfExtractor, docxExtractor, envelope);
  return persistentView(path, scope, PRACTICAL_COORDINATES, {
    onCreate: options.onCreate,
    verifyOpen: options.verifyOpen,
    verifyWrite,
    envelope: checkedPracticalEnvelope(path, scope, envelope),
    create: options.create,
    ...adapters,
  });
}
export function persistentRestrictedOwner(path, grant, verifyWrite, verifyCleanup, adapters) {
  const owner = checkedRestrictedOwner(path, "restricted", PRACTICAL_COORDINATES, grant);
  if (!owner?.lease || typeof verifyWrite !== "function" || typeof verifyCleanup !== "function")
    throw Error("invalid-restricted-owner");
  if (owner.mixed !== Boolean(adapters)) throw Error("unavailable-extraction-profile");
  return persistentView(path, "restricted", PRACTICAL_COORDINATES, {
    pdfExtractor: adapters?.batchedPdfExtractor,
    docxExtractor: adapters?.docxExtractor,
    owner,
    verifyOpen: owner.authority.checkCoordinates,
    verifyWrite,
    verifyCleanup,
  });
}

export function readPracticalView(path, scope, envelope) {
  return readNamedView(path, scope, PRACTICAL_COORDINATES, undefined, false, envelope);
}

export function readPracticalNamedView(path, scope, envelope) {
  return readNamedView(path, scope, PRACTICAL_COORDINATES, undefined, true, envelope);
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

function persistentView(path, scope, coordinates, options = {}) {
  const {
    create = false,
    boundWriter,
    pdfExtractor,
    docxExtractor,
    envelope,
    onCreate,
    verifyOpen,
    owner,
    verifyWrite,
    verifyCleanup,
    replay,
  } = options;
  corpusByteLimit(coordinates, scope, envelope);
  checkExtractor(pdfExtractor, boundWriter, "pdf");
  checkExtractor(docxExtractor, boundWriter, "docx");
  const opener = namedStorageOpener(coordinates);
  const candidate = opener !== openLexicalStorage;
  if (!["public", "restricted"].includes(scope)) throw Error("invalid-scope");
  if (!candidate) preparePath(path, scope, create);

  let db;
  try {
    db = opener(path, create, { onCreate, verifyOpen });
    owner?.attach(db);
    return bindPersistentView(db, scope, coordinates, replay, {
      create,
      owner,
      boundWriter,
      envelope,
      pdfExtractor,
      docxExtractor,
      verifyWrite,
      verifyCleanup,
    });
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
  replay,
  { create, boundWriter, pdfExtractor, docxExtractor, envelope, verifyWrite, verifyCleanup, owner },
) {
  const bindingFence = bindFixtureWriter(db, scope, create, boundWriter);
  const scale = guardedCoordinates(coordinates);
  const storage = bindStorage(db, scale);
  const markdown = coordinates.profile
    ? bindNamedSources(db, scope, coordinates, envelope, owner)
    : null;
  if (scale) markdown.readSnapshot(() => {});
  else if (coordinates !== MARKDOWN_COORDINATES) markdown?.verifyWrite();
  function identityFence() {
    bindingFence();
    markdown?.verifyWrite();
  }
  function fence() {
    identityFence();
    verifyWrite?.();
  }
  function cleanupFence() {
    identityFence();
    // Owner cleanup never publishes evidence or acquires new work.
    // Retain every authority and identity check, but do not require a live work budget.
    if (owner) verifyCleanup();
    else verifyWrite?.();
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
    cleanupFence,
    owner && { lease: owner.lease, invalidate: storage.remove },
  );
  const practical = coordinates === PRACTICAL_COORDINATES;
  const guardClaims = practical && scope === "restricted" && Boolean(owner || verifyWrite);
  const extractors = { pdfExtractor, docxExtractor };
  const staging = bindStaging(db, storage, fence, {
    scope,
    coordinates,
    boundWriter,
    ...extractors,
    owner,
    verifyWrite,
    guardClaims,
  });
  const extraction = practical
    ? bindPracticalPublication(db, storage, admission, {
        replay,
        ...extractors,
        readSnapshot: markdown.readSnapshot,
        owner,
        scope,
        envelope,
        verifyWrite,
        stageFailedPdfRepair: staging.stageFailedPdfRepair,
        stageFailedDocxRepair: staging.stageFailedDocxRepair,
      })
    : bindExtraction(db, storage, admission, {
        scope,
        ...extractors,
        corpusBytes: corpusByteLimit(coordinates, scope),
        verifyWrite,
      });
  function remove(id, generation) {
    return transaction(db, () => {
      fence();
      const source = snapshot(id, generation);
      if (!source || (guardClaims && hasPendingClaim(source))) return false;
      storage.remove(id);
      verifyWrite?.();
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
    const source = practical ? markdown.readSnapshot(eligible) : eligible();
    if (!source) return false;
    const revision =
      practical && source.profile !== MD_SCALE_PROFILE
        ? observedRenameRevision(target, readSource, source, coordinates)
        : source.profile === BATCHED_PDF_PROFILE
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
      verifyWrite?.();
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
    ...(owner ? { recoverRetiredClaim: admission.recoverRetired } : {}),
    replace: extraction.replace,
    remove,
    rename,
    revoke,
    close: () => db.close(),
  };
  if (markdown) bindNamedWrites(view, markdown, staging, extraction, coordinates, scope);
  if (practical) {
    if (!owner) view.current = bindPracticalCoverage(db, storage, scope, coordinates, markdown);
    return ownedPracticalView(view);
  }
  return view;
}

function bindNamedWrites(view, markdown, staging, extraction, coordinates, scope) {
  const scale = guardedCoordinates(coordinates);
  const practical = coordinates === PRACTICAL_COORDINATES;

  const mixed = coordinates !== MARKDOWN_COORDINATES;
  if (!markdown.owner) view.indexedSources = markdown.indexed;
  if (markdown.owner?.mixed) view.repairFailedPdf = extraction.repairFailedPdf;
  if (markdown.owner?.mixed) view.repairFailedDocx = extraction.repairFailedDocx;
  if (practical && scope === "restricted") {
    view.indexedPage = markdown.indexedPage;
    view.indexedBatch = markdown.indexedBatch;
    view.visitIndexed = markdown.visitIndexed;
  }
  if (!scale || (practical && scope === "restricted"))
    view[mixed ? "stageMixedMany" : "stageMany"] = staging.stageMany;
  if (!scale) view[mixed ? "replaceMarkdownMany" : "replaceMany"] = extraction.replaceMany;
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
  { scope, pdfExtractor, docxExtractor, corpusBytes, verifyWrite },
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
        // Only the publication fence receives the prepared group's coordinates.
        verifyWrite?.(prepared.map(({ claim }) => claim.pathKey));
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
