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
} from "../../core/source-coordinates.mjs";
import {
  refreshPracticalNamedMixed,
  refreshSelectedPracticalMixed,
  refreshCandidateNamedMixed,
  refreshSelectedCandidateMixed,
} from "./candidate-named-mixed.mjs";
import { validMaintenanceRequest } from "./markdown-maintenance-protocol.mjs";
import { bindNamedPilotAuthority } from "./named-pilot-authority.mjs";

// Called only after runtime admission by the fixed Markdown worker.
export function executeMarkdownMaintenance(root, request) {
  return executeNamedMaintenance(root, request, MARKDOWN_COORDINATES);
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
        : refreshChangedMarkdown(root, paths);
      authority.verify();
      return { token: authority.token, result };
    }
    if (mixed) refreshNamedMixedPilot(root, adapters);
    else refreshMarkdownPilot(root);
    authority.verifyCoordinates();
    next = bind(root);
    authority.verifyCoordinates();
    return { token: next.token, result: null };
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
export function executePracticalMixedMaintenance(root, request, adapters, signal) {
  return executeCandidate(
    root,
    request,
    adapters,
    PRACTICAL_COORDINATES,
    refreshPracticalNamedMixed,
    refreshSelectedPracticalMixed,
    signal,
  );
}
async function executeCandidate(root, request, adapters, coordinates, refresh, selected, signal) {
  if (!validMaintenanceRequest(request, coordinates)) throw Error("BAD_REQUEST");
  const authority = bindNamedPilotAuthority(root, request.token, coordinates);
  let next;
  try {
    authority.verify();
    if (request.op === "selected") {
      const result = await selected(root, request.paths, adapters, signal);
      authority.verify();
      return { token: authority.token, result };
    }
    await refresh(root, adapters, undefined, signal);
    authority.verifyCoordinates();
    next = bindNamedPilotAuthority(root, undefined, coordinates);
    authority.verifyCoordinates();
    return { token: next.token, result: null };
  } finally {
    next?.close();
    authority.close();
  }
}
