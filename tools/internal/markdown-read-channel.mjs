// Adapter for an already-owned channel. The fixed standalone worker checks
// its runtime and supplies the expected authority before calling this binder.
import { actualRuntime, responseError } from "../fixture-child-protocol.mjs";
import {
  bindMarkdownPilotAuthority,
  bindNamedMixedPilotAuthority,
  bindCandidateMixedPilotAuthority,
} from "../markdown-pilot.mjs";
import {
  copiedCorpusReader,
  openPracticalNamedReader,
  openRestrictedPracticalMarkdownReader,
} from "./candidate-named-mixed.mjs";
import { COPIED_CORPUS_PROFILE } from "../../core/source-coordinates.mjs";
import { searchEnvelope, RESTRICTED_PRACTICAL_MODE } from "./mixed-pilot-mode.mjs";
import { presentPractical } from "./practical-presentation.mjs";
import { validToken } from "./markdown-maintenance-protocol.mjs";
import { bindTrustedReadWorker } from "./fixture-child-worker.mjs";

import {
  bindPracticalOriginal,
  bindMarkdownOriginal,
  bindNamedMixedOriginal,
} from "./markdown-original-protocol.mjs";

import {
  checkedMarkdownSearchMode,
  isNamedMixedSearchMode,
  isPracticalSearchMode,
  isCandidateMixedSearchMode,
  isVerifiedSearchMode,
} from "./current-fixture-reply.mjs";

function bindPracticalReadChannel(channel, root, mode, expected, ownedOriginal, fixedWorker, mark) {
  if (!ownedOriginal || !validToken(expected)) throw Error("BAD_REQUEST");
  const restricted = mode === RESTRICTED_PRACTICAL_MODE;
  const copied = mode === COPIED_CORPUS_PROFILE;
  if (copied && fixedWorker !== true) throw Error("BAD_REQUEST");
  const reader = copied
    ? copiedCorpusReader(root, expected).reader
    : restricted
      ? openRestrictedPracticalMarkdownReader(root, expected, fixedWorker)
      : openPracticalNamedReader(root, expected, searchEnvelope(mode));
  mark?.("open");
  const semantics = isVerifiedSearchMode(mode) ? "verified" : "strict";
  return bindTrustedReadWorker(
    channel,
    actualRuntime(),
    undefined,
    {
      search(term, predicate, limit, selection) {
        const result = reader.search(
          { term, predicate, limit, ...(selection === undefined ? {} : { selection }) },
          semantics,
          true,
        );
        if (selection?.count && !result.window) throw Error("BAD_REQUEST");
        return presentPractical(result, selection?.count && limit > 5 ? limit : undefined);
      },
      close: reader.close,
    },
    (result) => ({ result }),
    bindPracticalOriginal(reader, restricted),
    copied,
    mark,
  );
}

export function bindMarkdownReadChannel(
  channel,
  root,
  mode = "strict",
  expected,
  ownedOriginal = false,
  fixedWorker = false,
  mark,
) {
  let view, original;
  try {
    if (isPracticalSearchMode(mode))
      return bindPracticalReadChannel(
        channel,
        root,
        mode,
        expected,
        ownedOriginal,
        fixedWorker,
        mark,
      );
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
