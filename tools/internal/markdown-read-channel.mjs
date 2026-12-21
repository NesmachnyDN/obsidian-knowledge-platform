// Adapter for an already-owned channel. The fixed standalone worker checks
// its runtime and supplies the expected authority before calling this binder.
import { actualRuntime, responseError } from "../fixture-child-protocol.mjs";
import {
  bindMarkdownPilotAuthority,
  bindNamedMixedPilotAuthority,
  bindCandidateMixedPilotAuthority,
} from "../markdown-pilot.mjs";
import { bindTrustedReadWorker } from "./fixture-child-worker.mjs";

import { bindMarkdownOriginal, bindNamedMixedOriginal } from "./markdown-original-protocol.mjs";

import {
  checkedMarkdownSearchMode,
  isNamedMixedSearchMode,
  isCandidateMixedSearchMode,
  isVerifiedSearchMode,
} from "./current-fixture-reply.mjs";

export function bindMarkdownReadChannel(
  channel,
  root,
  mode = "strict",
  expected,
  ownedOriginal = false,
) {
  let view, original;
  try {
    const mixed = isNamedMixedSearchMode(mode);
    if (!mixed) checkedMarkdownSearchMode(mode);
    const candidate = isCandidateMixedSearchMode(mode);
    const binding = candidate
      ? bindCandidateMixedPilotAuthority(root, expected)
      : mixed
        ? bindNamedMixedPilotAuthority(root, expected)
        : bindMarkdownPilotAuthority(root, expected);
    if (ownedOriginal)
      original = mixed
        ? bindNamedMixedOriginal(binding, candidate)
        : bindMarkdownOriginal(binding, mode);
    view = {
      search: isVerifiedSearchMode(mode) ? binding.searchVerified : binding.search,
      close: binding.close,
    };
  } catch {
    channel.send(responseError(0, "BAD_REQUEST"), () => channel.disconnect());
    return;
  }
  bindTrustedReadWorker(
    channel,
    actualRuntime(),
    undefined,
    view,
    (result) => ({ result }),
    original,
  );
}
