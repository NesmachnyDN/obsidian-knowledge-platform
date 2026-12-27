import {
  refreshChangedMarkdown,
  refreshChangedNamedMixed,
  refreshMarkdownPilot,
  refreshNamedMixedPilot,
} from "../markdown-pilot.mjs";
import {
  MARKDOWN_COORDINATES,
  MIXED_COORDINATES,
  CANDIDATE_MIXED_COORDINATES,
  PRACTICAL_COORDINATES,
  SCALE_MARKDOWN_COORDINATES,
} from "../../core/source-coordinates.mjs";
import {
  maintainRestrictedMarkdown,
  refreshPracticalNamedMixed,
  refreshRestrictedPracticalMarkdown,
  refreshSelectedRestrictedPracticalMarkdown,
  refreshSelectedPracticalMixed,
  refreshCandidateNamedMixed,
  refreshSelectedCandidateMixed,
} from "./candidate-named-mixed.mjs";
import {
  reconciliationRequired,
  restrictedWorkBudget,
  validMaintenanceRequest,
  validToken,
} from "./markdown-maintenance-protocol.mjs";
import { bindNamedPilotAuthority } from "./named-pilot-authority.mjs";

// Called only after runtime admission by the fixed Markdown worker.
export function executeMarkdownMaintenance(root, request) {
  return executeNamedMaintenance(root, request, MARKDOWN_COORDINATES);
}

// The fixed restricted worker admits only scale Markdown paths and grants.
export async function executeRestrictedPracticalMaintenance(root, request, fixedWorker = false) {
  if (!validMaintenanceRequest(request, SCALE_MARKDOWN_COORDINATES)) throw Error("BAD_REQUEST");
  const signal = fixedWorker ? restrictedWorkBudget() : undefined;
  if (request.op === "selected") {
    const result = fixedWorker
      ? await maintainRestrictedMarkdown(root, request.token, request.paths, signal)
      : await refreshSelectedRestrictedPracticalMarkdown(root, request.paths, request.token);
    return { token: request.token, result };
  }
  const receipt = fixedWorker
    ? await maintainRestrictedMarkdown(root, request.token, undefined, signal)
    : await refreshRestrictedPracticalMarkdown(root, request.token);
  if (fixedWorker && receipt.paused === true)
    return { token: receipt.token, result: reconciliationRequired() };
  return {
    token: receipt.token,
    result: {
      outcomes: receipt.summary.outcomes,
      oversized: receipt.oversized,
      ...(fixedWorker ? { unsupported: receipt.unsupported } : {}),
    },
  };
}

// Only a trusted, already-admitted mixed executor may supply binary adapters.
// This is not a new IPC operation or permission to launch a native parser.
export function executeNamedMixedMaintenance(root, request, adapters) {
  return executeNamedMaintenance(root, request, MIXED_COORDINATES, adapters);
}

function executeNamedMaintenance(root, request, coordinates, adapters) {
  if (!validMaintenanceRequest(request, coordinates)) throw Error("BAD_REQUEST");
  const mixed = coordinates === MIXED_COORDINATES;
  const bind = (root, expected) => bindNamedPilotAuthority(root, expected, mixed);
  const authority = bind(root, request.token);
  let next;
  try {
    authority.verify();
    if (request.op === "selected") {
      const paths = { paths: request.paths };
      const result = mixed
        ? refreshChangedNamedMixed(root, paths, adapters)
        : refreshChangedMarkdown(
            root,
            paths,
            authority.vault === undefined ? undefined : authority,
          );
      authority.verify();
      return { token: authority.token, result };
    }
    const ordinary = authority.vault !== undefined;
    const receipt = mixed
      ? refreshNamedMixedPilot(root, adapters)
      : refreshMarkdownPilot(root, undefined, ordinary ? authority : undefined);
    authority.verifyCoordinates();
    next = bind(root);
    authority.verifyCoordinates();
    return {
      token: next.token,
      result: ordinary
        ? { outcomes: receipt.summary.outcomes, oversized: receipt.oversized }
        : null,
    };
  } finally {
    next?.close();
    authority.close();
  }
}

export function executeCandidateMixedMaintenance(root, request, adapters) {
  return executeCandidate(
    root,
    request,
    adapters,
    CANDIDATE_MIXED_COORDINATES,
    refreshCandidateNamedMixed,
    refreshSelectedCandidateMixed,
  );
}
export function executePracticalMixedMaintenance(root, request, adapters, signal, envelope) {
  return executeCandidate(
    root,
    request,
    adapters,
    PRACTICAL_COORDINATES,
    refreshPracticalNamedMixed,
    refreshSelectedPracticalMixed,
    signal,
    envelope,
  );
}
async function executeCandidate(
  root,
  request,
  adapters,
  coordinates,
  refresh,
  selected,
  signal,
  envelope,
) {
  if (!validMaintenanceRequest(request, coordinates)) throw Error("BAD_REQUEST");
  const expected = coordinates === PRACTICAL_COORDINATES ? request.token : undefined;
  const authority = bindNamedPilotAuthority(root, request.token, coordinates, envelope);
  let next;
  try {
    authority.verify();
    if (request.op === "selected") {
      const result = await selected(root, request.paths, adapters, signal, envelope, expected);
      authority.verify();
      return { token: authority.token, result };
    }
    const receipt = await refresh(root, adapters, undefined, signal, envelope, expected);
    authority.verifyCoordinates();
    if (envelope !== undefined && !validToken(receipt.token)) throw Error("REVOKED");
    next = bindNamedPilotAuthority(root, receipt.token, coordinates, envelope);
    authority.verifyCoordinates();
    return { token: next.token, result: null };
  } finally {
    next?.close();
    authority.close();
  }
}
