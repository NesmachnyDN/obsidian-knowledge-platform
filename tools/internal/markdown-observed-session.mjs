// Consumer of an already-owned framed channel and separately checked synthetic
// Markdown authority. The caller remains responsible for runtime admission.
import { bindFramedFixtureChild } from "./fixture-stdio-session.mjs";
import { markdownObservedReply, namedMixedObservedReply } from "./current-fixture-reply.mjs";
import {
  markdownOriginalProtocol,
  markdownReference,
  originalTarget,
} from "./markdown-original-protocol.mjs";
import { bindObservedSession } from "./observed-session.mjs";

export function bindMarkdownObservedChild(
  child,
  binding,
  options,
  mode = "strict",
  ownedOriginal = false,
) {
  const session = bindFramedFixtureChild(child, binding.scope, {
    ...options,
    ...(ownedOriginal ? { markdownOriginal: markdownOriginalProtocol } : {}),
    validateReply: markdownObservedReply(binding.sources, mode),
    resultOf: (message) => message.result,
  });
  return {
    ...bindObservedSession(
      session,
      binding,
      binding.sourceRoot,
      binding.scope,
      ownedOriginal
        ? async (hit) => {
            try {
              return originalTarget(await session.original(markdownReference(hit)), hit);
            } catch (error) {
              if (error.message !== "BAD_REQUEST") session.revoke();
              throw error;
            }
          }
        : mode === "verified"
          ? binding.originalVerified
          : binding.original,
      ownedOriginal,
    ),
    searchMode: mode,
  };
}

export function bindNamedMixedObservedChild(child, binding, options) {
  const session = bindFramedFixtureChild(child, binding.scope, {
    ...options,
    markdownOriginal: undefined,
    validateReply: namedMixedObservedReply(binding.sources),
    resultOf: (message) => message.result,
  });
  return {
    ...bindObservedSession(session, binding, binding.sourceRoot, binding.scope),
    searchMode: "named-mixed",
  };
}
