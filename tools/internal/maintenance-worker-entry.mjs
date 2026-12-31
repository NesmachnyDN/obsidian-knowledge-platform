import { ordinaryRoot } from "./ordinary-grant.mjs";
import {
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
  supportedRuntime,
  validMarkdownPilotRoot,
} from "../fixture-child-protocol.mjs";
import { encodeFrame, frameReader } from "./fixture-stdio-frames.mjs";
import { validCopiedDiscovery, validWriteBarrier } from "./markdown-maintenance-protocol.mjs";

// Ordinary requests require EOF. A copied discovery can begin read-only on
// its first frame, but authorization requires an exact second frame and EOF.
// The trusted caller fixes the executor before any frame is read.
export function serveMaintenance(root, execute, ordinary = false, discovery, project) {
  const { stdin: input, stdout: output } = process;
  let request,
    received = 0,
    finished = false,
    failed = false;
  let reader;
  function invalidTail() {
    reader?.end();
    return failed || input.readableLength > 0;
  }
  function checkFrames() {
    if (invalidTail()) throw Error("BAD_REQUEST");
  }
  function finish(reply) {
    if (finished) return;
    finished = true;
    if (discovery) {
      if (invalidTail()) reply = { error: "BAD_REQUEST" };
      input.destroy();
    }
    const frame = encodeFrame(reply, MAX_RESPONSE_BYTES);
    output.end(project ? project(frame, reply) : frame);
  }
  if (!supportedRuntime()) {
    finish({ error: "INCOMPATIBLE" });
    input.destroy();
  } else if (ordinary ? !ordinaryRoot(root) : !validMarkdownPilotRoot(root)) {
    finish({ error: "BAD_REQUEST" });
    input.destroy();
  } else {
    let permission, approval, started;
    async function run(retire) {
      try {
        if (retire) await Promise.resolve();
        if (failed) throw Error("BAD_REQUEST");
        finish(await execute(root, request, retire, retire && checkFrames));
      } catch {
        finish({ error: "MAINTENANCE_FAILED" });
      }
    }
    function requestWrite() {
      checkFrames();
      if (failed || permission || approval || input.readableEnded) throw Error("BAD_REQUEST");
      permission = Promise.withResolvers();
      output.write(encodeFrame({ op: "write", token: request.token }, MAX_RESPONSE_BYTES));
      return permission.promise;
    }
    reader = frameReader(
      MAX_REQUEST_BYTES,
      (value) => {
        if (request !== undefined) {
          if (!permission || approval || !validWriteBarrier(value, request.token)) failed = true;
          else approval = true;
          return;
        }
        request = value;
        if (discovery && validCopiedDiscovery(value)) {
          request = { op: "reconcile", token: value.token };
          started = true;
          void run(requestWrite);
        }
      },
      () => {
        failed = true;
      },
    );
    input.on("data", (chunk) => {
      received += chunk.length;
      if (received > (started ? 2 : 1) * (MAX_REQUEST_BYTES + 4)) {
        failed = true;
        permission?.reject(Error("BAD_REQUEST"));
        finish({ error: "BAD_REQUEST" });
        input.destroy();
      } else {
        reader.push(chunk);
        if (failed && started) {
          permission?.reject(Error("BAD_REQUEST"));
          finish({ error: "BAD_REQUEST" });
        }
      }
    });
    input.on("error", () => {
      failed = true;
      permission?.reject(Error("BAD_REQUEST"));
    });
    input.on("end", async () => {
      reader.end();
      if (permission) {
        if (failed || !approval) permission.reject(Error("BAD_REQUEST"));
        else permission.resolve();
      } else if (failed || request === undefined) finish({ error: "BAD_REQUEST" });
      else if (!started) await run();
    });
  }
}
