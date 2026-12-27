import assert from "node:assert/strict";
import { test } from "node:test";
import { createHmac, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { persistentPracticalView, readPracticalNamedView } from "../core/fixture-lifecycle.mjs";
import { BATCHED_PDF_PROFILE } from "../core/extraction-profile.mjs";
import { DOCX_SCALE_PROFILE, MAX_DOCX_SCALE_REPLY } from "../core/docx-scale-evidence.mjs";
import { sourceDigest } from "../core/source-primitives.mjs";
import { evidenceReference } from "../core/original-reference.mjs";
import { encodeFrame } from "../core/bounded-frames.mjs";
import {
  replayPdf,
  certifiedPdfReplayReceipt,
  certifiedPdfReceipt,
  certifiedPdfFailureReceipt,
} from "../core/pdf-batched-wire.mjs";
import { publishWire } from "./support/practical-pdf.mjs";

const key = Buffer.alloc(32, 7);
const pins = {
  producer: sourceDigest("synthetic producer"),
  build: sourceDigest("synthetic build"),
  runtime: sourceDigest("synthetic runtime"),
  options: sourceDigest("synthetic options"),
};
const excerpts = ["REPLAY-188", "Проверка"];
const excerptBytes = Buffer.byteLength(excerpts.join(""));
const part = "word/document.xml";
const docxUnits = excerpts.map((excerpt, i) => ({
  id: part + ":0." + i,
  label: "text",
  excerpt,
  locator: {
    kind: "docx-structure",
    part,
    path: [0, i],
    startChar: 0,
    endChar: excerpt.length,
    cellRange: null,
  },
}));
const pdfUnits = excerpts.map((excerpt, i) => ({
  id: "p" + (i + 1) + "l1",
  excerpt,
  locator: { kind: "pdf-page", page: i + 1, line: 1, startWord: 0, endWord: 1, box: [1, 2, 3, 4] },
}));

// Independent fixture encoder. The original bytes are synthetic identity inputs.
function signed(source, transcript, coverage) {
  const { scope, id, pathKey, revision, original, profile, producer, build, runtime, options } =
    source;
  const { outcome, reasons, pages, units, excerptBytes } = coverage;
  const payload = JSON.stringify([
    scope,
    id,
    pathKey,
    revision,
    original.length,
    profile,
    producer,
    build,
    runtime,
    options,
    [outcome, reasons, pages, units, excerptBytes],
    transcript.length,
    sourceDigest(transcript),
  ]);
  const mac = createHmac("sha256", key)
    .update("okp:public-synthetic:practical-replay:v1\0" + payload)
    .digest();
  return { transcript, coverage, mac };
}

function fixture(pdf) {
  const original = Buffer.from(excerpts.join(pdf ? "\f" : "\n"));
  const revision = sourceDigest(original);
  const profile = pdf ? BATCHED_PDF_PROFILE : DOCX_SCALE_PROFILE;
  const source = {
    scope: "public",
    id: randomUUID(),
    pathKey: pdf ? "docs/a.pdf" : "docs/b.docx",
    original,
    revision,
    profile,
    ...pins,
  };
  const outcome = "partial";
  const reasons = [pdf ? "native-text-only" : "unsupported-package-content"];
  const coverage = { outcome, reasons, pages: pdf ? 2 : null, units: 2, excerptBytes };
  const events = pdfUnits.map((unit, i) => ({
    revision,
    profile,
    kind: "batch",
    first_page: i + 1,
    last_page: i + 1,
    units: [unit],
  }));
  events.push({
    revision,
    profile,
    kind: "terminal",
    outcome,
    reason: reasons[0],
    pages: 2,
    units: 2,
    excerpt_bytes: excerptBytes,
  });
  const docx = { revision, profile, outcome, reasons, properties: [], units: docxUnits };
  const transcript = pdf ? wire(events) : Buffer.from(JSON.stringify(docx));
  source.retained = signed(source, transcript, coverage);
  return { source, events, docx, coverage, transcript };
}

function wire(events) {
  return Buffer.concat(events.map((event) => encodeFrame(event, 16 * 1024 ** 2)));
}

function open(t, admit, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "okp-replay-"));
  const file = join(dir, "test.sqlite");
  const writer = persistentPracticalView(file, "public", {
    create: true,
    syntheticReplay: { key, admit },
    ...options,
  });
  t.after(() => {
    writer.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { writer, file };
}

function stage(writer, { id, revision, pathKey, original }) {
  const { generation } = writer.stage(id, revision, undefined, pathKey);
  const observe = (path, max) => {
    assert.equal(path, pathKey);
    assert(max >= original.length);
    return { revision: sourceDigest(original), bytes: original.length };
  };
  return (read = { observe }, signal) => writer.replace(id, generation, read, signal);
}

test("exact mixed evidence, partial coverage and original resolution survive FTS repair and separate-file rebuild", async (t) => {
  const sources = [fixture(true).source, fixture(false).source];
  let admissions = 0;
  const admit = ({ id }) => {
    admissions++;
    return sources.find((source) => source.id === id);
  };
  for (let run = 0; run < 2; run++) {
    const { writer, file } = open(t, admit);
    const originals = {
      digest: (path) => sourceDigest(sources.find((s) => s.pathKey === path).original),
    };
    const reader = readPracticalNamedView(file, "public");
    t.after(() => reader.close());
    for (const source of sources) {
      const publish = stage(writer, source);
      assert(await publish());
      assert.equal(await publish(), false);
      const description = writer.describe(source.id);
      const pdf = source.profile === BATCHED_PDF_PROFILE;
      assert.deepEqual(description.units, pdf ? pdfUnits : docxUnits);
      assert.equal(description.outcome, "partial");
      assert.deepEqual(
        pdf ? [description.reason] : description.reasons,
        source.retained.coverage.reasons,
      );
    }
    const before = excerpts.map((term) => writer.search(term));
    assert(writer.integrity());
    writer.repair();
    for (const [i, term] of excerpts.entries()) {
      const hits = writer.search(term);
      assert.deepEqual(hits, before[i]);
      assert.equal(hits.length, 2);
      for (const hit of hits) {
        const source = sources.find((s) => s.id === hit.sourceId);
        const unit = (source.profile === BATCHED_PDF_PROFILE ? pdfUnits : docxUnits)[i];
        const ref = evidenceReference(hit);
        const resolved = reader.resolve(ref, originals);
        assert.deepEqual(resolved.locator, unit.locator);
        assert.equal(resolved.sourcePath, source.pathKey);
        assert.equal(resolved.excerpt, term);
        assert.throws(() => reader.resolve(ref, { digest: () => "stale" }), /evidence-unavailable/);
      }
    }
    assert.equal(admissions, 2 * (run + 1));
  }
});

test("opt-in is public only and exclusive of live adapters and expanded envelopes", () => {
  const syntheticReplay = { key, admit: () => null };
  for (const scope of ["restricted", "private"]) {
    assert.throws(
      () => persistentPracticalView("unused.sqlite", scope, { syntheticReplay }),
      /invalid-synthetic-replay/,
    );
  }
  for (const options of [
    { syntheticReplay: { ...syntheticReplay, key: key.subarray(1) } },
    { syntheticReplay: { ...syntheticReplay, admit: null } },
    { syntheticReplay, pdfExtractor() {} },
    { syntheticReplay, docxExtractor() {} },
    { syntheticReplay, envelope: {} },
  ])
    assert.throws(
      () => persistentPracticalView("unused.sqlite", "public", options),
      /invalid-synthetic-replay/,
    );
});

for (const pdf of [true, false]) {
  test(
    (pdf ? "PDF" : "DOCX") + " provenance and transcript failures are atomic and retryable",
    async (t) => {
      const { source, transcript, coverage } = fixture(pdf);
      const { retained } = source;
      let admitted;
      const { writer } = open(t, () => admitted);
      const publish = stage(writer, source);
      const changed = Buffer.from(transcript);
      changed[changed.length - 2] ^= 1;
      const alternate = Buffer.from(transcript);
      alternate.write("REPLAY-189", alternate.indexOf("REPLAY-188"));
      const wrongIdentity = { ...source, id: randomUUID() };
      const wrongPath = { ...source, pathKey: "docs/other" + (pdf ? ".pdf" : ".docx") };
      const wrongPins = Object.keys(pins).map((field) => ({
        ...source,
        [field]: sourceDigest("different"),
      }));
      const cases = [
        null,
        wrongIdentity,
        wrongPath,
        ...wrongPins,
        { ...source, scope: "restricted" },
        { ...source, revision: sourceDigest("old") },
        { ...source, profile: "legacy" },
        { ...source, original: Buffer.alloc(source.original.length) },
        { ...source, original: Buffer.concat([source.original, Buffer.alloc(1)]) },
        { ...source, retained: signed(wrongIdentity, transcript, coverage) },
        { ...source, retained: signed(wrongPath, transcript, coverage) },
        ...[changed, alternate, transcript.subarray(0, -1), Buffer.alloc(0)].map((bytes) => ({
          ...source,
          retained: { ...retained, transcript: bytes },
        })),
        { ...source, retained: { ...retained, mac: Buffer.alloc(32) } },
        { ...source, retained: { ...retained, coverage: { ...coverage, units: 1 } } },
        { ...source, retained: signed(source, transcript, { ...coverage, units: 1 }) },
        { ...source, retained: signed(source, transcript, { ...coverage, outcome: "failed" }) },
      ];
      for (admitted of cases) {
        await assert.rejects(publish(), /invalid-synthetic-replay/);
        assert.equal(writer.describe(source.id).outcome, "pending");
        assert.deepEqual(writer.search(excerpts[0]), []);
      }
      admitted = source;
      let observations = 0;
      await assert.rejects(
        publish({
          observe: () => ({
            revision: ++observations === 1 ? source.revision : sourceDigest("late"),
            bytes: source.original.length,
          }),
        }),
        /revision-mismatch/,
      );
      assert.deepEqual(writer.search(excerpts[0]), []);
      assert(await publish());
      assert(writer.integrity());
    },
  );
}

test("authenticated malformed frames, failed terminals and reordered batches cannot publish", async (t) => {
  const { source, events, coverage, transcript } = fixture(true);
  const [first, second, terminal] = events;
  const { writer } = open(t, () => source);
  const publish = stage(writer, source);
  const reordered = wire([second, first, terminal]);
  source.retained = { ...source.retained, transcript: reordered };
  await assert.rejects(publish(), /invalid-synthetic-replay/);
  for (const bytes of [
    reordered,
    wire([first, second]),
    wire([...events, terminal]),
    wire([first, second, { ...terminal, pages: 1 }]),
    wire([first, second, { ...terminal, revision: sourceDigest("other") }]),
    wire([first, { ...second, units: [pdfUnits[0]] }, terminal]),
    wire([
      first,
      {
        ...terminal,
        outcome: "failed",
        reason: "page-order",
        units: 0,
        pages: 0,
        excerpt_bytes: 0,
      },
    ]),
    transcript.subarray(0, -1),
    Buffer.concat([transcript, Buffer.alloc(1)]),
  ]) {
    source.retained = signed(source, bytes, coverage);
    await assert.rejects(publish(), /invalid-pdf-wire/);
    assert.deepEqual(writer.search(excerpts[0]), []);
  }
  const doc = fixture(false);
  source.retained = signed(source, transcript, coverage);
  const other = open(t, () => doc.source);
  const replace = stage(other.writer, doc.source);
  for (const bytes of [
    Buffer.from(JSON.stringify({ ...doc.docx, units: [...docxUnits].reverse() })),
    Buffer.from(
      JSON.stringify({ ...doc.docx, outcome: "failed", reasons: ["malformed-xml"], units: [] }),
    ),
    Buffer.concat([doc.transcript, Buffer.from(" ")]),
    Buffer.alloc(MAX_DOCX_SCALE_REPLY + 1),
  ]) {
    doc.source.retained = signed(doc.source, bytes, doc.coverage);
    await assert.rejects(replace());
    assert.deepEqual(other.writer.search(excerpts[0]), []);
  }
  assert(await publish());
  doc.source.retained = signed(doc.source, doc.transcript, doc.coverage);
  assert(await replace());
});

test("exact complete DOCX and zero-unit partial PDF retain their distinct coverage", async (t) => {
  const pdf = fixture(true);
  const doc = fixture(false);
  const empty = {
    outcome: "partial",
    reasons: ["no-native-text-unverified"],
    pages: 2,
    units: 0,
    excerptBytes: 0,
  };
  const batches = pdf.events.slice(0, 2).map((event) => ({ ...event, units: [] }));
  const terminal = { ...pdf.events[2], units: 0, excerpt_bytes: 0, reason: empty.reasons[0] };
  pdf.source.retained = signed(pdf.source, wire([...batches, terminal]), empty);
  const complete = { ...doc.coverage, outcome: "complete", reasons: [] };
  const frame = Buffer.from(JSON.stringify({ ...doc.docx, outcome: "complete", reasons: [] }));
  doc.source.retained = signed(doc.source, frame, complete);
  const { writer } = open(t, ({ id }) => (id === pdf.source.id ? pdf.source : doc.source));
  for (const { source } of [pdf, doc]) assert(await stage(writer, source)());
  const description = writer.describe(pdf.source.id);
  assert.equal(description.outcome, "partial");
  assert.equal(description.reason, empty.reasons[0]);
  assert.deepEqual(description.units, []);
  assert.equal(writer.describe(doc.source.id).outcome, "complete");
  assert.deepEqual(
    writer.search(excerpts[0]).map((hit) => hit.sourceId),
    [doc.source.id],
  );
});

test("late cancellation rolls back provisional writes and a superseded DOCX claim cannot commit", async (t) => {
  const pdf = fixture(true).source;
  const cancel = new AbortController();
  const { writer, file } = open(t, () => pdf, {
    verifyWrite(paths) {
      if (paths) cancel.abort();
    },
  });
  const publish = stage(writer, pdf);
  await assert.rejects(publish(undefined, cancel.signal), { name: "AbortError" });
  assert.deepEqual(writer.search(excerpts[0]), []);
  assert(await publish());
  const doc = fixture(false).source;
  const peer = persistentPracticalView(file, "public", {
    syntheticReplay: { key, admit: () => doc },
  });
  t.after(() => peer.close());
  const stale = stage(peer, doc);
  const pending = stale();
  const next = writer.stage(doc.id, sourceDigest("replacement"), undefined, doc.pathKey);
  assert.equal(await pending, false);
  assert.equal(next.outcome, "pending");
  assert.equal(writer.describe(doc.id).revision, sourceDigest("replacement"));
  assert.equal(writer.search(excerpts[0]).length, 1);
});

test("PDF replay certificates require the exact claim and sink and cannot satisfy live publication", async (t) => {
  const { source } = fixture(true);
  const authority = { key, admit: () => source };
  const claim = { ...source };
  const context = { claim, bytes: source.original.length };
  const sink = { stage() {}, discard() {} };
  assert.throws(
    () => replayPdf({ ...authority, key: Buffer.alloc(32) }, context, sink),
    /invalid-synthetic-replay/,
  );
  const controller = new AbortController();
  let discarded = 0;
  assert.throws(
    () =>
      replayPdf(
        authority,
        context,
        {
          stage: () => controller.abort(),
          discard: () => discarded++,
        },
        controller.signal,
      ),
    { name: "AbortError" },
  );
  assert.equal(discarded, 1);
  const receipt = replayPdf(authority, context, sink);
  assert(certifiedPdfReplayReceipt(receipt, sink.stage, claim));
  assert(!certifiedPdfReplayReceipt(receipt, sink.stage, { ...claim }));
  assert(!certifiedPdfReplayReceipt(receipt, () => {}, claim));
  assert(!certifiedPdfReplayReceipt({ ...receipt }, sink.stage, claim));
  assert(!certifiedPdfReceipt(receipt, sink.stage));
  assert(!certifiedPdfFailureReceipt(receipt, sink.stage));
  const live = publishWire(source.revision, sink, pdfUnits, "partial");
  assert(certifiedPdfReceipt(live, sink.stage));
  assert(!certifiedPdfReplayReceipt(live, sink.stage, claim));
  const { writer } = open(t, undefined, {
    syntheticReplay: undefined,
    pdfExtractor: (_, __, target) => replayPdf(authority, context, target),
  });
  await assert.rejects(stage(writer, source)(), /invalid-pdf-publication-receipt/);
  assert.deepEqual(writer.search(excerpts[0]), []);
});
