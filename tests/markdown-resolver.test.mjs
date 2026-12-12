import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { PDF_PROFILE } from "../core/extraction-profile.mjs";
import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";

const raw = Buffer.from("---\r\nkind: adr\r\n---\r\nПривет 😀 KEY\r\n");
const next = Buffer.from("Different KEY\n");
const rev = sourceDigest(raw);
const reference = { sourceId: "g01", revision: rev, id: "h1", start: 21, end: 42 };

function fixture(t) {
  const root = mkdtempSync("/tmp/okp-resolve-");
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const db = join(root, "fixture.sqlite");
  const writer = persistentFixtureView(db, "public", { create: true });
  const reader = persistentFixtureView(db, "public");
  t.after(() => {
    reader.close();
    writer.close();
  });
  const stage = writer.stage("g01", rev);
  assert.equal(
    writer.replace("g01", stage.generation, () => raw),
    true,
  );
  return { root, db, writer, reader, generation: stage.generation };
}

function denied() {
  assert.fail("ineligible reference must not read");
}

test("scoped current locator checks exact UTF-8 bytes and survives reconciled rename", (t) => {
  const { root, db, writer, reader, generation } = fixture(t);
  const expected = {
    ...reference,
    line: 4,
    excerpt: "Привет 😀 KEY",
  };
  writeFileSync(join(root, "g01.md"), raw);
  const cli = () =>
    JSON.parse(
      execFileSync(process.execPath, ["tools/fixture-lifecycle.mjs", "--synthetic-db", db], {
        input: JSON.stringify({ action: "resolve", scope: "public", root, reference }),
        timeout: 5000,
        stdio: ["pipe", "pipe", "pipe"],
      }),
    );
  assert.deepEqual(reader.search("KEY"), [expected]);
  assert.deepEqual(
    reader.resolve(reference, () => raw),
    expected,
  );
  assert.deepEqual(cli(), expected);
  renameSync(join(root, "g01.md"), join(root, "g02.md"));
  const moved = writer.rename("g01", generation, "g02", () => raw);
  assert(moved);
  assert.deepEqual(
    reader.resolve(reference, (path) => {
      assert.equal(path, "g02");
      return raw;
    }),
    { ...expected, sourcePath: "g02" },
  );
  assert.deepEqual(cli(), { ...expected, sourcePath: "g02" });
  assert.equal(writer.remove("g01", moved.generation), true);
  assert.throws(() => reader.resolve(reference, denied), /evidence-unavailable/);
});

test("wrong revision, unknown source, scope, range and invalid reference fail before read", (t) => {
  const { db, reader, writer } = fixture(t);
  const restricted = persistentFixtureView(db, "restricted");
  try {
    assert.throws(() => restricted.resolve(reference, denied), /evidence-unavailable/);
  } finally {
    restricted.close();
  }
  for (const bad of [
    { ...reference, revision: sourceDigest(next) },
    { ...reference, sourceId: "g02" },
    { ...reference, id: "h2" },
    { ...reference, start: 22 },
    { ...reference, end: 41 },
  ])
    assert.throws(() => reader.resolve(bad, denied), /evidence-unavailable/);
  for (const bad of [
    null,
    { ...reference, path: "../private" },
    { ...reference, sourceId: "../g01" },
    { ...reference, revision: "x" },
    { ...reference, id: "p1l1" },
    { ...reference, start: -1 },
    { ...reference, end: 65537 },
    { ...reference, end: 20 },
    { ...reference, start: 20.5 },
  ])
    assert.throws(() => reader.resolve(bad, denied), /invalid-evidence-reference/);
  assert.throws(() => reader.resolve(reference, () => next), /evidence-unavailable/);
  assert.throws(
    () =>
      reader.resolve(reference, () => {
        throw Error("missing");
      }),
    /missing/,
  );
  assert.throws(() => reader.resolve(reference, () => Buffer.alloc(65537)), /source-limit/);
  const changed = writer.stage("g01", sourceDigest(next));
  assert.throws(() => reader.resolve(reference, denied), /evidence-unavailable/);
  assert.equal(
    writer.replace("g01", changed.generation, () => next),
    true,
  );
  assert.throws(() => reader.resolve(reference, denied), /evidence-unavailable/);
});

test("a rename, edit or deletion during resolution invalidates the first snapshot", (t) => {
  const { reader, writer, generation } = fixture(t);
  let moved;
  assert.throws(
    () =>
      reader.resolve(reference, () => {
        moved = writer.rename("g01", generation, "g02", () => raw);
        return raw;
      }),
    /evidence-unavailable/,
  );
  assert.throws(
    () =>
      reader.resolve(reference, () => {
        assert.equal(writer.remove("g01", moved.generation), true);
        return raw;
      }),
    /evidence-unavailable/,
  );
  const restored = writer.stage("g01", rev);
  assert.equal(
    writer.replace("g01", restored.generation, () => raw),
    true,
  );
  assert.throws(
    () =>
      reader.resolve(reference, () => {
        writer.stage("g01", sourceDigest(next));
        return raw;
      }),
    /evidence-unavailable/,
  );
});

test("delete and recreate with identical bytes during read cannot revive an old snapshot", (t) => {
  const { reader, writer, generation } = fixture(t);
  assert.throws(
    () =>
      reader.resolve(reference, () => {
        assert.equal(writer.remove("g01", generation), true);
        const fresh = writer.stage("g01", rev);
        assert.notEqual(fresh.generation, generation);
        assert.equal(
          writer.replace("g01", fresh.generation, () => raw),
          true,
        );
        return raw;
      }),
    /evidence-unavailable/,
  );
  assert.equal(reader.search("KEY").length, 1);
});

test("CLI missing original is redacted and binary profiles cannot use Markdown resolution", (t) => {
  const { root, db, reader } = fixture(t);
  const failed = spawnSync(
    process.execPath,
    ["tools/fixture-lifecycle.mjs", "--synthetic-db", db],
    {
      input: JSON.stringify({ action: "resolve", scope: "public", root, reference }),
      encoding: "utf8",
      timeout: 5000,
    },
  );
  assert.equal(failed.status, 1);
  assert.equal(failed.stdout, "");
  assert.match(failed.stderr, /Fixture lifecycle failed:/);
  assert(!failed.stderr.includes(root));
  const binary = persistentFixtureView(db, "public", {
    pdfExtractor: () => ({
      revision: rev,
      profile: PDF_PROFILE,
      outcome: "partial",
      reason: "image-without-native-text",
      properties: [],
      units: [],
    }),
  });
  try {
    const staged = binary.stage("g09", rev, PDF_PROFILE);
    assert.equal(
      binary.replace("g09", staged.generation, () => raw),
      true,
    );
    assert.throws(
      () => reader.resolve({ ...reference, sourceId: "g09" }, denied),
      /evidence-unavailable/,
    );
  } finally {
    binary.close();
  }
});

test("an inconsistent stored line or excerpt cannot be resolved", (t) => {
  const { db, reader } = fixture(t);
  const tamper = new DatabaseSync(db);
  try {
    tamper.exec("UPDATE evidence SET line=5 WHERE source='g01'");
    assert.throws(() => reader.resolve(reference, () => raw), /evidence-unavailable/);
    tamper.exec("UPDATE evidence SET line=4,body='not original' WHERE source='g01'");
    assert.throws(() => reader.resolve(reference, () => raw), /evidence-unavailable/);
  } finally {
    tamper.close();
  }
});
