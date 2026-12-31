import { ordinaryRoot } from "./internal/ordinary-grant.mjs";
import { COPIED_CORPUS_PROFILE } from "../core/source-coordinates.mjs";
import {
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
  validMarkdownPilotRoot,
  responseError,
  supportedRuntime,
} from "./fixture-child-protocol.mjs";
import { fixturePipe } from "./internal/fixture-stdio-channel.mjs";
import {
  restrictedReadProfile,
  isPracticalSearchMode,
  isNamedMixedSearchMode,
} from "./internal/mixed-pilot-mode.mjs";

import { MAX_ORIGINAL_REPLY_BYTES } from "./internal/markdown-original-protocol.mjs";

import { workerPhases } from "./internal/copied-phases.mjs";

// Fixed reader. Restricted practical routes require an exact verified grant.
const [, , root, mode, argument] = process.argv;
const mark =
  mode === COPIED_CORPUS_PROFILE && argument === "desktop-stdin"
    ? workerPhases("reader")
    : undefined;
let token = argument;
let error = startupError();
if (!error && mode === COPIED_CORPUS_PROFILE) {
  try {
    token = await copiedToken();
    if (argument === "desktop-stdin") {
      const { checkCopiedGrant } = await import("./internal/named-pilot-authority.mjs");
      checkCopiedGrant(root);
    }
  } catch {
    error = "BAD_REQUEST";
  }
}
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
else {
  mark?.("entry");
  bind(channel, root, mode, token, true, true, mark);
}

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

function copiedToken() {
  const input = process.stdin;
  const { promise, resolve, reject } = Promise.withResolvers();
  const timer = setTimeout(fail, 30000);
  function fail() {
    reject(Error("BAD_REQUEST"));
  }
  function read() {
    const bytes = input.read(64);
    if (!bytes) return;
    const value = bytes.toString("latin1");
    if (/^[a-f0-9]{64}$/u.test(value)) resolve(value);
    else fail();
  }
  input.on("readable", read);
  input.once("end", fail);
  input.once("error", fail);
  return promise.finally(() => {
    clearTimeout(timer);
    input.off("readable", read);
    input.off("end", fail);
    input.off("error", fail);
  });
}

function restrictedStartupError() {
  if (mode === COPIED_CORPUS_PROFILE)
    return process.argv.length === 5 &&
      ["stdin", "desktop-stdin"].includes(argument) &&
      ordinaryRoot(root)
      ? undefined
      : "BAD_REQUEST";
  return process.argv.length === 6 &&
    process.argv[5] === "ordinary-practical-markdown" &&
    ordinaryRoot(root) &&
    /^[a-f0-9]{64}$/u.test(token)
    ? undefined
    : "BAD_REQUEST";
}
