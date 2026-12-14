// Source-level adapter for an already-owned channel. No spawn, executable
// selection, runtime admission or host registration is provided here.
import { actualRuntime, responseError } from "../fixture-child-protocol.mjs";
import { bindMarkdownPilotAuthority } from "../markdown-pilot.mjs";
import { bindTrustedReadWorker } from "./fixture-child-worker.mjs";

import { checkedMarkdownSearchMode } from "./current-fixture-reply.mjs";

export function bindMarkdownReadChannel(channel, root, mode = "strict") {
  let view;
  try {
    checkedMarkdownSearchMode(mode);
    const binding = bindMarkdownPilotAuthority(root);
    view = {
      search: mode === "verified" ? binding.searchVerified : binding.search,
      close: binding.close,
    };
  } catch {
    channel.send(responseError(0, "BAD_REQUEST"), () => channel.disconnect());
    return;
  }
  bindTrustedReadWorker(channel, actualRuntime(), undefined, view, (result) => ({ result }));
}
