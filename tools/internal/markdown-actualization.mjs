import { MARKDOWN_COORDINATES, MAX_MARKDOWN_BATCH } from "../../core/source-coordinates.mjs";
import { MD_SCALE_PROFILE } from "../../core/extraction-profile.mjs";
import { isReconciliationRequired } from "./markdown-maintenance-protocol.mjs";

// The caller supplies an already-owned asynchronous maintenance boundary.
// Do not treat a Promise wrapper around synchronous I/O as thread offload.
export function bindMarkdownActualization(
  operations,
  coordinates = MARKDOWN_COORDINATES,
  report = () => {},
) {
  let full = true,
    busy = false,
    closed = false,
    generation = 0;
  const pending = new Set();
  let idle = Promise.resolve(),
    closing;
  function requireFull() {
    pending.clear();
    full = true;
  }
  function incomplete() {
    // Losing the caller during a verification-only flush creates no work.
    // Preserve the last observation (including an admission failure).
    if (closed) report("unavailable");
    else if (full || pending.size) report("stale");
    return false;
  }
  function checked(observation) {
    if (operations.cataloguedCount)
      report(
        "checked",
        operations.cataloguedCount(),
        observation,
        operations.checkedIndexBytes?.(),
      );
    else report("checked");
    return true;
  }
  function fullObservation(receipt) {
    return {
      kind: "full",
      at: Date.now(),
      outcomes: receipt?.outcomes,
      oversized: receipt?.oversized,
      ...(operations.profile ? { unsupported: receipt?.unsupported } : {}),
    };
  }
  function extractionFailed(count, kind) {
    requireFull();
    report("failed", undefined, { kind, failed: count });
    return false;
  }
  function acceptFull(receipt) {
    if (operations.profile === MD_SCALE_PROFILE) {
      if (isReconciliationRequired(receipt)) return incomplete();
      if (receipt?.outcomes?.failed) return extractionFailed(receipt.outcomes.failed, "full");
    }
    full = false;
    return checked(fullObservation(receipt));
  }
  function acceptSelected(result) {
    if (operations.profile === MD_SCALE_PROFILE && result.status === "failed")
      return extractionFailed(result.failed, "selected");
    if (result.status === "reconciliation-required") {
      requireFull();
      return undefined;
    }
    if (result.status !== "updated") throw Error("BAD_RESPONSE");
    pending.clear();
    return { kind: "selected", at: Date.now(), changes: result.changes };
  }
  function failed(error, at, current, verified) {
    requireFull();
    const revoked = error?.message === "REVOKED";
    const cancelled = !current() && revoked;
    // Verification has no caller predicate. A refusal there is authority
    // loss even when the caller also cancelled during the check.
    if (closed || (revoked && (!verified || !cancelled))) report("unavailable");
    else report(cancelled || generation !== at ? "stale" : "failed");
    if (cancelled) return false;
    throw error;
  }
  report("pending");
  return {
    hint(event, path) {
      generation++;
      if (
        closed ||
        busy ||
        event !== "modify" ||
        !coordinates.path(path) ||
        (pending.size === MAX_MARKDOWN_BATCH && !pending.has(path))
      )
        requireFull();
      else if (!full) pending.add(path);
      if (!closed) report("stale");
      return full;
    },
    async flush(allowFull, admitted) {
      if (closed || busy) throw Error("REVOKED");
      busy = true;
      const settled = Promise.withResolvers();
      idle = settled.promise;
      const at = generation;
      let verified = false;
      const current = () =>
        !closed && generation === at && (admitted === undefined || admitted() === true);
      try {
        if (full || pending.size) report("checking");
        if (operations.verifyAsync) await operations.verifyAsync();
        else await operations.verify();
        verified = true;
        if (!current()) return incomplete();
        let observation;
        if (!full && pending.size) {
          const result = await operations.selected([...pending], current);
          if (!current()) return incomplete();
          observation = acceptSelected(result);
          if (observation === false) return false;
        }
        if (!full) return checked(observation);
        if (!allowFull) return incomplete();
        const receipt = await operations.reconcile(current);
        if (!current()) return incomplete();
        return acceptFull(receipt);
      } catch (error) {
        return failed(error, at, current, verified);
      } finally {
        busy = false;
        settled.resolve();
      }
    },
    close() {
      closed = true;
      requireFull();
      report("unavailable");
      return (closing ??= idle.then(() => operations.close()));
    },
  };
}
