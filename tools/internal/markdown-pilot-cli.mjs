import {
  supportedRuntime,
  validMarkdownPilotRoot,
  checkedMixedResult,
  MAX_REQUEST_BYTES,
} from "../fixture-child-protocol.mjs";
import { PERF_STORAGE_ENVELOPE, PRACTICAL_COORDINATES } from "../../core/source-coordinates.mjs";
import { validToken } from "./markdown-maintenance-protocol.mjs";
import { preparePilotFixture } from "./prepare-pilot-fixture.mjs";
import { persistentPracticalView } from "../../core/fixture-lifecycle.mjs";
import { pilotPaths } from "./named-pilot-paths.mjs";
import { collect } from "./fixture-file.mjs";
import { presentPractical, resolvePracticalTarget } from "./practical-presentation.mjs";
import {
  refreshPracticalNamedMixed,
  openPracticalNamedReader,
  searchCandidateNamedMixed,
  resolveCandidateOriginal,
} from "./candidate-named-mixed.mjs";

// Only a navigation target crosses the CLI boundary, not the original text.
function cliResolution({ hit, original }) {
  const { path, from, to } = original;
  return { hit, target: hit.profile ? original : { path, from, to } };
}

function runInput(action, root, input, handlers, expected, envelope) {
  if (action.includes("practical-mixed")) {
    const reader = openPracticalNamedReader(root, expected, envelope);
    try {
      if (action === "--resolve-practical-mixed")
        return checkedMixedResult(resolvePracticalTarget(reader, input));
      const mode = action === "--search-practical-mixed-verified" ? "verified" : "strict";
      return presentPractical(reader.search(input, mode, true));
    } finally {
      reader.close();
    }
  }
  if (action === "--search-candidate-mixed")
    return checkedMixedResult(searchCandidateNamedMixed(root, input));
  if (action === "--search-candidate-mixed-verified")
    return checkedMixedResult(searchCandidateNamedMixed(root, input, "verified"));
  if (action === "--resolve-candidate-mixed")
    return checkedMixedResult(cliResolution(resolveCandidateOriginal(root, input)));
  if (action === "--refresh-changed") return handlers.refreshChangedMarkdown(root, input);
  if (action === "--search") return handlers.searchMarkdownPilot(root, input);
  if (action === "--search-verified") return handlers.searchVerifiedMarkdownCandidates(root, input);
  if (action === "--search-mixed-verified")
    return handlers.searchVerifiedNamedMixedCandidates(root, input);
  if (action === "--search-mixed")
    return checkedMixedResult(handlers.searchNamedMixedPilot(root, input));
  if (action === "--resolve-mixed")
    return checkedMixedResult(cliResolution(handlers.resolveNamedMixedPilot(root, input)));
  return cliResolution(handlers.resolveMarkdownPilot(root, input));
}

function run(args, handlers) {
  const [action, root, from, to] = args;
  if (root !== undefined && !validMarkdownPilotRoot(root)) throw Error("invalid-arguments");
  if (action === "--prepare-perf-storage-01" && args.length === 1)
    return preparePilotFixture(
      (owned) =>
        refreshPracticalNamedMixed(owned, undefined, undefined, undefined, PERF_STORAGE_ENVELOPE),
      PRACTICAL_COORDINATES,
      PERF_STORAGE_ENVELOPE,
    );
  if (action === "--prepare-practical-mixed" && args.length === 1)
    return preparePilotFixture((owned) =>
      persistentPracticalView(pilotPaths(owned).db, "public", { create: true }).close(),
    );
  if (action === "--prepare" && args.length === 1) return handlers.prepareMarkdownPilot();
  if (action === "--refresh" && args.length === 2) return handlers.refreshMarkdownPilot(root);
  if (action === "--move" && args.length === 4)
    return handlers.refreshMarkdownPilot(root, { from, to });
  return runRequest(args, handlers);
}

function readInput() {
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(collect(0, MAX_REQUEST_BYTES)),
  );
}

function runRequest(args, handlers) {
  const [action, root, token] = args;
  if (
    [
      "--search-perf-storage-01",
      "--search-perf-storage-01-verified",
      "--resolve-perf-storage-01",
    ].includes(action)
  ) {
    if (args.length !== 3 || !validToken(token)) throw Error("invalid-arguments");
    return runInput(
      action.replace(PERF_STORAGE_ENVELOPE, "practical-mixed"),
      root,
      readInput(),
      handlers,
      token,
      PERF_STORAGE_ENVELOPE,
    );
  }
  if (
    args.length === 2 &&
    [
      "--search",
      "--search-verified",
      "--resolve",
      "--refresh-changed",
      "--search-mixed",
      "--search-mixed-verified",
      "--resolve-mixed",
      "--search-practical-mixed",
      "--search-practical-mixed-verified",
      "--resolve-practical-mixed",
      "--search-candidate-mixed",
      "--search-candidate-mixed-verified",
      "--resolve-candidate-mixed",
    ].includes(action)
  )
    return runInput(action, root, readInput(), handlers);
  throw Error("invalid-arguments");
}

export async function runPilotCli(args, handlers) {
  try {
    if (!supportedRuntime()) throw Error("INCOMPATIBLE");
    process.stdout.write(JSON.stringify(await run(args, handlers)) + "\n");
  } catch {
    process.stderr.write("Markdown pilot failed: invalid fixture, request, index or runtime.\n");
    process.exitCode = 1;
  }
}
