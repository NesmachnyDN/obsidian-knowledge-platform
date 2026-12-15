import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { supportedRuntime } from "./fixture-child-protocol.mjs";
import { bindFramedFixtureChild } from "./internal/fixture-stdio-session.mjs";
import { currentFixtureBinding } from "./internal/current-fixture-binding.mjs";
import { bindCurrentOriginal } from "./internal/current-original.mjs";
import { checkedMarkdownSearchMode, observedReply } from "./internal/current-fixture-reply.mjs";
import {
  bindMarkdownObservedChild,
  bindNamedMixedObservedChild,
} from "./internal/markdown-observed-session.mjs";
import { bindMarkdownPilotAuthority, bindNamedMixedPilotAuthority } from "./markdown-pilot.mjs";
import { bindObservedSession } from "./internal/observed-session.mjs";

const WORKER = fileURLToPath(new URL("./fixture-current-worker.mjs", import.meta.url));
const MARKDOWN_WORKER = fileURLToPath(new URL("./markdown-read-worker.mjs", import.meta.url));

function spawnOwnedReader(worker, root, args) {
  return spawn(process.execPath, [worker, root, ...args], {
    env: { LANG: "C.UTF-8" },
    cwd: root,
    stdio: ["pipe", "pipe", "ignore"],
    shell: false,
  });
}

export function bindObservedChild(child, binding, options) {
  const session = bindFramedFixtureChild(child, binding.scope, {
    ...options,
    validateReply: observedReply(binding),
    resultOf: (message) => message.result,
  });
  const original = bindCurrentOriginal(binding);
  return {
    ...bindObservedSession(session, binding, binding.sources, binding.scope, original),
    ...(binding.mixed ? { mixed: true } : {}),
  };
}

export function startObservedFixture(root, scope, mixed = false) {
  if (!supportedRuntime()) throw Error("INCOMPATIBLE");
  let binding;
  try {
    binding = currentFixtureBinding(root, scope, undefined, mixed);
  } catch {
    throw Error("BAD_REQUEST");
  }
  try {
    return bindObservedChild(
      spawnOwnedReader(WORKER, root, [scope, binding.token, ...(mixed ? ["--mixed"] : [])]),
      binding,
    );
  } catch {
    throw Error("CHILD_EXIT");
  }
}

// Standalone synthetic reader only: this is not an Obsidian host launcher.
export function startObservedMarkdownFixture(root, mode = "strict") {
  if (!supportedRuntime()) throw Error("INCOMPATIBLE");
  try {
    checkedMarkdownSearchMode(mode);
  } catch {
    throw Error("BAD_REQUEST");
  }
  return startNamedReader(root, mode);
}

export function startObservedNamedMixedFixture(root) {
  if (!supportedRuntime()) throw Error("INCOMPATIBLE");
  return startNamedReader(root, "named-mixed");
}

function startNamedReader(root, mode) {
  const mixed = mode === "named-mixed";
  let binding;
  try {
    binding = mixed ? bindNamedMixedPilotAuthority(root) : bindMarkdownPilotAuthority(root);
  } catch {
    throw Error("BAD_REQUEST");
  }
  let child;
  try {
    binding.verify();
    child = spawnOwnedReader(MARKDOWN_WORKER, root, [mode, binding.token]);
    const session = mixed
      ? bindNamedMixedObservedChild(child, binding)
      : bindMarkdownObservedChild(child, binding, undefined, mode, true);
    void session.exited.then(binding.close);
    return session;
  } catch {
    child?.kill("SIGKILL");
    binding.close();
    throw Error("CHILD_EXIT");
  }
}
