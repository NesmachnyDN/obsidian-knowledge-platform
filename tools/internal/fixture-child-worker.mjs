import { buildLexicalView, sourceDigest } from "../../core/lexical.mjs";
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
export function bindTrustedReadWorker(channel, runtime, open, suppliedView, resultFields) {
  try {
    let view = suppliedView;
    let last = 0;
    let closing = false;
    channel.on("disconnect", () => view?.close());
    channel.on("message", (message) => {
      if (closing) return;
      const id = Number.isSafeInteger(message?.id) && message.id > 0 ? message.id : 0;
      if (!validRequest(message) || id <= last) {
        channel.send(responseError(id, "BAD_REQUEST"));
        return;
      }
      last = id;
      if (message.op === "close") {
        // Closing is terminal on receipt, not after the asynchronous ACK flush.
        closing = true;
        channel.send({ v: VERSION, id, ok: true, closed: true }, () => channel.disconnect());
        return;
      }
      try {
        // Startup deliberately performs no source reads. Only a valid search on a ready
        // channel can materialize the already selected synthetic scope.
        view ??= open();
        const { term, predicate, limit } = message.input;
        const result = view.search(term, predicate, limit);
        const reply = { v: VERSION, id, ok: true, ...resultFields(result) };
        channel.send(
          sizeWithin(reply, MAX_RESPONSE_BYTES) ? reply : responseError(id, "BAD_REQUEST"),
        );
      } catch {
        channel.send(responseError(id, "BAD_REQUEST"));
      }
    });
    channel.send({ v: VERSION, id: 0, ok: true, ready: true, ...runtime });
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
