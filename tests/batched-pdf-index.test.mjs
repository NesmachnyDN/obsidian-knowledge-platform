import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  lstatSync,
  symlinkSync,
  readlinkSync,
} from "node:fs";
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
import { certifiedPdfReceipt, pdfBatchedWire } from "../tools/internal/pdf-batched-wire.mjs";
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

test("candidate creation refuses and preserves orphan sidecar entries", (t) => {
  const root = directory(t);
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const regular = join(root, `regular${suffix}.sqlite`);
    writeFileSync(regular + suffix, "orphan");
    assert.throws(() => openCandidateLexicalStorage(regular, true), {
      message: "candidate-sidecar-exists",
    });
    assert.throws(() => lstatSync(regular), { code: "ENOENT" });
    assert.equal(readFileSync(regular + suffix, "utf8"), "orphan");
    const dangling = join(root, `dangling${suffix}.sqlite`);
    const target = join(root, "missing");
    symlinkSync(target, dangling + suffix);
    assert.throws(() => openCandidateLexicalStorage(dangling, true), {
      message: "candidate-sidecar-exists",
    });
    assert.throws(() => lstatSync(dangling), { code: "ENOENT" });
    assert.equal(readlinkSync(dangling + suffix), target);
    assert.throws(() => lstatSync(target), { code: "ENOENT" });
  }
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
  const failures = {
    throw: { message: "failed-source" },
    discard: { message: "invalid-pdf-publication-receipt" },
    cancel: { name: "AbortError" },
    stale: { message: "stale-authority" },
    "bad-terminal": { message: "invalid-pdf-wire" },
    missing: { message: "invalid-pdf-publication-receipt" },
    forged: { message: "invalid-pdf-publication-receipt" },
    "late-completion": { message: "completion-receipt-failed" },
  };
  for (const [mode, expected] of Object.entries(failures)) {
    const controller = new AbortController();
    let staged = false;
    let failureReached = false;
    let certified = false;
    await assert.rejects(
      writer.replace(
        "g02",
        generation,
        100,
        async (_, sink) => {
          const wire = pdfBatchedWire(
            revision,
            mode === "bad-terminal"
              ? {
                  stage(event) {
                    sink.stage(event);
                    staged = true;
                  },
                  discard: sink.discard,
                }
              : sink,
          );
          push(wire, batch(1, 8, [unit(8, 1)]));
          if (mode === "bad-terminal") {
            push(wire, terminal(8, 2, 6));
            wire.end();
            failureReached = true;
            return wire.finish(status);
          }
          push(wire, terminal(8, 1, 6));
          wire.end();
          const receipt = wire.finish(status);
          certified = certifiedPdfReceipt(receipt, sink.stage);
          staged = certified;
          if (mode === "throw") {
            failureReached = true;
            throw Error("failed-source");
          }
          if (mode === "discard") sink.discard();
          if (mode === "cancel") controller.abort();
          if (mode === "stale") revoked = true;
          failureReached = true;
          if (mode === "missing") return undefined;
          if (mode === "forged") return terminal(8, 1, 6);
          if (mode === "late-completion") throw Error("completion-receipt-failed");
          return receipt;
        },
        controller.signal,
      ),
      expected,
    );
    assert.equal(staged, true, mode);
    assert.equal(failureReached, true, mode);
    assert.equal(certified, mode !== "bad-terminal", mode);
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
  let extractionReached = false;
  const extract = () => {
    extractionReached = true;
  };
  await assert.rejects(writer.replace("g02", generation, 100, extract), /corpus-byte-limit/);
  await assert.rejects(
    writer.replace("g02", generation, 64 * 1024 ** 2 + 1, extract),
    /invalid-candidate-source/,
  );
  assert.equal(extractionReached, false);
  assert.deepEqual(rank(), baseline);
  assert.equal(reader.describe("g02").outcome, "pending");
  assert.equal(
    await writer.replace("g02", generation, 99, (_, sink) => successfulWire(sink)),
    true,
  );
});

test("named candidate fences path, profile, scope and replaced generation", async (t) => {
  const file = join(directory(t), "named.sqlite");
  const id = "12345678-1234-4234-8234-123456789abc";
  const md = "12345678-1234-4234-8234-123456789abd";
  const path = "papers/source.pdf";
  const options = { corpusBytes: 1000 };
  const db = openCandidateLexicalStorage(file, true);
  bindStorage(db).stage(md, revision, "public", "old-profile", PDF_PROFILE, "papers/old.pdf");
  db.close();
  assert.throws(() => openBatchedPdfIndex(file, "restricted", options), {
    message: "invalid-candidate-scope",
  });
  const writer = openBatchedPdfIndex(file, "public", options);
  const reader = readBatchedPdfIndex(file, "public");
  const otherScope = readBatchedPdfIndex(file, "restricted");
  t.after(() => {
    writer.close();
    reader.close();
    otherScope.close();
  });
  assert.throws(() => writer.stage(id, revision, "../source.pdf"), {
    message: "invalid-candidate-source",
  });
  assert.throws(() => writer.stage(id, revision, "papers/source.md"), {
    message: "invalid-candidate-source",
  });
  assert.throws(() => writer.stage(md, revision, "papers/old.pdf"), {
    message: "source-profile-or-scope-mismatch",
  });
  const { generation } = writer.stage(id, revision, path);
  assert.throws(() => writer.stage(id, revision, "papers/other.pdf"), {
    message: "source-profile-or-scope-mismatch",
  });
  assert.equal(await writer.replace(id, generation, 100, (_, sink) => successfulWire(sink)), true);
  assert.equal(otherScope.describe(id), null);
  assert.deepEqual(otherScope.search("repeat"), []);
  const nextRevision = "b".repeat(64);
  const next = writer.stage(id, nextRevision, path);
  assert.notEqual(next.generation, generation);
  let extractionReached = false;
  const extract = () => {
    extractionReached = true;
  };
  assert.equal(await writer.replace(id, generation, 100, extract), false);
  assert.equal(await writer.replace(md, "old-profile", 100, extract), false);
  assert.equal(extractionReached, false);
  assert.equal(reader.describe(id).revision, nextRevision);
  assert.equal(reader.describe(id).outcome, "pending");
  assert.deepEqual(reader.describe(id).units, []);
  assert.deepEqual(reader.search("repeat"), []);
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

// #136: characterize the current row-level FTS behavior on controlled PDF wire
// evidence, not native extraction or a proposed logical reading-order profile.
test("batched PDF lexical baseline preserves original row and locator boundaries", async (t) => {
  const { writer, reader, generation, file } = setup(t);
  const gold = [
    [1, 1, "quiet harbor", [50, 90, 150, 102]],
    [1, 2, "wrapped cloud", [50, 110, 150, 122]],
    [1, 3, "service path", [50, 130, 150, 142]],
    [1, 4, "inter-", [50, 150, 110, 162]],
    [1, 5, "operability", [50, 170, 140, 182]],
    [1, 6, "left column", [50, 190, 150, 202]],
    [1, 7, "right column", [320, 190, 420, 202]],
    [1, 8, "page end", [50, 700, 150, 712]],
    [2, 1, "page start", [50, 90, 150, 102]],
  ];
  const units = gold.map(([page, line, excerpt, box]) => ({
    ...unit(page, line, excerpt),
    locator: {
      kind: "pdf-page",
      page,
      line,
      startWord: 0,
      endWord: excerpt.split(" ").length,
      box,
    },
  }));
  assert.equal(
    await writer.replace("g02", generation, 1000, (_, sink) => {
      const wire = pdfBatchedWire(revision, sink);
      push(wire, batch(1, 2, units));
      push(
        wire,
        terminal(
          2,
          units.length,
          units.reduce((sum, u) => sum + Buffer.byteLength(u.excerpt), 0),
        ),
      );
      wire.end();
      return wire.finish(status);
    }),
    true,
  );
  for (const [query, indices] of [
    ["quiet harbor", [0]],
    ["quiet", [0]],
    ["wrapped", [1]],
    ["cloud", [1]],
    ["service", [2]],
    ["inter-", [3]],
    ["operability", [4]],
    ["left", [5]],
    ["column", [5, 6]],
    ["right", [6]],
    ["end", [7]],
    ["page", [7, 8]],
    ["start", [8]],
  ]) {
    const expected = indices.map((index) => {
      const [page, line, excerpt, box] = gold[index];
      return {
        sourceId: "g02",
        revision,
        profile,
        id: `p${page}l${line}`,
        excerpt,
        locator: {
          kind: "pdf-page",
          page,
          line,
          startWord: 0,
          endWord: excerpt.split(" ").length,
          box,
        },
      };
    });
    assert.deepEqual(reader.search(query), expected, query);
  }
  for (const query of [
    "cloud service",
    "interoperability",
    "inter- operability",
    "column right",
    "end page",
    "repeat quiet",
  ]) {
    assert.deepEqual(reader.search(query), [], query);
  }
  assert.deepEqual(reader.search("repeat"), [
    { sourceId: "g01", revision, id: "m1", start: 0, end: 6, line: 1, excerpt: "repeat" },
  ]);
  const other = readBatchedPdfIndex(file, "restricted", FIXTURE_COORDINATES);
  try {
    assert.deepEqual(other.search("quiet harbor"), []);
  } finally {
    other.close();
  }
});
