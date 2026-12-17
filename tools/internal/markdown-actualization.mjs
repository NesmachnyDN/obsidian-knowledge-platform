import { MARKDOWN_COORDINATES, MAX_MARKDOWN_BATCH } from "../../core/source-coordinates.mjs";

function invalidated(error, current) {
  return !current() && error?.message === "REVOKED";
}

// The caller supplies an already-owned asynchronous maintenance boundary.
// Do not treat a Promise wrapper around synchronous I/O as thread offload.
export function bindMarkdownActualization(operations, coordinates = MARKDOWN_COORDINATES) {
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
        if (operations.verifyAsync) await operations.verifyAsync();
        else await operations.verify();
        if (!current()) return false;
        if (!full && pending.size) {
          const result = await operations.selected([...pending], current);
          if (!current()) return false;
          if (result.status === "reconciliation-required") requireFull();
          else if (result.status === "updated") pending.clear();
          else throw Error("BAD_RESPONSE");
        }
        if (!full) return true;
        if (!allowFull) return false;
        await operations.reconcile(current);
        if (!current()) return false;
        full = false;
        return true;
      } catch (error) {
        requireFull();
        if (invalidated(error, current)) return false;
        throw error;
      } finally {
        busy = false;
        settled.resolve();
      }
    },
    close() {
      closed = true;
      requireFull();
      return (closing ??= idle.then(() => operations.close()));
    },
  };
}
