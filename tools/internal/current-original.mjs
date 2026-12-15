import { lstatSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import { matchesMarkdown } from "../../core/original-resolver.mjs";
import { sourceDigest } from "../../core/lexical.mjs";
import { MAX_SOURCE_BYTES } from "../../core/markdown.mjs";
import { openObservedFixture } from "./current-fixture-binding.mjs";
import { fixtureProfile, readInventoryFile } from "../fixture-inventory.mjs";
import { hitValid } from "./current-fixture-reply.mjs";
import { markdownEditorTarget } from "./markdown-editor-target.mjs";

// A mixed handoff verifies committed evidence and admitted original bytes
// using the canonical resolver, without parsing or opening a binary viewer.
function resolveMixed(binding, hit, entry, read) {
  const view = openObservedFixture(binding);
  try {
    const { sourceId, revision, id, profile, locator, start, end } = hit;
    const reference = profile
      ? { sourceId, revision, id, profile, locator }
      : { sourceId, revision, id, start, end };
    let bytes;
    const resolved = view.resolve(reference, (path, max, expectedProfile) => {
      if (path !== entry.pathKey || expectedProfile !== fixtureProfile(entry.extension, true))
        throw Error("MISMATCH");
      bytes = read(max);
      return bytes;
    });
    if (!isDeepStrictEqual(resolved, hit)) throw Error("MISMATCH");
    const path = entry.pathKey + entry.extension;
    return profile
      ? { path, profile, locator: structuredClone(locator) }
      : markdownEditorTarget(path, bytes, hit);
  } finally {
    view.close();
  }
}

// The modal has already re-queried the canonical hit. This additional read
// binds navigation to original bytes and the same scope.
export function bindCurrentOriginal(binding) {
  const byId = new Map([...binding.admitted.values()].map((entry) => [entry.id, entry]));
  return (hit) => {
    binding.verify();
    if (!hitValid(hit, byId, binding.mixed)) throw Error("MISMATCH");
    const entry = byId.get(hit.sourceId);
    const path = entry.pathKey + entry.extension;
    const read = (max) =>
      readInventoryFile(
        join(binding.sources, path),
        lstatSync(binding.sources, { bigint: true }).dev,
        max,
      ).bytes;
    let target;
    if (binding.mixed) {
      target = resolveMixed(binding, hit, entry, read);
    } else {
      const bytes = read(MAX_SOURCE_BYTES);
      if (sourceDigest(bytes) !== hit.revision || !matchesMarkdown(bytes, hit))
        throw Error("MISMATCH");
      target = markdownEditorTarget(path, bytes, hit);
    }
    binding.verify();
    return target;
  };
}
