import { isDeepStrictEqual } from "node:util";

// A delivery and navigation guard for an already-owned framed session.
// This does not admit a runtime or establish transport authenticity.
export function bindObservedSession(
  session,
  binding,
  sourceRoot,
  scope,
  original,
  asyncOriginal = false,
) {
  let retired = false;
  let latest = [];
  let generation = 0;
  let navigating = false;
  function clear() {
    latest = [];
    generation++;
  }
  function retire() {
    retired = true;
    clear();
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
  function check(hit) {
    if (retired) throw Error("REVOKED");
    verify();
    if (!latest.some((row) => isDeepStrictEqual(row, hit))) throw Error("MISMATCH");
  }
  return {
    ...session,
    sourceRoot,
    scope,
    ...(original
      ? {
          original: asyncOriginal
            ? async (hit) => {
                const accepted = structuredClone(hit);
                check(accepted);
                if (navigating) throw Error("BUSY");
                navigating = true;
                const current = generation;
                try {
                  const result = await original(accepted);
                  check(accepted);
                  if (current !== generation) throw Error("REVOKED");
                  return result;
                } finally {
                  navigating = false;
                  verify();
                }
              }
            : (hit) => {
                check(hit);
                try {
                  return original(hit);
                } finally {
                  verify();
                }
              },
        }
      : {}),
    revoke() {
      retire();
      session.revoke();
    },
    close() {
      retire();
      if (asyncOriginal) {
        session.revoke();
        return session.exited;
      }
      return session.close();
    },
    cancel() {
      if (asyncOriginal) clear();
      const cancelled = session.cancel();
      if (cancelled) retire();
      return cancelled;
    },
    async search(query) {
      if (retired) throw Error("REVOKED");
      clear();
      verify();
      const current = generation;
      const result = await session.search(query).finally(verify);
      if (retired || (asyncOriginal && current !== generation)) throw Error("REVOKED");
      if (original) latest = structuredClone(result.hits);
      return result;
    },
  };
}
