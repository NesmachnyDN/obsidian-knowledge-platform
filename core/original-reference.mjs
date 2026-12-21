// Canonical original references and byte/locator checks, independent of storage.
import { exact } from "./evidence-shape.mjs";
import { MAX_SOURCE_BYTES } from "./source-primitives.mjs";
import {
  FIXTURE_COORDINATES,
  MIXED_COORDINATES,
  CANDIDATE_MIXED_COORDINATES,
} from "./source-coordinates.mjs";
import { BATCHED_PDF_PROFILE, DOCX_PROFILE, PDF_PROFILE } from "./extraction-profile.mjs";
import { docxLocator } from "./docx-evidence.mjs";
import { batchedPdfLocator, pdfLocator } from "./evidence-locator.mjs";

export const markdownReference = ({ sourceId, revision, id, start, end }) => ({
  sourceId,
  revision,
  id,
  start,
  end,
});

export function evidenceReference(hit) {
  const { sourceId, revision, id, profile, locator } = hit;
  return profile ? { sourceId, revision, id, profile, locator } : markdownReference(hit);
}

export function validNamedMixedReference(ref) {
  try {
    checkedReference(ref, MIXED_COORDINATES);
    return true;
  } catch {
    return false;
  }
}

export function validCandidateMixedReference(ref) {
  try {
    checkedReference(ref, CANDIDATE_MIXED_COORDINATES);
    return true;
  } catch {
    return false;
  }
}

export function validMarkdownReference(ref, coordinates = FIXTURE_COORDINATES) {
  return (
    exact(ref, ["sourceId", "revision", "id", "start", "end"]) &&
    coordinates.id(ref.sourceId) &&
    typeof ref.revision === "string" &&
    /^[0-9a-f]{64}$/u.test(ref.revision) &&
    typeof ref.id === "string" &&
    /^h[1-9][0-9]{0,2}$/u.test(ref.id) &&
    Number.isSafeInteger(ref.start) &&
    Number.isSafeInteger(ref.end) &&
    ref.start >= 0 &&
    ref.end > ref.start &&
    ref.end <= MAX_SOURCE_BYTES
  );
}

export function checkedReference(ref, coordinates) {
  if (validMarkdownReference(ref, coordinates)) return { ...ref };
  if (
    !exact(ref, ["sourceId", "revision", "id", "profile", "locator"]) ||
    !coordinates.id(ref.sourceId) ||
    typeof ref.revision !== "string" ||
    !/^[0-9a-f]{64}$/u.test(ref.revision)
  )
    throw Error("invalid-evidence-reference");
  try {
    let locator, id;
    if (ref.profile === PDF_PROFILE && coordinates !== CANDIDATE_MIXED_COORDINATES) {
      locator = pdfLocator(ref.locator);
      id = `p${locator.page}l${locator.line}`;
    } else if (ref.profile === BATCHED_PDF_PROFILE && coordinates === CANDIDATE_MIXED_COORDINATES) {
      locator = batchedPdfLocator(ref.locator);
      id = `p${locator.page}l${locator.line}`;
    } else if (ref.profile === DOCX_PROFILE) {
      locator = docxLocator(ref.locator);
      id = `${locator.part}:${locator.path.join(".")}`;
    } else throw Error();
    if (ref.id !== id) throw Error();
    return { ...ref, locator };
  } catch {
    throw Error("invalid-evidence-reference");
  }
}

export function matchesMarkdown(raw, hit) {
  return (
    hit.end <= raw.length &&
    raw
      .subarray(0, hit.start)
      .toString("utf8")
      .split(/\r\n|\r|\n/u).length === hit.line &&
    raw.subarray(hit.start, hit.end).equals(Buffer.from(hit.excerpt, "utf8"))
  );
}
