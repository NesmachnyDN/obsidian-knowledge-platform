import {
  mixedReaderMode,
  searchEnvelope,
  RESTRICTED_PRACTICAL_MODE,
  restrictedReadProfile,
} from "./mixed-pilot-mode.mjs";
import { COPIED_CORPUS_PROFILE } from "../../core/source-coordinates.mjs";
// Named parent: authority and owned transport only, no storage.
import { fileURLToPath } from "node:url";
import { supportedRuntime, validMarkdownPilotRoot } from "../fixture-child-protocol.mjs";
import {
  checkedMarkdownSearchMode,
  isNamedMixedSearchMode,
  isPracticalSearchMode,
  isCandidateMixedSearchMode,
  mixedSearchCoordinates,
  isVerifiedSearchMode,
} from "./current-fixture-reply.mjs";
import {
  bindMarkdownObservedChild,
  bindNamedMixedObservedChild,
} from "./markdown-observed-session.mjs";
import {
  bindNamedPilotAuthority,
  bindNamedPilotAuthorityAsync,
  bindRestrictedAuthorityAsync,
} from "./named-pilot-authority.mjs";
import { retireUnboundReader, spawnOwnedReader } from "./owned-reader-launch.mjs";
import { validToken } from "./markdown-maintenance-protocol.mjs";
import {
  checkPortableWorker,
  spawnPortableReader,
  spawnPortableNamedMixedReader,
  spawnPortableRestrictedPracticalReader,
} from "./portable-worker.mjs";

const MARKDOWN_WORKER = fileURLToPath(new URL("../markdown-read-worker.mjs", import.meta.url));

// Standalone synthetic reader only: this is not an Obsidian host launcher.
export function startObservedMarkdownFixture(root, mode = "strict") {
  if (!supportedRuntime()) throw Error("INCOMPATIBLE");
  checkMode(mode);
  return startNamedReader(root, mode, standalone);
}

function checkMode(mode) {
  try {
    checkedMarkdownSearchMode(mode);
  } catch {
    throw Error("BAD_REQUEST");
  }
}

function standalone(root, mode, token) {
  return spawnOwnedReader(MARKDOWN_WORKER, root, [mode, token]);
}

export function startObservedNamedMixedFixture(root, mode = "strict") {
  if (!supportedRuntime()) throw Error("INCOMPATIBLE");
  checkMode(mode);
  return startNamedReader(
    root,
    mode === "verified" ? "named-mixed-verified" : "named-mixed",
    standalone,
  );
}

// Only the already-admitted fixed portable capability is accepted here.
export async function startPortableMarkdownFixture(
  root,
  ticket,
  expected,
  mode = "verified",
  current = () => true,
) {
  checkMode(mode);
  return startPortableNamedReader(root, ticket, expected, mode, current);
}

export async function startPortableNamedMixedFixture(
  root,
  ticket,
  expected,
  current = () => true,
  mode = "strict",
  candidate = false,
) {
  checkMode(mode);
  return startPortableNamedReader(
    root,
    ticket,
    expected,
    mixedReaderMode(candidate, mode),
    current,
  );
}

export function startPortableRestrictedPracticalFixture(root, ticket, expected, current) {
  return startPortableNamedReader(root, ticket, expected, RESTRICTED_PRACTICAL_MODE, current);
}

export function startPortableCopiedCorpusReader(
  root,
  ticket,
  expected,
  current = () => true,
  trial,
) {
  return startPortableNamedReader(root, ticket, expected, COPIED_CORPUS_PROFILE, current, trial);
}

async function startPortableNamedReader(root, ticket, expected, mode, current, trial) {
  trial?.begin("readerParentProof");
  checkPortableWorker(ticket, root);
  if (!validToken(expected)) throw Error("BAD_REQUEST");
  const mixed = isNamedMixedSearchMode(mode);
  const restricted = restrictedReadProfile(mode);
  let binding;
  try {
    binding = restricted
      ? await bindRestrictedAuthorityAsync(root, expected, restricted)
      : await bindNamedPilotAuthorityAsync(
          root,
          expected,
          mixedSearchCoordinates(mode),
          searchEnvelope(mode),
        );
  } catch (error) {
    if (error?.message === "REVOKED") throw error;
    throw Error("BAD_REQUEST");
  }
  try {
    await binding.verifyAsync();
    if (current() !== true) throw Error("REVOKED");
  } catch (error) {
    binding.close();
    throw error;
  }
  trial?.end("readerParentProof");
  return launchNamedReader(
    root,
    mode,
    (root, mode, token) => {
      if (restricted)
        return spawnPortableRestrictedPracticalReader(ticket, root, token, mode, trial);
      if (mixed) return spawnPortableNamedMixedReader(ticket, root, token, mode);
      return spawnPortableReader(ticket, root, mode, token);
    },
    binding,
    true,
    trial,
  );
}

function startNamedReader(root, mode, launch) {
  if (!validMarkdownPilotRoot(root)) throw Error("BAD_REQUEST");
  let binding;
  try {
    binding = bindNamedPilotAuthority(root, undefined, mixedSearchCoordinates(mode));
  } catch {
    throw Error("BAD_REQUEST");
  }
  try {
    binding.verify();
  } catch {
    binding.close();
    throw Error("CHILD_EXIT");
  }
  return launchNamedReader(root, mode, launch, binding);
}

function launchNamedReader(root, mode, launch, binding, asyncAuthority = false, trial) {
  let child;
  try {
    child = launch(root, mode, binding.token);
    const restricted = restrictedReadProfile(mode);
    const session =
      restricted || isNamedMixedSearchMode(mode)
        ? bindNamedMixedObservedChild(
            child,
            binding,
            trial && { trial },
            asyncAuthority,
            isVerifiedSearchMode(mode) ? "verified" : "strict",
            restricted
              ? mode
              : (searchEnvelope(mode) ??
                  (isPracticalSearchMode(mode)
                    ? "candidate-v8"
                    : isCandidateMixedSearchMode(mode))),
          )
        : bindMarkdownObservedChild(child, binding, undefined, mode, true, asyncAuthority);
    void session.exited.then(binding.close);
    return session;
  } catch (error) {
    const failure = Error("CHILD_EXIT");
    if (child || error?.retirement) {
      failure.retirement = Promise.all([child && retireUnboundReader(child), error?.retirement]);
      // A caller can await the original rejection without an unhandled rejection.
      void failure.retirement.catch(() => {});
    }
    binding.close();
    throw failure;
  }
}
