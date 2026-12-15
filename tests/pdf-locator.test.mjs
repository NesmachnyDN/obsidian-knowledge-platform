import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { MD_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { pdfLocator, readLocator, storageLocator } from "../core/evidence-locator.mjs";
import { lexicalReader, sourceDigest } from "../core/lexical.mjs";
import { bindStorage, openLexicalStorage, transaction } from "../core/storage/lexical-storage.mjs";
import { parseMarkdown } from "../core/markdown.mjs";

const md = Buffer.from("shared-marker\n");
const mdRevision = "7a3f2e125ff57f53615a5bb7fcd41535c61a361b3eb1f3368af9b193a389132d";
const pdfIdentity = Buffer.from("synthetic PDF source identity only\n");
const pdfRevision = "352219d621538a3a185c35fcc9d4e1b7070ad32c635385de2aa37c4c33e54ee7";
const location = {
  kind: "pdf-page",
  page: 1,
  line: 2,
  startWord: 0,
  endWord: 2,
  box: [50, 90, 150, 102],
};
const unit = { id: "p1l2", locator: location, excerpt: "shared-marker PDF-42" };
const parsed = { outcome: "partial", reason: "native-text-only", properties: [], units: [unit] };
const mdHit = {
  sourceId: "g01",
  revision: mdRevision,
  id: "h1",
  start: 0,
  end: 13,
  line: 1,
  excerpt: "shared-marker",
};
const pdfHit = { sourceId: "g02", revision: pdfRevision, profile: PDF_PROFILE, ...unit };

function temporaryIndex(t) {
  const root = mkdtempSync(join(tmpdir(), "okp-pdf-locator-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return join(root, "fixture.sqlite");
}

function scopeReader(storage) {
  return lexicalReader(storage, ({ scope }) => scope === "public");
}

function put(storage, id, scope, bytes, rev, evidence) {
  storage.complete(
    id,
    rev,
    scope,
    "synthetic-generation",
    bytes.length,
    evidence,
    bytes === pdfIdentity ? PDF_PROFILE : MD_PROFILE,
  );
}

test("one persistent SQLite/FTS index preserves exact MD bytes and typed PDF locator", (t) => {
  assert.equal(sourceDigest(md), mdRevision);
  assert.equal(sourceDigest(pdfIdentity), pdfRevision);
  const path = temporaryIndex(t);
  const db = openLexicalStorage(path, true);
  const storage = bindStorage(db);
  const read = scopeReader(storage);
  let ordered;
  try {
    transaction(db, () => {
      put(storage, "g01", "public", md, mdRevision, parseMarkdown(md));
      put(storage, "g02", "public", pdfIdentity, pdfRevision, parsed);
      put(storage, "g03", "restricted", pdfIdentity, pdfRevision, parsed);
    });
    ordered = read.search("shared-marker");
    assert.deepEqual(
      [...ordered].sort((a, b) => a.sourceId.localeCompare(b.sourceId)),
      [mdHit, pdfHit],
    );
    assert.deepEqual(read.search("PDF-42"), [pdfHit]);
    assert.deepEqual(read.search("PDF-420"), []);
    assert.deepEqual(read.search("PDF-42", { key: "kind", type: "string", value: "adr" }), []);
    assert.deepEqual(read.describe("g02"), {
      revision: pdfRevision,
      profile: PDF_PROFILE,
      ...parsed,
    });
    assert.equal(read.describe("g03"), null);
    assert.equal(db.prepare("SELECT count(*) AS n FROM evidence").get().n, 3);
  } finally {
    db.close();
  }
  const ro = openLexicalStorage(path, false, { readOnly: true });
  try {
    assert.deepEqual(scopeReader(bindStorage(ro)).search("shared-marker"), ordered);
  } finally {
    ro.close();
  }
  const writer = openLexicalStorage(path, false);
  try {
    const shared = bindStorage(writer);
    const before = writer.prepare("SELECT rowid FROM evidence WHERE source='g02'").get().rowid;
    transaction(writer, () => shared.reconcileRename("g02", "g04", "new-generation"));
    assert.deepEqual(scopeReader(shared).search("PDF-42"), [{ ...pdfHit, sourcePath: "g04" }]);
    assert.equal(
      writer.prepare("SELECT rowid FROM evidence WHERE source='g02'").get().rowid,
      before,
    );
    transaction(writer, () => shared.remove("g02"));
    assert.deepEqual(scopeReader(shared).search("PDF-42"), []);
    writer.exec("INSERT INTO lexical(lexical,rank) VALUES('integrity-check',1)");
    assert.equal(writer.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  } finally {
    writer.close();
  }
});

test("reject ambiguous, corrupt and out-of-profile PDF locators", () => {
  assert.deepEqual(pdfLocator(location), location);
  for (const bad of [
    null,
    {},
    { ...location, extra: true },
    Object.assign(Object.create(location), {
      kind: "pdf-page",
      line: 2,
      startWord: 0,
      endWord: 2,
      box: location.box,
      extra: true,
    }),
    { ...location, page: 3 },
    { ...location, line: 0 },
    { ...location, startWord: 2 },
    { ...location, endWord: 65537 },
    { ...location, box: [0, 0, 1] },
  ])
    assert.throws(() => pdfLocator(bad), /invalid-pdf-locator/);
  for (const box of [
    [-1, 0, 1, 1],
    [0, 0, 2001, 1],
    [1, 0, 1, 1],
    [0, 1, 1, 1],
    [0, 0, Infinity, 1],
    Array(4),
  ])
    assert.throws(() => pdfLocator({ ...location, box }), /invalid-pdf-geometry/);
  assert.throws(() => storageLocator({ ...unit, start: 0 }), /mixed-evidence-locator/);
  assert.throws(
    () => readLocator({ start: 0, end: null, line: null, locator: "{}" }),
    /mixed-evidence-locator/,
  );
  assert.throws(
    () => readLocator({ start: null, end: null, line: null, locator: "{" }),
    SyntaxError,
  );
});

test("mixed evidence rollback and disclosure fencing precede invalid stored locator decoding", (t) => {
  const path = temporaryIndex(t);
  const db = openLexicalStorage(path, true);
  try {
    const storage = bindStorage(db);
    const bad = { ...parsed, units: [unit, { ...unit, id: "other", start: 0 }] };
    assert.throws(
      () => transaction(db, () => put(storage, "g01", "public", pdfIdentity, pdfRevision, bad)),
      /mixed-evidence-locator/,
    );
    assert.equal(storage.one("g01"), undefined);
    transaction(db, () => put(storage, "g03", "restricted", pdfIdentity, pdfRevision, parsed));
    db.exec("UPDATE evidence SET locator='{}' WHERE source='g03'");
    assert.deepEqual(scopeReader(storage).search("PDF-42"), []);
    assert.equal(scopeReader(storage).describe("g03"), null);
    assert.throws(() => lexicalReader(storage, () => true).search("PDF-42"), /invalid-pdf-locator/);
    assert.throws(() => lexicalReader(storage, () => true).describe("g03"), /invalid-pdf-locator/);
    assert.throws(
      () => db.exec("UPDATE evidence SET start=0 WHERE source='g03'"),
      /CHECK constraint failed/,
    );
  } finally {
    db.close();
  }
});

test("prior, future and foreign schemas are refused unchanged, not silently migrated", (t) => {
  const path = temporaryIndex(t);
  for (const [appId, version] of [
    [1330335793, 1],
    [1330335793, 2],
    [1330335793, 3],
    [1330335793, 4],
    [1330335793, 6],
    [1234, 5],
  ]) {
    const old = path + version;
    const db = new DatabaseSync(old);
    db.exec(
      `PRAGMA application_id=${appId}; PRAGMA user_version=${version}; CREATE TABLE old_evidence(id TEXT)`,
    );
    db.close();
    const original = readFileSync(old);
    assert.throws(() => openLexicalStorage(old, false), /unrecognized-index/);
    assert.deepEqual(readFileSync(old), original);
  }
});
