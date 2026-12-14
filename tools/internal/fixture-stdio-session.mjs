import { MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES } from "../fixture-child-protocol.mjs";
import { bindOwnedFixtureChild } from "./fixture-child-session.mjs";
import { fixturePipe } from "./fixture-stdio-channel.mjs";

export function bindFramedFixtureChild(child, scope, options) {
  const channel = fixturePipe(
    child.stdout,
    child.stdin,
    options?.markdownOriginal?.limit ?? MAX_RESPONSE_BYTES,
    MAX_REQUEST_BYTES,
  );
  child.on("error", () => channel.emit("error"));
  child.once("close", () => {
    channel.disconnect();
    channel.emit("close");
  });
  channel.kill = (signal) => child.kill(signal);
  const session = bindOwnedFixtureChild(channel, scope, options);
  let revoked = false;
  function retireBeforeReady() {
    child.kill("SIGTERM");
    const force = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }, 250);
    void session.exited.then(() => clearTimeout(force));
  }
  return {
    ...session,
    async search(query) {
      if (revoked) throw Error("REVOKED");
      try {
        const hits = await session.search(query);
        if (!revoked) return hits;
      } catch (error) {
        if (!revoked) throw error;
      }
      throw Error("REVOKED");
    },
    revoke() {
      if (revoked) return;
      revoked = true;
      // Preserve the session's owned process/grace handling for active searches.
      if (!session.cancel()) {
        void session.close().catch(retireBeforeReady);
      }
    },
  };
}
