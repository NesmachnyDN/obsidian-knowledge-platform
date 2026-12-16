// Named synthetic parent: authority and owned transport only, no storage.
import { fileURLToPath } from "node:url";
import { supportedRuntime } from "../fixture-child-protocol.mjs";
import { checkedMarkdownSearchMode } from "./current-fixture-reply.mjs";
import {
  bindMarkdownObservedChild,
  bindNamedMixedObservedChild,
} from "./markdown-observed-session.mjs";
import { bindNamedPilotAuthority } from "./named-pilot-authority.mjs";
import { spawnOwnedReader } from "./owned-reader-launch.mjs";
import { checkPortableWorker, spawnPortableReader } from "./portable-worker.mjs";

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

export function startObservedNamedMixedFixture(root) {
  if (!supportedRuntime()) throw Error("INCOMPATIBLE");
  return startNamedReader(root, "named-mixed", standalone);
}

// Only the already-admitted fixed portable capability is accepted here.
export function startPortableMarkdownFixture(root, ticket, mode = "verified") {
  checkPortableWorker(ticket, root);
  checkMode(mode);
  return startNamedReader(
    root,
    mode,
    (root, mode, token) => spawnPortableReader(ticket, root, mode, token),
    true,
  );
}

function startNamedReader(root, mode, launch, asyncAuthority = false) {
  const mixed = mode === "named-mixed";
  let binding;
  try {
    binding = bindNamedPilotAuthority(root, undefined, mixed);
  } catch {
    throw Error("BAD_REQUEST");
  }
  let child;
  try {
    binding.verify();
    child = launch(root, mode, binding.token);
    const session = mixed
      ? bindNamedMixedObservedChild(child, binding)
      : bindMarkdownObservedChild(child, binding, undefined, mode, true, asyncAuthority);
    void session.exited.then(binding.close);
    return session;
  } catch {
    child?.kill("SIGKILL");
    binding.close();
    throw Error("CHILD_EXIT");
  }
}
