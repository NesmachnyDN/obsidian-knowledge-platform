import { DOCX_PROFILE, docxLocator } from "./docx-evidence.mjs";

import {
  DOCX_SCALE_PROFILE,
  DOCX_STORAGE_BYTES,
  checkDocxScaleLocator,
} from "./docx-scale-evidence.mjs";

export const BATCHED_PDF_PROFILE = "pdf-poppler-24.02.0-noble.11-native-lines-batched-v2";

export const BATCHED_PDF_DESCRIPTOR = Object.freeze({
  profile: BATCHED_PDF_PROFILE,
  contract: "batched-page-line-v2",
  suffix: ".pdf",
  maxBytes: 64 * 1024 ** 2,
  maxPages: 1000,
  maxUnits: 128000,
  maxExcerpts: 32 * 1024 ** 2,
});

// The v1 PDF profile admits at most two pages, 64 KiB input and 2000pt page dimensions.
// Bounds are defense in depth; only the extractor can verify the actual page dimensions.
function index(value, min, max = 65536) {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

function validateBox(box) {
  const [x0, y0, x1, y1] = box;
  if (
    ![x0, y0, x1, y1].every((v) => Number.isFinite(v) && v >= 0 && v <= 2000) ||
    x0 >= x1 ||
    y0 >= y1
  )
    throw Error("invalid-pdf-geometry");
}

function checkedPdfLocator(value, maxPage) {
  if (
    !value ||
    typeof value !== "object" ||
    Object.keys(value).length !== 6 ||
    !["kind", "page", "line", "startWord", "endWord", "box"].every((key) =>
      Object.hasOwn(value, key),
    ) ||
    value.kind !== "pdf-page" ||
    !index(value.page, 1, maxPage) ||
    !index(value.line, 1) ||
    !index(value.startWord, 0) ||
    !index(value.endWord, 1) ||
    value.startWord >= value.endWord ||
    !Array.isArray(value.box) ||
    value.box.length !== 4
  )
    throw Error("invalid-pdf-locator");
  const { page, line, startWord, endWord, box } = value;
  validateBox(box);
  return { kind: "pdf-page", page, line, startWord, endWord, box: [...box] };
}

export function pdfLocator(value) {
  return checkedPdfLocator(value, 2);
}

export function batchedPdfLocator(value) {
  return checkedPdfLocator(value, BATCHED_PDF_DESCRIPTOR.maxPages);
}

function typedLocator(value, profile) {
  if (profile === DOCX_SCALE_PROFILE) {
    checkDocxScaleLocator(value);
    const { kind, part, path, startChar, endChar, cellRange } = value;
    return {
      kind,
      part,
      path: [...path],
      startChar,
      endChar,
      cellRange: cellRange && [...cellRange],
    };
  }
  if (profile === DOCX_PROFILE) return docxLocator(value);
  if (profile === BATCHED_PDF_PROFILE) return batchedPdfLocator(value);
  return pdfLocator(value);
}

export function storageLocator(unit, profile) {
  if (!Object.hasOwn(unit, "locator")) return [unit.start, unit.end, unit.line, null];
  if (["start", "end", "line"].some((key) => Object.hasOwn(unit, key)))
    throw Error("mixed-evidence-locator");
  const json = JSON.stringify(typedLocator(unit.locator, profile));
  if (profile === DOCX_SCALE_PROFILE && Buffer.byteLength(json) > DOCX_STORAGE_BYTES.locator)
    throw Error("INVALID_DOCX_SCALE_EVIDENCE");
  return [null, null, null, json];
}

export function readLocator({ start, end, line, locator, profile }) {
  if (locator === null) return { start, end, line };
  if (start !== null || end !== null || line !== null) throw Error("mixed-evidence-locator");
  const parsed = JSON.parse(locator);
  return { locator: typedLocator(parsed, profile) };
}
