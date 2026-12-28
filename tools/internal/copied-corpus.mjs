import { COPIED_CORPUS_PROFILE, PRACTICAL_COORDINATES } from "../../core/source-coordinates.mjs";
import { enableOrdinary } from "./ordinary-grant.mjs";
import { bindRestrictedAuthority } from "./named-pilot-authority.mjs";
import { isDeepStrictEqual } from "node:util";
import { evidenceReference } from "../../core/original-reference.mjs";
import { BATCHED_PDF_PROFILE, MD_SCALE_PROFILE } from "../../core/extraction-profile.mjs";
import { copiedCorpusReader, writeCopiedCorpus } from "./candidate-named-mixed.mjs";
import { discoverCopied } from "./copied-discovery.mjs";
import { checkCopiedNativeOwner } from "./copied-native-adapters.mjs";
import {
  restrictedWorkBudget,
  validMaintenanceRequest,
  validToken,
} from "./markdown-maintenance-protocol.mjs";

export { createCopiedNativeAdapters } from "./copied-native-adapters.mjs";

// Trusted local owner only. No IPC selector or synthetic enrollment.
export async function prepareCopiedCorpus(vault, subtree) {
  const root = await enableOrdinary(vault, subtree, COPIED_CORPUS_PROFILE);
  const authority = bindRestrictedAuthority(root, undefined, undefined, COPIED_CORPUS_PROFILE);
  try {
    return { root, token: authority.token };
  } finally {
    authority.close();
  }
}

export function maintainCopiedCorpus(root, request, adapters, signal) {
  if (!validMaintenanceRequest(request, PRACTICAL_COORDINATES)) throw Error("BAD_REQUEST");
  if (!adapters) throw Error("unavailable-extraction-profile");
  checkCopiedNativeOwner(root, adapters);
  const paths = request.paths?.slice();
  return writeCopiedCorpus(
    root,
    request.token,
    paths,
    restrictedWorkBudget(signal),
    adapters,
    discoverCopied,
  );
}

// Explicit trusted local repair only; the fixed desktop worker still admits
// reconciliation requests, not path selection or arbitrary retry operations.
export function repairCopiedPdfFailures(root, request, adapters, signal) {
  if (
    !validMaintenanceRequest(request, PRACTICAL_COORDINATES) ||
    request.op !== "selected" ||
    !request.paths.every((path) => PRACTICAL_COORDINATES.profile(path) === BATCHED_PDF_PROFILE)
  )
    throw Error("BAD_REQUEST");
  checkCopiedNativeOwner(root, adapters);
  return writeCopiedCorpus(
    root,
    request.token,
    request.paths.slice(),
    restrictedWorkBudget(signal),
    adapters,
    discoverCopied,
    true,
  );
}

export function openCopiedCorpusReader(root, token) {
  if (!validToken(token)) throw Error("REVOKED");
  const { reader, grant } = copiedCorpusReader(root, token);
  function resolve(reference) {
    const { hit, original } = reader.resolve(reference);
    return { hit, original: { ...original, path: grant.subtree + "/" + original.path } };
  }
  return {
    search: reader.search,
    resolve,
    close: reader.close,
    // The host supplies the exact bound vault and one native dispatch function.
    async handoff(hit, host, signal) {
      const expected = structuredClone(hit);
      const reference = evidenceReference(expected);
      function verify() {
        signal.throwIfAborted();
        if (!host.current() || host.vault !== grant.vault) throw Error("REVOKED");
        const resolved = resolve(reference);
        if (!isDeepStrictEqual(resolved.hit, expected)) throw Error("evidence-unavailable");
        return resolved.original;
      }
      const original = verify();
      if (original.profile === MD_SCALE_PROFILE) throw Error("invalid-native-target");
      return host.open(original, verify, signal);
    },
  };
}
