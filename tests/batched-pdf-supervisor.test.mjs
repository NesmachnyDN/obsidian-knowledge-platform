import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { renameSync } from "node:fs";
import { mkdtemp, writeFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  batchedPdfAuthority,
  extractBatchedPdf,
  nativeAuthority,
  extractNative,
} from "../tools/internal/native-converter.mjs";
import { superviseBatchedPdf } from "../tools/internal/batched-pdf-supervisor.mjs";
import { encodeFrame } from "../tools/internal/fixture-stdio-frames.mjs";
import { BATCHED_PDF_PROFILE } from "../core/extraction-profile.mjs";

const raw = Buffer.alloc(65537, 42);
const revision = createHash("sha256").update(raw).digest("hex");
const authorityText = (bytes = raw.length, sha256 = revision) =>
  JSON.stringify({ "x.pdf": { bytes, sha256 } });
const authority = batchedPdfAuthority(authorityText());
const identity = { revision, profile: BATCHED_PDF_PROFILE };
const batch = { ...identity, kind: "batch", first_page: 1, last_page: 1, units: [] };
const terminal = {
  ...identity,
  kind: "terminal",
  outcome: "partial",
  reason: "no-native-text-unverified",
  pages: 1,
  units: 0,
  excerpt_bytes: 0,
};
const frames = Buffer.concat([batch, terminal].map((event) => encodeFrame(event, 4096)));

function receiver() {
  const staged = [];
  let discarded = 0;
  return {
    staged,
    discarded: () => discarded,
    stage: (event) => staged.push(event),
    discard() {
      staged.length = 0;
      discarded++;
    },
  };
}
function peer(body) {
  return spawn(process.execPath, ["-e", body], { env: {}, stdio: ["pipe", "pipe", "pipe"] });
}
function script(tail = "") {
  // Read stdin to EOF, then send fragmented frames through actual pipes.
  return `let n=0; process.stdin.on('data', c=>n+=c.length); process.stdin.on('end',()=>{if(n!==${raw.length})process.exit(8);const b=Buffer.from('${frames.toString("base64")}','base64');process.stdout.write(b.subarray(0,3));setImmediate(()=>{process.stdout.write(b.subarray(3));${tail}});});`;
}
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "okp-batched-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "x.pdf");
  await writeFile(path, raw);
  return path;
}

test("candidate authority and fixed launch isolation, v1 remains bounded", async (t) => {
  const path = await fixture(t);
  for (const bytes of [0, 64 * 1024 ** 2 + 1])
    assert.throws(() => batchedPdfAuthority(authorityText(bytes)));
  assert.equal(batchedPdfAuthority(authorityText(64 * 1024 ** 2)).get(revision), 64 * 1024 ** 2);
  assert.throws(() => batchedPdfAuthority(authorityText(1, revision + "\n")));
  assert.throws(() => batchedPdfAuthority(authorityText(1, revision.toUpperCase())));
  assert.throws(() => nativeAuthority(authorityText()));
  assert.throws(() => batchedPdfAuthority(authorityText().replace("x.pdf", "x.docx")));
  let v1;
  const short = Buffer.from("x");
  const sha = createHash("sha256").update(short).digest("hex");
  extractNative(
    "pdf",
    short,
    nativeAuthority(authorityText(1, sha)),
    (exe, args) => {
      v1 = { exe, args: args.slice(0, -1) };
      return {
        status: 0,
        stderr: Buffer.alloc(0),
        stdout: Buffer.from(JSON.stringify({ revision: sha })),
      };
    },
    () => {},
  );
  const sink = receiver(),
    receipts = [];
  const result = await extractBatchedPdf(
    path,
    revision,
    authority,
    sink,
    undefined,
    (exe, args, options) => {
      assert.deepEqual({ exe, args: args.slice(0, -2) }, v1);
      assert.deepEqual(args.slice(-2), ["pdf-batched-v2", revision]);
      assert.deepEqual(options, { env: {}, stdio: ["pipe", "pipe", "pipe"] });
      assert.ok(!args.includes(path));
      return peer(script());
    },
    (...args) => receipts.push(args),
  );
  assert.deepEqual(result, terminal);
  assert.deepEqual(sink.staged, [batch]);
  assert.equal(sink.discarded(), 0);
  assert.deepEqual(
    receipts.map(([event]) => event),
    ["attempt", "complete"],
  );
});

test("late completion receipt failure invalidates all staged evidence", async (t) => {
  const path = await fixture(t);
  const sink = receiver();
  await assert.rejects(
    extractBatchedPdf(
      path,
      revision,
      authority,
      sink,
      undefined,
      () => peer(script()),
      (event) => {
        if (event === "complete") throw Error("receipt unavailable");
      },
    ),
    /receipt unavailable/u,
  );
  assert.equal(sink.discarded(), 1);
  assert.deepEqual(sink.staged, []);
});

test("descriptor and revision denial precede spawn, including mutation before streaming", async (t) => {
  const path = await fixture(t);
  const link = path + ".link";
  await symlink(path, link);
  for (const [source, expected, admitted] of [
    [link, revision, authority],
    [path, "b".repeat(64), authority],
    [path, revision, new Map([[revision, 1]])],
    [path, revision + "\n", authority],
  ]) {
    await assert.rejects(
      extractBatchedPdf(
        source,
        expected,
        admitted,
        receiver(),
        undefined,
        () => assert.fail("launched denied source"),
        () => {},
      ),
    );
  }
  await writeFile(path, Buffer.alloc(raw.length, 7));
  await assert.rejects(
    extractBatchedPdf(
      path,
      revision,
      authority,
      receiver(),
      undefined,
      () => assert.fail("launched bad revision"),
      () => {},
    ),
  );
  await writeFile(path, raw);
  const sink = receiver();
  await assert.rejects(
    extractBatchedPdf(
      path,
      revision,
      authority,
      sink,
      undefined,
      () => {
        // Replace the trusted name after digest admission; the pinned descriptor cannot silently switch.
        renameSync(path, path + ".replaced");
        return peer(script());
      },
      () => {},
    ),
  );
  assert.equal(sink.discarded(), 1);
});

test("actual child failure, invalid wire, diagnostic, early exit, cancellation and timeout discard", async () => {
  for (const body of [
    script("process.exitCode=9;"),
    script("process.stderr.write('warning');"),
    script("process.stdout.write('x');"),
    "process.exit(0)",
    "process.stdin.resume(); process.stdin.on('end',()=>process.stdout.write(Buffer.from([0,0,0,3,1])));",
    "setInterval(()=>{},1000)",
  ]) {
    const sink = receiver();
    await assert.rejects(
      superviseBatchedPdf(
        () => peer(body),
        [raw],
        revision,
        sink,
        undefined,
        async () => {},
        250,
      ),
    );
    assert.equal(sink.discarded(), 1);
    assert.deepEqual(sink.staged, []);
  }
  const sink = receiver(),
    controller = new AbortController();
  const result = superviseBatchedPdf(
    () => peer(script("setInterval(()=>{},1000);")),
    [raw],
    revision,
    {
      ...sink,
      stage(event) {
        sink.stage(event);
        controller.abort();
      },
    },
    controller.signal,
    async () => {},
  );
  await assert.rejects(result);
  assert.equal(sink.discarded(), 1);
  assert.deepEqual(sink.staged, []);
  await assert.rejects(
    superviseBatchedPdf(
      () => spawn("/nonexistent-okp-peer"),
      [raw],
      revision,
      receiver(),
      undefined,
      async () => {},
    ),
  );
});
