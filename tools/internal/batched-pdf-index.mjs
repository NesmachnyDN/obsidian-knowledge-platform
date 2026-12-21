import { randomUUID } from "node:crypto";
import { BATCHED_PDF_PROFILE } from "../../core/extraction-profile.mjs";
import { bindFixtureAdmission } from "../../core/fixture-admission.mjs";
import { lexicalReader, MAX_SOURCES } from "../../core/lexical.mjs";
import { CANDIDATE_MIXED_COORDINATES } from "../../core/source-coordinates.mjs";
import {
  bindStorage,
  openCandidateLexicalStorage,
  transaction,
} from "../../core/storage/lexical-storage.mjs";
import { MAX_BATCHED_SOURCE } from "./native-converter.mjs";
import {
  certifiedPdfFailureReceipt,
  certifiedPdfReceipt,
  checkedBatch,
  checkedTerminal,
} from "./pdf-batched-wire.mjs";

const PROFILE = BATCHED_PDF_PROFILE;

function sameIdentity(event, revision, kind) {
  if (event?.kind !== kind || event.revision !== revision || event.profile !== PROFILE)
    throw Error("invalid-pdf-publication-identity");
}

// A separate WAL reader uses the ordinary lexical engine and typed locators.
export function readBatchedPdfIndex(path, scope, coordinates = CANDIDATE_MIXED_COORDINATES) {
  const db = openCandidateLexicalStorage(path, false, { readOnly: true });
  try {
    return {
      ...lexicalReader(bindStorage(db), ({ scope: current }) => current === scope, coordinates),
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

// Trusted synthetic maintenance owner supplies the exact source identity, original
// byte budget and B2 extractor. The private connection is never shared with readers.
export function openBatchedPdfIndex(
  path,
  scope,
  {
    create = false,
    corpusBytes,
    coordinates = CANDIDATE_MIXED_COORDINATES,
    fence = () => {},
    candidateFailure = false,
  } = {},
) {
  if (
    !["public", "restricted"].includes(scope) ||
    !Number.isSafeInteger(corpusBytes) ||
    corpusBytes < 1
  )
    throw Error("invalid-candidate-authority");
  const db = openCandidateLexicalStorage(path, create);
  try {
    return bindWriter(db, scope, corpusBytes, coordinates, fence, candidateFailure);
  } catch (error) {
    db.close();
    throw error;
  }
}

function bindWriter(db, scope, corpusBytes, coordinates, fence, candidateFailure) {
  const storage = bindStorage(db);
  const count = db.prepare("SELECT count(*) AS total FROM source");
  const sum = db.prepare("SELECT coalesce(sum(bytes),0) AS total FROM source");
  if (db.prepare("PRAGMA journal_mode").get().journal_mode !== "wal")
    throw Error("invalid-candidate-journal");
  if (db.prepare("SELECT 1 FROM source WHERE scope<>? LIMIT 1").get(scope))
    throw Error("invalid-candidate-scope");
  let busy = false;
  function idle() {
    if (busy) throw Error("candidate-writer-busy");
  }
  function snapshot(id, generation) {
    const row = storage.one(id);
    return row?.scope === scope &&
      row.generation === generation &&
      row.profile === PROFILE &&
      coordinates.path(row.path_key) &&
      (!coordinates.profile || coordinates.profile(row.path_key) === PROFILE)
      ? row
      : null;
  }
  const admission = bindFixtureAdmission(db, snapshot, fence);
  function stage(id, revision, pathKey = id) {
    idle();
    if (
      !coordinates.id(id) ||
      !coordinates.path(pathKey) ||
      (coordinates.profile && !pathKey.endsWith(".pdf")) ||
      typeof revision !== "string" ||
      revision.length !== 64 ||
      !/^[0-9a-f]{64}$/u.test(revision)
    )
      throw Error("invalid-candidate-source");
    return transaction(db, () => {
      fence();
      const row = storage.one(id);
      if (row && (row.scope !== scope || row.profile !== PROFILE || row.path_key !== pathKey))
        throw Error("source-profile-or-scope-mismatch");
      if (row?.rev === revision) return { generation: row.generation, outcome: row.outcome };
      if (!row && count.get().total >= MAX_SOURCES) throw Error("source-count-limit");
      const generation = randomUUID();
      storage.stage(id, revision, scope, generation, PROFILE, pathKey);
      return { generation, outcome: "pending" };
    });
  }
  function checkBudget(bytes) {
    const total = sum.get().total;
    if (!Number.isSafeInteger(total) || total < 0 || bytes > corpusBytes - total)
      throw Error("corpus-byte-limit");
  }
  async function replace(id, generation, bytes, extract, signal) {
    idle();
    if (
      !coordinates.id(id) ||
      !Number.isSafeInteger(bytes) ||
      bytes < 1 ||
      bytes > MAX_BATCHED_SOURCE ||
      typeof extract !== "function"
    )
      throw Error("invalid-candidate-source");
    busy = true;
    let claim;
    let committed = false;
    try {
      signal?.throwIfAborted();
      claim = admission.acquire(id, generation);
      if (!claim) return false;
      db.exec("BEGIN IMMEDIATE");
      try {
        const eligible = () => {
          signal?.throwIfAborted();
          if (!admission.active(id, generation, claim)) throw Error("stale-candidate-claim");
          checkBudget(bytes);
        };
        eligible();
        db.exec("SAVEPOINT provisional_pdf");
        const receipt = await stageExtraction(
          storage,
          id,
          claim.revision,
          extract,
          signal,
          candidateFailure,
        );
        if (receipt.outcome === "failed") db.exec("ROLLBACK TO provisional_pdf");
        db.exec("RELEASE provisional_pdf");
        eligible();
        storage.finish(
          id,
          claim.revision,
          scope,
          generation,
          bytes,
          receipt.outcome,
          { reason: receipt.reason, properties: [] },
          PROFILE,
          claim.pathKey,
        );
        db.exec("COMMIT");
        committed = true;
        return true;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    } finally {
      try {
        if (claim && !committed) admission.release(id, generation, claim);
      } finally {
        busy = false;
      }
    }
  }
  return {
    stage,
    replace,
    // Outer owner must first establish retirement of the interrupted writer.
    recover(id, generation, token) {
      idle();
      return transaction(db, () => {
        fence();
        const row = snapshot(id, generation);
        if (!row || row.outcome !== "pending" || row.detail === "{}" || row.detail !== token)
          return false;
        admission.release(id, generation, { token });
        return true;
      });
    },
    close() {
      idle();
      db.close();
    },
  };
}

async function stageExtraction(storage, id, revision, extract, signal, candidateFailure) {
  const totals = { pages: 0, units: 0, excerpt_bytes: 0 };
  let batches = 0;
  let discarded = 0;
  let stageFailed = false;
  let ended = false;
  const sink = {
    stage(event) {
      if (ended || discarded || stageFailed) throw Error("discarded-pdf-sink");
      try {
        signal?.throwIfAborted();
        sameIdentity(event, revision, "batch");
        if (++batches > 125) throw Error("pdf-batch-limit");
        const checked = checkedBatch(event, totals);
        for (const unit of checked.units) storage.insertUnit(id, PROFILE, unit);
      } catch (error) {
        stageFailed = true;
        throw error;
      }
    },
    discard() {
      discarded++;
    },
  };
  try {
    const receipt = await extract(revision, sink, signal);
    if (
      candidateFailure &&
      !stageFailed &&
      discarded === 1 &&
      certifiedPdfFailureReceipt(receipt, sink.stage)
    ) {
      sameIdentity(receipt, revision, "terminal");
      return checkedTerminal(receipt, totals, true);
    }
    if (stageFailed || discarded || !certifiedPdfReceipt(receipt, sink.stage))
      throw Error("invalid-pdf-publication-receipt");
    sameIdentity(receipt, revision, "terminal");
    return checkedTerminal(receipt, totals);
  } finally {
    ended = true;
  }
}
