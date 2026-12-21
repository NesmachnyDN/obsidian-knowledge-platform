import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BATCHED_PDF_PROFILE, sourceProfile, PDF_PROFILE } from "../core/extraction-profile.mjs";
import {
  bindStorage,
  openCandidateLexicalStorage,
  openLexicalStorage,
} from "../core/storage/lexical-storage.mjs";
import { FIXTURE_COORDINATES } from "../core/source-coordinates.mjs";
import { openBatchedPdfIndex, readBatchedPdfIndex } from "../tools/internal/batched-pdf-index.mjs";
import { pdfBatchedWire } from "../tools/internal/pdf-batched-wire.mjs";
import { encodeFrame } from "../tools/internal/fixture-stdio-frames.mjs";

const revision = "a".repeat(64);
const profile = BATCHED_PDF_PROFILE;
const identity = { revision, profile };
const status = { admitted: true, code: 0, signal: null, diagnostic: false, cancelled: false };
function unit(page, line, excerpt = "repeat") {
  return {
    id: `p${page}l${line}`,
    locator: { kind: "pdf-page", page, line, startWord: 0, endWord: 1, box: [1, 2, 3, 4] },
    excerpt,
  };
}
function batch(first, last, units) {
  return { kind: "batch", ...identity, first_page: first, last_page: last, units };
}
function terminal(pages, units, excerpt_bytes) {
  return {
    kind: "terminal",
    ...identity,
    outcome: "partial",
    reason: "native-text-only",
    pages,
    units,
    excerpt_bytes,
  };
}
function push(wire, event) {
  wire.push(encodeFrame(event, 16 * 1024 ** 2));
}
function successfulWire(sink, during = () => {}) {
  const wire = pdfBatchedWire(revision, sink);
  push(
    wire,
    batch(
      1,
      8,
      Array.from({ length: 200 }, (_, i) => unit(1, i + 1)),
    ),
  );
  during();
  push(wire, batch(9, 9, [unit(9, 1, "late"), unit(9, 2)]));
  push(wire, terminal(9, 202, 1210));
  wire.end();
  return wire.finish(status);
}
function directory(t) {
  const root = mkdtempSync(join(tmpdir(), "okp-v6-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function setup(t, corpusBytes = 100000000, fence = () => {}) {
  const file = join(directory(t), "candidate.sqlite");
  const baseline = openCandidateLexicalStorage(file, true);
  bindStorage(baseline).complete("g01", revision, "public", "baseline", 10, {
    outcome: "complete",
    properties: [],
    units: [{ id: "m1", start: 0, end: 6, line: 1, excerpt: "repeat" }],
  });
  baseline.close();
  const writer = openBatchedPdfIndex(file, "public", {
    corpusBytes,
    coordinates: FIXTURE_COORDINATES,
    fence,
  });
  const reader = readBatchedPdfIndex(file, "public", FIXTURE_COORDINATES);
  const sql = openCandidateLexicalStorage(file, false, { readOnly: true });
  t.after(() => {
    writer.close();
    reader.close();
    sql.close();
  });
  const { generation } = writer.stage("g02", revision);
  const rank = () =>
    sql
      .prepare(
        "SELECT rowid, bm25(lexical) AS score FROM lexical WHERE lexical MATCH 'repeat' ORDER BY rowid",
      )
      .all();
  return { writer, reader, sql, generation, rank, file };
}

test("v6 explicit new file and exact version refusal, v5 default unchanged", (t) => {
  const root = directory(t);
  const v5 = join(root, "v5.sqlite");
  const old = openLexicalStorage(v5, true);
  assert.throws(() => bindStorage(old).stage("g01", revision, "public", "g", profile), /CHECK/);
  old.close();
  const before = readFileSync(v5);
  assert.throws(() => openCandidateLexicalStorage(v5, true), /EEXIST/);
  assert.throws(() => openCandidateLexicalStorage(v5, false), /unrecognized-index/);
  assert.deepEqual(readFileSync(v5), before);
  const v6 = join(root, "v6.sqlite");
  const candidate = openCandidateLexicalStorage(v6, true);
  assert.equal(candidate.prepare("PRAGMA user_version").get().user_version, 6);
  assert.equal(candidate.prepare("PRAGMA application_id").get().application_id, 0x4f4b5031);
  assert.equal(candidate.prepare("PRAGMA journal_mode").get().journal_mode, "wal");
  candidate.close();
  assert.throws(() => openLexicalStorage(v6, false), /unrecognized-index/);
  assert.equal(sourceProfile("test.pdf", true), PDF_PROFILE);
});

test("B1 frames publish canonical evidence and FTS together, WAL snapshot and BM25 unchanged during staging", async (t) => {
  const { writer, reader, sql, generation, rank } = setup(t);
  const baseline = rank();
  sql.exec("BEGIN");
  assert.deepEqual(rank(), baseline);
  assert.equal(
    await writer.replace("g02", generation, 64 * 1024 ** 2, async (_, sink) =>
      successfulWire(sink, () => {
        assert.deepEqual(rank(), baseline);
        assert.equal(reader.search("repeat").length, 1);
        assert.deepEqual(reader.describe("g02").units, []);
        assert.throws(() => writer.stage("g03", revision), /busy/);
        assert.throws(() => writer.close(), /busy/);
      }),
    ),
    true,
  );
  assert.deepEqual(rank(), baseline);
  sql.exec("COMMIT");
  assert.equal(rank().length, 202);
  assert.equal(reader.describe("g02").units.length, 202);
  assert.equal(reader.describe("g02").profile, profile);
  assert.equal(reader.search("late")[0].locator.page, 9);
  assert.equal(reader.search("late")[0].profile, profile);
  assert.equal(reader.describe("g02").units.at(-1).locator.page, 9);
  assert.equal(sql.prepare("SELECT bytes FROM source WHERE id='g02'").get().bytes, 64 * 1024 ** 2);
  assert.equal(sql.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
});

test("failure, discard, cancel, stale fence, invalid terminal and missing receipt roll back and release claim", async (t) => {
  let revoked = false;
  const { writer, reader, sql, generation, rank } = setup(t, 100000000, () => {
    if (revoked) throw Error("stale-authority");
  });
  const baseline = rank();
  for (const mode of ["throw", "discard", "cancel", "stale", "bad-terminal", "missing", "forged"]) {
    const controller = new AbortController();
    await assert.rejects(
      writer.replace(
        "g02",
        generation,
        100,
        async (_, sink) => {
          const wire = pdfBatchedWire(revision, sink);
          push(wire, batch(1, 8, [unit(8, 1)]));
          if (mode === "throw") throw Error("failed-source");
          if (mode === "discard") sink.discard();
          if (mode === "missing") return undefined;
          if (mode === "forged") return terminal(8, 1, 6);
          if (mode === "bad-terminal") push(wire, terminal(8, 2, 6));
          else push(wire, terminal(8, 1, 6));
          wire.end();
          const receipt = wire.finish(status);
          if (mode === "cancel") controller.abort();
          if (mode === "stale") revoked = true;
          return receipt;
        },
        controller.signal,
      ),
    );
    revoked = false;
    assert.deepEqual(rank(), baseline, mode);
    assert.deepEqual(reader.describe("g02").units, [], mode);
    assert.equal(reader.describe("g02").outcome, "pending");
    assert.equal(sql.prepare("SELECT detail FROM source WHERE id='g02'").get().detail, "{}");
  }
  assert.equal(await writer.replace("g02", "stale-generation", 100, () => assert.fail()), false);
  assert.equal(
    await writer.replace("g02", generation, 100, (_, sink) => successfulWire(sink)),
    true,
  );
});

test("bounded original corpus checks precede extraction and leave pending retriable", async (t) => {
  const { writer, reader, generation, rank } = setup(t, 109);
  const baseline = rank();
  await assert.rejects(
    writer.replace("g02", generation, 100, () => assert.fail()),
    /corpus-byte-limit/,
  );
  await assert.rejects(
    writer.replace("g02", generation, 64 * 1024 ** 2 + 1, () => assert.fail()),
    /invalid-candidate-source/,
  );
  assert.deepEqual(rank(), baseline);
  assert.equal(reader.describe("g02").outcome, "pending");
  assert.equal(
    await writer.replace("g02", generation, 99, (_, sink) => successfulWire(sink)),
    true,
  );
});

test("owner-authorized recovery clears only the exact interrupted pending claim", async (t) => {
  const { writer, reader, generation, file } = setup(t);
  const peer = openCandidateLexicalStorage(file, false);
  const token = '{"fixtureAdmission":"interrupted"}';
  peer.prepare("UPDATE source SET detail=? WHERE id='g02'").run(token);
  peer.close();
  assert.equal(await writer.replace("g02", generation, 100, () => assert.fail()), false);
  assert.equal(reader.describe("g02").outcome, "pending");
  assert.equal(writer.recover("g02", generation, "wrong-token"), false);
  assert.equal(writer.recover("g02", "wrong-generation", token), false);
  assert.equal(writer.recover("g02", generation, token), true);
  assert.equal(
    await writer.replace("g02", generation, 100, (_, sink) => successfulWire(sink)),
    true,
  );
  assert.equal(writer.recover("g02", generation, token), false);
});
