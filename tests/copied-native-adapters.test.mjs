import assert from "node:assert/strict";
import childProcess from "node:child_process";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { COPIED_CORPUS_PROFILE } from "../core/source-coordinates.mjs";
import { DOCX_SCALE_PROFILE } from "../core/docx-scale-evidence.mjs";
import { BATCHED_PDF_PROFILE } from "../core/extraction-profile.mjs";
import { readGrant } from "../tools/internal/ordinary-grant.mjs";
import { COPIED_ENROLLMENT } from "../tools/internal/native-host.mjs";
import { bindCopiedNativeHost } from "../tools/internal/copied-native-host.mjs";
import { createPracticalNativeAdapters } from "../tools/internal/native-converter.mjs";
import {
  createCopiedNativeAdapters,
  maintainCopiedCorpus,
  repairCopiedPdfFailures,
  repairCopiedDocxFailures,
} from "../tools/internal/copied-corpus.mjs";
import { certifiedPdfReceipt } from "../core/pdf-batched-wire.mjs";
import { encodeFrame } from "../tools/internal/fixture-stdio-frames.mjs";
import { context, preparePrivateCopy, withDatabase } from "./support/copied-corpus.mjs";
import { pdfUnits } from "./support/practical-pdf.mjs";
import { validCopiedMaintenanceRequest } from "../tools/internal/markdown-maintenance-protocol.mjs";

const raw = Buffer.alloc(65537, 42);
const revision = crypto.hash("sha256", raw);
const denied = /COPIED_NATIVE_FAILED/u;

function mountTable(sources) {
  const group = "/scope/okp-native-writer";
  const lines = [
    ["/scope", "/native-scope", "ro"],
    [group + "/cgroup.procs", "/writer.procs", "rw"],
    [group + "/cgroup.kill", "/writer.kill", "rw"],
    [group + "/cgroup.events", "/writer.events", "ro"],
    ...["/native-input", "/native-rootfs", COPIED_ENROLLMENT, sources].map((point) => [
      point,
      point,
      "ro",
    ]),
  ];
  return lines.map((row) => "1 0 0:1 " + row.join(" ") + " - cgroup2 none rw").join("\n");
}

function mockHost(t, root) {
  const grant = readGrant(root, COPIED_CORPUS_PROFILE);
  const binding = {
    profile: grant.profile,
    root,
    grant: grant.stamp,
    sources: grant.sources,
    sourceId: grant.sourceId,
  };
  const file = join(root, "enrollment");
  const runtime = Buffer.from("synthetic runtime");
  const reads = new Map([
    ["/proc/self/mountinfo", mountTable(grant.sources)],
    ["/writer.procs", String(process.pid)],
    ["/native-scope/cgroup.procs", String(process.pid)],
    ["/writer.events", "populated 1"],
    ["/native-scope/memory.max", "2147483648"],
    ["/native-scope/memory.swap.max", "0"],
    ["/native-scope/memory.swap.current", "0"],
    ["/native-scope/cpu.max", "200000 100000"],
    ["/native-scope/pids.max", "128"],
    ["/usr/bin/bwrap", runtime],
  ]);
  const { readFileSync, readdirSync, lstatSync, openSync, statfsSync } = fs;
  t.mock.method(
    fs,
    "readFileSync",
    (path, ...args) => reads.get(path) ?? readFileSync(path, ...args),
  );
  t.mock.method(fs, "readdirSync", (path, ...args) =>
    path === "/native-input" ? [] : readdirSync(path, ...args),
  );
  t.mock.method(fs, "statfsSync", (path, ...args) => {
    if (path === "/tmp") return { type: 0x01021994, blocks: 1, bsize: 4096 };
    if (path.startsWith("/writer.")) return { type: 0x63677270 };
    return statfsSync(path, ...args);
  });
  t.mock.method(fs, "lstatSync", (path, ...args) =>
    lstatSync([COPIED_ENROLLMENT, "/native-authority.json"].includes(path) ? file : path, ...args),
  );
  t.mock.method(fs, "openSync", (path, ...args) =>
    openSync(path === COPIED_ENROLLMENT ? file : path, ...args),
  );
  const { createHash } = crypto;
  t.mock.method(crypto, "createHash", (algorithm) => {
    const hash = createHash(algorithm);
    const update = hash.update.bind(hash);
    hash.update = (bytes) =>
      bytes === runtime
        ? { digest: () => "e318903862396f96de3df57264e0158682b952fd3fb53ac23d876413e7b30f71" }
        : update(bytes);
    return hash;
  });
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  syncBuiltinESMExports();
  const enroll = (changes = {}) =>
    fs.writeFileSync(file, JSON.stringify({ ...binding, ...changes }), { mode: 0o600 });
  enroll();
  return { enroll, reads, file };
}

function pdfFrames(failed = false) {
  const identity = { revision, profile: BATCHED_PDF_PROFILE };
  const batch = { ...identity, kind: "batch", first_page: 1, last_page: 2, units: pdfUnits };
  const terminal = {
    ...identity,
    kind: "terminal",
    outcome: failed ? "failed" : "partial",
    reason: failed ? "native-extraction-failed" : "native-text-only",
    pages: failed ? 0 : 2,
    units: failed ? 0 : pdfUnits.length,
    excerpt_bytes: failed
      ? 0
      : pdfUnits.reduce((n, unit) => n + Buffer.byteLength(unit.excerpt), 0),
  };
  return Buffer.concat([batch, terminal].map((event) => encodeFrame(event, 4096)));
}

function mockPeer(t, afterInput = () => {}, failPdf = () => false, docxReply = (reply) => reply) {
  const launch = t.mock.method(childProcess, "spawn", (exe, args, options) => {
    assert.equal(exe, "/usr/bin/bwrap");
    assert.deepEqual(options, { env: {}, stdio: ["pipe", "pipe", "pipe"] });
    assert.ok(args.includes("--unshare-net"));
    assert.ok(args.includes("--die-with-parent"));
    assert.ok(args.includes("worker.native_peer"));
    const pdf = args.includes("pdf-batched-v2");
    const tail = pdf
      ? ["pdf-batched-v2", revision]
      : ["docx-scale-v2", revision, String(raw.length)];
    assert.deepEqual(args.slice(-tail.length), tail);
    const child = Object.assign(new EventEmitter(), {
      pid: 123,
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: () => true,
    });
    const chunks = [];
    child.stdin.on("data", (chunk) => chunks.push(chunk));
    child.stdin.on("end", () => {
      assert.deepEqual(Buffer.concat(chunks), raw);
      const reply = {
        revision,
        profile: DOCX_SCALE_PROFILE,
        outcome: "complete",
        reasons: [],
        properties: [],
        units: [
          {
            id: "word/document.xml:0.0",
            label: "text",
            excerpt: "sample",
            locator: {
              kind: "docx-structure",
              part: "word/document.xml",
              path: [0, 0],
              startChar: 0,
              endChar: 6,
              cellRange: null,
            },
          },
        ],
      };
      child.stderr.end();
      child.stdout.end(pdf ? pdfFrames(failPdf()) : JSON.stringify(docxReply(reply)));
      child.emit("exit", 0, null);
      setImmediate(() => {
        afterInput();
        child.emit("close", 0, null);
      });
    });
    return child;
  });
  syncBuiltinESMExports();
  return launch;
}

async function setup(t) {
  const { vault, notes } = context(t);
  const pdf = join(notes, "sample.pdf");
  const doc = join(notes, "sample.docx");
  for (const path of [pdf, doc]) fs.writeFileSync(path, raw);
  const { root, token } = await preparePrivateCopy(vault);
  const host = mockHost(t, root);
  return { root, token, notes, vault, pdf, doc, host };
}

test("fixed peers publish through the copied owner and replay without new launches", async (t) => {
  const { root, token } = await setup(t);
  const launch = mockPeer(t);
  const adapters = createCopiedNativeAdapters(root);
  const run = (current) =>
    maintainCopiedCorpus(root, { op: "reconcile", token: current }, adapters);
  const first = await run(token);
  assert.equal(first.changes.processed, 2);
  assert.equal((await run(first.token)).changes.unchanged, 2);
  assert.equal(launch.mock.callCount(), 2);
  assert.deepEqual(adapters.receipts(), { attempt: 2, complete: 2 });
  for (const pair of [
    { ...adapters },
    { ...adapters, docxExtractor: adapters.docxExtractor.bind(adapters) },
  ]) {
    assert.throws(
      () => maintainCopiedCorpus(root, { op: "reconcile", token }, pair),
      /COPIED_NATIVE_NOT_ADMITTED/u,
    );
    assert.throws(
      () => maintainCopiedCorpus(root + "x", { op: "reconcile", token }, pair),
      /COPIED_NATIVE_NOT_ADMITTED/u,
    );
  }
  assert.equal(launch.mock.callCount(), 2);
  assert.throws(
    () => maintainCopiedCorpus(root + "x", { op: "reconcile", token }, adapters),
    /REVOKED/u,
  );
});

test("copied enrollment binds the grant, physical source, cache and runtime", async (t) => {
  const { root, host, doc } = await setup(t);
  const create = () => createCopiedNativeAdapters(root);
  for (const field of ["profile", "root", "grant", "sources", "sourceId", "command"]) {
    host.enroll({ [field]: "wrong" });
    assert.throws(create, /COPIED_NATIVE_NOT_ADMITTED/u);
  }
  host.enroll();
  const adapters = create();
  host.enroll();
  await assert.rejects(adapters.docxExtractor(doc, revision), denied);
  const current = create();
  host.reads.set("/usr/bin/bwrap", Buffer.from("wrong"));
  assert.throws(create, /COPIED_NATIVE_NOT_ADMITTED/u);
  await assert.rejects(current.docxExtractor(doc, revision), denied);
  assert.deepEqual(current.receipts(), { attempt: 0, complete: 0 });
});

test("DOCX completion rejects a changed original and emits no public receipt", async (t) => {
  const { root, doc } = await setup(t);
  const write = fs.writeSync;
  const stderr = [];
  t.mock.method(fs, "writeSync", (fd, ...args) => {
    if (fd !== 2) return write(fd, ...args);
    stderr.push(args[0]);
    return Buffer.byteLength(args[0]);
  });
  mockPeer(t, () => fs.truncateSync(doc, 1));
  const adapters = createCopiedNativeAdapters(root);
  await assert.rejects(adapters.docxExtractor(doc, revision), denied);
  assert.deepEqual(adapters.receipts(), { attempt: 1, complete: 0 });
  assert.deepEqual(stderr, []);
});

test("public fixture authority cannot substitute for copied native enrollment", async (t) => {
  const { root, token, host } = await setup(t);
  const enrolled = createCopiedNativeAdapters(root);
  const launch = mockPeer(t);
  const originalWrite = fs.writeSync;
  const stderr = t.mock.method(fs, "writeSync", (fd, ...args) => {
    if (fd === 2) throw Error("unexpected-public-receipt");
    return originalWrite(fd, ...args);
  });
  syncBuiltinESMExports();
  const mounts = host.reads.get("/proc/self/mountinfo");
  host.reads.set(
    "/proc/self/mountinfo",
    mounts.replaceAll(COPIED_ENROLLMENT, "/native-authority.json"),
  );
  const identity = { bytes: raw.length, sha256: revision };
  const publicJson = JSON.stringify({ "a.pdf": identity, "a.docx": identity });
  host.reads.set("/native-authority.json", publicJson);
  const publicAdapters = createPracticalNativeAdapters();
  assert.throws(() => createCopiedNativeAdapters(root), /COPIED_NATIVE_NOT_ADMITTED/u);
  for (const pair of [
    publicAdapters,
    { ...publicAdapters },
    {
      batchedPdfExtractor: publicAdapters.batchedPdfExtractor.bind(publicAdapters),
      docxExtractor: (...args) => publicAdapters.docxExtractor(...args),
    },
    {
      batchedPdfExtractor: enrolled.batchedPdfExtractor,
      docxExtractor: publicAdapters.docxExtractor,
    },
    {},
  ]) {
    assert.throws(
      () => maintainCopiedCorpus(root, { op: "reconcile", token }, pair),
      /COPIED_NATIVE_NOT_ADMITTED/u,
    );
  }
  assert.equal(launch.mock.callCount(), 0);
  assert.equal(stderr.mock.calls.filter(({ arguments: args }) => args[0] === 2).length, 0);
});

test("reject escapes, links, wrong profiles and bad bytes before launch", async (t) => {
  const { root, notes, vault, doc, pdf } = await setup(t);
  const launch = mockPeer(t);
  const adapters = createCopiedNativeAdapters(root);
  const outside = join(vault, "outside.docx");
  fs.writeFileSync(outside, raw);
  fs.symlinkSync(vault, join(notes, "alias"));
  fs.symlinkSync(outside, join(notes, "link.docx"));
  fs.linkSync(outside, join(notes, "hard.docx"));
  for (const path of [
    outside,
    notes + "/../outside.docx",
    join(notes, "alias/outside.docx"),
    join(notes, "link.docx"),
    join(notes, "hard.docx"),
    pdf,
  ])
    await assert.rejects(adapters.docxExtractor(path, revision), denied);
  for (const bad of [revision.toUpperCase(), revision + "\n", "0".repeat(64)])
    await assert.rejects(adapters.docxExtractor(doc, bad), denied);
  await assert.rejects(adapters.batchedPdfExtractor(pdf, "0".repeat(64), {}), denied);
  fs.truncateSync(doc, 32 * 1024 ** 2 + 1);
  fs.truncateSync(pdf, 64 * 1024 ** 2 + 1);
  await assert.rejects(adapters.docxExtractor(doc, revision), denied);
  await assert.rejects(adapters.batchedPdfExtractor(pdf, revision, {}), denied);
  assert.equal(launch.mock.callCount(), 0);
  assert.deepEqual(adapters.receipts(), { attempt: 0, complete: 0 });
});

test("per-source authorizations have no corpus or digest-list ceiling", async (t) => {
  const { root, notes } = await setup(t);
  const authorize = bindCopiedNativeHost(root);
  for (let i = 0; i <= 1000; i++) {
    const path = join(notes, i + ".pdf");
    const bytes = Buffer.from(String(i));
    fs.writeFileSync(path, bytes);
    const digest = crypto.hash("sha256", bytes);
    const { allowed } = authorize(path, digest, ".pdf");
    assert.deepEqual([...allowed], [[digest, bytes.length]]);
  }
});

for (const mode of ["success", "cancel", "change", "revoke"]) {
  test("PDF sink and aggregate receipt on " + mode, async (t) => {
    const { root, host, pdf, doc } = await setup(t);
    const controller = new AbortController();
    mockPeer(t, () => {
      if (mode === "cancel") controller.abort();
      if (mode === "change") fs.writeFileSync(pdf, raw);
      if (mode === "revoke") host.enroll({ grant: "revoked" });
    });
    const adapters = createCopiedNativeAdapters(root);
    const staged = [];
    const sink = {
      stage: (event) => staged.push(event),
      discard: () => (staged.length = 0),
    };
    const pending = adapters.batchedPdfExtractor(pdf, revision, sink, controller.signal);
    await assert.rejects(adapters.docxExtractor(doc, revision), /NATIVE_WRITER_BUSY/u);
    if (mode === "success") {
      const receipt = await pending;
      assert.ok(certifiedPdfReceipt(receipt, sink.stage));
      assert.equal(staged.length, 1);
    } else {
      await assert.rejects(pending, mode === "cancel" ? { name: "AbortError" } : denied);
      assert.equal(staged.length, 0);
    }
    assert.deepEqual(adapters.receipts(), { attempt: 1, complete: Number(mode === "success") });
  });
}

// Aggregate repeated call cost; the host/peer are mocked, descriptor reads and
// grant checks are real. No timing threshold or actual host claim.
test("repeated copied binary calls retain attempt and completion checks", async (t) => {
  const { root, doc } = await setup(t);
  const launch = mockPeer(t);
  const adapters = createCopiedNativeAdapters(root);
  const start = performance.now(),
    cpu = process.cpuUsage();
  const count = 100;
  for (let i = 0; i < count; i++) await adapters.docxExtractor(doc, revision);
  const usage = process.cpuUsage(cpu);
  assert.equal(launch.mock.callCount(), count);
  assert.deepEqual(adapters.receipts(), { attempt: count, complete: count });
  t.diagnostic(
    JSON.stringify({
      count,
      elapsedMs: Math.round(performance.now() - start),
      cpuMs: (usage.user + usage.system) / 1000,
      rssBytes: process.memoryUsage().rss,
    }),
  );
});

test("public selected PDF repair preserves certified failure across cancellation", async (t) => {
  const { root, token } = await setup(t);
  let failed = true,
    abort;
  const launch = mockPeer(
    t,
    () => abort?.abort(),
    () => failed,
  );
  const adapters = createCopiedNativeAdapters(root);
  const reconcile = (current) =>
    maintainCopiedCorpus(root, { op: "reconcile", token: current }, adapters);
  const first = await reconcile(token);
  const request = { op: "selected", token: first.token, paths: ["sample.pdf"] };
  const repair = (signal) => repairCopiedPdfFailures(root, request, adapters, signal);
  const row = () =>
    withDatabase(root, "index.sqlite", true, (db) =>
      db.prepare("SELECT * FROM source WHERE path_key='sample.pdf'").get(),
    );
  const prior = row();
  assert.equal(prior.outcome, "failed");
  assert.equal(JSON.parse(prior.detail).reason, "native-extraction-failed");
  for (const paths of [[], ["../sample.pdf"], ["sample.docx"], ["sample.pdf", "sample.pdf"]]) {
    assert.throws(
      () => repairCopiedPdfFailures(root, { ...request, paths }, adapters),
      /BAD_REQUEST/u,
    );
  }
  assert.throws(
    () => repairCopiedPdfFailures(root, { op: "reconcile", token: first.token }, adapters),
    /BAD_REQUEST/u,
  );
  assert.throws(
    () => repairCopiedPdfFailures(root, request, { ...adapters }),
    /COPIED_NATIVE_NOT_ADMITTED/u,
  );
  assert.throws(() => repairCopiedPdfFailures(root + "x", request, adapters), /REVOKED/u);
  assert.equal(launch.mock.callCount(), 2);
  failed = false;
  abort = new AbortController();
  await assert.rejects(repair(abort.signal));
  assert.equal(launch.mock.callCount(), 3);
  assert.deepEqual(row(), prior);
  abort = undefined;
  assert.equal((await reconcile(first.token)).changes.unchanged, 2);
  assert.equal(launch.mock.callCount(), 3);
  assert.deepEqual(row(), prior);
  const recovered = await repair();
  assert.equal(recovered.status, "updated");
  assert.equal(recovered.changes.processed, 1);
  const current = row();
  assert.equal(current.id, prior.id);
  assert.equal(current.rev, prior.rev);
  assert.notEqual(current.generation, prior.generation);
  assert.equal(current.outcome, "partial");
  assert.equal((await repair()).changes.unchanged, 1);
  assert.deepEqual(row(), current);
  assert.equal(launch.mock.callCount(), 4);
});

test("trusted DOCX selected repair keeps the fixed copied desktop request surface closed", async (t) => {
  const { root, token } = await setup(t);
  let recovered = false;
  const launch = mockPeer(t, undefined, undefined, (reply) =>
    recovered
      ? { ...reply, outcome: "partial", reasons: ["unsupported-package-content"] }
      : { ...reply, outcome: "failed", reasons: ["part-content-type-mismatch"], units: [] },
  );
  const adapters = createCopiedNativeAdapters(root);
  const initial = await maintainCopiedCorpus(root, { op: "reconcile", token }, adapters);
  const request = { op: "selected", token: initial.token, paths: ["sample.docx"] };
  assert.equal(validCopiedMaintenanceRequest(request), false);
  for (const invalid of [
    { ...request, paths: ["sample.pdf"] },
    { ...request, paths: ["sample.docx", "sample.docx"] },
    { ...request, paths: [] },
    { ...request, paths: ["../sample.docx"] },
    { op: "reconcile", token: initial.token },
  ])
    assert.throws(() => repairCopiedDocxFailures(root, invalid, adapters), /BAD_REQUEST/u);
  assert.throws(
    () => repairCopiedDocxFailures(root, request, { ...adapters }),
    /COPIED_NATIVE_NOT_ADMITTED/u,
  );
  assert.equal(launch.mock.callCount(), 2);
  recovered = true;
  const result = await repairCopiedDocxFailures(root, request, adapters);
  assert.deepEqual(result.changes, { processed: 1, unchanged: 0 });
  assert.equal(result.status, "updated");
  assert.equal(launch.mock.callCount(), 3);
  assert.deepEqual((await repairCopiedDocxFailures(root, request, adapters)).changes, {
    processed: 0,
    unchanged: 1,
  });
  assert.equal(launch.mock.callCount(), 3);
});
