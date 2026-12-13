import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { supportedRuntime } from "./fixture-child-protocol.mjs";
import { bindFramedFixtureChild } from "./internal/fixture-stdio-session.mjs";
import { currentFixtureBinding } from "./internal/current-fixture-binding.mjs";
import { bindCurrentOriginal } from "./internal/current-original.mjs";
import { observedReply } from "./internal/current-fixture-reply.mjs";
import { admitPinnedPortableNode } from "./internal/pinned-portable-node.mjs";

const WORKER = fileURLToPath(new URL("./fixture-current-worker.mjs", import.meta.url));

export function bindObservedChild(child, binding, options) {
  const session = bindFramedFixtureChild(child, binding.scope, {
    ...options,
    validateReply: observedReply(binding),
    resultOf: (message) => message.result,
  });
  const original = bindCurrentOriginal(binding);
  let retired = false;
  let latest = [];
  function retire() {
    retired = true;
    latest = [];
  }
  void session.exited.then(retire);
  function verify() {
    try {
      binding.verify();
    } catch {
      retire();
      session.revoke();
      throw Error("REVOKED");
    }
  }
  return {
    ...session,
    sourceRoot: binding.sources,
    scope: binding.scope,
    original(hit) {
      if (retired) throw Error("REVOKED");
      verify();
      if (!latest.some((row) => isDeepStrictEqual(row, hit))) throw Error("MISMATCH");
      try {
        return original(hit);
      } finally {
        verify();
      }
    },
    revoke() {
      retire();
      session.revoke();
    },
    close() {
      retire();
      return session.close();
    },
    cancel() {
      const cancelled = session.cancel();
      if (cancelled) retire();
      return cancelled;
    },
    async search(query) {
      latest = [];
      verify();
      const result = await session.search(query).finally(verify);
      if (retired) throw Error("REVOKED");
      latest = structuredClone(result.hits);
      return result;
    },
  };
}

function observedBinding(root, scope) {
  try {
    return currentFixtureBinding(root, scope);
  } catch {
    throw Error("BAD_REQUEST");
  }
}

function startBoundObserved(root, binding, executable) {
  try {
    return bindObservedChild(
      spawn(executable, [WORKER, root, binding.scope, binding.token], {
        env: { LANG: "C.UTF-8" },
        cwd: root,
        stdio: ["pipe", "pipe", "ignore"],
        shell: false,
      }),
      binding,
    );
  } catch {
    throw Error("CHILD_EXIT");
  }
}

export function startObservedFixture(root, scope) {
  if (!supportedRuntime()) throw Error("INCOMPATIBLE");
  return startBoundObserved(root, observedBinding(root, scope), process.execPath);
}

// Public-only factory for a future separately admitted synthetic host harness.
// This neither qualifies nor activates Obsidian and is not a user path selector.
export async function prepareObservedLauncher(root, executable) {
  const binding = observedBinding(root, "public");
  const runtime = await admitPinnedPortableNode(executable);
  binding.verify();
  return () => {
    runtime.verify();
    binding.verify();
    return startBoundObserved(root, binding, runtime.executable);
  };
}
