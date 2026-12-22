// Current-only evidence resolution over the existing scoped derived view.
import { isDeepStrictEqual } from "node:util";
import { checkedRead, checkedScaleRead, sourceDigest } from "./source-primitives.mjs";
import { FIXTURE_COORDINATES } from "./source-coordinates.mjs";
import { DOCX_SCALE_PROFILE } from "./docx-scale-evidence.mjs";
import { MD_SCALE_PROFILE, BATCHED_PDF_PROFILE, MD_PROFILE } from "./extraction-profile.mjs";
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
  if (ref.profile === MD_SCALE_PROFILE)
    return unit.start === ref.start && unit.end === ref.end && unit.line === ref.line;
  return ref.profile
    ? isDeepStrictEqual(unit.locator, ref.locator)
    : unit.start === ref.start && unit.end === ref.end;
}

function current(view, ref) {
  const source = [MD_SCALE_PROFILE, BATCHED_PDF_PROFILE, DOCX_SCALE_PROFILE].includes(ref.profile)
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
  guardedSnapshot,
) {
  const version = guardedSnapshot && db.prepare("PRAGMA data_version");
  function snapshot(ref) {
    const take = () => ({
      hit: current(view, ref),
      generation: storage.one(ref.sourceId).generation,
    });
    if (guardedSnapshot) return guardedSnapshot(take);
    db.exec("BEGIN");
    try {
      return take();
    } finally {
      db.exec("ROLLBACK");
    }
  }

  return (reference, readSource) => {
    // The existing fixed-bound worker has its own admission protocol.
    if (boundWriter) throw Error("invalid-binding");
    const ref = checkedReference(reference, coordinates);
    const before = version?.get().data_version;
    const first = snapshot(ref);
    const { hit } = first;
    const raw = verifyOriginal(hit, readSource);
    if ((!hit.profile || hit.profile === MD_SCALE_PROFILE) && !matchesMarkdown(raw, hit))
      throw Error("evidence-unavailable");
    if (!isDeepStrictEqual(snapshot(ref), first) || version?.get().data_version !== before)
      throw Error("evidence-unavailable");
    return hit;
  };
}

// Binary originals need only a bounded streaming digest. Markdown additionally
// proves the selected byte interval against the admitted original.
export function verifyOriginal(hit, readSource) {
  const path = hit.sourcePath ?? hit.sourceId;
  if ([BATCHED_PDF_PROFILE, DOCX_SCALE_PROFILE].includes(hit.profile)) {
    if (readSource.digest(path) !== hit.revision) throw Error("evidence-unavailable");
    return;
  }
  const check = hit.profile === MD_SCALE_PROFILE ? checkedScaleRead : checkedRead;
  const raw = Buffer.from(check((id, max) => readSource(id, max, hit.profile ?? MD_PROFILE), path));
  if (sourceDigest(raw) !== hit.revision) throw Error("evidence-unavailable");
  return raw;
}
