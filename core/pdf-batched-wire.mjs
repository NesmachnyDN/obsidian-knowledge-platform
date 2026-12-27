import { BATCHED_PDF_PROFILE, checkedBatchedPdfUnit } from "./extraction-profile.mjs";
import { BATCHED_PDF_DESCRIPTOR } from "./evidence-locator.mjs";
import { exact } from "./evidence-shape.mjs";
import { frameReader } from "./bounded-frames.mjs";
import { checkReplayCoverage, MAX_PDF_TRANSCRIPT, verifiedReplay } from "./synthetic-replay.mjs";

const MAX_PAYLOAD = 16 * 1024 ** 2;
const MAX_FRAMES = 126;
const MAX_UNITS = BATCHED_PDF_DESCRIPTOR.maxUnits;
const MAX_EXCERPT = BATCHED_PDF_DESCRIPTOR.maxExcerpts;
const BATCH_FIELDS = ["kind", "revision", "profile", "first_page", "last_page", "units"];
const TERMINAL_FIELDS = [
  "kind",
  "revision",
  "profile",
  "outcome",
  "reason",
  "pages",
  "units",
  "excerpt_bytes",
];
const DETERMINISTIC_FAILURE_REASONS = new Set([
  "page-count",
  "page-order",
  "encrypted-or-unknown",
  "page-geometry",
  "word-geometry",
  "unit-limit",
  "excerpt-limit",
  "tool-output-limit",
  "native-extraction-failed",
]);
const FAILURE_REASONS = new Set([
  ...DETERMINISTIC_FAILURE_REASONS,
  "cancelled",
  "source-limit",
  "revision-mismatch",
  "source-changed",
]);

function requireWire(condition) {
  if (!condition) throw Error("invalid-pdf-wire");
}

export function checkedBatch(event, totals) {
  requireWire(exact(event, BATCH_FIELDS));
  const { first_page: first, last_page: last, units } = event;
  requireWire(first === totals.pages + 1 && Number.isSafeInteger(last));
  requireWire(last >= first && last <= Math.min(first + 7, BATCHED_PDF_DESCRIPTOR.maxPages));
  requireWire(Array.isArray(units) && totals.units + units.length <= MAX_UNITS);
  let ordinal = 0;
  const checked = units.map((raw) => {
    const unit = checkedBatchedPdfUnit(raw);
    const { page, line } = unit.locator;
    const next = (page - 1) * 65536 + line;
    requireWire(page >= first && page <= last && next > ordinal);
    ordinal = next;
    totals.excerpt_bytes += Buffer.byteLength(unit.excerpt);
    requireWire(totals.excerpt_bytes <= MAX_EXCERPT);
    return unit;
  });
  totals.pages = last;
  totals.units += checked.length;
  return { ...event, units: checked };
}

export function checkedTerminal(event, totals, candidateFailure = false) {
  requireWire(exact(event, TERMINAL_FIELDS));
  const { outcome, reason, pages, units, excerpt_bytes: bytes } = event;
  if (outcome === "failed") {
    requireWire(pages === 0 && units === 0 && bytes === 0 && FAILURE_REASONS.has(reason));
    if (!candidateFailure || !DETERMINISTIC_FAILURE_REASONS.has(reason))
      throw Error("failed-pdf-terminal");
    return event;
  }
  requireWire(outcome === "partial" && totals.pages > 0);
  requireWire(pages === totals.pages && units === totals.units && bytes === totals.excerpt_bytes);
  requireWire(
    units
      ? reason === "native-text-only"
      : ["image-without-native-text", "no-native-text-unverified"].includes(reason),
  );
  return event;
}

function trustedSuccess(status) {
  return (
    exact(status, ["admitted", "code", "signal", "diagnostic", "cancelled"]) &&
    status.admitted === true &&
    status.code === 0 &&
    status.signal === null &&
    status.diagnostic === false &&
    status.cancelled === false
  );
}

// A receipt is usable only by the exact synchronous sink certified by this wire.
const receipts = new WeakMap();
const failureReceipts = new WeakMap();
const replayReceipts = new WeakMap();
export function certifiedPdfReplayReceipt(receipt, stage, claim) {
  const binding = replayReceipts.get(receipt);
  return binding !== undefined && binding.stage === stage && binding.claim === claim;
}

export function replayPdf(authority, context, sink, signal) {
  const { stage, discard } = sink;
  const { claim } = context;
  const { frame, summary } = verifiedReplay(authority, context, signal);
  const parser = parsePdf(claim.revision, { stage, discard }, false);
  try {
    for (let offset = 0; offset < frame.length; offset += 65536) {
      signal?.throwIfAborted();
      parser.push(frame.subarray(offset, offset + 65536));
    }
    parser.end();
    signal?.throwIfAborted();
    const receipt = parser.takeTerminal();
    const { outcome, reason, pages, units, excerpt_bytes } = receipt;
    checkReplayCoverage(summary, outcome, [reason], pages, units, excerpt_bytes);
    replayReceipts.set(receipt, { stage, claim });
    return receipt;
  } catch (error) {
    parser.abort();
    throw error;
  }
}
export function certifiedPdfFailureReceipt(receipt, stage) {
  return failureReceipts.get(receipt) === stage;
}
export function certifiedPdfReceipt(receipt, stage) {
  return receipts.get(receipt) === stage;
}

/** Internal transport only. Stage/discard are synchronous provisional sink operations. */
export function pdfBatchedWire(revision, { stage, discard }, candidateFailure = false) {
  const { takeTerminal, ...wire } = parsePdf(revision, { stage, discard }, candidateFailure);
  return {
    ...wire,
    finish(status) {
      if (!trustedSuccess(status)) wire.abort();
      const receipt = takeTerminal();
      if (receipt.outcome === "failed") {
        // Only after clean EOF and the exact supervised child retirement.
        discard();
        failureReceipts.set(receipt, stage);
      } else receipts.set(receipt, stage);
      return receipt;
    },
  };
}

function parsePdf(revision, { stage, discard }, candidateFailure) {
  requireWire(
    typeof revision === "string" && /^[0-9a-f]{64}$/.test(revision) && revision.length === 64,
  );
  requireWire(typeof stage === "function" && typeof discard === "function");
  const totals = { pages: 0, units: 0, excerpt_bytes: 0 };
  let bytes = 0;
  let frames = 0;
  let terminal;
  let failed = false;
  let ended = false;
  let finished = false;

  function fail() {
    if (failed) return;
    failed = true;
    terminal = undefined;
    discard();
  }

  const reader = frameReader(
    MAX_PAYLOAD,
    (event) => {
      requireWire(++frames <= MAX_FRAMES && !terminal);
      requireWire(event?.revision === revision && event.profile === BATCHED_PDF_PROFILE);
      if (event.kind === "batch") {
        requireWire(frames < MAX_FRAMES);
        stage(checkedBatch(event, totals));
      } else {
        requireWire(event.kind === "terminal");
        terminal = checkedTerminal(event, totals, candidateFailure);
      }
    },
    fail,
  );

  return {
    push(chunk) {
      if (failed) return;
      if (
        ended ||
        terminal ||
        !Buffer.isBuffer(chunk) ||
        (bytes += chunk.length) > MAX_PDF_TRANSCRIPT
      ) {
        reader.fail();
        return;
      }
      reader.push(chunk);
    },
    end() {
      if (ended) reader.fail();
      ended = true;
      reader.end();
      if (!terminal) reader.fail();
    },
    abort() {
      reader.fail();
    },
    takeTerminal() {
      if (!ended || finished || !terminal) reader.fail();
      requireWire(!failed);
      finished = true;
      return Object.freeze({ ...terminal });
    },
  };
}
