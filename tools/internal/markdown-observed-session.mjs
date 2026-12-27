import { checkedPracticalTarget } from "./practical-presentation.mjs";
import {
  mixedReaderMode,
  isPracticalSearchMode,
  searchEnvelope,
  RESTRICTED_PRACTICAL_MODE,
} from "./mixed-pilot-mode.mjs";
import { MD_SCALE_PROFILE } from "../../core/extraction-profile.mjs";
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
  const restricted = candidate === RESTRICTED_PRACTICAL_MODE;
  if (restricted) verifyRestrictedBinding(binding, mode, asyncAuthority);
  const searchMode = restricted ? candidate : mixedReaderMode(candidate, mode);
  if (binding.envelope !== searchEnvelope(searchMode)) throw Error("REVOKED");
  const practical = isPracticalSearchMode(searchMode);
  const session = bindFramedFixtureChild(child, binding.scope, {
    ...(practical ? { readyMs: 30000, requestMs: 30000 } : {}),
    ...options,
    ...mixedProtocolOptions(binding, restricted, practical, candidate, mode),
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
    ),
    ...(restricted ? { profile: MD_SCALE_PROFILE } : { mixed: true }),
    searchMode,
  };
}

function verifyRestrictedBinding(binding, mode, asyncAuthority) {
  if (
    mode !== "verified" ||
    binding.scope !== "restricted" ||
    binding.profile !== MD_SCALE_PROFILE ||
    (!binding.sources && (!asyncAuthority || typeof binding.verifyHits !== "function"))
  )
    throw Error("REVOKED");
}

function mixedProtocolOptions(binding, restricted, practical, candidate, mode) {
  return {
    markdownOriginal: restricted
      ? restrictedPracticalOriginalProtocol
      : practical
        ? practicalMixedOriginalProtocol
        : candidate
          ? candidateMixedOriginalProtocol
          : namedMixedOriginalProtocol,
    validateReply: restricted
      ? binding.sources
        ? restrictedPracticalObservedReply(binding.sources)
        : streamedPracticalReply()
      : (practical
          ? practicalMixedObservedReply
          : candidate
            ? candidateMixedObservedReply
            : namedMixedObservedReply)(binding.sources, mode),
  };
}
