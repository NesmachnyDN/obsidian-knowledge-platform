import { DOCX_SCALE_PROFILE } from "./docx-scale-evidence.mjs";
import { randomUUID } from "node:crypto";
import { exact } from "./evidence-shape.mjs";
import {
  MD_PROFILE,
  MD_SCALE_PROFILE,
  PDF_PROFILE,
  DOCX_PROFILE,
  BATCHED_PDF_PROFILE,
} from "./extraction-profile.mjs";
import { MAX_SOURCES } from "./source-primitives.mjs";
import {
  MARKDOWN_COORDINATES,
  SCALE_MARKDOWN_COORDINATES,
  PRACTICAL_COORDINATES,
  CANDIDATE_MIXED_COORDINATES,
  MAX_MARKDOWN_BATCH,
  checkOwnerConnection,
  isNamedSourceId,
} from "./source-coordinates.mjs";
import { transaction } from "./storage/lexical-storage.mjs";
import { hasPendingClaim } from "./fixture-admission.mjs";
const DIGEST = /^[0-9a-f]{64}$/u;
const GENERATION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

export function checkSourceId(id, coordinates) {
  if (!coordinates.id(id)) throw Error("invalid-source-id");
}

export function checkPath(path, coordinates) {
  if (!coordinates.path(path)) throw Error("invalid-source-id");
}

function checkProfilePath(path, coordinates, profile) {
  checkPath(path, coordinates);
  if (coordinates.profile && coordinates.profile(path) !== profile)
    throw Error("fixture-profile-mismatch");
}

export function checkGeneration(generation) {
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

export function available(profile, pdfExtractor, docxExtractor, coordinates) {
  if (coordinates === PRACTICAL_COORDINATES)
    return (
      profile === MD_SCALE_PROFILE ||
      (profile === BATCHED_PDF_PROFILE && typeof pdfExtractor === "function") ||
      (profile === DOCX_SCALE_PROFILE && typeof docxExtractor === "function")
    );
  if (coordinates === SCALE_MARKDOWN_COORDINATES) return profile === MD_SCALE_PROFILE;
  return (
    profile === MD_PROFILE ||
    (profile === PDF_PROFILE && typeof pdfExtractor === "function") ||
    (profile === DOCX_PROFILE && typeof docxExtractor === "function")
  );
}

export function checkedBatch(entries, fields) {
  if (
    !Array.isArray(entries) ||
    entries.length === 0 ||
    entries.length > MAX_MARKDOWN_BATCH ||
    !Array.from(entries).every((entry) => exact(entry, fields) && isNamedSourceId(entry.id)) ||
    new Set(entries.map((entry) => entry.id)).size !== entries.length
  )
    throw Error("invalid-markdown-batch");
}

function checkStageProfile(owner, profile, coordinates, pdfExtractor, docxExtractor) {
  if (
    (owner && !owner.mixed && profile !== MD_SCALE_PROFILE) ||
    (!(coordinates === CANDIDATE_MIXED_COORDINATES && profile === BATCHED_PDF_PROFILE) &&
      !available(profile, pdfExtractor, docxExtractor, coordinates))
  )
    throw Error("unavailable-extraction-profile");
}

// Restricted explicit repair is limited to certified generic PDF failures.
export function repairablePdfFailure(row) {
  return (
    row?.profile === BATCHED_PDF_PROFILE &&
    row.outcome === "failed" &&
    JSON.parse(row.detail).reason === "native-extraction-failed"
  );
}

// Narrow #236 same-revision recovery: only a certified singleton type refusal.
export function repairableDocxFailure(row) {
  if (row?.profile !== DOCX_SCALE_PROFILE || row.outcome !== "failed") return false;
  const { reason, reasons } = JSON.parse(row.detail);
  return (
    reason === undefined &&
    Array.isArray(reasons) &&
    reasons.length === 1 &&
    reasons[0] === "part-content-type-mismatch"
  );
}

function verifyRepair(source, owner, scope, revision, generation, profile) {
  const repairable =
    profile === BATCHED_PDF_PROFILE
      ? repairablePdfFailure(source)
      : profile === DOCX_SCALE_PROFILE && repairableDocxFailure(source);
  if (
    !owner?.mixed ||
    scope !== "restricted" ||
    source?.rev !== revision ||
    source.generation !== generation ||
    !repairable
  )
    throw Error("refresh-not-ready");
}

export function bindStaging(
  db,
  storage,
  fence,
  { scope, coordinates, boundWriter, pdfExtractor, docxExtractor, owner, verifyWrite, guardClaims },
) {
  checkOwnerConnection(db, owner);
  const count = db.prepare("SELECT count(*) AS total FROM source");
  function validate(id, revision, profile, pathKey) {
    if (pathKey !== undefined) checkPath(pathKey, coordinates);
    checkSourceId(id, coordinates);
    checkStageProfile(owner, profile, coordinates, pdfExtractor, docxExtractor);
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
  function stageOne(id, revision, profile, pathKey, retryGeneration) {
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
    if (retryGeneration !== undefined)
      verifyRepair(source, owner, scope, revision, retryGeneration, profile);
    else if (source?.rev === revision)
      return { generation: source.generation, outcome: source.outcome };
    if (guardClaims && hasPendingClaim(source)) throw Error("refresh-not-ready");
    if (!owner && !source && count.get().total >= MAX_SOURCES) throw Error("source-count-limit");
    const generation = randomUUID();
    storage.stage(id, revision, scope, generation, profile, target);
    return { generation, outcome: "pending" };
  }
  function stageFailedRepair(id, revision, profile, pathKey, generation) {
    if (!db.isTransaction) throw Error("refresh-not-ready");
    checkGeneration(generation);
    validate(id, revision, profile, pathKey);
    const result = stageOne(id, revision, profile, pathKey, generation);
    fence();
    verifyWrite([pathKey]);
    return result;
  }
  return {
    stage(id, revision, profile, pathKey) {
      if (profile === undefined)
        profile =
          coordinates === PRACTICAL_COORDINATES
            ? coordinates.profile(pathKey)
            : coordinates === SCALE_MARKDOWN_COORDINATES
              ? MD_SCALE_PROFILE
              : MD_PROFILE;
      validate(id, revision, profile, pathKey);
      return transaction(db, () => stageOne(id, revision, profile, pathKey));
    },
    stageFailedPdfRepair(id, revision, pathKey, generation) {
      return stageFailedRepair(id, revision, BATCHED_PDF_PROFILE, pathKey, generation);
    },
    stageFailedDocxRepair(id, revision, pathKey, generation) {
      return stageFailedRepair(id, revision, DOCX_SCALE_PROFILE, pathKey, generation);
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
      return transaction(db, () => {
        const staged = targets.map(({ id, revision, profile, pathKey }) =>
          stageOne(id, revision, profile, pathKey),
        );
        // Restricted practical staging must retain the owner through the entire batch.
        if (coordinates === PRACTICAL_COORDINATES && scope === "restricted") fence();
        if (owner) verifyWrite(targets.map(({ pathKey }) => pathKey));
        return staged;
      });
    },
  };
}
