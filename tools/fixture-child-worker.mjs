import { buildLexicalView, sourceDigest } from "../core/lexical.mjs";
import { fixtureReader } from "./fixture-search.mjs";
import {
  FIXTURES,
  MAX_RESPONSE_BYTES,
  MAX_SOURCE_BYTES,
  RUNTIME,
  VERSION,
  checkedFixtureRoot,
  responseError,
  sizeWithin,
  validRequest,
} from "./fixture-child-protocol.mjs";

function boot(root, scope) {
  if (process.versions.node !== RUNTIME.node || process.versions.sqlite !== RUNTIME.sqlite)
    return process.send(responseError(0, "INCOMPATIBLE"), () => process.disconnect());
  try {
    if (!["public", "restricted"].includes(scope)) throw Error("invalid-fixture-scope");
    const read = fixtureReader(checkedFixtureRoot(root));
    const entries = Object.entries(FIXTURES).map(([id, value]) => ({ id, scope: value.scope }));
    const view = buildLexicalView(
      entries,
      (id) => {
        const bytes = read(id, MAX_SOURCE_BYTES);
        if (sourceDigest(bytes) !== FIXTURES[id].revision) throw Error("invalid-frozen-fixture");
        return bytes;
      },
      (entry) => entry.scope === scope,
    );
    let last = 0;
    process.on("disconnect", () => view.close());
    process.on("message", (message) => {
      const id = Number.isSafeInteger(message?.id) && message.id > 0 ? message.id : 0;
      if (!validRequest(message) || id <= last) {
        process.send(responseError(id, "BAD_REQUEST"));
        return;
      }
      last = id;
      if (message.op === "close") {
        process.send({ v: VERSION, id, ok: true, closed: true }, () => process.disconnect());
        return;
      }
      try {
        const { term, predicate, limit } = message.input;
        const hits = view.search(term, predicate, limit);
        const reply = { v: VERSION, id, ok: true, hits };
        process.send(
          sizeWithin(reply, MAX_RESPONSE_BYTES) ? reply : responseError(id, "BAD_REQUEST"),
        );
      } catch {
        process.send(responseError(id, "BAD_REQUEST"));
      }
    });
    process.send({ v: VERSION, id: 0, ok: true, ready: true, ...RUNTIME });
  } catch {
    process.send(responseError(0, "BAD_REQUEST"), () => process.disconnect());
  }
}

// Never use this worker as a normal CLI, daemon or network consumer.
if (!process.send || process.argv.length !== 4) process.exitCode = 1;
else boot(process.argv[2], process.argv[3]);
