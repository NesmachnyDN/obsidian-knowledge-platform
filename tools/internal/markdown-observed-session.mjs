import { checkedPracticalTarget } from "./practical-presentation.mjs";
import { mixedReaderMode, isPracticalSearchMode, searchEnvelope } from "./mixed-pilot-mode.mjs";
// Consumer of an already-owned framed channel and separately checked synthetic
// Markdown authority. The caller remains responsible for runtime admission.
import { bindFramedFixtureChild } from "./fixture-stdio-session.mjs";
import {
  markdownObservedReply,
  practicalMixedObservedReply,
  namedMixedObservedReply,
  candidateMixedObservedReply,
} from "./current-fixture-reply.mjs";
import {
  markdownOriginalProtocol,
  markdownReference,
  originalTarget,
  mixedOriginalTarget,
  practicalMixedOriginalProtocol,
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
  const searchMode = mixedReaderMode(candidate, mode);
  if (binding.envelope !== searchEnvelope(searchMode)) throw Error("REVOKED");
  const practical = isPracticalSearchMode(searchMode);
  const session = bindFramedFixtureChild(child, binding.scope, {
    ...(practical ? { readyMs: 30000, requestMs: 30000 } : {}),
    ...options,
    markdownOriginal: practical
      ? practicalMixedOriginalProtocol
      : candidate
        ? candidateMixedOriginalProtocol
        : namedMixedOriginalProtocol,
    validateReply: (practical
      ? practicalMixedObservedReply
      : candidate
        ? candidateMixedObservedReply
        : namedMixedObservedReply)(binding.sources, mode),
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
    mixed: true,
    searchMode,
  };
}
