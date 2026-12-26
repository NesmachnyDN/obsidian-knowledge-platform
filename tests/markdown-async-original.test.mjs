import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { test } from "node:test";
import { sourceDigest } from "../core/lexical.mjs";
import {
  actualRuntime,
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
  validRequest,
} from "../tools/fixture-child-protocol.mjs";
import { fixturePipe } from "../tools/internal/fixture-stdio-channel.mjs";
import { encodeFrame, frameReader } from "../tools/internal/fixture-stdio-frames.mjs";
import {
  bindMarkdownObservedChild,
  bindNamedMixedObservedChild,
} from "../tools/internal/markdown-observed-session.mjs";
import { bindMarkdownReadChannel } from "../tools/internal/markdown-read-channel.mjs";
import { bindObservedSession } from "../tools/internal/observed-session.mjs";
import {
  bindMarkdownOriginal,
  markdownOriginalProtocol,
  markdownReference,
  originalTarget,
  MAX_ORIGINAL_REPLY_BYTES,
} from "../tools/internal/markdown-original-protocol.mjs";
import { bindMarkdownPilotAuthority, refreshMarkdownPilot } from "../tools/markdown-pilot.mjs";
import { fixture, initial, q } from "./support/markdown-pilot.mjs";

// Real framing and canonical resolution, synthetic in-process transport only.
function framed(t, f, mode, suppliedBinding) {
  const child = new EventEmitter();
  const input = new PassThrough();
  child.stdin = new Writable({
    write(chunk, _encoding, callback) {
      callback();
      setImmediate(() => input.write(chunk));
    },
  });
  child.stdout = new PassThrough({ highWaterMark: 16 });
  const channel = fixturePipe(
    input,
    child.stdout,
    MAX_REQUEST_BYTES,
    suppliedBinding ? MAX_RESPONSE_BYTES : MAX_ORIGINAL_REPLY_BYTES,
    true,
  );
  let closed = false;
  channel.on("disconnect", () => {
    if (closed) return;
    closed = true;
    child.emit("close");
  });
  child.kill = () => channel.disconnect();
  t.after(child.kill);
  const binding = suppliedBinding ?? bindMarkdownPilotAuthority(f.root);
  // No parent original resolver may run on this route.
  binding.original = binding.originalVerified = () => assert.fail("synchronous fallback");
  t.after(binding.close);
  const session = suppliedBinding
    ? bindNamedMixedObservedChild(
        child,
        binding,
        { expectedRuntime: actualRuntime() },
        false,
        "verified",
        mode,
      )
    : bindMarkdownObservedChild(child, binding, { expectedRuntime: actualRuntime() }, mode, true);
  setImmediate(() => bindMarkdownReadChannel(channel, f.root, mode, binding.token, true));
  return session;
}

test("async framed originals retain 64 KiB raw UTF8/CRLF and compact >4096-byte hit requests", async (t) => {
  for (const mode of ["strict", "verified"]) {
    const f = fixture(t);
    const line = "REQ-17 " + 'Ж\\"'.repeat(1600);
    const prefix = "---\r\nkind: adr\r\n---\r\n" + line + "\r\n";
    const text = prefix + "x".repeat(65536 - Buffer.byteLength(prefix));
    writeFileSync(join(f.sources, initial), text);
    refreshMarkdownPilot(f.root);
    const session = framed(t, f, mode);
    await session.ready;
    const hit = (await session.search(q("REQ-17"))).hits[0];
    assert(Buffer.byteLength(JSON.stringify(hit)) > MAX_REQUEST_BYTES);
    const original = await session.original(hit);
    assert.equal(original.text, text.replaceAll("\r\n", "\n"));
    assert.deepEqual(original.from, { line: 3, ch: 0 });
    assert.equal(original.to.ch, line.length);
    await assert.rejects(session.original({ ...hit, excerpt: "forged" }), /MISMATCH/u);
    writeFileSync(join(f.sources, initial), "CHANGED-17\n");
    await assert.rejects(session.original(hit), /BAD_REQUEST/u);
    await session.search(q("absent"));
    await assert.rejects(session.original(hit), /MISMATCH/u);
    await session.close();
    await assert.rejects(session.original(hit), /REVOKED/u);
  }
});

const raw = Buffer.from('REQ-17\r\nЖ\\"\n');
const hit = {
  sourceId: "00000000-0000-4000-8000-000000000001",
  revision: sourceDigest(raw),
  id: "h1",
  start: 0,
  end: 6,
  line: 1,
  excerpt: "REQ-17",
  sourcePath: "Note.md",
};

test("Markdown-only request and raw evidence reject malformed, oversized and forged inputs", () => {
  const message = { v: 1, id: 1, op: "original", input: markdownReference(hit) };
  assert(markdownOriginalProtocol.validRequest(message));
  assert(!validRequest(message));
  for (const bad of [
    null,
    { ...message, id: 0 },
    { ...message, input: hit },
    { ...message, extra: true },
    { ...message, input: { ...message.input, end: 65537 } },
  ])
    assert(!markdownOriginalProtocol.validRequest(bad));
  const reply = { v: 1, id: 1, ok: true, raw: raw.toString("base64") };
  assert(markdownOriginalProtocol.validReply(reply, 1));
  assert(!markdownOriginalProtocol.validReply(reply, 2));
  assert(
    !markdownOriginalProtocol.validReply(
      { ...reply, raw: "x".repeat(MAX_ORIGINAL_REPLY_BYTES) },
      1,
    ),
  );
  assert(!markdownOriginalProtocol.validReply({ ...reply, extra: 1 }, 1));
  assert(markdownOriginalProtocol.validReply({ v: 1, id: 1, ok: false, error: "BAD_REQUEST" }, 1));
  for (const value of [null, reply.raw + "\n", "YQ==", "x".repeat(MAX_ORIGINAL_REPLY_BYTES)])
    assert.throws(() => originalTarget(value, hit), /BAD_RESPONSE/u);
  assert.throws(() => originalTarget(reply.raw, { ...hit, line: 2 }), /BAD_RESPONSE/u);
  const invalid = Buffer.from([82, 69, 81, 45, 49, 55, 10, 255]);
  assert.throws(
    () => originalTarget(invalid.toString("base64"), { ...hit, revision: sourceDigest(invalid) }),
    /encoded data/u,
  );
});

test("worker resolves only its latest exact hit and clears navigation eligibility", () => {
  let calls = 0;
  const worker = bindMarkdownOriginal(
    {
      originalBytes: () => (value) => {
        assert.deepEqual(value, hit);
        calls++;
        return raw.toString("base64");
      },
    },
    "strict",
  );
  const reference = markdownReference(hit);
  assert.throws(() => worker.resolve(reference), /MISMATCH/u);
  worker.accept([hit]);
  assert.equal(worker.resolve(reference), raw.toString("base64"));
  assert.throws(() => worker.resolve({ ...reference, start: 1 }), /MISMATCH/u);
  worker.clear();
  assert.throws(() => worker.resolve(reference), /MISMATCH/u);
  assert.equal(calls, 1);
});

function guard(t) {
  const pending = Promise.withResolvers();
  const exit = Promise.withResolvers();
  let valid = true;
  const session = bindObservedSession(
    {
      exited: exit.promise,
      search: async () => ({ hits: [hit] }),
      revoke: () => exit.resolve(),
      close: async () => exit.resolve(),
      cancel: () => true,
    },
    {
      verify: () => {
        if (!valid) throw Error("REVOKED");
      },
    },
    "/synthetic",
    "public",
    () => pending.promise,
    true,
  );
  t.after(() => exit.resolve());
  return {
    session,
    pending,
    invalidate: () => {
      valid = false;
    },
  };
}

test("awaited navigation rejects overlap, interleaved search, revocation, close and cancellation", async (t) => {
  for (const action of ["search", "revoke", "close", "cancel", "authority"]) {
    const { session, pending, invalidate } = guard(t);
    await session.search(q("REQ-17"));
    const first = session.original(hit);
    await assert.rejects(session.original(hit), /BUSY/u);
    if (action === "authority") invalidate();
    else await session[action](q("REQ-17"));
    pending.resolve({ text: "late" });
    await assert.rejects(first, /REVOKED|MISMATCH/u);
  }
});

test("one bounded large frame tolerates backpressure until flushed and rejects a second send", async () => {
  for (const overlap of [false, true]) {
    const input = new PassThrough();
    let complete;
    const output = new Writable({
      highWaterMark: 1,
      write(_chunk, _encoding, callback) {
        complete = callback;
      },
    });
    const channel = fixturePipe(input, output, MAX_REQUEST_BYTES, MAX_ORIGINAL_REPLY_BYTES, true);
    let disconnected = false,
      flushed = false;
    channel.on("disconnect", () => {
      disconnected = true;
    });
    channel.send({ raw: "x".repeat(87000) }, () => {
      flushed = true;
    });
    assert.equal(disconnected, false);
    assert.equal(flushed, false);
    if (overlap) channel.send({ raw: "second" });
    complete();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(disconnected, overlap);
    assert.equal(flushed, !overlap);
    channel.disconnect();
  }
});

test("owned original requests enforce deadlines, IDs, reply size and cancellation", async (t) => {
  const { bindOwnedFixtureChild } = await import("../tools/internal/fixture-child-session.mjs");
  for (const kind of ["timeout", "id", "shape", "size", "cancel", "overlap"]) {
    const child = new EventEmitter();
    let sent;
    child.send = (message) => {
      sent = message;
    };
    child.kill = () => queueMicrotask(() => child.emit("close"));
    const session = bindOwnedFixtureChild(child, "public", {
      expectedRuntime: actualRuntime(),
      markdownOriginal: markdownOriginalProtocol,
      requestMs: 20,
    });
    t.after(() => child.emit("close"));
    child.emit("message", { v: 1, id: 0, ok: true, ready: true, ...actualRuntime() });
    await session.ready;
    const pending = session.original(markdownReference(hit));
    const rejected = assert.rejects(pending, /TIMEOUT|BAD_RESPONSE|CANCELLED/u);
    assert.deepEqual(sent.input, markdownReference(hit));
    if (kind === "cancel") assert.equal(session.cancel(), true);
    else if (kind === "overlap") {
      await assert.rejects(session.search(q("REQ-17")), /BUSY/u);
      session.cancel();
    } else if (kind !== "timeout")
      child.emit("message", {
        v: 1,
        id: kind === "id" ? sent.id + 1 : sent.id,
        ok: true,
        raw: kind === "size" ? "x".repeat(MAX_ORIGINAL_REPLY_BYTES) : raw.toString("base64"),
        ...(kind === "shape" ? { extra: true } : {}),
      });
    await rejected;
    await session.exited;
    child.emit("message", { v: 1, id: sent.id, ok: true, raw: raw.toString("base64") });
    await assert.rejects(session.original(markdownReference(hit)), /CLOSED/u);
  }
});

test("actual navigation adapter checks async originals before and after editor opening", async (t) => {
  const { navigateOriginal } = await import("../plugin/synthetic/observed-pilot.cjs");
  for (const alteration of ["none", "source", "editor", "target", "authority"]) {
    const f = fixture(t);
    const session = framed(t, f, "verified");
    await session.ready;
    const query = q("REQ-17");
    const selected = (await session.search(query)).hits[0];
    const target = await session.original(selected);
    let selections = 0,
      current = true;
    const leaf = {
      view: {
        file: { path: initial },
        editor: {
          getValue: () => (alteration === "editor" ? "forged" : target.text),
          getRange: () => selected.excerpt,
          focus() {},
          scrollIntoView() {},
          setSelection: (from, to) => {
            assert.deepEqual({ from, to }, { from: target.from, to: target.to });
            selections++;
          },
          getSelection: () => selected.excerpt,
          getCursor: (side) => target[side],
        },
      },
      async setViewState(state) {
        assert.equal(state.state.file, initial);
        if (alteration === "source") writeFileSync(join(f.sources, initial), "CHANGED-17\n");
        if (alteration === "target") leaf.view.file.path = "Other.md";
        if (alteration === "authority") current = false;
      },
    };
    const navigating = navigateOriginal(
      { workspace: { getLeaf: () => leaf } },
      session,
      selected,
      () => current,
      async () => {
        const fresh = await session.search(query);
        if (!fresh.hits.some((row) => row.revision === selected.revision)) throw Error("STALE");
      },
    );
    if (alteration === "none") {
      await navigating;
      assert.equal(selections, 1);
    } else {
      await assert.rejects(navigating, /STALE|MISMATCH|REVOKED/u);
      assert.equal(selections, 0);
    }
    await session.close();
  }
});

test("terminal async close suppresses a late valid original and waits for framed child exit", async (t) => {
  const f = fixture(t);
  const binding = bindMarkdownPilotAuthority(f.root);
  t.after(binding.close);
  const child = new EventEmitter();
  const requests = [],
    kills = [];
  const reader = frameReader(
    MAX_REQUEST_BYTES,
    (message) => requests.push(message),
    () => assert.fail("invalid request frame"),
  );
  child.stdin = new Writable({
    write(chunk, _encoding, callback) {
      reader.push(chunk);
      callback();
    },
  });
  child.stdout = new PassThrough();
  child.kill = (signal) => {
    kills.push(signal);
    return true;
  };
  const session = bindMarkdownObservedChild(
    child,
    binding,
    { expectedRuntime: actualRuntime() },
    "verified",
    true,
  );
  t.after(() => child.emit("close"));
  const send = (message) => child.stdout.write(encodeFrame(message, MAX_ORIGINAL_REPLY_BYTES));
  send({ v: 1, id: 0, ok: true, ready: true, ...actualRuntime() });
  await session.ready;
  const query = q("REQ-17");
  const result = binding.searchVerified(query.term, query.predicate, query.limit);
  const searching = session.search(query);
  // Real framing keeps a send outstanding until its stream callback.
  await new Promise((resolve) => setImmediate(resolve));
  send({ v: 1, id: requests.at(-1).id, ok: true, result });
  const selected = (await searching).hits[0];
  const pending = session.original(selected);
  const rejected = assert.rejects(pending, /CANCELLED|REVOKED/u);
  rejected.catch(() => {});
  const request = requests.at(-1);
  assert.equal(request.op, "original");
  let settled = false;
  const closing = session.close().then(() => {
    settled = true;
  });
  assert.deepEqual(kills, ["SIGTERM"]);
  send({ v: 1, id: request.id, ok: true, raw: binding.originalBytes("verified")(selected) });
  await rejected;
  assert.equal(settled, false);
  child.emit("close");
  await closing;
  await session.exited;
  assert.equal(settled, true);
  await assert.rejects(session.original(selected), /REVOKED/u);
});

test("legacy synchronous navigation preserves the hit after an unsuccessful idle cancellation", async (t) => {
  const exit = Promise.withResolvers();
  const result = { hits: [hit] };
  const session = bindObservedSession(
    {
      exited: exit.promise,
      search: async () => result,
      cancel: () => false,
    },
    { verify() {} },
    "/synthetic",
    "public",
    (value) => value,
  );
  t.after(() => exit.resolve());
  await session.search(q("REQ-17"));
  assert.equal(session.cancel(), false);
  assert.deepEqual(session.original(hit), hit);
});

test("legacy synchronous navigation accepts the first search after a second search is busy", async (t) => {
  const exit = Promise.withResolvers();
  const pending = Promise.withResolvers();
  let requests = 0;
  const session = bindObservedSession(
    {
      exited: exit.promise,
      search: async () => {
        if (requests++) throw Error("BUSY");
        return pending.promise;
      },
    },
    { verify() {} },
    "/synthetic",
    "public",
    (value) => value,
  );
  t.after(() => exit.resolve());
  const first = session.search(q("REQ-17"));
  await assert.rejects(session.search(q("other")), /BUSY/u);
  const result = { hits: [hit] };
  pending.resolve(result);
  assert.deepEqual(await first, result);
  assert.deepEqual(session.original(hit), hit);
});

test("restricted practical framed reader verifies late preview and compact original", async (t) => {
  const { enableOrdinary } = await import("../tools/internal/ordinary-grant.mjs");
  const { MD_SCALE_PROFILE } = await import("../core/extraction-profile.mjs");
  const { PRACTICAL_COORDINATES } = await import("../core/source-coordinates.mjs");
  const { bindNamedPilotAuthority } = await import("../tools/internal/named-pilot-authority.mjs");
  const { refreshRestrictedPracticalMarkdown } =
    await import("../tools/internal/candidate-named-mixed.mjs");
  const { RESTRICTED_PRACTICAL_MODE } = await import("../tools/internal/mixed-pilot-mode.mjs");
  const base = mkdtempSync("/tmp/okp-framed-restricted-");
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const old = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = base;
  t.after(() => {
    if (old === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = old;
  });
  const vault = join(base, "Vault"),
    sources = join(vault, "Notes");
  mkdirSync(sources, { recursive: true, mode: 0o700 });
  const file = join(sources, initial.split("/").at(-1));
  writeFileSync(file, ("x".repeat(511) + "\n").repeat(150) + "LATE-17\n");
  const root = await enableOrdinary(vault, "Notes", MD_SCALE_PROFILE);
  const bind = (expected) =>
    bindNamedPilotAuthority(
      root,
      expected,
      PRACTICAL_COORDINATES,
      undefined,
      undefined,
      MD_SCALE_PROFILE,
    );
  const first = bind();
  const token = first.token;
  first.close();
  const receipt = await refreshRestrictedPracticalMarkdown(root, token);
  const session = framed(t, { root }, RESTRICTED_PRACTICAL_MODE, bind(receipt.token));
  await session.ready;
  assert.equal(session.scope, "restricted");
  assert.notEqual(session.mixed, true);
  const result = await session.search(q("LATE-17"));
  assert.equal(result.completeWithinPlan, false);
  assert.equal(result.hits.length, 1);
  const hit = result.hits[0];
  assert.equal(hit.start, 76800);
  assert.equal(hit.preview.kind, "fts-match");
  const original = await session.original(hit);
  assert.equal(original.profile, MD_SCALE_PROFILE);
  assert.deepEqual(original.from, { line: 150, ch: 0 });
  assert.equal(typeof original.editorDigest, "string");
  writeFileSync(file, "changed");
  await assert.rejects(session.original(hit), /BAD_REQUEST|REVOKED/);
  await session.close();
});
