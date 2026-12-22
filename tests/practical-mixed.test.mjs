import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { extractDocxScale } from "../tools/internal/native-converter.mjs";
import {
  persistentPracticalView,
  readPracticalView,
  readScaleMarkdownView,
  persistentScaleMarkdownView,
  persistentCandidateMixedView,
  persistentMarkdownView,
} from "../core/fixture-lifecycle.mjs";
import { MD_SCALE_PROFILE } from "../core/extraction-profile.mjs";
import { DOCX_PARTIAL_REASONS } from "../core/docx-evidence.mjs";
import { sourceDigest } from "../core/source-primitives.mjs";
import {
  checkedDocxScaleExcerptBytes,
  checkedDocxScaleFrame,
  DOCX_SCALE_PROFILE,
} from "../core/docx-scale-evidence.mjs";
import {
  generateScaleFixture,
  frozen,
  localScalePeer,
  malformedDocxResults,
} from "./check_docx_scale_peer.mjs";

import { bindNamedSources } from "../core/named-sources.mjs";
import {
  PRACTICAL_COORDINATES,
  PERF_STORAGE_ENVELOPE,
  bindPracticalEnvelope,
} from "../core/source-coordinates.mjs";
import { bindStorage } from "../core/storage/lexical-storage.mjs";
import { lexicalReader } from "../core/lexical.mjs";
import { publishWire, pdfUnits, pdfAuthority } from "./support/practical-pdf.mjs";
const mdId = randomUUID(),
  pdfId = randomUUID(),
  docId = randomUUID();
function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "okp-practical-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function observation(raw) {
  return { bytes: raw.length, revision: sourceDigest(raw) };
}
function note() {
  const header = "---\nflag: true\ncount: 9\ndate: 2026-12-21\ntags: [ru, en]\n---\n";
  const pre = header + ("x".repeat(511) + "\n").repeat(150),
    term = "  Поздний token REQ-17.v2 😀  ";
  return { raw: Buffer.from(pre + term + "\n\n" + term), start: Buffer.byteLength(pre), term };
}
function setup(
  t,
  adapters = {},
  openWriter = persistentPracticalView,
  openReader = readPracticalView,
) {
  const dir = scratch(t),
    file = join(dir, "selected.sqlite");
  const writer = openWriter(file, "public", { create: true, ...adapters });
  const peer = new DatabaseSync(file);
  const reader = openReader(file, "public");
  t.after(() => {
    reader.close();
    peer.close();
    writer.close();
  });
  return { dir, file, writer, reader, peer };
}
function stage(writer, id, path, rev) {
  return writer.stage(id, rev, undefined, path).generation;
}
function nativeGold(dir, shape) {
  const file = join(dir, shape + ".docx");
  const raw = readFileSync(file);
  const { bytes, revision } = observation(raw);
  assert.deepEqual([bytes, revision], [frozen[shape].bytes, frozen[shape].sha256]);
  const saved = process.env.OKP_B2A_DOCX_EVIDENCE;
  const extract = saved
    ? () => checkedDocxScaleFrame(readFileSync(join(saved, shape + "-peer-1.json")), revision)
    : (signal) =>
        extractDocxScale(
          file,
          revision,
          new Map([[revision, bytes]]),
          signal,
          localScalePeer,
          () => {},
        );
  return { extract, bytes, revision };
}

test("one v8 authority preserves Markdown ranges, PDF pages and ordered DOCX source gold", async (t) => {
  let gold,
    extractions = 0;
  const { dir, file, writer, reader } = setup(t, {
    docxExtractor: async (_path, rev, signal) => {
      assert.equal(rev, gold.revision);
      extractions++;
      gold.reply = await gold.extract(signal);
      return gold.reply;
    },
    pdfExtractor: (_path, rev, sink) => publishWire(rev, sink, pdfUnits, "partial"),
  });
  const { raw, start, term } = note();
  const mg = stage(writer, mdId, "Notes/test.md", sourceDigest(raw));
  assert(await writer.replace(mdId, mg, () => raw));
  const pdfInfo = { revision: pdfAuthority.sha256, bytes: pdfAuthority.bytes };
  const pg = stage(writer, pdfId, "columns.pdf", pdfInfo.revision);
  assert(await writer.replace(pdfId, pg, { observe: () => pdfInfo }));
  assert.deepEqual(reader.describe(pdfId).units, pdfUnits);
  assert.deepEqual(reader.selected(pdfId, pdfUnits.at(-1).id).units, [pdfUnits.at(-1)]);
  assert.equal(reader.search("PAGE-TWO-42")[0].locator.page, 2);
  for (const shape of process.env.OKP_B2A_DOCX_EVIDENCE ? ["large", "text-heavy"] : ["small"]) {
    const srcDir = process.env.OKP_B2A_DOCX_EVIDENCE
      ? join(process.env.OKP_B2A_DOCX_EVIDENCE, "fixtures")
      : dir;
    if (shape === "small") await generateScaleFixture(dir, shape);
    gold = nativeGold(srcDir, shape);
    const { revision } = gold;
    const gen = stage(writer, docId, "tables.docx", revision);
    const current = { observe: () => gold };
    const cpu = process.cpuUsage(),
      wall = performance.now();
    assert(await writer.replace(docId, gen, current));
    assert.equal(await writer.replace(docId, gen, current), false);
    const { reply } = gold;
    const description = reader.describe(docId);
    assert.deepEqual(description.units, reply.units);
    const ordered = description.units.map(({ locator, label, excerpt }) => [
      locator.part,
      locator.path,
      locator.cellRange,
      label,
      excerpt,
    ]);
    assert.equal(sourceDigest(Buffer.from(JSON.stringify(ordered))), frozen[shape].gold_sha256);
    assert.deepEqual(description.reasons, reply.reasons);
    assert.equal(description.outcome, "partial");
    for (const u of reply.units.slice(-5))
      assert.deepEqual(reader.selected(docId, u.id).units, [u]);
    const repeats = reader.search("REPEAT-DOCX-142");
    assert.equal(repeats.length, 3);
    assert(repeats.every((hit) => hit.revision === revision && hit.profile === DOCX_SCALE_PROFILE));
    assert.deepEqual(reader.search("MIXED-BEFORE-142"), []);
    const mixed = reader.search("поздний");
    assert.deepEqual(
      new Set(mixed.map((hit) => hit.profile)),
      new Set([MD_SCALE_PROFILE, DOCX_SCALE_PROFILE]),
    );
    assert.deepEqual(
      mixed.find((hit) => hit.profile === DOCX_SCALE_PROFILE).locator,
      reply.units.at(-2).locator,
    );
    t.diagnostic(
      JSON.stringify({
        shape,
        sourceBytes: gold.bytes,
        units: reply.units.length,
        wallMs: performance.now() - wall,
        parentCpuUs: process.cpuUsage(cpu),
        peakRssKiB: process.resourceUsage().maxRSS,
      }),
    );
  }
  assert.equal(extractions, process.env.OKP_B2A_DOCX_EVIDENCE ? 2 : 1);
  const length = Buffer.byteLength(term);
  for (const word of ["TOKEN", "поздний", "REQ-17.v2"]) {
    const hits = reader.search(word, { key: "flag", type: "boolean", value: true });
    assert.deepEqual(
      hits.map((h) => [h.id, h.line, h.start, h.end, h.profile]),
      [
        ["h151", 157, start, start + length, MD_SCALE_PROFILE],
        ["h152", 159, start + length + 2, start + 2 * length + 2, MD_SCALE_PROFILE],
      ],
    );
  }
  assert.deepEqual(reader.search("PAGE-TWO-42", { key: "flag", type: "boolean", value: true }), []);
  assert.equal(writer.indexedSources().length, 3);
  assert.throws(() => readPracticalView(file, "restricted"), /invalid-markdown-index/);
  assert.equal(reader.current, undefined);
  assert(writer.integrity());
});

test("v8 PDF sink fences provisional writes, cancellation, stale reads and late receipt failure", async (t) => {
  let mode, during;
  const { writer, reader, peer } = setup(t, {
    pdfExtractor: (_, rev, sink) => publishWire(rev, sink, pdfUnits, mode, during),
  });
  const info = { bytes: pdfAuthority.bytes, revision: pdfAuthority.sha256 };
  const pg = stage(writer, pdfId, "columns.pdf", info.revision);
  const observed = { observe: () => info };
  for (mode of ["forged", "incomplete", "cancelled", "failed"]) {
    const abort = new AbortController();
    during = () => {
      assert.equal(reader.search("PAGE-TWO-42").length, 0);
      assert.equal(reader.describe(pdfId).outcome, "pending");
      assert.throws(() => writer.close(), /busy/);
      if (mode === "cancelled") abort.abort();
    };
    const result = writer.replace(pdfId, pg, observed, abort.signal);
    if (mode !== "failed") await assert.rejects(result);
    else assert(await result);
    assert.equal(peer.prepare("SELECT count(*) AS n FROM evidence").get().n, 0);
  }
  assert.equal(reader.describe(pdfId).reason, "page-order");
  assert.equal(reader.describe(pdfId).outcome, "failed");
  const renamed = writer.rename(pdfId, pg, "renamed.pdf", observed);
  assert.equal(reader.describe(pdfId).sourcePath, "renamed.pdf");
  assert.equal(writer.remove(pdfId, pg), false);
  assert(writer.remove(pdfId, renamed.generation));
  assert.equal(reader.describe(pdfId), null);
});

test("v8 identity, claim and version fences preserve originals and refuse incompatible peer changes", async (t) => {
  const { file, dir, writer, reader, peer } = setup(t);
  const { raw } = note(),
    revision = sourceDigest(raw);
  assert.throws(
    () => writer.stage(mdId, revision, MD_SCALE_PROFILE, "doc.pdf"),
    /profile-mismatch/,
  );
  assert.throws(() => stage(writer, mdId, "new.xlsx", revision));
  const generation = stage(writer, mdId, "one.md", revision);
  await assert.rejects(
    writer.replace(mdId, generation, () => Buffer.from("other")),
    /revision-mismatch/,
  );
  const changed = randomUUID();
  await assert.rejects(
    writer.replace(mdId, generation, () => {
      peer.prepare("UPDATE source SET generation=?").run(changed);
      return raw;
    }),
    { code: "FIXTURE_ADMISSION_RECOVERY_REQUIRED" },
  );
  assert(writer.remove(mdId, changed));
  const gen = stage(writer, mdId, "one.md", revision);
  assert(await writer.replace(mdId, gen, () => raw));
  peer
    .prepare("UPDATE extraction_profile SET contract='bad' WHERE profile=?")
    .run(MD_SCALE_PROFILE);
  assert.throws(() => reader.search("token"), /profile-registry/);
  peer
    .prepare("UPDATE extraction_profile SET contract='markdown-line-evidence-v1' WHERE profile=?")
    .run(MD_SCALE_PROFILE);
  assert.equal(reader.search("token").length, 2);
  peer.exec("PRAGMA foreign_keys=OFF");
  peer.exec("UPDATE source SET profile='unknown'");
  assert.throws(() => reader.describe(mdId));
  peer.prepare("UPDATE source SET profile=?").run(MD_SCALE_PROFILE);
  peer.exec("UPDATE evidence SET start=start+1 WHERE unit='h152'");
  assert.throws(() => writer.indexedSources(), /scale-evidence/);
  assert.throws(() => readScaleMarkdownView(file, "public"), /unrecognized-index/);
  for (const [i, open] of [
    persistentMarkdownView,
    persistentCandidateMixedView,
    persistentScaleMarkdownView,
  ].entries()) {
    const old = join(dir, i + ".sqlite");
    open(old, "public", { create: true }).close();
    const before = readFileSync(old);
    assert.throws(() => persistentPracticalView(old, "public"), /unrecognized-index/);
    assert.deepEqual(readFileSync(old), before);
  }
  for (const ext of ["-wal", "-shm", "-journal"]) {
    const orphan = join(dir, ext + ".sqlite");
    writeFileSync(orphan + ext, "orphan");
    assert.throws(() => persistentPracticalView(orphan, "public", { create: true }), /sidecar/);
    assert.equal(existsSync(orphan), false);
  }
});

test("v8 Markdown line increments must fit the intervening original byte gap", async (t) => {
  const { writer, reader, peer } = setup(t);
  const raw = Buffer.from("a".repeat(100) + "\nz");
  assert(await writer.replace(mdId, stage(writer, mdId, "one.md", sourceDigest(raw)), () => raw));
  const expected = [
    { id: "h1", start: 0, end: 100, line: 1, excerpt: "a".repeat(100) },
    { id: "h2", start: 101, end: 102, line: 2, excerpt: "z" },
  ];
  function check() {
    assert.deepEqual(reader.describe(mdId).units, expected);
    assert.deepEqual(reader.selected(mdId, "h2").units, [expected[1]]);
    assert.equal(reader.search("z")[0].line, 2);
  }
  check();
  for (const line of [3, 99]) {
    peer.prepare("UPDATE evidence SET line=? WHERE unit='h2'").run(line);
    for (const read of [
      () => reader.search("z"),
      () => reader.search("absent"),
      () => reader.describe(mdId),
      () => reader.selected(mdId, "h1"),
      () => reader.selected(mdId, "h2"),
    ])
      assert.throws(read, /invalid-scale-evidence/);
    peer.exec("UPDATE evidence SET line=2 WHERE unit='h2'");
    check();
  }
  const mixed = Buffer.from("\r\né\r\n次\n\n字\r\n \r\nlast");
  assert(
    await writer.replace(mdId, stage(writer, mdId, "one.md", sourceDigest(mixed)), () => mixed),
  );
  assert.deepEqual(reader.describe(mdId).units, [
    { id: "h1", start: 2, end: 4, line: 2, excerpt: "é" },
    { id: "h2", start: 6, end: 9, line: 3, excerpt: "次" },
    { id: "h3", start: 11, end: 14, line: 5, excerpt: "字" },
    { id: "h4", start: 19, end: 23, line: 7, excerpt: "last" },
  ]);
  assert.equal(reader.search("last")[0].line, 7);
});

for (const [version, openWriter, openReader] of [
  [7, persistentScaleMarkdownView, readScaleMarkdownView],
  [8, persistentPracticalView, readPracticalView],
]) {
  test("v" + version + " checks physical Markdown line geometry on warm reads", async (t) => {
    const { writer, reader, peer } = setup(t, {}, openWriter, openReader);
    const setLine = peer.prepare("UPDATE evidence SET line=? WHERE unit=?");
    for (const delimiter of ["\r", "\n", "\r\n"]) {
      for (const [prefix, firstLine] of [
        ["", 1],
        [delimiter, 2],
        ["  \t" + delimiter, 2],
        ["\ufeff---\r\nflag: true\r\n---\r\n", 4],
      ]) {
        for (const skipped of [[], [""], [" "], ["\u3000", ""]]) {
          const first = "  α😀 ",
            last = "z";
          const gap = delimiter + skipped.map((line) => line + delimiter).join("");
          const raw = Buffer.from(prefix + first + gap + last);
          const { generation } = writer.stage(mdId, sourceDigest(raw), MD_SCALE_PROFILE, "one.md");
          assert(await writer.replace(mdId, generation, () => raw));
          const end = Buffer.byteLength(prefix + first);
          const line = firstLine + skipped.length + 1;
          const expected = [
            { id: "h1", start: Buffer.byteLength(prefix), end, line: firstLine, excerpt: first },
            { id: "h2", start: end + Buffer.byteLength(gap), end: raw.length, line, excerpt: last },
          ];
          function healthy() {
            assert.deepEqual(reader.describe(mdId).units, expected);
            assert.deepEqual(reader.selected(mdId, "h2").units, [expected[1]]);
            assert.equal(reader.search(last)[0].line, line);
          }
          function refuseThenRestore(unit, impossible) {
            setLine.run(impossible, unit.id);
            assert.throws(() => reader.search(last), /invalid-scale-evidence/);
            assert.throws(() => reader.describe(mdId), /invalid-scale-evidence/);
            assert.throws(() => reader.selected(mdId, "h1"), /invalid-scale-evidence/);
            setLine.run(unit.line, unit.id);
            healthy();
          }
          healthy();
          if (prefix) refuseThenRestore(expected[0], 1);
          if (Buffer.byteLength(gap) > 2) refuseThenRestore(expected[1], firstLine + 1);
        }
      }
    }
  });
}

for (const [envelope, mib] of [
  [undefined, 256],
  [PERF_STORAGE_ENVELOPE, 2304],
]) {
  test(`v8 ${mib} MiB publication, reopen and peer limits include failed results`, async (t) => {
    let launches = 0,
      cancel;
    const adapters = {
      pdfExtractor: (_, rev, sink) => {
        launches++;
        cancel?.abort();
        cancel?.signal.throwIfAborted();
        return publishWire(rev, sink, pdfUnits, "failed");
      },
    };
    const grant = (path, scope) => bindPracticalEnvelope(path, scope, envelope);
    const openWriter = (path, scope, options) =>
      persistentPracticalView(path, scope, { ...options, envelope: grant(path, scope) });
    const openReader = (path, scope) => readPracticalView(path, scope, grant(path, scope));
    const { writer, reader, peer, file } = setup(t, adapters, openWriter, openReader);
    const max = 64 * 1024 ** 2,
      revision = pdfAuthority.sha256;
    const observed = (bytes, rev = revision) => ({ observe: () => ({ bytes, revision: rev }) });
    const generations = Array.from({ length: mib / 64 + 2 }, (_, i) => {
      const id = randomUUID();
      return [id, stage(writer, id, i + ".pdf", revision)];
    });
    const [first] = generations,
      extra = generations.at(-1),
      last = generations.at(-2);
    await assert.rejects(writer.replace(...first, observed(max + 1)), /source-limit/);
    await assert.rejects(
      writer.replace(...first, observed(max, "a".repeat(64))),
      /revision-mismatch/,
    );
    assert.equal(launches, 0);
    cancel = new AbortController();
    await assert.rejects(writer.replace(...first, observed(max), cancel.signal), /abort/i);
    cancel = undefined;
    for (const args of generations.slice(0, -3))
      assert(await writer.replace(...args, observed(max)));
    assert(await writer.replace(...generations.at(-3), observed(max - 1)));
    assert(await writer.replace(...last, observed(1)));
    assert.equal(
      peer.prepare("SELECT sum(bytes) AS total FROM source").get().total,
      mib * 1024 ** 2,
    );
    assert.equal(reader.describe(last[0]).outcome, "failed");
    assert.equal(launches, generations.length);
    await assert.rejects(writer.replace(...extra, observed(1)), /corpus-byte-limit/);
    assert.equal(reader.describe(extra[0]).outcome, "pending");
    const reopened = openReader(file, "public");
    const reopenedWriter = openWriter(file, "public", adapters);
    try {
      assert.equal(reopened.describe(last[0]).outcome, "failed");
      await assert.rejects(reopenedWriter.replace(...extra, observed(1)), /corpus-byte-limit/);
      if (envelope) {
        assert.throws(() => readPracticalView(file, "public"), /invalid-scale-index/);
        assert.throws(() => persistentPracticalView(file, "public"), /invalid-scale-index/);
      }
      peer.prepare("UPDATE source SET bytes=bytes+1 WHERE id=?").run(last[0]);
      assert.throws(() => reader.search("absent"), /invalid-scale-index/);
      assert.throws(() => reopened.search("absent"), /invalid-scale-index/);
      assert.throws(() => reopenedWriter.indexedSources(), /invalid-scale-index/);
      assert.throws(() => openReader(file, "public"), /invalid-scale-index/);
      peer.prepare("UPDATE source SET bytes=bytes-1 WHERE id=?").run(last[0]);
      assert(writer.remove(...first));
      assert(await reopenedWriter.replace(...extra, observed(1)));
    } finally {
      reopened.close();
      reopenedWriter.close();
    }
  });
}

function completeDocx(revision) {
  const item = {
    id: "word/document.xml:0.1",
    label: "heading",
    excerpt: "anchor",
    locator: {
      kind: "docx-structure",
      part: "word/document.xml",
      path: [0, 1],
      startChar: 0,
      endChar: 6,
      cellRange: null,
    },
  };
  return {
    revision,
    profile: DOCX_SCALE_PROFILE,
    outcome: "complete",
    properties: [],
    reasons: [],
    units: [item],
  };
}

test("v8 refuses malformed DOCX adapter records and arrays, releases and retries each claim", async (t) => {
  const revision = "a".repeat(64);
  const gold = completeDocx(revision);
  const table = structuredClone(gold);
  const [cell] = table.units;
  cell.locator.path = [0, 1, 0, 0, 0];
  cell.id = cell.locator.part + ":" + cell.locator.path.join(".");
  cell.locator.cellRange = [0, 1, 0, 1];
  table.outcome = "partial";
  table.reasons = ["unsupported-block-content", "unsupported-table-structure"];
  assert.equal(checkedDocxScaleExcerptBytes(table, revision), 6);
  const missingPathSlot = structuredClone(gold);
  delete missingPathSlot.units[0].locator.path[1];
  missingPathSlot.units[0].id = "word/document.xml:0.";
  let reply,
    calls = 0;
  const { file, writer, reader, peer } = setup(t, {
    docxExtractor: () => {
      calls++;
      return reply;
    },
  });
  const read = { observe: () => ({ revision, bytes: 1024 }) };
  const invalidResults = [missingPathSlot, ...malformedDocxResults(table)];
  t.diagnostic(
    `${invalidResults.length} adapter shapes, each with a same-generation retry and fresh read`,
  );
  for (const invalid of invalidResults) {
    const gen = stage(writer, docId, "one.docx", revision);
    reply = invalid;
    assert.throws(
      () => checkedDocxScaleExcerptBytes(reply, revision),
      /INVALID_DOCX_SCALE_EVIDENCE/,
    );
    await assert.rejects(writer.replace(docId, gen, read), /INVALID_DOCX_SCALE_EVIDENCE/);
    assert.deepEqual(
      { ...peer.prepare("SELECT outcome,detail,bytes FROM source").get() },
      { outcome: "pending", detail: "{}", bytes: 0 },
    );
    assert.equal(peer.prepare("SELECT count(*) AS n FROM evidence").get().n, 0);
    assert.equal(
      peer.prepare("SELECT count(*) AS n FROM lexical WHERE lexical MATCH 'anchor'").get().n,
      0,
    );
    assert.deepEqual(reader.search("anchor"), []);
    reply = table;
    const before = calls;
    assert(await writer.replace(docId, gen, read));
    assert.equal(await writer.replace(docId, gen, read), false);
    assert.equal(calls, before + 1);
    const fresh = readPracticalView(file, "public");
    try {
      assert.deepEqual(fresh.describe(docId).units, table.units);
      assert.equal(fresh.search("anchor").length, 1);
    } finally {
      fresh.close();
    }
    assert(writer.remove(docId, gen));
  }
});

test("v8 round-trips maximum DOCX path, escaped part and Unicode excerpt through a fresh proof", async (t) => {
  const revision = "a".repeat(64);
  const value = completeDocx(revision);
  const [unit] = value.units;
  const part = '"'.repeat(251) + ".xml",
    path = Array(61).fill(99999);
  const prefix = '\ufeffanchor 😀я"\\\t\n\r ';
  const bytes = 4 * 1024 ** 2;
  unit.excerpt = prefix + " ".repeat(bytes - Buffer.byteLength(prefix));
  unit.locator = {
    ...unit.locator,
    part,
    path,
    cellRange: [99999, 100000, 127, 128],
    endChar: [...prefix].length + bytes - Buffer.byteLength(prefix),
  };
  unit.id = part + ":" + path.join(".");
  unit.label = "furniture";
  value.outcome = "partial";
  value.reasons = DOCX_PARTIAL_REASONS.filter(
    (reason) => reason !== "empty-content-unverified",
  ).sort();
  const { file, writer, peer } = setup(t, { docxExtractor: () => value });
  assert(
    await writer.replace(docId, stage(writer, docId, "max.docx", revision), {
      observe: () => ({ revision, bytes: 32 * 1024 ** 2 }),
    }),
  );
  assert.deepEqual(
    {
      ...peer
        .prepare(
          "SELECT octet_length(unit) AS id, octet_length(locator) AS locator, octet_length(body) AS body FROM evidence",
        )
        .get(),
    },
    {
      id: Buffer.byteLength(unit.id),
      locator: Buffer.byteLength(JSON.stringify(unit.locator)),
      body: bytes,
    },
  );
  const fresh = readPracticalView(file, "public");
  try {
    assert.deepEqual(fresh.describe(docId).reasons, value.reasons);
    assert.deepEqual(fresh.selected(docId, unit.id).units, value.units);
    assert.equal(fresh.search("anchor")[0].excerpt, unit.excerpt);
  } finally {
    fresh.close();
  }
});

test("peer binary evidence corruption fences every committed route until repair", async (t) => {
  const revision = "a".repeat(64);
  const result = completeDocx(revision);
  const [item] = result.units;
  const { writer, reader, peer } = setup(t, {
    docxExtractor: () => result,
    pdfExtractor: (_, rev, sink) => publishWire(rev, sink, pdfUnits, "partial"),
  });
  const observation = { observe: () => ({ revision, bytes: 1024 }) };
  assert(await writer.replace(docId, stage(writer, docId, "doc.docx", revision), observation));
  assert(await writer.replace(pdfId, stage(writer, pdfId, "doc.pdf", revision), observation));
  const update = peer.prepare("UPDATE evidence SET locator=? WHERE source=? AND unit=?");
  const setDetail = peer.prepare("UPDATE source SET detail=? WHERE id=?");
  const pdfDetail = peer.prepare("SELECT detail FROM source WHERE id=?").get(pdfId).detail;
  for (const [damage, restore] of [
    [
      () => update.run(JSON.stringify({ ...item.locator, path: [0, 2] }), docId, item.id),
      () => update.run(JSON.stringify(item.locator), docId, item.id),
    ],
    [
      () => update.run(" ".repeat(2049), pdfId, pdfUnits[0].id),
      () => update.run(JSON.stringify(pdfUnits[0].locator), pdfId, pdfUnits[0].id),
    ],
    [
      () => setDetail.run(JSON.stringify({ ...JSON.parse(pdfDetail), unitCount: 1 }), pdfId),
      () => setDetail.run(pdfDetail, pdfId),
    ],
    [
      () => setDetail.run(JSON.stringify({ properties: [], reasons: ["invented"] }), docId),
      () =>
        setDetail.run(
          JSON.stringify({ properties: [], reasons: [], unitCount: 1, excerpt_bytes: 6 }),
          docId,
        ),
    ],
  ]) {
    damage();
    for (const read of [
      () => reader.search("absent"),
      () => reader.selected(docId, item.id),
      () => reader.describe(pdfId),
      () => writer.indexedSources(),
    ])
      assert.throws(read);
    restore();
    assert.equal(reader.search("anchor")[0].id, item.id);
  }
});

test("unchanged mixed searches fetch accepted excerpts and skip the peer-version evidence proof", async (t) => {
  const { writer, peer } = setup(t, {
    pdfExtractor: (_, rev, sink) => publishWire(rev, sink, pdfUnits, "partial"),
  });
  const { raw } = note();
  assert(await writer.replace(mdId, stage(writer, mdId, "one.md", sourceDigest(raw)), () => raw));
  assert(
    await writer.replace(pdfId, stage(writer, pdfId, "one.pdf", pdfAuthority.sha256), {
      observe: () => ({ bytes: pdfAuthority.bytes, revision: pdfAuthority.sha256 }),
    }),
  );
  const calls = { proof: 0, detail: 0, hit: 0 };
  const db = {
    exec: (sql) => peer.exec(sql),
    prepare(sql) {
      const stmt = peer.prepare(sql);
      const count = sql.includes("FROM evidence e LEFT JOIN source")
        ? "proof"
        : sql.includes("bytes FROM source WHERE id=?")
          ? "detail"
          : sql.includes("FROM evidence WHERE rowid=?")
            ? "hit"
            : null;
      return count
        ? {
            get(...args) {
              calls[count]++;
              return stmt.get(...args);
            },
          }
        : stmt;
    },
  };
  const storage = bindStorage(db),
    named = bindNamedSources(db, "public", PRACTICAL_COORDINATES);
  const read = lexicalReader(storage, () => true, PRACTICAL_COORDINATES);
  function query(term, predicate) {
    return named.readSnapshot(() => read.search(term, predicate));
  }
  assert.equal(query("token").length, 2);
  assert.equal(calls.proof, 1);
  Object.assign(calls, { detail: 0, hit: 0 });
  assert.equal(query("PAGE-TWO-42", { key: "flag", type: "boolean", value: true }).length, 0);
  assert.deepEqual(calls, { proof: 1, detail: 1, hit: 0 });
  assert.equal(query("token").length, 2);
  assert.deepEqual(calls, { proof: 1, detail: 2, hit: 2 });
});

test("DOCX completion rechecks source identity, generation and cancellation after the adapter returns", async (t) => {
  let after,
    reason = "malformed-archive",
    version = "a".repeat(64);
  const { writer, reader, peer } = setup(t, {
    docxExtractor: (_path, revision) => {
      after?.();
      return {
        revision,
        profile: DOCX_SCALE_PROFILE,
        outcome: "failed",
        reasons: [reason],
        properties: [],
        units: [],
      };
    },
  });
  const original = version;
  const gen = stage(writer, docId, "file.docx", version);
  const read = { observe: () => ({ revision: version, bytes: 15 }) };
  after = () => {
    version = "b".repeat(64);
  };
  await assert.rejects(writer.replace(docId, gen, read), /revision-mismatch/);
  version = original;
  const controller = new AbortController();
  after = () => controller.abort();
  await assert.rejects(writer.replace(docId, gen, read, controller.signal), { name: "AbortError" });
  after = undefined;
  reason = "unknown";
  await assert.rejects(writer.replace(docId, gen, read), /INVALID_DOCX_SCALE_EVIDENCE/);
  reason = "malformed-archive";
  const newGeneration = randomUUID();
  after = () => peer.prepare("UPDATE source SET generation=?,detail='{}'").run(newGeneration);
  assert.equal(await writer.replace(docId, gen, read), false);
  assert.equal(reader.describe(docId).outcome, "pending");
  after = undefined;
  assert(await writer.replace(docId, newGeneration, read));
  assert.deepEqual(reader.describe(docId).reasons, [reason]);
});

test("v8 refuses peer replacement of an FTS trigger with the same name", (t) => {
  const { peer, reader } = setup(t);
  const { sql } = peer.prepare("SELECT sql FROM sqlite_schema WHERE name='evidence_insert'").get();
  peer.exec(
    "DROP TRIGGER evidence_insert; CREATE TRIGGER evidence_insert AFTER INSERT ON evidence BEGIN SELECT 1; END;",
  );
  assert.throws(() => reader.search("text"), /practical-schema/);
  peer.exec("DROP TRIGGER evidence_insert");
  peer.exec(sql);
  assert.deepEqual(reader.search("text"), []);
});

test("v8 refuses noncanonical schema objects on reopen and after a warm peer schema change", async (t) => {
  const { file, peer, reader, writer } = setup(t);
  const raw = Buffer.from("text"),
    revision = sourceDigest(raw),
    second = randomUUID();
  assert(await writer.replace(mdId, stage(writer, mdId, "one.md", revision), () => raw));
  const expected = reader.describe(mdId);
  assert.equal(reader.search("text").length, 1);
  for (const [add, drop] of [
    ["CREATE UNIQUE INDEX unique_scope ON source(scope)", "DROP INDEX unique_scope"],
    ["CREATE INDEX lexical_extra ON evidence(line)", "DROP INDEX lexical_extra"],
    ["CREATE TABLE lexical_extra (value TEXT UNIQUE)", "DROP TABLE lexical_extra"],
    ["CREATE VIEW extra_view AS SELECT id FROM source", "DROP VIEW extra_view"],
    [
      "ALTER TABLE lexical_docsize ADD COLUMN extra TEXT",
      "ALTER TABLE lexical_docsize DROP COLUMN extra",
    ],
  ]) {
    peer.exec(add);
    for (const operation of [
      () => reader.search("text"),
      () => reader.describe(mdId),
      () => reader.selected(mdId, "h1"),
      () => readPracticalView(file, "public").close(),
      () => persistentPracticalView(file, "public").close(),
      () => stage(writer, second, "two.md", revision),
    ])
      assert.throws(operation, /invalid-practical-schema/);
    peer.exec(drop);
    assert.deepEqual(reader.describe(mdId), expected);
    assert.deepEqual(reader.selected(mdId, "h1").units, expected.units);
    assert.equal(reader.search("text").length, 1);
    const reopened = readPracticalView(file, "public");
    try {
      assert.deepEqual(reopened.describe(mdId), expected);
    } finally {
      reopened.close();
    }
  }
  assert(await writer.replace(second, stage(writer, second, "two.md", revision), () => raw));
  assert.equal(reader.search("text").length, 2);
});

for (const envelope of [undefined, PERF_STORAGE_ENVELOPE]) {
  test(`v8 ${envelope ?? "default"} refuses source 10001 in staging and peer proof`, (t) => {
    const grant = (file, scope) => bindPracticalEnvelope(file, scope, envelope);
    const { peer, writer, reader } = setup(
      t,
      {},
      (file, scope, options) =>
        persistentPracticalView(file, scope, { ...options, envelope: grant(file, scope) }),
      (file, scope) => readPracticalView(file, scope, grant(file, scope)),
    );
    const revision = "f".repeat(64),
      generation = randomUUID();
    const insert = peer.prepare(
      "INSERT INTO source(id,path_key,rev,scope,generation,profile,bytes,outcome,detail) VALUES(?,?,?,'public',?,?,0,'pending','{}')",
    );
    peer.exec("BEGIN IMMEDIATE");
    for (let i = 0; i < 10000; i++)
      insert.run(randomUUID(), i + ".md", revision, generation, MD_SCALE_PROFILE);
    peer.exec("COMMIT");
    assert.throws(() => stage(writer, mdId, "extra.md", revision), /source-count-limit/);
    insert.run(mdId, "extra.md", revision, generation, MD_SCALE_PROFILE);
    assert.throws(() => reader.search("absent"), /invalid-scale-index/);
  });
}
