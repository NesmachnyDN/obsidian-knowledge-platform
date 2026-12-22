import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { Transform } from "node:stream";
import {
  actualRuntime,
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
} from "../../tools/fixture-child-protocol.mjs";
import { MAX_ORIGINAL_REPLY_BYTES } from "../../tools/internal/markdown-original-protocol.mjs";
import { encodeFrame } from "../../tools/internal/fixture-stdio-frames.mjs";
import { fixturePipe } from "../../tools/internal/fixture-stdio-channel.mjs";
import {
  bindMarkdownObservedChild,
  bindNamedMixedObservedChild,
} from "../../tools/internal/markdown-observed-session.mjs";
import { bindMarkdownReadChannel } from "../../tools/internal/markdown-read-channel.mjs";
import { bindSerializedPortablePilot } from "../../tools/internal/portable-markdown-pilot.mjs";
import {
  bindMarkdownPilotAuthority,
  bindCandidateMixedPilotAuthority,
  bindNamedMixedPilotAuthority,
  refreshChangedMarkdown,
} from "../../tools/markdown-pilot.mjs";
import { PRACTICAL_COORDINATES } from "../../core/source-coordinates.mjs";
import { bindNamedPilotAuthority } from "../../tools/internal/named-pilot-authority.mjs";
import {
  searchEnvelope,
  isNamedMixedSearchMode,
  isCandidateMixedSearchMode,
  isPracticalSearchMode,
} from "../../tools/internal/mixed-pilot-mode.mjs";
import { fixture } from "./markdown-pilot.mjs";
import { connectDesktop, maintenance } from "./pilot-host-harness.mjs";

function assertSingleFrame(chunk) {
  if (chunk.length < 4 || chunk.readUInt32BE() !== chunk.length - 4)
    throw Error("expected-single-test-frame");
}

// Owned, in-memory framed streams with asynchronous delivery. No child
// executable, runtime qualification or Obsidian registration is implied.
export function markdownFramedPeer(t, f, mode, workerMode, asyncAuthority = false) {
  const child = new EventEmitter();
  const practical = isPracticalSearchMode(mode);
  const candidate = isCandidateMixedSearchMode(mode);
  const mixed = isNamedMixedSearchMode(mode);
  const ownedOriginal = mixed || asyncAuthority;
  const replyLimit = ownedOriginal ? MAX_ORIGINAL_REPLY_BYTES : MAX_RESPONSE_BYTES;
  let beforeReply = () => {};
  let mapReply;
  let held;
  const stream = (before) =>
    new Transform({
      highWaterMark: replyLimit + 8,
      transform(chunk, _encoding, callback) {
        setImmediate(() => {
          try {
            callback(null, before(chunk) ?? chunk);
          } catch (error) {
            callback(error);
          }
        });
      },
    });
  child.stdin = stream(() => {});
  child.stdout = stream((chunk) => {
    beforeReply();
    if (held && requests.at(-1) === held.op) {
      held.resolve();
      held = undefined;
      return Buffer.alloc(0);
    }
    if (mapReply) {
      assertSingleFrame(chunk);
      return encodeFrame(mapReply(JSON.parse(chunk.subarray(4).toString("utf8"))), replyLimit);
    }
  });
  const worker = fixturePipe(child.stdin, child.stdout, MAX_REQUEST_BYTES, replyLimit);
  const requests = [];
  worker.on("message", (message) => requests.push(message?.op));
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
  const onDisconnect = () => setImmediate(close);
  worker.on("disconnect", onDisconnect);
  t.after(close);
  const binding = practical
    ? bindNamedPilotAuthority(f.root, undefined, PRACTICAL_COORDINATES, searchEnvelope(mode))
    : candidate
      ? bindCandidateMixedPilotAuthority(f.root)
      : mixed
        ? bindNamedMixedPilotAuthority(f.root)
        : bindMarkdownPilotAuthority(f.root);
  const options = { expectedRuntime: actualRuntime() };
  const session = mixed
    ? bindNamedMixedObservedChild(
        child,
        binding,
        options,
        asyncAuthority,
        mode.endsWith("-verified") ? "verified" : "strict",
        searchEnvelope(mode) ?? (practical ? "candidate-v8" : candidate),
      )
    : bindMarkdownObservedChild(child, binding, options, mode, ownedOriginal, asyncAuthority);
  t.after(binding.close);
  bindMarkdownReadChannel(
    worker,
    f.root,
    workerMode,
    candidate || practical ? binding.token : undefined,
    ownedOriginal,
  );
  return {
    session,
    binding,
    requests,
    holdVerification(at) {
      const verify = binding.verifyAsync;
      const entered = Promise.withResolvers(),
        release = Promise.withResolvers();
      let checks = 0;
      binding.verifyAsync = async () => {
        if (++checks === at) {
          entered.resolve();
          await release.promise;
        }
        await verify();
      };
      return { entered: entered.promise, release: release.resolve };
    },
    holdReply(op) {
      held = { op, ...Promise.withResolvers() };
      return held.promise;
    },
    async endReplies() {
      if (child.stdout.readableEnded) return;
      const ended = once(child.stdout, "end");
      if (!child.stdout.writableEnded) child.stdout.end();
      await ended;
    },
    interrupt: () => child.emit("error", Error("interrupted")),
    holdExit() {
      worker.off("disconnect", onDisconnect);
      const killed = Promise.withResolvers();
      child.kill = killed.resolve;
      const disconnected = new Promise((resolve) => worker.once("disconnect", resolve));
      return { disconnected, killed: killed.promise, exit: close };
    },
    mapReply(fn) {
      mapReply = fn;
    },
    onReply(fn) {
      beforeReply = fn;
    },
  };
}

export async function framedDesktop(t) {
  const f = fixture(t);
  let peer;
  const operations = maintenance(f.sources);
  operations.verifyAsync = async () => {};
  operations.selected = (paths, current) => {
    assert(current());
    return refreshChangedMarkdown(f.root, { paths });
  };
  const pilot = bindSerializedPortablePilot(operations, () => {
    peer = markdownFramedPeer(t, f, "verified", "verified", true);
    return peer.session;
  });
  const desktop = connectDesktop(t, f.root, pilot);
  await desktop.open("REQ-17");
  return {
    ...desktop,
    get peer() {
      return peer;
    },
    operations,
    f,
  };
}
