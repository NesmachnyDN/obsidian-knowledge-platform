import { lstatSync } from "node:fs";
import { join } from "node:path";
import { matchesMarkdown } from "../../core/original-resolver.mjs";
import { sourceDigest } from "../../core/lexical.mjs";
import { MAX_SOURCE_BYTES } from "../../core/markdown.mjs";
import { readInventoryFile } from "../fixture-inventory.mjs";
import { hitValid } from "./current-fixture-reply.mjs";
import { markdownEditorTarget } from "./markdown-editor-target.mjs";

// The modal has already re-queried the canonical hit. This additional read
// binds the editor navigation to the original bytes and the same scope.
export function bindCurrentOriginal(binding) {
  const byId = new Map([...binding.admitted.values()].map((entry) => [entry.id, entry]));
  return (hit) => {
    binding.verify();
    if (!hitValid(hit, byId)) throw Error("MISMATCH");
    const path = byId.get(hit.sourceId).pathKey + ".md";
    const { bytes } = readInventoryFile(
      join(binding.sources, path),
      lstatSync(binding.sources, { bigint: true }).dev,
      MAX_SOURCE_BYTES,
    );
    if (sourceDigest(bytes) !== hit.revision || !matchesMarkdown(bytes, hit))
      throw Error("MISMATCH");
    const target = markdownEditorTarget(path, bytes, hit);
    binding.verify();
    return target;
  };
}
