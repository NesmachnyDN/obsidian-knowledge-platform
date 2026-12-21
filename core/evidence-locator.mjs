import { DOCX_PROFILE, docxLocator } from "./docx-evidence.mjs";

// The PDF profile admits at most two pages, 64 KiB input and 2000pt page dimensions.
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
  return checkedPdfLocator(value, 1000);
}

export function storageLocator(unit, profile) {
  if (!Object.hasOwn(unit, "locator")) return [unit.start, unit.end, unit.line, null];
  if (["start", "end", "line"].some((key) => Object.hasOwn(unit, key)))
    throw Error("mixed-evidence-locator");
  return [
    null,
    null,
    null,
    JSON.stringify(profile === DOCX_PROFILE ? docxLocator(unit.locator) : pdfLocator(unit.locator)),
  ];
}

export function readLocator({ start, end, line, locator, profile }) {
  if (locator === null) return { start, end, line };
  if (start !== null || end !== null || line !== null) throw Error("mixed-evidence-locator");
  const parsed = JSON.parse(locator);
  return { locator: profile === DOCX_PROFILE ? docxLocator(parsed) : pdfLocator(parsed) };
}
