import { MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES, VERSION } from "../fixture-child-protocol.mjs";
import { bindTrustedFixtureWorker } from "./fixture-child-worker.mjs";
import { fixturePipe } from "./fixture-stdio-channel.mjs";

export function serveFramedFixtures(
  input,
  output,
  root,
  scope,
  runtime,
  isCompatible,
  open,
  resultFields,
  allowBackpressure = false,
) {
  const channel = fixturePipe(
    input,
    output,
    MAX_REQUEST_BYTES,
    MAX_RESPONSE_BYTES,
    allowBackpressure,
  );
  if (!isCompatible) {
    channel.send({ v: VERSION, id: 0, ok: false, error: "INCOMPATIBLE" }, channel.disconnect);
    return;
  }
  try {
    bindTrustedFixtureWorker(channel, root, scope, runtime, open?.(), resultFields);
  } catch {
    channel.send({ v: VERSION, id: 0, ok: false, error: "BAD_REQUEST" }, channel.disconnect);
  }
}
