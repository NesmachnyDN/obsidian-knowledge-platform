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

// One acquired claim, one revision-bound adapter, one publication transaction.
export function bindPracticalPublication(
  db,
  storage,
  admission,
  { pdfExtractor, docxExtractor, readSnapshot, scope, envelope, verifyWrite, owner, replay },
) {
  checkOwnerConnection(db, owner);
  const limit = corpusByteLimit(PRACTICAL_COORDINATES, scope, envelope);
  const sum = db.prepare("SELECT coalesce(sum(bytes),0) AS total FROM source");
  function budget(bytes) {
    if (!owner && bytes > limit - sum.get().total) throw Error("corpus-byte-limit");
  }
  async function publish(id, generation, claim, read, signal) {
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
      if (replay) signal?.throwIfAborted();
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
        if (!readSnapshot(eligible)) return false;
        if (replay) ({ result, summary } = await docxExtractor({ claim, bytes }, signal));
        else result = await docxExtractor(pathKey, revision, signal);
      }
    }
    const identity = () => {
      if (profile !== MD_SCALE_PROFILE && binaryBytes(read, claim, descriptor) !== bytes)
        throw Error("revision-mismatch");
      return eligible();
    };
    if (profile !== BATCHED_PDF_PROFILE)
      return transaction(db, () => {
        if (!identity()) return false;
        budget(bytes);
        if (profile !== MD_SCALE_PROFILE) {
          const excerpt_bytes = checkedDocxScaleExcerptBytes(result, revision);
          const { outcome, reasons, units } = result;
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
      });
    db.exec("BEGIN IMMEDIATE");
    try {
      if (!eligible()) throw Error("stale-candidate-claim");
      budget(bytes);
      const extract = (rev, sink, abort) =>
        replay
          ? pdfExtractor({ claim, bytes }, sink, abort)
          : pdfExtractor(pathKey, rev, sink, abort);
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
      db.exec("COMMIT");
      return true;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return async (id, generation, read, signal) => {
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
  owned.replace = async (...args) => {
    enter();
    try {
      return await view.replace(...args);
    } finally {
      busy = false;
    }
  };
  return owned;
}
