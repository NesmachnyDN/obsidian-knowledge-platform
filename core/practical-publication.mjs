import { checkedMarkdownScale } from "./markdown.mjs";
import { MD_SCALE_PROFILE, BATCHED_PDF_PROFILE } from "./extraction-profile.mjs";
import { checkedDocxScaleExcerptBytes, checkedDocxScaleFrame } from "./docx-scale-evidence.mjs";
import { bindReplayAuthority, verifiedReplay, checkReplayCoverage } from "./synthetic-replay.mjs";
import { replayPdf } from "./pdf-batched-wire.mjs";
import { descriptorForPath } from "./practical-profiles.mjs";
import { checkedScaleRead, sourceDigest } from "./source-primitives.mjs";
import {
  checkOwnerConnection,
  corpusByteLimit,
  PRACTICAL_COORDINATES,
} from "./source-coordinates.mjs";
import { publishPdfUnits } from "./storage/pdf-publication.mjs";
import { transaction } from "./storage/lexical-storage.mjs";

const NO_RECOVERED_DOCX = Symbol("no-recovered-docx");

function binaryBytes(read, claim, descriptor) {
  const observed = read.observe(claim.pathKey, descriptor.maxBytes);
  if (observed?.revision !== claim.revision) throw Error("revision-mismatch");
  const { bytes } = observed;
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > descriptor.maxBytes)
    throw Error("source-limit");
  return bytes;
}

export function replayAdapters(scope, config, pdfExtractor, docxExtractor, envelope) {
  if (pdfExtractor !== undefined || docxExtractor !== undefined || envelope !== undefined)
    throw Error("invalid-synthetic-replay");
  const authority = bindReplayAuthority(scope, config);
  return {
    replay: true,
    pdfExtractor: (context, sink, signal) => replayPdf(authority, context, sink, signal),
    async docxExtractor(context, signal) {
      const { frame, summary } = verifiedReplay(authority, context, signal);
      const result = checkedDocxScaleFrame(frame, context.claim.revision);
      signal?.throwIfAborted();
      return { result, summary };
    },
  };
}

// Keep the transaction owner explicit; ordinary publication starts here,
// whereas selected repair reuses the already-open stage+claim transaction.
async function asyncPublication(db, work) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = await work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
async function publishPdfWithin(
  db,
  storage,
  {
    id,
    generation,
    claim,
    bytes,
    signal,
    eligible,
    budget,
    extract,
    replay,
    identity,
    beforeCommit,
  },
) {
  const { profile, revision, scope, pathKey } = claim;
  if (!eligible()) throw Error("stale-candidate-claim");
  budget(bytes);
  const terminal = await publishPdfUnits(
    db,
    storage,
    id,
    revision,
    extract,
    signal,
    true,
    replay ? claim : undefined,
  );
  if (!identity()) throw Error("stale-candidate-claim");
  storage.finish(
    id,
    revision,
    scope,
    generation,
    bytes,
    terminal.outcome,
    {
      reason: terminal.reason,
      pages: terminal.pages,
      unitCount: terminal.units,
      excerpt_bytes: terminal.excerpt_bytes,
      properties: [],
    },
    profile,
    pathKey,
  );
  beforeCommit();
  return true;
}

// One acquired claim, one revision-bound adapter, one publication transaction.
export function bindPracticalPublication(
  db,
  storage,
  admission,
  {
    pdfExtractor,
    docxExtractor,
    readSnapshot,
    scope,
    envelope,
    verifyWrite,
    owner,
    replay,
    stageFailedPdfRepair,
    stageFailedDocxRepair,
  },
) {
  checkOwnerConnection(db, owner);
  const limit = corpusByteLimit(PRACTICAL_COORDINATES, scope, envelope);
  const sum = db.prepare("SELECT coalesce(sum(bytes),0) AS total FROM source");
  function budget(bytes) {
    if (!owner && bytes > limit - sum.get().total) throw Error("corpus-byte-limit");
  }
  async function publish(id, generation, claim, read, signal, repair = false) {
    const { profile, revision, scope, pathKey } = claim;
    if (owner && !owner.mixed && profile !== MD_SCALE_PROFILE)
      throw Error("unavailable-extraction-profile");
    const descriptor = descriptorForPath(pathKey);
    function eligible() {
      signal?.throwIfAborted();
      return admission.active(id, generation, claim);
    }
    function beforeCommit() {
      verifyWrite?.([pathKey]);
      if (replay || repair) signal?.throwIfAborted();
    }
    let bytes, result, summary;
    if (profile === MD_SCALE_PROFILE) {
      const raw = Buffer.from(checkedScaleRead(read, pathKey));
      if (sourceDigest(raw) !== revision) throw Error("revision-mismatch");
      if (!readSnapshot(eligible)) return false;
      bytes = raw.length;
      result = checkedMarkdownScale(raw);
    } else {
      bytes = binaryBytes(read, claim, descriptor);
      if (profile !== BATCHED_PDF_PROFILE) {
        // Selected repair already owns the write transaction; the claim fence
        // validates the same storage/authority invariant without a nested BEGIN.
        if (!(repair ? eligible() : readSnapshot(eligible))) return false;
        if (replay) ({ result, summary } = await docxExtractor({ claim, bytes }, signal));
        else result = await docxExtractor(pathKey, revision, signal);
      }
    }
    const identity = () => {
      if (profile !== MD_SCALE_PROFILE && binaryBytes(read, claim, descriptor) !== bytes)
        throw Error("revision-mismatch");
      return eligible();
    };
    if (profile !== BATCHED_PDF_PROFILE) {
      const work = () => {
        if (!identity()) return false;
        budget(bytes);
        if (profile !== MD_SCALE_PROFILE) {
          const excerpt_bytes = checkedDocxScaleExcerptBytes(result, revision);
          const { outcome, reasons, units } = result;
          if (repair) {
            // This repair may publish only recovered, explicitly partial text.
            // Certified refusal/no text restores the original generation.
            if (outcome === "failed" || (outcome === "partial" && !units.length))
              throw NO_RECOVERED_DOCX;
            if (outcome !== "partial") throw Error("refresh-not-ready");
          }
          if (replay)
            checkReplayCoverage(summary, outcome, reasons, null, units.length, excerpt_bytes);
          result = {
            outcome,
            properties: [],
            reasons: [...reasons],
            units,
            unitCount: units.length,
            excerpt_bytes,
          };
        }
        storage.complete(id, revision, scope, generation, bytes, result, profile, pathKey);
        // The owner revalidates the prepared original before the transaction commits.
        beforeCommit();
        return true;
      };
      return repair ? work() : transaction(db, work);
    }
    const extract = (rev, sink, abort) =>
      replay
        ? pdfExtractor({ claim, bytes }, sink, abort)
        : pdfExtractor(pathKey, rev, sink, abort);
    const work = () =>
      publishPdfWithin(db, storage, {
        id,
        generation,
        claim,
        bytes,
        signal,
        eligible,
        budget,
        extract,
        replay,
        identity,
        beforeCommit,
      });
    return repair ? work() : asyncPublication(db, work);
  }
  async function replace(id, generation, read, signal) {
    signal?.throwIfAborted();
    const claim = admission.acquire(id, generation);
    if (!claim) return false;
    let committed = false,
      failure;
    try {
      committed = await publish(id, generation, claim, read, signal);
      return committed;
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      if (!committed) admission.release(id, generation, claim, failure);
    }
  }
  async function repairFailed(stage, id, revision, pathKey, previousGeneration, read, signal) {
    if (!owner?.mixed) throw Error("refresh-not-ready");
    signal?.throwIfAborted();
    // Never commit a pending repair generation. Rollback (including process
    // death) restores the original certified failure and its exact identity.
    try {
      return await asyncPublication(db, async () => {
        const { generation } = stage(id, revision, pathKey, previousGeneration);
        const claim = admission.acquireWithin(id, generation);
        if (!claim || !(await publish(id, generation, claim, read, signal, true)))
          throw Error("refresh-not-ready");
        signal?.throwIfAborted();
        return true;
      });
    } catch (error) {
      if (error === NO_RECOVERED_DOCX) return false;
      throw error;
    }
  }
  return {
    replace,
    repairFailedPdf: (...args) => repairFailed(stageFailedPdfRepair, ...args),
    repairFailedDocx: (...args) => repairFailed(stageFailedDocxRepair, ...args),
  };
}

// A callback must never see its writer's provisional rows or close its connection.
export function ownedPracticalView(view) {
  let busy = false;
  function enter() {
    if (busy) throw Error("candidate-writer-busy");
    busy = true;
  }
  const owned = Object.fromEntries(
    Object.entries(view).map(([name, method]) => [
      name,
      (...args) => {
        enter();
        try {
          return method(...args);
        } finally {
          busy = false;
        }
      },
    ]),
  );
  for (const name of ["replace", "repairFailedPdf", "repairFailedDocx"]) {
    if (!view[name]) continue;
    owned[name] = async (...args) => {
      enter();
      try {
        return await view[name](...args);
      } finally {
        busy = false;
      }
    };
  }
  return owned;
}
