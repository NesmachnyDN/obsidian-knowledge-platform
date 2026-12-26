import { ordinaryRoot } from "./ordinary-grant.mjs";
import {
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
  supportedRuntime,
  validMarkdownPilotRoot,
} from "../fixture-child-protocol.mjs";
import { encodeFrame, frameReader } from "./fixture-stdio-frames.mjs";

// One request, admitted only after EOF. No source work for malformed/extra frames.
// The trusted caller fixes the executor before any frame is read.
export function serveMaintenance(root, execute, ordinary = false) {
  let request,
    received = 0,
    finished = false,
    failed = false;
  function finish(reply) {
    if (finished) return;
    finished = true;
    process.stdout.end(encodeFrame(reply, MAX_RESPONSE_BYTES));
  }
  if (!supportedRuntime()) {
    finish({ error: "INCOMPATIBLE" });
    process.stdin.destroy();
  } else if (ordinary ? !ordinaryRoot(root) : !validMarkdownPilotRoot(root)) {
    finish({ error: "BAD_REQUEST" });
    process.stdin.destroy();
  } else {
    const reader = frameReader(
      MAX_REQUEST_BYTES,
      (value) => {
        if (request !== undefined) failed = true;
        request = value;
      },
      () => {
        failed = true;
      },
    );
    process.stdin.on("data", (chunk) => {
      received += chunk.length;
      if (received > MAX_REQUEST_BYTES + 4) {
        failed = true;
        finish({ error: "BAD_REQUEST" });
        process.stdin.destroy();
      } else reader.push(chunk);
    });
    process.stdin.on("error", () => {
      failed = true;
    });
    process.stdin.on("end", async () => {
      reader.end();
      if (failed || request === undefined) return finish({ error: "BAD_REQUEST" });
      try {
        const result = execute(root, request);
        finish(result instanceof Promise ? await result : result);
      } catch {
        finish({ error: "MAINTENANCE_FAILED" });
      }
    });
  }
}
