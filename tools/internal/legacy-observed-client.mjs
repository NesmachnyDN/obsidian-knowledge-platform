// Explicit historical standalone reader. Mixed original resolution may use SQLite.
import { fileURLToPath } from "node:url";
import { supportedRuntime } from "../fixture-child-protocol.mjs";
import { bindFramedFixtureChild } from "./fixture-stdio-session.mjs";
import { currentFixtureBinding } from "./current-fixture-binding.mjs";
import { bindCurrentOriginal } from "./current-original.mjs";
import { observedReply } from "./current-fixture-reply.mjs";
import { bindObservedSession } from "./observed-session.mjs";
import { spawnOwnedReader } from "./owned-reader-launch.mjs";

const WORKER = fileURLToPath(new URL("../fixture-current-worker.mjs", import.meta.url));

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
