import { checkedPracticalTarget } from "./practical-presentation.mjs";
import {
  mixedReaderMode,
  isPracticalSearchMode,
  searchEnvelope,
  restrictedReadProfile,
} from "./mixed-pilot-mode.mjs";
import { MD_SCALE_PROFILE } from "../../core/extraction-profile.mjs";
import { COPIED_CORPUS_PROFILE } from "../../core/source-coordinates.mjs";
// Consumer of an already-owned framed channel and separately checked synthetic
// Markdown authority. The caller remains responsible for runtime admission.
import { bindFramedFixtureChild } from "./fixture-stdio-session.mjs";
import {
  markdownObservedReply,
  practicalMixedObservedReply,
  restrictedPracticalObservedReply,
  streamedPracticalReply,
  namedMixedObservedReply,
  candidateMixedObservedReply,
} from "./current-fixture-reply.mjs";
import {
  markdownOriginalProtocol,
  markdownReference,
  originalTarget,
  mixedOriginalTarget,
  practicalMixedOriginalProtocol,
  restrictedPracticalOriginalProtocol,
  namedMixedOriginalProtocol,
  candidateMixedOriginalProtocol,
} from "./markdown-original-protocol.mjs";
import { bindObservedSession } from "./observed-session.mjs";
import { evidenceReference } from "../../core/original-reference.mjs";

function asyncOriginal(session, reference, target) {
  return async (hit) => {
    try {
      return target(await session.original(reference(hit)), hit);
    } catch (error) {
      if (error.message !== "BAD_REQUEST") {
        session.rejectOriginal();
        session.revoke();
      }
      throw error;
    }
  };
}

export function bindMarkdownObservedChild(
  child,
  binding,
  options,
  mode = "strict",
  ownedOriginal = false,
  asyncAuthority = false,
) {
  const session = bindFramedFixtureChild(child, binding.scope, {
    ...options,
    ...(ownedOriginal ? { markdownOriginal: markdownOriginalProtocol } : {}),
    validateReply: markdownObservedReply(binding.sources, mode, binding.scope),
    resultOf: (message) => message.result,
  });
  return {
    ...bindObservedSession(
      session,
      binding,
      binding.sourceRoot,
      binding.scope,
      ownedOriginal
        ? asyncOriginal(session, markdownReference, originalTarget)
        : mode === "verified"
          ? binding.originalVerified
          : binding.original,
      ownedOriginal,
      asyncAuthority,
    ),
    searchMode: mode,
  };
}

export function bindNamedMixedObservedChild(
  child,
  binding,
  options,
  asyncAuthority = false,
  mode = "strict",
  candidate = false,
) {
  const restricted = restrictedReadProfile(candidate);
  if (restricted) verifyRestrictedBinding(binding, mode, asyncAuthority, restricted);
  const searchMode = restricted ? candidate : mixedReaderMode(candidate, mode);
  if (binding.envelope !== searchEnvelope(searchMode)) throw Error("REVOKED");
  const practical = isPracticalSearchMode(searchMode);
  const session = bindFramedFixtureChild(child, binding.scope, {
    ...(practical ? { readyMs: 30000, requestMs: 30000 } : {}),
    ...options,
    ...mixedProtocolOptions(binding, restricted, practical, candidate, mode),
    allowSelection: restricted === COPIED_CORPUS_PROFILE,
    resultOf: (message) => message.result,
  });
  return {
    ...bindObservedSession(
      session,
      binding,
      binding.sourceRoot,
      binding.scope,
      asyncOriginal(
        session,
        evidenceReference,
        practical ? checkedPracticalTarget : mixedOriginalTarget,
      ),
      true,
      asyncAuthority,
      restricted === COPIED_CORPUS_PROFILE ? options?.trial : undefined,
    ),
    ...(restricted ? { profile: restricted } : { mixed: true }),
    searchMode,
  };
}

function verifyRestrictedBinding(binding, mode, asyncAuthority, profile) {
  if (
    mode !== "verified" ||
    binding.scope !== "restricted" ||
    binding.profile !== profile ||
    (profile !== MD_SCALE_PROFILE && binding.sources !== undefined) ||
    (!binding.sources && (!asyncAuthority || typeof binding.verifyHits !== "function"))
  )
    throw Error("REVOKED");
}

function mixedProtocolOptions(binding, restricted, practical, candidate, mode) {
  return {
    markdownOriginal:
      restricted === MD_SCALE_PROFILE
        ? restrictedPracticalOriginalProtocol
        : practical
          ? practicalMixedOriginalProtocol
          : candidate
            ? candidateMixedOriginalProtocol
            : namedMixedOriginalProtocol,
    validateReply: restricted
      ? binding.sources
        ? restrictedPracticalObservedReply(binding.sources)
        : streamedPracticalReply(restricted)
      : (practical
          ? practicalMixedObservedReply
          : candidate
            ? candidateMixedObservedReply
            : namedMixedObservedReply)(binding.sources, mode),
  };
}
