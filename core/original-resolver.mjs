// Current-only evidence resolution over the existing scoped derived view.
import { isDeepStrictEqual } from "node:util";
import { checkedRead, sourceDigest } from "./source-primitives.mjs";
import { FIXTURE_COORDINATES } from "./source-coordinates.mjs";
import { BATCHED_PDF_PROFILE, MD_PROFILE } from "./extraction-profile.mjs";
import { checkedReference, matchesMarkdown } from "./original-reference.mjs";
export {
  markdownReference,
  evidenceReference,
  validNamedMixedReference,
  validMarkdownReference,
  matchesMarkdown,
} from "./original-reference.mjs";

function sameLocator(unit, ref) {
  if (!unit) return false;
  return ref.profile
    ? isDeepStrictEqual(unit.locator, ref.locator)
    : unit.start === ref.start && unit.end === ref.end;
}

function current(view, ref) {
  const source =
    ref.profile === BATCHED_PDF_PROFILE
      ? view.selected(ref.sourceId, ref.id)
      : view.describe(ref.sourceId);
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
    if (ref.profile === BATCHED_PDF_PROFILE) {
      if (
        readSource.digest(hit.sourcePath) !== ref.revision ||
        !isDeepStrictEqual(snapshot(ref), first)
      )
        throw Error("evidence-unavailable");
      return hit;
    }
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
