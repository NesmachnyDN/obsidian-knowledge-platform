import assert from "node:assert/strict";
import { test } from "node:test";
import { checkedBatchedPdfUnit, checkedPdfUnit } from "../core/extraction-profile.mjs";
import { pdfBatchedWire } from "../tools/internal/pdf-batched-wire.mjs";

const revision = "a".repeat(64);
const identity = { revision, profile: "pdf-poppler-24.02.0-noble.11-native-lines-batched-v2" };
const status = { admitted: true, code: 0, signal: null, diagnostic: false, cancelled: false };
const unit = (page, line = 1, excerpt = "é") => ({
  id: `p${page}l${line}`,
  locator: { kind: "pdf-page", page, line, startWord: 0, endWord: 1, box: [1, 2, 3, 4] },
  excerpt,
});
const batch = (first, last, units = []) => ({
  kind: "batch",
  ...identity,
  first_page: first,
  last_page: last,
  units,
});
const terminal = (pages, units = 0, excerpt_bytes = 0) => ({
  kind: "terminal",
  ...identity,
  outcome: "partial",
  reason: units ? "native-text-only" : "no-native-text-unverified",
  pages,
  units,
  excerpt_bytes,
});
function frame(event, padding = 0) {
  const json = Buffer.from(JSON.stringify(event));
  const result = Buffer.alloc(4 + Math.max(json.length, padding), 32);
  result.writeUInt32BE(result.length - 4);
  json.copy(result, 4);
  return result;
}
function receiver(stage) {
  const staged = [];
  let discarded = 0;
  const wire = pdfBatchedWire(revision, {
    stage: stage ?? ((event) => staged.push(event)),
    discard() {
      staged.length = 0;
      discarded++;
    },
  });
  return { wire, staged, discarded: () => discarded };
}
function rejects(chunks, processStatus = status, action = () => {}) {
  const r = receiver();
  r.wire.push(frame(batch(1, 8, [unit(8)])));
  assert.equal(r.staged.length, 1);
  for (const chunk of chunks) r.wire.push(chunk);
  action(r.wire, r);
  r.wire.end();
  assert.throws(() => r.wire.finish(processStatus));
  assert.deepEqual(r.staged, []);
  assert.equal(r.discarded(), 1);
}

test("independent framing accepts fragmented UTF-8, coalesced frames and exact page/count receipt", () => {
  const events = [batch(1, 8, [unit(8)]), batch(9, 9, [unit(9)]), terminal(9, 2, 4)];
  const bytes = Buffer.concat(events.map((event) => frame(event)));
  for (const chunks of [[bytes], Array.from(bytes, (byte) => Buffer.from([byte]))]) {
    const r = receiver();
    for (const chunk of chunks) r.wire.push(chunk);
    assert.deepEqual(r.staged, events.slice(0, 2));
    r.wire.end();
    assert.deepEqual(r.wire.finish(status), events[2]);
    assert.equal(r.discarded(), 0);
  }
  const r = receiver();
  for (let first = 1; first <= 1000; first += 8) r.wire.push(frame(batch(first, first + 7)));
  r.wire.push(frame(terminal(1000)));
  r.wire.end();
  assert.equal(r.wire.finish(status).pages, 1000);
  assert.equal(r.staged.length, 125);
});

test("invalid data after provisional batch always discards", () => {
  const next = batch(9, 9, [unit(9)]);
  const valid = terminal(8, 1, 2);
  for (const bad of [
    { ...next, revision: "b".repeat(64) },
    { ...next, profile: "wrong" },
    { ...next, extra: true },
    batch(8, 9),
    batch(10, 10),
    batch(9, 17),
    batch(9, 9, [unit(8)]),
    batch(9, 9, [unit(9), unit(9)]),
    batch(9, 9, [unit(9, 2), unit(9)]),
    batch(9, 9, [{ ...unit(9), id: "p1l1" }]),
    batch(9, 9, [{ ...unit(9), locator: { ...unit(9).locator, box: [3, 2, 1, 4] } }]),
    batch(9, 9, [unit(9, 1, "a\u0085b")]),
    batch(9, 9, [unit(9, 1, "\ud800")]),
    { ...valid, pages: 9 },
    { ...valid, units: 2 },
    { ...valid, excerpt_bytes: 1 },
    { ...valid, reason: "image-without-native-text" },
    { ...valid, extra: true },
    { ...terminal(0), outcome: "failed", reason: "cancelled" },
  ])
    rejects([frame(bad)], status, (_, r) => assert.equal(r.discarded(), 1, JSON.stringify(bad)));
  const oversized = Buffer.alloc(4);
  oversized.writeUInt32BE(16 * 1024 ** 2 + 1);
  for (const bad of [
    Buffer.alloc(4),
    oversized,
    Buffer.from([0, 0, 0, 1, 0xff]),
    Buffer.from([0, 0, 0, 1, 0x7b]),
    frame(valid).subarray(0, 3),
    frame(valid).subarray(0, -1),
  ])
    rejects([bad]);
});

test("terminal is provisional through EOF and certified process status", () => {
  const valid = frame(terminal(8, 1, 2));
  rejects([]);
  rejects([valid, valid]);
  rejects([Buffer.concat([valid, valid])]);
  rejects([Buffer.concat([valid, Buffer.from([1])])]);
  rejects([valid, Buffer.from([1])]);
  for (const bad of [
    { code: 1 },
    { signal: "SIGTERM" },
    { diagnostic: true },
    { cancelled: true },
    { admitted: false },
    { extra: true },
  ])
    rejects([valid], { ...status, ...bad });
  rejects([valid], status, (wire) => wire.abort());
  rejects([valid], status, (wire) => assert.throws(() => wire.finish(status)));
  let stages = 0;
  const r = receiver(() => {
    if (++stages === 2) throw Error("sink failed");
  });
  r.wire.push(frame(batch(1, 1)));
  r.wire.push(frame(batch(2, 2)));
  assert.equal(stages, 2);
  r.wire.end();
  assert.throws(() => r.wire.finish(status));
  assert.equal(r.discarded(), 1);
});

test("page and frame caps, independent wire byte ceiling and v1 isolation", () => {
  for (const [count, last] of [[125, 126]]) {
    const r = receiver();
    for (let i = 1; i <= count; i++) r.wire.push(frame(batch(i, i)));
    r.wire.push(frame(batch(count + 1, last)));
    assert.equal(r.discarded(), 1);
    r.wire.end();
    assert.throws(() => r.wire.finish(status));
    assert.equal(r.discarded(), 1);
  }
  const r = receiver();
  for (let i = 1; i <= 8; i++) r.wire.push(frame(batch(i, i), 16 * 1024 ** 2));
  assert.equal(r.discarded(), 1); // eight payloads fit, prefixes exceed total cap
  assert.deepEqual(r.staged, []);
  assert.throws(() => checkedPdfUnit(unit(9)));
  assert.throws(() => checkedPdfUnit(unit(1, 1, "x".repeat(1024 ** 2 + 1))));
  assert.deepEqual(checkedBatchedPdfUnit(unit(9)), unit(9));
});

test("cumulative unit and excerpt ceilings abort immediately", () => {
  const count = receiver(() => {});
  for (const page of [1, 2]) {
    const units = Array.from({ length: 64000 }, (_, i) => unit(page, i + 1, "x"));
    count.wire.push(frame(batch(page, page, units)));
    assert.equal(count.discarded(), 0);
  }
  count.wire.push(frame(batch(3, 3, [unit(3)])));
  assert.equal(count.discarded(), 1);
  const excerpts = receiver(() => {});
  const text = "x".repeat(4 * 1024 ** 2);
  for (let page = 1; page <= 8; page++) {
    excerpts.wire.push(frame(batch(page, page, [unit(page, 1, text)])));
    assert.equal(excerpts.discarded(), 0);
  }
  excerpts.wire.push(frame(batch(9, 9, [unit(9)])));
  assert.equal(excerpts.discarded(), 1);
  rejects([frame(batch(9, 9, [unit(9, 1, text + "x")]))], status, (_, r) =>
    assert.equal(r.discarded(), 1),
  );
});
