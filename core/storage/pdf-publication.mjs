import { BATCHED_PDF_PROFILE } from "../extraction-profile.mjs";
import {
  certifiedPdfFailureReceipt,
  certifiedPdfReceipt,
  checkedBatch,
  checkedTerminal,
} from "../pdf-batched-wire.mjs";

const PROFILE = BATCHED_PDF_PROFILE;

function sameIdentity(event, revision, kind) {
  if (event?.kind !== kind || event.revision !== revision || event.profile !== PROFILE)
    throw Error("invalid-pdf-publication-identity");
}

export async function publishPdfUnits(
  db,
  storage,
  id,
  revision,
  extract,
  signal,
  candidateFailure,
) {
  db.exec("SAVEPOINT provisional_pdf");
  const receipt = await stageExtraction(storage, id, revision, extract, signal, candidateFailure);
  if (receipt.outcome === "failed") db.exec("ROLLBACK TO provisional_pdf");
  db.exec("RELEASE provisional_pdf");
  return receipt;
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
