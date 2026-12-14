// Consumer of an already-owned framed channel and separately checked synthetic
// Markdown authority. The caller remains responsible for runtime admission.
import { bindFramedFixtureChild } from "./fixture-stdio-session.mjs";
import { markdownObservedReply } from "./current-fixture-reply.mjs";
import { bindObservedSession } from "./observed-session.mjs";

export function bindMarkdownObservedChild(child, binding, options, mode = "strict") {
  const session = bindFramedFixtureChild(child, binding.scope, {
    ...options,
    validateReply: markdownObservedReply(binding.sources, mode),
    resultOf: (message) => message.result,
  });
  return {
    ...bindObservedSession(
      session,
      binding,
      binding.sourceRoot,
      binding.scope,
      mode === "verified" ? binding.originalVerified : binding.original,
    ),
    searchMode: mode,
  };
}
