import { isDeepStrictEqual } from "node:util";
import { COPIED_CORPUS_PROFILE } from "../../core/source-coordinates.mjs";
import { isPropertyCode } from "../../core/property-query.mjs";
import { exact, validSearch, validRequest, VERSION } from "../fixture-child-protocol.mjs";

// IPC query snapshots admit data fields only; do not normalize getters,
// non-enumerable aliases, symbols or serialization hooks into valid requests.
function dataFields(value, fields) {
  return (
    exact(value, fields) &&
    Reflect.ownKeys(value).length === fields.length &&
    fields.every((key) => Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), "value"))
  );
}

function snapshotSearch(query, allowSelection) {
  const fields = ["term", "predicate", "limit"];
  const selected = allowSelection && dataFields(query, [...fields, "selection"]);
  const selection = selected ? query.selection : undefined;
  if (
    (!selected && !dataFields(query, fields)) ||
    (selected &&
      ![
        ["kind"],
        ["kind", "offset"],
        ["kind", "sourceId", "offset"],
        ["kind", "offset", "count"],
        ["kind", "sourceId", "offset", "count"],
      ].some((keys) => dataFields(selection, keys))) ||
    (query.predicate !== null && !dataFields(query.predicate, ["key", "type", "value"])) ||
    !validSearch(query, allowSelection)
  )
    throw Error("BAD_REQUEST");
  const { term, predicate, limit } = query;
  const input = {
    term,
    predicate:
      predicate === null
        ? null
        : { key: predicate.key, type: predicate.type, value: predicate.value },
    limit,
    ...(selected ? { selection: structuredClone(selection) } : {}),
  };
  if (
    !validRequest({ v: VERSION, id: Number.MAX_SAFE_INTEGER, op: "search", input }, allowSelection)
  )
    throw Error("BAD_REQUEST");
  return input;
}

// A delivery and navigation guard for an already-owned framed session.
// This does not admit a runtime or establish transport authenticity.
// The asynchronous host guard owns at most one operation including verification.
// Child exit is not complete host retirement until that operation settles.
function operationSlot(enabled, retired) {
  let pending;
  return {
    settled: () => pending?.promise,
    reserve() {
      if (!enabled) return () => {};
      if (retired()) throw Error("REVOKED");
      if (pending) throw Error("BUSY");
      const settled = Promise.withResolvers();
      pending = settled;
      return () => {
        pending = undefined;
        settled.resolve();
      };
    },
  };
}

function guardAuthority(binding, retired, revoke) {
  // Keep the refusal through the final original check, even if dismissal
  // races it. Never propagate the verifier's own error or private details.
  let refusal;
  function failed() {
    refusal = Error("REVOKED", { cause: "AUTHORITY" });
    revoke();
    throw refusal;
  }
  function checkActive() {
    if (retired()) throw refusal ?? Error("REVOKED");
  }
  return {
    verify() {
      try {
        binding.verify();
      } catch {
        failed();
      }
    },
    async verifyAsync(hits) {
      checkActive();
      try {
        if (hits && binding.verifyHits) await binding.verifyHits(hits);
        else await binding.verifyAsync();
      } catch {
        failed();
      }
      checkActive();
    },
  };
}

function allowedFilterError(asyncAuthority, request, error) {
  return asyncAuthority && request.predicate?.type === "auto" && isPropertyCode(error?.message);
}

function createSearch({
  session,
  binding,
  asyncAuthority,
  slot,
  clear,
  current,
  verify,
  verifyAsync,
  trial,
  retired,
  accept,
}) {
  return async function search(query, admitted) {
    if (retired()) throw Error("REVOKED");
    const release = slot.reserve();
    trial?.begin("precheck");
    try {
      const at = clear();
      // The asynchronous authority boundary must not permit mutation of the
      // request or late dispatch after an intervening cancel/revoke.
      const request = asyncAuthority
        ? snapshotSearch(query, binding.profile === COPIED_CORPUS_PROFILE)
        : query;
      if (asyncAuthority) {
        await verifyAsync();
        current(at, admitted);
      } else verify();
      trial?.step("precheck", "rpc");
      let result, filterError;
      try {
        result = await session.search(request);
      } catch (error) {
        if (!allowedFilterError(asyncAuthority, request, error)) throw error;
        filterError = error;
      } finally {
        trial?.step("rpc", "hitVerification");
        if (asyncAuthority) await verifyAsync(result?.hits);
        else verify();
      }
      current(at, admitted);
      if (filterError) throw filterError;
      trial?.end("hitVerification");

      accept(result);
      return result;
    } finally {
      release();
    }
  };
}

export function bindObservedSession(
  session,
  binding,
  sourceRoot,
  scope,
  original,
  asyncOriginal = false,
  asyncAuthority = false,
  trial,
) {
  let retired = false;
  let latest = [];
  let generation = 0;
  let navigating = false;
  const slot = operationSlot(asyncAuthority, () => retired);
  if (asyncAuthority && (!asyncOriginal || typeof binding.verifyAsync !== "function"))
    throw Error("INCOMPATIBLE");
  function clear() {
    latest = [];
    return ++generation;
  }
  function retire() {
    trial?.invalidate();
    retired = true;
    clear();
  }
  const exited = asyncAuthority
    ? session.exited.then(async () => {
        retire();
        await slot.settled();
      })
    : session.exited;
  if (!asyncAuthority) void exited.then(retire);
  function current(at, admitted = () => true) {
    const valid = () => !retired && !session.failed?.() && (!asyncOriginal || generation === at);
    if (!valid() || (asyncAuthority && (!admitted() || !valid()))) throw Error("REVOKED");
  }
  function revoke() {
    retire();
    session.revoke();
  }
  const { verify, verifyAsync } = guardAuthority(binding, () => retired, revoke);
  function checkHit(hit) {
    if (!latest.some((row) => isDeepStrictEqual(row, hit))) throw Error("MISMATCH");
  }
  function check(hit) {
    if (retired) throw Error("REVOKED");
    verify();
    checkHit(hit);
  }
  const search = createSearch({
    session,
    binding,
    asyncAuthority,
    slot,
    clear,
    current,
    verify,
    verifyAsync,
    trial,
    retired: () => retired,
    accept(result) {
      if (original) latest = structuredClone(result.hits);
    },
  });
  return {
    ...session,
    exited,
    sourceRoot,
    scope,
    ...(original
      ? {
          original: asyncOriginal
            ? async (hit, admitted) => {
                const release = slot.reserve();
                try {
                  const accepted = structuredClone(hit);
                  const at = generation;
                  if (asyncAuthority) {
                    await verifyAsync();
                    current(at, admitted);
                    checkHit(accepted);
                  } else check(accepted);
                  if (navigating) throw Error("BUSY");
                  navigating = true;
                  let result;
                  try {
                    result = await original(accepted);
                    if (asyncAuthority) {
                      await verifyAsync();
                      current(at, admitted);
                      checkHit(accepted);
                    } else check(accepted);
                    current(at);
                  } finally {
                    navigating = false;
                    if (asyncAuthority) await verifyAsync();
                    else verify();
                  }
                  if (asyncAuthority) current(at, admitted);
                  return result;
                } finally {
                  release();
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
    revoke,
    close() {
      retire();
      if (asyncOriginal) {
        session.revoke();
        return exited;
      }
      return session.close();
    },
    cancel() {
      trial?.invalidate();
      if (asyncOriginal) clear();
      const cancelled = session.cancel();
      if (cancelled) retire();
      return cancelled;
    },
    search,
  };
}
