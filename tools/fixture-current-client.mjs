import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { supportedRuntime } from "./fixture-child-protocol.mjs";
import { bindFramedFixtureChild } from "./internal/fixture-stdio-session.mjs";
import { currentFixtureBinding } from "./internal/current-fixture-binding.mjs";
import { observedReply } from "./internal/current-fixture-reply.mjs";

const WORKER = fileURLToPath(new URL("./fixture-current-worker.mjs", import.meta.url));

export function bindObservedChild(child, binding, options) {
  const session = bindFramedFixtureChild(child, binding.scope, {
    ...options,
    validateReply: observedReply(binding),
    resultOf: (message) => message.result,
  });
  function verify() {
    try {
      binding.verify();
    } catch {
      session.revoke();
      throw Error("REVOKED");
    }
  }
  return {
    ...session,
    async search(query) {
      verify();
      try {
        return await session.search(query);
      } finally {
        verify();
      }
    },
  };
}

export function startObservedFixture(root, scope) {
  if (!supportedRuntime()) throw Error("INCOMPATIBLE");
  let binding;
  try {
    binding = currentFixtureBinding(root, scope);
  } catch {
    throw Error("BAD_REQUEST");
  }
  try {
    return bindObservedChild(
      spawn(process.execPath, [WORKER, root, scope, binding.token], {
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
