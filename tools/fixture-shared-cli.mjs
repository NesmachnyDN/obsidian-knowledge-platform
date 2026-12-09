import { readSharedFixtureView } from "../core/shared-fixture-view.mjs";
import { MAX_REQUEST_BYTES, VERSION, validRequest } from "./fixture-child-protocol.mjs";
import { collect } from "./fixture-search.mjs";
import { scratchDatabase, sharedFixtureBinding } from "./internal/shared-fixture-bootstrap.mjs";

try {
  if (process.argv.length !== 3) throw Error();
  const binding = sharedFixtureBinding(process.argv[2]);
  const input = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(collect(0, MAX_REQUEST_BYTES)),
  );
  if (!validRequest({ v: VERSION, id: 1, op: "search", input })) throw Error();
  const view = readSharedFixtureView(scratchDatabase, binding);
  try {
    const hits = view.search(input.term, input.predicate, input.limit);
    process.stdout.write(JSON.stringify(hits) + "\n");
  } finally {
    view.close();
  }
} catch {
  process.stderr.write("Shared synthetic read refused.\n");
  process.exitCode = 1;
}
