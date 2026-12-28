import { ordinaryRoot } from "./internal/ordinary-grant.mjs";
import {
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
  validMarkdownPilotRoot,
  responseError,
  supportedRuntime,
} from "./fixture-child-protocol.mjs";
import { fixturePipe } from "./internal/fixture-stdio-channel.mjs";
import {
  RESTRICTED_PRACTICAL_MODE,
  restrictedReadProfile,
  isPracticalSearchMode,
  isNamedMixedSearchMode,
} from "./internal/mixed-pilot-mode.mjs";

import { MAX_ORIGINAL_REPLY_BYTES } from "./internal/markdown-original-protocol.mjs";

// Fixed reader. Restricted practical routes require an exact verified grant.
const [, , root, mode, token] = process.argv;
const error = startupError();
const bind = error
  ? undefined
  : (await import("./internal/markdown-read-channel.mjs")).bindMarkdownReadChannel;
const channel = fixturePipe(
  process.stdin,
  process.stdout,
  MAX_REQUEST_BYTES,
  isPracticalSearchMode(mode) ? MAX_RESPONSE_BYTES : MAX_ORIGINAL_REPLY_BYTES,
  true,
);
if (error) channel.send(responseError(0, error), channel.disconnect);
else bind(channel, root, mode, token, true, true);

function startupError() {
  if (!supportedRuntime()) return "INCOMPATIBLE";
  if (restrictedReadProfile(mode)) return restrictedStartupError();
  if (
    !(
      (process.argv.length === 5 && validMarkdownPilotRoot(root)) ||
      (process.argv.length === 6 &&
        process.argv[5] === "ordinary" &&
        mode === "verified" &&
        ordinaryRoot(root))
    ) ||
    (!["strict", "verified"].includes(mode) && !isNamedMixedSearchMode(mode)) ||
    !/^[a-f0-9]{64}$/u.test(token)
  )
    return "BAD_REQUEST";
}

function restrictedStartupError() {
  return process.argv.length === 6 &&
    process.argv[5] ===
      (mode === RESTRICTED_PRACTICAL_MODE ? "ordinary-practical-markdown" : mode) &&
    ordinaryRoot(root) &&
    /^[a-f0-9]{64}$/u.test(token)
    ? undefined
    : "BAD_REQUEST";
}
