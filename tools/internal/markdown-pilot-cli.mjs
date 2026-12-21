import {
  supportedRuntime,
  checkedMixedResult,
  MAX_REQUEST_BYTES,
} from "../fixture-child-protocol.mjs";
import { collect } from "./fixture-file.mjs";
import { searchCandidateNamedMixed, resolveCandidateOriginal } from "./candidate-named-mixed.mjs";

// Only a navigation target crosses the CLI boundary, not the original text.
function cliResolution({ hit, original }) {
  const { path, from, to } = original;
  return { hit, target: hit.profile ? original : { path, from, to } };
}

function runInput(action, root, input, handlers) {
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
  if (action === "--prepare" && args.length === 1) return handlers.prepareMarkdownPilot();
  if (action === "--refresh" && args.length === 2) return handlers.refreshMarkdownPilot(root);
  if (action === "--move" && args.length === 4)
    return handlers.refreshMarkdownPilot(root, { from, to });
  if (
    [
      "--search",
      "--search-verified",
      "--resolve",
      "--refresh-changed",
      "--search-mixed",
      "--search-mixed-verified",
      "--resolve-mixed",
      "--search-candidate-mixed",
      "--search-candidate-mixed-verified",
      "--resolve-candidate-mixed",
    ].includes(action) &&
    args.length === 2
  ) {
    const input = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(collect(0, MAX_REQUEST_BYTES)),
    );
    return runInput(action, root, input, handlers);
  }
  throw Error("invalid-arguments");
}

export function runPilotCli(args, handlers) {
  try {
    if (!supportedRuntime()) throw Error("INCOMPATIBLE");
    process.stdout.write(JSON.stringify(run(args, handlers)) + "\n");
  } catch {
    process.stderr.write("Markdown pilot failed: invalid fixture, request, index or runtime.\n");
    process.exitCode = 1;
  }
}
