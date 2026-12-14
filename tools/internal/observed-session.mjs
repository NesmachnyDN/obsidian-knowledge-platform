import { isDeepStrictEqual } from "node:util";

// A delivery and navigation guard for an already-owned framed session.
// This does not admit a runtime or establish transport authenticity.
export function bindObservedSession(session, binding, sourceRoot, scope, original) {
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
    sourceRoot,
    scope,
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
      if (retired) throw Error("REVOKED");
      latest = [];
      verify();
      const result = await session.search(query).finally(verify);
      if (retired) throw Error("REVOKED");
      latest = structuredClone(result.hits);
      return result;
    },
  };
}
