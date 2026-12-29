// Display slices use UTF-16 offsets into one canonical excerpt. References keep
// the original source coordinates, independently of this presentation window.
import { isDeepStrictEqual } from "node:util";
import { checkedReference, evidenceReference } from "../../core/original-reference.mjs";
import { sourceDigest } from "../../core/source-primitives.mjs";
import { PRACTICAL_COORDINATES } from "../../core/source-coordinates.mjs";
import { admitsHighlight } from "../../core/highlight-work.mjs";
import {
  BATCHED_PDF_UNIT_BYTES,
  MD_SCALE_PROFILE,
  checkedBatchedPdfUnit,
  checkedScaleUnit,
} from "../../core/extraction-profile.mjs";
import {
  DOCX_STORAGE_BYTES,
  DOCX_SCALE_PROFILE,
  checkedDocxScaleUnitBytes,
  exactRevision,
} from "../../core/docx-scale-evidence.mjs";
import { MAX_RESULTS, checkedMixedResult, exact } from "../fixture-child-protocol.mjs";
import { markdownEditorTarget } from "./markdown-editor-target.mjs";

const WINDOW = 512;

function boundary(text, index) {
  const code = text.charCodeAt(index);
  return code >= 0xdc00 && code <= 0xdfff ? index - 1 : index;
}

function windowAt(hit, offset, kind) {
  const text = hit.excerpt;
  const end = boundary(text, Math.min(text.length, offset + WINDOW));
  return {
    ...hit,
    excerpt: text.slice(offset, end),
    preview: { kind, offset, length: text.length, digest: sourceDigest(text) },
  };
}

function projectPracticalHit({ matchSpan, ...hit }) {
  if (matchSpan === "span-resource-limit") return windowAt(hit, 0, matchSpan);
  if (matchSpan === null) return windowAt(hit, 0, "span-unavailable");
  const [start, end] = matchSpan;
  if (end - start > WINDOW) return windowAt(hit, 0, "span-too-wide");
  const text = hit.excerpt;
  const preferred = Math.max(start - 64, end - WINDOW);
  let offset = boundary(text, Math.max(0, Math.min(preferred, text.length - WINDOW)));
  // Moving left across a surrogate can displace the final matched unit.
  if (offset + WINDOW < end) offset += 2;
  return windowAt(hit, offset, "fts-match");
}

export function uniquePracticalHits(hits) {
  return new Set(hits.map((hit) => JSON.stringify([hit?.sourceId, hit?.id]))).size === hits.length;
}

export function presentPractical(result, limit = MAX_RESULTS) {
  if (![MAX_RESULTS, 10, 20].includes(limit) || (limit > MAX_RESULTS && !result.window))
    throw Error("RESULT_LIMIT");
  if (!Array.isArray(result.hits) || result.hits.length > limit) throw Error("RESULT_LIMIT");
  if (!uniquePracticalHits(result.hits)) throw Error("BAD_RESPONSE");
  return checkedMixedResult({
    ...result,
    hits: result.hits.map(projectPracticalHit),
  });
}

function validWindowLength(excerpt, { offset, length }) {
  if (length <= WINDOW) return offset === 0 && length === excerpt.length;
  const end = offset + excerpt.length;
  if (end > length) return false;
  if (excerpt.length === WINDOW) return true;
  // A cut pair occupies two omitted units at the right boundary. At EOF
  // a pair at the left boundary can require a rightward shift instead.
  return excerpt.length === WINDOW - 1 && (length - end >= 2 || (end === length && offset >= 2));
}

function validPreview(hit) {
  const { preview, excerpt } = hit;
  if (
    !exact(preview, ["offset", "length", "digest", "kind"]) ||
    typeof excerpt !== "string" ||
    !excerpt.length ||
    excerpt.length > WINDOW ||
    !excerpt.isWellFormed()
  )
    return false;
  const { offset, length, digest } = preview;
  if (
    ![offset, length].every(Number.isSafeInteger) ||
    offset < 0 ||
    Object.is(offset, -0) ||
    !validWindowLength(excerpt, preview) ||
    !exactRevision(digest)
  )
    return false;
  return (length > WINDOW || sourceDigest(excerpt) === digest) && validSearchWindowKind(preview);
}

function validSearchWindowKind({ kind, offset, length }) {
  if (kind === "fts-match") return true;
  if (offset !== 0) return false;
  return (
    kind === "span-unavailable" ||
    (length > WINDOW && (kind === "span-too-wide" || kind === "span-resource-limit"))
  );
}

// Each omitted UTF-16 unit costs 1..3 bytes except a surrogate pair,
// which costs exactly four. A 511-unit partial slice forces one adjacent
// pair on the right, or on the left when the slice reaches EOF.
function omittedExtent({ excerpt, preview }) {
  const before = preview.offset;
  const omitted = preview.length - excerpt.length;
  const cut = excerpt.length < WINDOW ? 1 : 0;
  const bytes = Buffer.byteLength(excerpt);
  return {
    before,
    after: omitted - before,
    cut,
    minBytes: bytes + omitted + 2 * cut,
    maxBytes: bytes + 3 * omitted - 2 * cut,
  };
}

// A slice cannot charge more runs than the full body, even if its first
// ASCII run starts in the omitted prefix. Each hidden byte can add at most
// one charge. Known hidden supplementary characters charge all four bytes.
function validWorkKind(hit, minBytes, maxBytes, minHiddenPositions = 0) {
  const visible = Buffer.from(hit.excerpt);
  return hit.preview.kind === "span-resource-limit"
    ? !admitsHighlight(visible, maxBytes, maxBytes - visible.length)
    : admitsHighlight(visible, minBytes, minHiddenPositions);
}

function omittedSides(hit, { before, after, cut }) {
  return [
    { units: before, pair: cut === 1 && after === 0, edge: hit.excerpt.charCodeAt(0) },
    {
      units: after,
      pair: cut === 1 && after > 0,
      edge: hit.excerpt.charCodeAt(hit.excerpt.length - 1),
    },
  ];
}

// On each side, ASCII can join the visible run only at an ASCII edge
// without an intervening cut pair. Otherwise any remaining ASCII costs
// at least one charge. A side entirely occupied by charged non-ASCII
// units needs no additional charge. Allocate those units to the smallest
// such side first; pairs alone cannot fill an odd number of units.
function unjoinedRuns(hit, extent, chargedUnits, pairsOnly = false) {
  const costs = [];
  for (const { units, pair, edge } of omittedSides(hit, extent)) {
    const remaining = units - (pair ? 2 : 0);
    if (remaining && (pair || edge >= 128))
      costs.push(pairsOnly && remaining % 2 ? Infinity : remaining);
  }
  costs.sort((a, b) => a - b);
  let runs = 0;
  for (const cost of costs) {
    if (cost <= chargedUnits) chargedUnits -= cost;
    else runs++;
  }
  return runs;
}

function markdownHiddenPositions(hit, extent, bytes) {
  // After paying for the forced pair, each remaining non-ASCII UTF-16
  // unit accounts for at most two surplus bytes. All those bytes and
  // units are charged. Using more non-ASCII units than this minimum
  // costs at least as much as the extra ASCII runs they could eliminate.
  const surplus = bytes - extent.minBytes;
  const chargedUnits = Math.ceil(surplus / 2);
  return 4 * extent.cut + surplus + chargedUnits + unjoinedRuns(hit, extent, chargedUnits);
}

// A hidden separator needs a nonspace toward the outer end of the line.
// Reserve the inner neighbor too if the visible edge is a space or a cut
// fixes a supplementary character immediately outside the slice.
function separatorCapacity(units, space, pair) {
  return Math.floor((units - (pair ? 2 : Number(space))) / 2);
}

function pdfHiddenPositions(hit, extent, hidden) {
  // Each hidden space and its outer word add two distinct charges.
  // A visible space also needs an inner hidden word, unless the cut
  // pair already supplies it. Other non-continuable edges need an
  // additional charge only when they have no hidden separator.
  let required = 4 * extent.cut + 2 * hidden;
  let optional = 0;
  for (const { units, pair, edge } of omittedSides(hit, extent)) {
    if (!units) continue;
    if (!pair && edge === 32) required++;
    else if (pair ? units > 2 : edge >= 128) {
      required++;
      if (separatorCapacity(units, false, pair) > 0) optional++;
    }
  }
  return required - Math.min(hidden, optional);
}

function validPartialPdf(hit, { before, after, cut, minBytes, maxBytes }) {
  const { locator, excerpt } = hit;
  const left = excerpt.startsWith(" ");
  const right = excerpt.endsWith(" ");
  if (
    minBytes > BATCHED_PDF_UNIT_BYTES ||
    locator.startWord !== 0 ||
    /[^\S ]|\u0085| {2}/u.test(excerpt) ||
    [...excerpt].some((char) => char.charCodeAt(0) < 32) ||
    (left && !before) ||
    (right && !after)
  )
    return false;
  const hidden = locator.endWord - excerpt.split(" ").length;
  const capacity =
    separatorCapacity(before, left, cut && !after) + separatorCapacity(after, right, cut && after);
  return (
    hidden >= 0 &&
    hidden <= capacity &&
    validWorkKind(
      hit,
      minBytes,
      Math.min(maxBytes - 2 * hidden, BATCHED_PDF_UNIT_BYTES),
      pdfHiddenPositions(hit, { before, after, cut }, hidden),
    )
  );
}

function validPartialDocx(hit, { before, after, cut, minBytes, maxBytes }) {
  const { locator, excerpt, label } = hit;
  const { part, endChar } = locator;
  const visible = [...excerpt];
  // endChar counts code points, so it fixes the exact number of hidden pairs.
  const pairs = before + after - (endChar - visible.length);
  return (
    pairs >= cut &&
    pairs <= Math.floor(before / 2) + Math.floor(after / 2) &&
    minBytes + 2 * (pairs - cut) <= DOCX_STORAGE_BYTES.body &&
    !/[\ufffe\uffff]/u.test(excerpt) &&
    !visible.some((char) => char.charCodeAt(0) < 32 && !["\t", "\r", "\n"].includes(char)) &&
    (part === "word/document.xml" ? ["heading", "list_item", "text"] : ["furniture"]).includes(
      label,
    ) &&
    validWorkKind(
      hit,
      minBytes + 2 * (pairs - cut),
      Math.min(maxBytes - 2 * (pairs - cut), DOCX_STORAGE_BYTES.body),
      4 * pairs + unjoinedRuns(hit, { before, after, cut }, 2 * (pairs - cut), true),
    )
  );
}

function validUnit(hit) {
  const { profile, id, start, end, line, excerpt, locator, label } = hit;
  if (hit.preview.length === excerpt.length) {
    if (profile === MD_SCALE_PROFILE) checkedScaleUnit({ id, start, end, line, excerpt }, end);
    else if (profile === DOCX_SCALE_PROFILE)
      checkedDocxScaleUnitBytes({ id, locator, label, excerpt });
    else checkedBatchedPdfUnit({ id, locator, excerpt });
    const bytes = Buffer.byteLength(excerpt);
    return validWorkKind(hit, bytes, bytes);
  }
  const extent = omittedExtent(hit);
  if (profile === MD_SCALE_PROFILE) {
    const bytes = end - start;
    return (
      extent.minBytes <= bytes &&
      bytes <= extent.maxBytes &&
      !/[\r\n]/u.test(excerpt) &&
      validWorkKind(hit, bytes, bytes, markdownHiddenPositions(hit, extent, bytes))
    );
  }
  return profile === DOCX_SCALE_PROFILE
    ? validPartialDocx(hit, extent)
    : validPartialPdf(hit, extent);
}

export function validPracticalHit(hit, path) {
  try {
    const ref = checkedReference(evidenceReference(hit), PRACTICAL_COORDINATES);
    return (
      hit.sourcePath === path &&
      PRACTICAL_COORDINATES.profile(path) === hit.profile &&
      exact(hit, [
        ...Object.keys(ref),
        "sourcePath",
        "excerpt",
        "preview",
        ...(hit.profile === DOCX_SCALE_PROFILE ? ["label"] : []),
      ]) &&
      validPreview(hit) &&
      validUnit(hit)
    );
  } catch {
    return false;
  }
}

// The owner has verified exact original bytes and the complete canonical range.
// Only normalized editor positions and a whole-editor digest cross the channel.
function editorProof(path, bytes, hit) {
  const { text, from, to } = markdownEditorTarget(path, bytes, hit);
  return { path, from, to, editorDigest: sourceDigest(text) };
}

export function resolvePracticalTarget(reader, ref, expected) {
  const { hit, original } = reader.resolve(ref, editorProof);
  const projected = expected
    ? windowAt(hit, expected.preview.offset, expected.preview.kind)
    : windowAt(hit, 0, "reference-first");
  if (expected && !isDeepStrictEqual(projected, expected)) throw Error("MISMATCH");
  const target =
    hit.profile === MD_SCALE_PROFILE
      ? original
      : { path: original.path, profile: hit.profile, locator: hit.locator };
  return { hit: projected, target };
}

export function checkedPracticalTarget(proof, hit) {
  if (
    !exact(proof, ["original", "hitDigest"]) ||
    proof.hitDigest !== sourceDigest(JSON.stringify(hit))
  )
    throw Error("BAD_RESPONSE");
  const target = proof.original;
  if (hit.profile !== MD_SCALE_PROFILE) {
    if (
      !isDeepStrictEqual(target, {
        path: hit.sourcePath,
        profile: hit.profile,
        locator: hit.locator,
      })
    )
      throw Error("BAD_RESPONSE");
  } else if (
    !exact(target, ["path", "profile", "from", "to", "editorDigest"]) ||
    target.path !== hit.sourcePath ||
    target.profile !== hit.profile ||
    !exactRevision(target.editorDigest) ||
    !isDeepStrictEqual(target.from, { line: hit.line - 1, ch: 0 }) ||
    !isDeepStrictEqual(target.to, { line: hit.line - 1, ch: hit.preview.length })
  )
    throw Error("BAD_RESPONSE");
  return target;
}
