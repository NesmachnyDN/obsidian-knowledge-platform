import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { DOCX_PROFILE, MD_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { bindStorage, openLexicalStorage } from "../core/storage/lexical-storage.mjs";
import { bindFixtureWriter } from "../core/storage/shared-fixture-binding.mjs";

test("v5 source-resource schema admits the exact profiles and preserves one optional binding", (t) => {
  const root = mkdtempSync(join(tmpdir(), "okp-storage-schema-"));
  const file = join(root, "derived.sqlite");
  const db = openLexicalStorage(file, true);
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  assert.equal(db.prepare("PRAGMA application_id").get().application_id, 0x4f4b5031);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 5);
  assert.equal(db.prepare("PRAGMA journal_mode").get().journal_mode, "wal");
  assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);

  const storage = bindStorage(db);
  const profiles = [MD_PROFILE, PDF_PROFILE, DOCX_PROFILE];
  for (const [i, profile] of profiles.entries()) {
    storage.stage("source-" + i, "revision", "public", "generation", profile);
  }
  assert.deepEqual(
    db
      .prepare("SELECT profile FROM source ORDER BY id")
      .all()
      .map((row) => row.profile),
    profiles,
  );
  assert.throws(
    () => storage.stage("unknown", "revision", "public", "generation", "unknown-profile"),
    /CHECK constraint failed/,
  );

  const names = db.prepare(
    "SELECT name FROM sqlite_schema WHERE name IN ('source','evidence','lexical','evidence_insert','evidence_delete','fixture_binding') ORDER BY name",
  );
  assert.deepEqual(
    names.all().map((row) => row.name),
    ["evidence", "evidence_delete", "evidence_insert", "lexical", "source"],
  );
  const binding = {
    scope: "public",
    epoch: "a".repeat(64),
    manifest: "b".repeat(64),
    revisions: { a: 1, b: 2, c: 3, d: 4, e: 5 },
  };
  const fence = bindFixtureWriter(db, binding.scope, true, binding);
  assert.doesNotThrow(fence);
  assert.deepEqual(
    names.all().map((row) => row.name),
    ["evidence", "evidence_delete", "evidence_insert", "fixture_binding", "lexical", "source"],
  );
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
});

test("failed baseline DDL rolls back schema and format metadata", (t) => {
  const root = mkdtempSync(join(tmpdir(), "okp-storage-rollback-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "derived.sqlite");
  const existing = new DatabaseSync(file);
  existing.exec("CREATE TABLE evidence(sentinel TEXT)");
  existing.close();

  assert.throws(() => openLexicalStorage(file, true), /already exists/);
  const db = new DatabaseSync(file);
  try {
    assert.equal(db.prepare("PRAGMA application_id").get().application_id, 0);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 0);
    assert.deepEqual(
      db
        .prepare("SELECT name FROM sqlite_schema ORDER BY name")
        .all()
        .map((row) => row.name),
      ["evidence"],
    );
  } finally {
    db.close();
  }
  assert.throws(() => openLexicalStorage(file, false), /unrecognized-index/);
});

test("incomplete v5 schema is refused unchanged even with recognized format IDs", (t) => {
  const root = mkdtempSync(join(tmpdir(), "okp-storage-incomplete-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "derived.sqlite");
  const db = openLexicalStorage(file, true);
  db.exec("DROP TRIGGER evidence_insert");
  db.close();
  const before = readFileSync(file);
  for (const readOnly of [true, false]) {
    assert.throws(() => openLexicalStorage(file, false, { readOnly }), /incomplete-index-schema/);
    assert.deepEqual(readFileSync(file), before);
  }
});

test("failed initial binding does not publish an empty binding table", (t) => {
  const root = mkdtempSync(join(tmpdir(), "okp-storage-binding-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "derived.sqlite");
  const db = openLexicalStorage(file, true);
  try {
    const binding = {
      epoch: "a".repeat(64),
      manifest: "b".repeat(64),
      revisions: { a: 1, b: 2, c: 3, d: 4, e: 5 },
    };
    assert.throws(() => bindFixtureWriter(db, undefined, true, binding));
    assert.equal(
      db.prepare("SELECT count(*) AS count FROM sqlite_schema WHERE name='fixture_binding'").get()
        .count,
      0,
    );
    assert.doesNotThrow(bindFixtureWriter(db, "public", true, binding));
  } finally {
    db.close();
  }
});

test("copied storage source resources load outside their checkout and missing SQL refuses import", (t) => {
  const root = mkdtempSync(join(tmpdir(), "okp-storage-copy-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "core/storage/schema"), { recursive: true });
  for (const relative of [
    "evidence-shape.mjs",
    "evidence-locator.mjs",
    "highlight-work.mjs",
    "docx-evidence.mjs",
    "extraction-profile.mjs",
    "source-primitives.mjs",
    "docx-scale-evidence.mjs",
    "practical-profiles.mjs",
    "pdf-batched-wire.mjs",
    "synthetic-replay.mjs",
    "bounded-frames.mjs",
    "source-coordinates.mjs",
    "admission-token.mjs",
    "storage/practical-proof.mjs",
    "storage/phrase-count.mjs",
    "storage/scale-reads.mjs",
    "storage/lexical-storage.mjs",
    "storage/shared-fixture-binding.mjs",
    "storage/schema/0005-index.sql",
    "storage/schema/0005-fixture-binding.sql",
  ]) {
    copyFileSync(new URL("../core/" + relative, import.meta.url), join(root, "core", relative));
  }
  const storage = pathToFileURL(join(root, "core/storage/lexical-storage.mjs")).href;
  const binding = pathToFileURL(join(root, "core/storage/shared-fixture-binding.mjs")).href;
  const run = (source) =>
    spawnSync(process.execPath, ["--input-type=module", "-e", source], {
      cwd: tmpdir(),
      encoding: "utf8",
      timeout: 10000,
    });
  const probe = (module) => run(`await import(${JSON.stringify(module)})`);
  const result = run(`
    import assert from "node:assert/strict";
    const {openLexicalStorage} = await import(${JSON.stringify(storage)});
    const {bindFixtureWriter} = await import(${JSON.stringify(binding)});
    const file = ${JSON.stringify(join(root, "derived.sqlite"))};
    const coordinates = {epoch: "a".repeat(64), manifest: "b".repeat(64),
      revisions: {a:1,b:2,c:3,d:4,e:5}};
    const db = openLexicalStorage(file, true);
    bindFixtureWriter(db, "public", true, coordinates)();
    db.close();
    const existing = openLexicalStorage(file, false, {readOnly: true});
    bindFixtureWriter(existing, "public", false, coordinates)();
    assert.equal(existing.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    existing.close();
  `);
  assert.equal(result.status, 0, result.stderr);
  rmSync(join(root, "core/storage/schema/0005-fixture-binding.sql"));
  const absentBinding = probe(binding);
  assert.notEqual(absentBinding.status, 0);
  assert.match(absentBinding.stderr, /ENOENT.*0005-fixture-binding\.sql/s);
  rmSync(join(root, "core/storage/schema/0005-index.sql"));
  const absentSchema = probe(storage);
  assert.notEqual(absentSchema.status, 0);
  assert.match(absentSchema.stderr, /ENOENT.*0005-index\.sql/s);
});
