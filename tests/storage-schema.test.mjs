import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { DOCX_PROFILE, MD_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { bindStorage, openLexicalStorage } from "../core/storage/lexical-storage.mjs";
import { bindFixtureWriter } from "../core/storage/shared-fixture-binding.mjs";

test("v5 packaged schema admits the exact profiles and preserves one optional binding", (t) => {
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
