// Capability for the fixed owned Markdown route; frozen clients never install it.
import { resolvePracticalTarget } from "./practical-presentation.mjs";
import { isDeepStrictEqual } from "node:util";
import { MAX_SOURCE_BYTES, sourceDigest } from "../../core/source-primitives.mjs";
import {
  BATCHED_PDF_PROFILE,
  PDF_PROFILE,
  DOCX_PROFILE,
  MD_SCALE_PROFILE,
} from "../../core/extraction-profile.mjs";
import {
  evidenceReference,
  markdownReference,
  matchesMarkdown,
  checkedReference,
  validMarkdownReference,
  validNamedMixedReference,
  validCandidateMixedReference,
} from "../../core/original-reference.mjs";
import {
  MARKDOWN_COORDINATES,
  PRACTICAL_COORDINATES,
  MIXED_COORDINATES,
  CANDIDATE_MIXED_COORDINATES,
} from "../../core/source-coordinates.mjs";
import {
  exact,
  sizeWithin,
  VERSION,
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
  validReply,
} from "../fixture-child-protocol.mjs";
import { markdownEditorTarget } from "./markdown-editor-target.mjs";

export const MAX_ORIGINAL_REPLY_BYTES = 4 * Math.ceil(MAX_SOURCE_BYTES / 3) + 128;
export { markdownReference };

function validOriginalRequest(message, validateReference) {
  return (
    exact(message, ["v", "id", "op", "input"]) &&
    message.v === VERSION &&
    Number.isSafeInteger(message.id) &&
    message.id > 0 &&
    message.op === "original" &&
    validateReference(message.input) &&
    sizeWithin(message, MAX_REQUEST_BYTES)
  );
}

export const markdownOriginalProtocol = Object.freeze({
  limit: MAX_ORIGINAL_REPLY_BYTES,
  validRequest(message) {
    return validOriginalRequest(message, (ref) =>
      validMarkdownReference(ref, MARKDOWN_COORDINATES),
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

// Only the explicitly owned mixed route may return a typed navigation target.
// Binary bytes never cross this channel; Markdown retains its raw proof.
export const namedMixedOriginalProtocol = mixedProtocol(
  MIXED_COORDINATES,
  validNamedMixedReference,
  PDF_PROFILE,
);
export const candidateMixedOriginalProtocol = mixedProtocol(
  CANDIDATE_MIXED_COORDINATES,
  validCandidateMixedReference,
  BATCHED_PDF_PROFILE,
);
function mixedProtocol(coordinates, validateReference, pdfProfile) {
  return Object.freeze({
    limit: MAX_ORIGINAL_REPLY_BYTES,
    validRequest(message) {
      return validOriginalRequest(message, validateReference);
    },
    validReply(message, id) {
      if (markdownOriginalProtocol.validReply(message, id)) return true;
      return (
        exact(message, ["v", "id", "ok", "target"]) &&
        message.v === VERSION &&
        message.id === id &&
        message.ok === true &&
        exact(message.target, ["path", "profile", "locator"]) &&
        [pdfProfile, DOCX_PROFILE].includes(message.target.profile) &&
        coordinates.path(message.target.path) &&
        coordinates.profile(message.target.path) === message.target.profile &&
        sizeWithin(message, MAX_RESPONSE_BYTES)
      );
    },
  });
}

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

export function mixedOriginalTarget(payload, hit) {
  if (!hit.profile) return originalTarget(payload, hit);
  const target = { path: hit.sourcePath, profile: hit.profile, locator: hit.locator };
  if (!isDeepStrictEqual(payload, target)) throw Error("BAD_RESPONSE");
  return payload;
}

export function bindMarkdownOriginal(binding, mode) {
  return bindLatestOriginal(
    markdownOriginalProtocol,
    markdownReference,
    binding.originalBytes(mode),
  );
}

export function bindNamedMixedOriginal(binding, candidate = false) {
  return bindLatestOriginal(
    candidate ? candidateMixedOriginalProtocol : namedMixedOriginalProtocol,
    evidenceReference,
    binding.originalPayload,
  );
}

function bindLatestOriginal(protocol, referenceOf, original) {
  let latest = [];
  return {
    ...protocol,
    clear() {
      latest = [];
    },
    accept(hits) {
      latest = structuredClone(hits);
    },
    resolve(reference) {
      const hit = latest.find((row) => isDeepStrictEqual(referenceOf(row), reference));
      if (!hit) throw Error("MISMATCH");
      return original(hit);
    },
  };
}

export const practicalMixedOriginalProtocol = Object.freeze({
  limit: MAX_RESPONSE_BYTES,
  validRequest(message) {
    return validOriginalRequest(message, (ref) => {
      try {
        checkedReference(ref, PRACTICAL_COORDINATES);
        return true;
      } catch {
        return false;
      }
    });
  },
  validReply(message, id) {
    if (message?.ok === false) return validReply(message, "original", id);
    return (
      exact(message, ["v", "id", "ok", "target"]) &&
      message.v === VERSION &&
      message.ok === true &&
      message.id === id &&
      sizeWithin(message, MAX_RESPONSE_BYTES)
    );
  },
});

export const restrictedPracticalOriginalProtocol = Object.freeze({
  ...practicalMixedOriginalProtocol,
  validRequest(message) {
    return (
      message?.input?.profile === MD_SCALE_PROFILE &&
      practicalMixedOriginalProtocol.validRequest(message)
    );
  },
});

export function bindPracticalOriginal(reader, restricted = false) {
  return bindLatestOriginal(
    restricted ? restrictedPracticalOriginalProtocol : practicalMixedOriginalProtocol,
    evidenceReference,
    (hit) => ({
      original: resolvePracticalTarget(reader, evidenceReference(hit), hit).target,
      hitDigest: sourceDigest(JSON.stringify(hit)),
    }),
  );
}
