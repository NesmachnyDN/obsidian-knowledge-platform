// Current-only evidence resolution over the existing scoped derived view.
import { isDeepStrictEqual } from "node:util";
import { exact } from "./evidence-shape.mjs";
import { checkedRead, isFixtureId, sourceDigest } from "./lexical.mjs";
import { MAX_SOURCE_BYTES } from "./markdown.mjs";

function validReference(ref) {
  return (
    exact(ref, ["sourceId", "revision", "id", "start", "end"]) &&
    isFixtureId(ref.sourceId) &&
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

function current(view, ref) {
  const source = view.describe(ref.sourceId);
  if (
    !source ||
    Object.hasOwn(source, "profile") ||
    source.revision !== ref.revision ||
    !["complete", "partial"].includes(source.outcome)
  )
    throw Error("evidence-unavailable");
  const unit = source.units.find((row) => row.id === ref.id);
  if (!unit || unit.start !== ref.start || unit.end !== ref.end)
    throw Error("evidence-unavailable");
  return {
    sourceId: ref.sourceId,
    ...(source.sourcePath === undefined ? {} : { sourcePath: source.sourcePath }),
    revision: ref.revision,
    ...unit,
  };
}

// A fresh read transaction binds the description and its generation to one
// committed snapshot. No database lock is held during the original-file read.
export function bindMarkdownResolver(db, storage, view, boundWriter) {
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
    if (!validReference(reference)) throw Error("invalid-evidence-reference");
    const ref = { ...reference };
    const first = snapshot(ref);
    const { hit } = first;
    const raw = Buffer.from(checkedRead(readSource, hit.sourcePath ?? hit.sourceId));
    if (
      sourceDigest(raw) !== ref.revision ||
      ref.end > raw.length ||
      raw
        .subarray(0, ref.start)
        .toString("utf8")
        .split(/\r\n|\r|\n/u).length !== hit.line ||
      !raw.subarray(ref.start, ref.end).equals(Buffer.from(hit.excerpt, "utf8"))
    )
      throw Error("evidence-unavailable");
    if (!isDeepStrictEqual(snapshot(ref), first)) throw Error("evidence-unavailable");
    return hit;
  };
}
