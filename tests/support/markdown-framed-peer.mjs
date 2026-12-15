import { EventEmitter } from "node:events";
import { Transform } from "node:stream";
import {
  actualRuntime,
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
} from "../../tools/fixture-child-protocol.mjs";
import { fixturePipe } from "../../tools/internal/fixture-stdio-channel.mjs";
import {
  bindMarkdownObservedChild,
  bindNamedMixedObservedChild,
} from "../../tools/internal/markdown-observed-session.mjs";
import { bindMarkdownReadChannel } from "../../tools/internal/markdown-read-channel.mjs";
import {
  bindMarkdownPilotAuthority,
  bindNamedMixedPilotAuthority,
} from "../../tools/markdown-pilot.mjs";

// Owned, in-memory framed streams with asynchronous delivery. No child
// executable, runtime qualification or Obsidian registration is implied.
export function markdownFramedPeer(t, f, mode, workerMode) {
  const child = new EventEmitter();
  let beforeReply = () => {};
  const stream = (before) =>
    new Transform({
      highWaterMark: MAX_RESPONSE_BYTES + 8,
      transform(chunk, _encoding, callback) {
        setImmediate(() => {
          try {
            before();
            callback(null, chunk);
          } catch (error) {
            callback(error);
          }
        });
      },
    });
  child.stdin = stream(() => {});
  child.stdout = stream(() => beforeReply());
  const worker = fixturePipe(child.stdin, child.stdout, MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    worker.disconnect();
    child.stdin.destroy();
    child.stdout.destroy();
    child.emit("close");
  };
  child.kill = close;
  worker.on("disconnect", () => setImmediate(close));
  t.after(close);
  const mixed = mode === "named-mixed";
  const binding = mixed ? bindNamedMixedPilotAuthority(f.root) : bindMarkdownPilotAuthority(f.root);
  const options = { expectedRuntime: actualRuntime() };
  const session = mixed
    ? bindNamedMixedObservedChild(child, binding, options)
    : bindMarkdownObservedChild(child, binding, options, mode);
  t.after(binding.close);
  bindMarkdownReadChannel(worker, f.root, workerMode);
  return {
    session,
    onReply(fn) {
      beforeReply = fn;
    },
  };
}
