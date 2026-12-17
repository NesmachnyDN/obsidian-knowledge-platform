import { MARKDOWN_COORDINATES, MAX_MARKDOWN_BATCH } from "../../core/source-coordinates.mjs";

function invalidated(error, current) {
  return !current() && error?.message === "REVOKED";
}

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
    report(closed ? "unavailable" : "stale");
    return false;
  }
  function checked() {
    report("checked");
    return true;
  }
  function acceptSelected(result) {
    if (result.status === "reconciliation-required") requireFull();
    else if (result.status === "updated") pending.clear();
    else throw Error("BAD_RESPONSE");
  }
  function reportFailure(at) {
    report(closed ? "unavailable" : generation !== at ? "stale" : "failed");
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
      const current = () =>
        !closed && generation === at && (admitted === undefined || admitted() === true);
      try {
        if (full || pending.size) report("checking");
        if (operations.verifyAsync) await operations.verifyAsync();
        else await operations.verify();
        if (!current()) return incomplete();
        if (!full && pending.size) {
          const result = await operations.selected([...pending], current);
          if (!current()) return incomplete();
          acceptSelected(result);
        }
        if (!full) return checked();
        if (!allowFull) return incomplete();
        await operations.reconcile(current);
        if (!current()) return incomplete();
        full = false;
        return checked();
      } catch (error) {
        requireFull();
        if (invalidated(error, current)) return incomplete();
        reportFailure(at);
        throw error;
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
