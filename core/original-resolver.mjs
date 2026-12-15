// Current-only evidence resolution over the existing scoped derived view.
import { isDeepStrictEqual } from "node:util";
import { exact } from "./evidence-shape.mjs";
import { checkedRead, sourceDigest } from "./lexical.mjs";
import { FIXTURE_COORDINATES, MIXED_COORDINATES } from "./source-coordinates.mjs";
import { DOCX_PROFILE, MD_PROFILE, PDF_PROFILE } from "./extraction-profile.mjs";
import { docxLocator } from "./docx-evidence.mjs";
import { pdfLocator } from "./evidence-locator.mjs";
import { MAX_SOURCE_BYTES } from "./markdown.mjs";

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

function checkedReference(ref, coordinates) {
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
    if (ref.profile === PDF_PROFILE) {
      locator = pdfLocator(ref.locator);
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

function sameLocator(unit, ref) {
  if (!unit) return false;
  return ref.profile
    ? isDeepStrictEqual(unit.locator, ref.locator)
    : unit.start === ref.start && unit.end === ref.end;
}

function current(view, ref) {
  const source = view.describe(ref.sourceId);
  if (
    !source ||
    source.profile !== ref.profile ||
    source.revision !== ref.revision ||
    !["complete", "partial"].includes(source.outcome)
  )
    throw Error("evidence-unavailable");
  const unit = source.units.find((row) => row.id === ref.id);
  if (!sameLocator(unit, ref)) throw Error("evidence-unavailable");
  return {
    sourceId: ref.sourceId,
    ...(source.sourcePath === undefined ? {} : { sourcePath: source.sourcePath }),
    revision: ref.revision,
    ...(ref.profile === undefined ? {} : { profile: ref.profile }),
    ...unit,
  };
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

// A fresh read transaction binds the description and its generation to one
// committed snapshot. No database lock is held during the original-file read.
export function bindOriginalResolver(
  db,
  storage,
  view,
  boundWriter,
  coordinates = FIXTURE_COORDINATES,
) {
  function snapshot(ref) {
    db.exec("BEGIN");
    try {
      return { hit: current(view, ref), generation: storage.one(ref.sourceId).generation };
    } finally {
      db.exec("ROLLBACK");
    }
  }

  return (reference, readSource) => {
    // The existing fixed-bound worker has its own admission protocol.
    if (boundWriter) throw Error("invalid-binding");
    const ref = checkedReference(reference, coordinates);
    const first = snapshot(ref);
    const { hit } = first;
    const raw = Buffer.from(
      checkedRead(
        (id, max) => readSource(id, max, hit.profile ?? MD_PROFILE),
        hit.sourcePath ?? hit.sourceId,
      ),
    );
    if (sourceDigest(raw) !== ref.revision) throw Error("evidence-unavailable");
    if (!ref.profile && !matchesMarkdown(raw, hit)) throw Error("evidence-unavailable");
    if (!isDeepStrictEqual(snapshot(ref), first)) throw Error("evidence-unavailable");
    return hit;
  };
}
