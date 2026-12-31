import { buildLexicalView, sourceDigest } from "../../core/lexical.mjs";
import { PropertyQueryError, isPropertyCode } from "../../core/property-query.mjs";
import { fixtureReader } from "../fixture-search.mjs";
import {
  FIXTURES,
  MAX_RESPONSE_BYTES,
  MAX_SOURCE_BYTES,
  VERSION,
  checkedFixtureRoot,
  responseError,
  sizeWithin,
  validRequest,
} from "../fixture-child-protocol.mjs";

function openFixtureView(root, scope) {
  const read = fixtureReader(root);
  const entries = Object.entries(FIXTURES).map(([id, value]) => ({ id, scope: value.scope }));
  return buildLexicalView(
    entries,
    (id) => {
      const bytes = read(id, MAX_SOURCE_BYTES);
      if (sourceDigest(bytes) !== FIXTURES[id].revision) throw Error("invalid-frozen-fixture");
      return bytes;
    },
    (entry) => entry.scope === scope,
  );
}

// Common dispatcher for an already admitted, owned channel. This is not a
// launcher or runtime admission boundary. The caller supplies the read view.
function workerError(message, error, allowSelection) {
  const propertyError =
    allowSelection &&
    message.op === "search" &&
    message.input.predicate?.type === "auto" &&
    error instanceof PropertyQueryError &&
    isPropertyCode(error.message);
  return propertyError || error?.message === "RESULT_LIMIT" ? error.message : "BAD_REQUEST";
}

function firstCounted(mark, id, selection) {
  if (
    mark &&
    id === 1 &&
    selection?.count === true &&
    selection.kind === "sources" &&
    selection.offset === 0
  )
    return mark;
}

export function bindTrustedReadWorker(
  channel,
  runtime,
  open,
  suppliedView,
  resultFields,
  markdownOriginal,
  allowSelection = false,
  mark,
) {
  try {
    let view = suppliedView;
    let last = 0;
    let closing = false;
    channel.on("disconnect", () => {
      markdownOriginal?.clear();
      view?.close();
    });
    function respond(message, id) {
      try {
        // Startup deliberately performs no source reads. Only a valid search on a ready
        // channel can materialize the already selected synthetic scope.
        view ??= open();
        if (message.op === "original") {
          const payload = markdownOriginal.resolve(message.input);
          const fields = typeof payload === "string" ? { raw: payload } : { target: payload };
          channel.send({ v: VERSION, id, ok: true, ...fields });
          return;
        }
        const { term, predicate, limit, selection } = message.input;
        const measured = firstCounted(mark, id, selection);
        measured?.("submit");
        const result = allowSelection
          ? view.search(term, predicate, limit, selection)
          : view.search(term, predicate, limit);
        measured?.("search");
        const reply = { v: VERSION, id, ok: true, ...resultFields(result) };
        if (!sizeWithin(reply, MAX_RESPONSE_BYTES))
          throw Error(allowSelection ? "RESULT_LIMIT" : "BAD_REQUEST");
        markdownOriginal?.accept(result.hits);
        channel.send(reply);
      } catch (error) {
        markdownOriginal?.clear();
        channel.send(responseError(id, workerError(message, error, allowSelection)));
      }
    }
    channel.on("message", (message) => {
      if (closing) return;
      const id = Number.isSafeInteger(message?.id) && message.id > 0 ? message.id : 0;
      if (message?.op === "search") markdownOriginal?.clear();
      if (
        !(validRequest(message, allowSelection) || markdownOriginal?.validRequest(message)) ||
        id <= last
      ) {
        mark = undefined;
        channel.send(responseError(id, "BAD_REQUEST"));
        return;
      }
      last = id;
      if (message.op === "close") {
        // Closing is terminal on receipt, not after the asynchronous ACK flush.
        closing = true;
        markdownOriginal?.clear();
        channel.send({ v: VERSION, id, ok: true, closed: true }, () => channel.disconnect());
        return;
      }
      respond(message, id);
      mark = undefined;
    });
    channel.send({ v: VERSION, id: 0, ok: true, ready: true, ...runtime });
    mark?.("ready");
  } catch {
    suppliedView?.close();
    channel.send(responseError(0, "BAD_REQUEST"), () => channel.disconnect());
  }
}

// Used by the pinned executable and test-only generic runtime peer. Not an entry point.
export function bindTrustedFixtureWorker(
  channel,
  root,
  scope,
  runtime,
  suppliedView,
  resultFields = (hits) => ({ hits }),
) {
  let directory;
  try {
    if (!["public", "restricted"].includes(scope)) throw Error("invalid-fixture-scope");
    directory = checkedFixtureRoot(root);
  } catch {
    suppliedView?.close();
    channel.send(responseError(0, "BAD_REQUEST"), () => channel.disconnect());
    return;
  }
  bindTrustedReadWorker(
    channel,
    runtime,
    () => openFixtureView(directory, scope),
    suppliedView,
    resultFields,
  );
}
