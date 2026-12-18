import { EventEmitter } from "node:events";
import { frameReader, encodeFrame } from "./fixture-stdio-frames.mjs";

// Plumbing only. This owns its anonymous streams, not a TCP socket or public IPC endpoint.
export function fixturePipe(input, output, readLimit, writeLimit, allowBackpressure = false) {
  const events = new EventEmitter();
  let active = true;
  let writing = false;
  function fault() {
    if (!active) return;
    disconnect();
    events.emit("message", null);
  }
  const framing = frameReader(
    readLimit,
    (message) => {
      if (active) events.emit("message", message);
    },
    fault,
  );
  function disconnect(eof = false) {
    if (!active) return;
    active = false;
    framing.fail();
    input.destroy();
    output.end();
    events.emit("disconnect", eof);
  }
  function send(message, flushed) {
    if (!active || writing) {
      fault();
      return;
    }
    try {
      writing = true;
      const frame = encodeFrame(message, writeLimit);
      const accepted = output.write(frame, (error) => {
        writing = false;
        if (error) fault();
        else if (active) flushed?.();
      });
      if (!accepted && !allowBackpressure) fault();
      // A false write return is backpressure, not failure. Keep the single
      // bounded frame outstanding until its callback; a second send faults.
    } catch {
      fault();
    }
  }
  input.on("data", framing.push);
  input.on("error", fault);
  input.on("end", () => {
    framing.end();
    // A truncated frame already disconnected through fault() and emits null.
    disconnect(true);
  });
  output.on("error", fault);
  return Object.assign(events, { send, disconnect });
}
