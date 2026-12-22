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
import {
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

export function presentPractical(result) {
  if (!Array.isArray(result.hits) || result.hits.length > MAX_RESULTS) throw Error("RESULT_LIMIT");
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
    length > 4 * 1024 ** 2 ||
    !validWindowLength(excerpt, preview) ||
    !exactRevision(digest)
  )
    return false;
  return (length > WINDOW || sourceDigest(excerpt) === digest) && validSearchWindowKind(preview);
}

function validSearchWindowKind({ kind, offset, length }) {
  if (kind === "fts-match") return true;
  if (offset !== 0) return false;
  return kind === "span-unavailable" || (kind === "span-too-wide" && length > WINDOW);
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
  if (hit.profile === MD_SCALE_PROFILE) {
    const omitted = hit.preview.length - hit.excerpt.length;
    const minBytes =
      Buffer.byteLength(hit.excerpt) + omitted + (hit.excerpt.length < WINDOW ? 2 : 0);
    return minBytes <= hit.end - hit.start && !/[\r\n]/u.test(hit.excerpt);
  }
  if (hit.profile !== DOCX_SCALE_PROFILE) return validPdfPreview(hit);
  if (hit.preview.length === hit.excerpt.length) {
    const { id, locator, label, excerpt } = hit;
    checkedDocxScaleUnitBytes({ id, locator, label, excerpt });
    return true;
  }
  const { part, endChar } = hit.locator;
  const visible = [...hit.excerpt];
  const before = hit.preview.offset;
  const after = hit.preview.length - before - hit.excerpt.length;
  const cutPair = hit.excerpt.length < WINDOW ? 1 : 0;
  return (
    !/[\ufffe\uffff]/u.test(hit.excerpt) &&
    !visible.some((char) => char.charCodeAt(0) < 32 && !["\t", "\r", "\n"].includes(char)) &&
    endChar >= visible.length + Math.ceil(before / 2) + Math.ceil(after / 2) &&
    endChar <= visible.length + before + after - cutPair &&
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
