// Display slices use UTF-16 offsets into one canonical excerpt. References keep
// the original source coordinates, independently of this presentation window.
import { isDeepStrictEqual } from "node:util";
import { checkedReference, evidenceReference } from "../../core/original-reference.mjs";
import { sourceDigest } from "../../core/source-primitives.mjs";
import { PRACTICAL_COORDINATES } from "../../core/source-coordinates.mjs";
import {
  MD_SCALE_PROFILE,
  checkedBatchedPdfUnit,
  checkedScaleUnit,
} from "../../core/extraction-profile.mjs";
import { DOCX_SCALE_PROFILE, exactRevision } from "../../core/docx-scale-evidence.mjs";
import { MAX_RESULTS, checkedMixedResult, exact } from "../fixture-child-protocol.mjs";
import { markdownEditorTarget } from "./markdown-editor-target.mjs";

const WINDOW = 512;

function boundary(text, index) {
  const code = text.charCodeAt(index);
  return code >= 0xdc00 && code <= 0xdfff ? index - 1 : index;
}

function windowAt(hit, offset) {
  const text = hit.excerpt;
  const end = boundary(text, Math.min(text.length, offset + WINDOW));
  return {
    ...hit,
    excerpt: text.slice(offset, end),
    preview: { offset, length: text.length, digest: sourceDigest(text) },
  };
}

function projectPracticalHit(hit, term) {
  const text = hit.excerpt;
  // A case-insensitive literal search retains offsets in the original UTF-16
  // string (lowercasing the entire string need not preserve its length).
  const literal = term.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const match = text.length > WINDOW && literal ? text.search(new RegExp(literal, "iu")) : 0;
  const offset = boundary(text, Math.max(0, Math.min(match - 64, text.length - WINDOW)));
  return windowAt(hit, offset);
}

export function uniquePracticalHits(hits) {
  return new Set(hits.map((hit) => JSON.stringify([hit?.sourceId, hit?.id]))).size === hits.length;
}

export function presentPractical(result, term) {
  if (!Array.isArray(result.hits) || result.hits.length > MAX_RESULTS) throw Error("RESULT_LIMIT");
  if (!uniquePracticalHits(result.hits)) throw Error("BAD_RESPONSE");
  return checkedMixedResult({
    ...result,
    hits: result.hits.map((hit) => projectPracticalHit(hit, term)),
  });
}

function validPreview(hit) {
  const { preview, excerpt } = hit;
  if (
    !exact(preview, ["offset", "length", "digest"]) ||
    typeof excerpt !== "string" ||
    !excerpt.length ||
    excerpt.length > WINDOW ||
    !excerpt.isWellFormed()
  )
    return false;
  const { offset, length, digest } = preview;
  if (![offset, length].every(Number.isSafeInteger)) return false;
  const count = Math.min(WINDOW, length);
  return (
    offset >= 0 &&
    length <= 4 * 1024 ** 2 &&
    offset + excerpt.length <= length &&
    (excerpt.length === count || (excerpt.length === WINDOW - 1 && count === WINDOW)) &&
    exactRevision(digest) &&
    (excerpt.length !== length || sourceDigest(excerpt) === digest)
  );
}

function validPdfPreview(hit) {
  const { id, locator, excerpt, preview } = hit;
  if (preview.length === excerpt.length) {
    checkedBatchedPdfUnit({ id, locator, excerpt });
    return true;
  }
  return (
    locator.startWord === 0 &&
    !/[^\S ]|\u0085| {2}/u.test(excerpt) &&
    ![...excerpt].some((char) => char.charCodeAt(0) < 32) &&
    locator.endWord >= excerpt.trim().split(" ").length
  );
}

function validUnit(hit) {
  if (hit.profile === MD_SCALE_PROFILE && hit.preview.length === hit.excerpt.length) {
    const { id, start, end, line, excerpt } = hit;
    checkedScaleUnit({ id, start, end, line, excerpt }, end);
    return true;
  }
  if (hit.profile === MD_SCALE_PROFILE)
    return (
      hit.preview.length <= hit.end - hit.start &&
      Buffer.byteLength(hit.excerpt) <= hit.end - hit.start &&
      !/[\r\n]/u.test(hit.excerpt)
    );
  if (hit.profile !== DOCX_SCALE_PROFILE) return validPdfPreview(hit);
  const { part, endChar } = hit.locator;
  return (
    !/[\ufffe\uffff]/u.test(hit.excerpt) &&
    ![...hit.excerpt].some(
      (char) => char.charCodeAt(0) < 32 && !["\t", "\r", "\n"].includes(char),
    ) &&
    hit.preview.length >= endChar &&
    hit.preview.length <= 2 * endChar &&
    (part === "word/document.xml" ? ["heading", "list_item", "text"] : ["furniture"]).includes(
      hit.label,
    )
  );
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
    ? windowAt(hit, expected.preview.offset)
    : projectPracticalHit(hit, "");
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
