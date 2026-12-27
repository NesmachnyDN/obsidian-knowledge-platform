import { lstatSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import { evidenceReference, matchesMarkdown } from "../../core/original-resolver.mjs";
import { sourceDigest } from "../../core/lexical.mjs";
import { MAX_SOURCE_BYTES } from "../../core/markdown.mjs";
import { openObservedFixture } from "./current-fixture-binding.mjs";
import { fixtureProfile, readInventoryFile } from "../fixture-inventory.mjs";
import { hitValid } from "./current-fixture-reply.mjs";
import { markdownEditorTarget } from "./markdown-editor-target.mjs";
import { selectedReads } from "./named-pilot-reconcile.mjs";
import { PRACTICAL_COORDINATES } from "../../core/source-coordinates.mjs";
import { checkedReference } from "../../core/original-reference.mjs";
import { MD_PROFILE, MD_SCALE_PROFILE } from "../../core/extraction-profile.mjs";
import { DOCX_SCALE_PROFILE } from "../../core/docx-scale-evidence.mjs";

// A mixed handoff verifies committed evidence and admitted original bytes
// using the canonical resolver, without parsing or opening a binary viewer.
function resolveMixed(binding, hit, entry, read) {
  const view = openObservedFixture(binding);
  try {
    const { profile, locator } = hit;
    const reference = evidenceReference(hit);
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

export function resolveNamedOriginal(view, catalog, paths, coordinates, reference, project) {
  if (coordinates === PRACTICAL_COORDINATES) reference = checkedReference(reference, coordinates);
  const entry = Array.isArray(catalog)
    ? catalog.find(({ id }) => id === reference?.sourceId)
    : { pathKey: catalog.get(reference?.sourceId) };
  if (!entry?.pathKey || coordinates.profile(entry.pathKey) !== (reference.profile ?? MD_PROFILE))
    throw Error("evidence-unavailable");
  const selected = selectedReads(paths, coordinates);
  let bytes;
  const read = (path, max) => {
    if (path !== entry.pathKey) throw Error("evidence-unavailable");
    bytes = selected.read(path, max);
    return bytes;
  };
  read.digest = (path) => {
    if (path !== entry.pathKey) throw Error("evidence-unavailable");
    return selected.read.digest(path);
  };
  const hit = view.resolve(reference, read);
  selected.verify();
  if (hit.sourcePath !== entry.pathKey) throw Error("evidence-unavailable");
  const path = entry.pathKey;
  if (!hit.profile) return { hit, original: project(path, bytes, hit) };
  const { profile, locator, label, excerpt } = hit;
  if (profile === MD_SCALE_PROFILE)
    return { hit, original: { ...project(path, bytes, hit), profile } };
  const original =
    profile === DOCX_SCALE_PROFILE
      ? { path, profile, locator, label, excerpt }
      : { path, profile, locator };
  return { hit, original };
}
