import { readFileSync } from "node:fs";
import { pdfBatchedWire } from "../../tools/internal/pdf-batched-wire.mjs";
import { encodeFrame } from "../../tools/internal/fixture-stdio-frames.mjs";
import { BATCHED_PDF_PROFILE } from "../../core/extraction-profile.mjs";
const status = { admitted: true, code: 0, signal: null, diagnostic: false, cancelled: false };
export function publishWire(revision, sink, units, mode, during, wireFactory = pdfBatchedWire) {
  const wire = wireFactory(revision, sink, true);
  const send = (event) =>
    wire.push(encodeFrame({ revision, profile: BATCHED_PDF_PROFILE, ...event }, 16 * 1024 * 1024));
  send({ kind: "batch", first_page: 1, last_page: 2, units });
  during?.();
  if (mode === "forged") return { outcome: "partial" };
  if (mode !== "incomplete") {
    const failed = mode === "failed" || mode === "native-failed";
    send({
      kind: "terminal",
      outcome: failed ? "failed" : "partial",
      reason:
        mode === "native-failed"
          ? "native-extraction-failed"
          : failed
            ? "page-order"
            : "native-text-only",
      pages: failed ? 0 : 2,
      units: failed ? 0 : units.length,
      excerpt_bytes: failed ? 0 : units.reduce((s, u) => s + Buffer.byteLength(u.excerpt), 0),
    });
  }
  wire.end();
  return wire.finish(status);
}
// Controlled PDF wire fixture using the accepted original column/page anchors.
export const pdfAuthority = JSON.parse(
  readFileSync(new URL("../fixtures/p1b-pdf/authority.json", import.meta.url)),
).documents["columns-v2.pdf"];
export const pdfUnits = pdfAuthority.anchors.map(([excerpt, page], i) => ({
  id: `p${page}l${page === 1 ? i + 1 : 1}`,
  excerpt,
  locator: {
    kind: "pdf-page",
    page,
    line: page === 1 ? i + 1 : 1,
    startWord: 0,
    endWord: excerpt.split(" ").length,
    box: [page === 1 && i >= 2 ? 320 : 50, 93, 460, 105],
  },
}));
