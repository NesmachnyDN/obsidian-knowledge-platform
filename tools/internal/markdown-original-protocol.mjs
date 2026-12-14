// Capability for the fixed owned Markdown route; frozen clients never install it.
import { isDeepStrictEqual } from "node:util";
import { MAX_SOURCE_BYTES } from "../../core/markdown.mjs";
import { sourceDigest } from "../../core/lexical.mjs";
import { matchesMarkdown, validMarkdownReference } from "../../core/original-resolver.mjs";
import { MARKDOWN_COORDINATES } from "../../core/source-coordinates.mjs";
import {
  exact,
  sizeWithin,
  VERSION,
  MAX_REQUEST_BYTES,
  validReply,
} from "../fixture-child-protocol.mjs";
import { markdownEditorTarget } from "./markdown-editor-target.mjs";

export const MAX_ORIGINAL_REPLY_BYTES = 4 * Math.ceil(MAX_SOURCE_BYTES / 3) + 128;
export const markdownReference = ({ sourceId, revision, id, start, end }) => ({
  sourceId,
  revision,
  id,
  start,
  end,
});

export const markdownOriginalProtocol = Object.freeze({
  limit: MAX_ORIGINAL_REPLY_BYTES,
  validRequest(message) {
    return (
      exact(message, ["v", "id", "op", "input"]) &&
      message.v === VERSION &&
      Number.isSafeInteger(message.id) &&
      message.id > 0 &&
      message.op === "original" &&
      validMarkdownReference(message.input, MARKDOWN_COORDINATES) &&
      sizeWithin(message, MAX_REQUEST_BYTES)
    );
  },
  validReply(message, id) {
    if (message?.ok === false) return validReply(message, "original", id);
    return (
      exact(message, ["v", "id", "ok", "raw"]) &&
      message.v === VERSION &&
      message.id === id &&
      message.ok === true &&
      typeof message.raw === "string" &&
      sizeWithin(message, MAX_ORIGINAL_REPLY_BYTES)
    );
  },
});

export function originalTarget(raw, hit) {
  if (typeof raw !== "string" || raw.length > 4 * Math.ceil(MAX_SOURCE_BYTES / 3))
    throw Error("BAD_RESPONSE");
  const bytes = Buffer.from(raw, "base64");
  if (
    bytes.length > MAX_SOURCE_BYTES ||
    bytes.toString("base64") !== raw ||
    sourceDigest(bytes) !== hit.revision ||
    !matchesMarkdown(bytes, hit)
  )
    throw Error("BAD_RESPONSE");
  new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  return markdownEditorTarget(hit.sourcePath, bytes, hit);
}

export function bindMarkdownOriginal(binding, mode) {
  let latest = [];
  const original = binding.originalBytes(mode);
  return {
    ...markdownOriginalProtocol,
    clear() {
      latest = [];
    },
    accept(hits) {
      latest = structuredClone(hits);
    },
    resolve(reference) {
      const hit = latest.find((row) => isDeepStrictEqual(markdownReference(row), reference));
      if (!hit) throw Error("MISMATCH");
      return original(hit);
    },
  };
}
