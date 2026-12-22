// Canonical original references and byte/locator checks, independent of storage.
import { enumerableData, exact, exactJsonRecord } from "./evidence-shape.mjs";
import { MAX_SOURCE_BYTES } from "./source-primitives.mjs";
import {
  FIXTURE_COORDINATES,
  MIXED_COORDINATES,
  PRACTICAL_COORDINATES,
  CANDIDATE_MIXED_COORDINATES,
} from "./source-coordinates.mjs";
import { DOCX_SCALE_PROFILE, DOCX_STORAGE_BYTES, exactRevision } from "./docx-scale-evidence.mjs";
import {
  MD_SCALE_PROFILE,
  validScaleAddress,
  BATCHED_PDF_PROFILE,
  DOCX_PROFILE,
  PDF_PROFILE,
} from "./extraction-profile.mjs";
import { docxLocator } from "./docx-evidence.mjs";
import { batchedPdfLocator, pdfLocator, storageLocator } from "./evidence-locator.mjs";

const BINARY_REFERENCE_FIELDS = ["sourceId", "revision", "id", "profile", "locator"];

export const markdownReference = ({ sourceId, revision, id, start, end }) => ({
  sourceId,
  revision,
  id,
  start,
  end,
});

export function evidenceReference(hit) {
  const { sourceId, revision, id, profile, locator } = hit;
  if (profile === MD_SCALE_PROFILE) return { ...markdownReference(hit), profile, line: hit.line };
  if (profile === DOCX_SCALE_PROFILE)
    return practicalReference({ sourceId, revision, id, profile, locator });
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

function canonicalDocxReference({ sourceId, revision, profile, id, locator }) {
  try {
    // Reuse the canonical storage codec and its strict locator and byte bounds.
    const [, , , encoded] = storageLocator({ locator }, profile);
    const canonical = JSON.parse(encoded);
    if (
      id !== canonical.part + ":" + canonical.path.join(".") ||
      Buffer.byteLength(id) > DOCX_STORAGE_BYTES.unit
    )
      throw Error();
    return { sourceId, revision, id, profile, locator: canonical };
  } catch {
    throw Error("invalid-evidence-reference");
  }
}

function practicalReference(ref) {
  if (!ref || typeof ref !== "object" || !enumerableData(ref, "profile"))
    throw Error("invalid-evidence-reference");
  if (ref.profile === DOCX_SCALE_PROFILE && !exactJsonRecord(ref, BINARY_REFERENCE_FIELDS))
    throw Error("invalid-evidence-reference");
  if (!PRACTICAL_COORDINATES.id(ref.sourceId) || !exactRevision(ref.revision))
    throw Error("invalid-evidence-reference");
  if (
    ref.profile === MD_SCALE_PROFILE &&
    exact(ref, ["sourceId", "revision", "id", "start", "end", "line", "profile"]) &&
    validScaleAddress(ref)
  )
    return { ...ref };
  if (ref.profile === DOCX_SCALE_PROFILE) return canonicalDocxReference(ref);
  if (ref.profile === BATCHED_PDF_PROFILE)
    return checkedReference(ref, CANDIDATE_MIXED_COORDINATES);
  throw Error("invalid-evidence-reference");
}

export function checkedReference(ref, coordinates) {
  if (coordinates === PRACTICAL_COORDINATES) return practicalReference(ref);
  if (validMarkdownReference(ref, coordinates)) return { ...ref };
  if (
    !exact(ref, BINARY_REFERENCE_FIELDS) ||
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
  if (hit.end > raw.length || !raw.subarray(hit.start, hit.end).equals(Buffer.from(hit.excerpt)))
    return false;
  const separator = (byte) => byte === 10 || byte === 13;
  if (
    hit.profile === MD_SCALE_PROFILE &&
    ((hit.start !== 0 && !separator(raw[hit.start - 1])) ||
      (hit.end !== raw.length && !separator(raw[hit.end])))
  )
    return false;
  let line = 1;
  for (let i = 0; i < hit.start; i++) {
    if (raw[i] === 13 || (raw[i] === 10 && raw[i - 1] !== 13)) line++;
  }
  return line === hit.line;
}
