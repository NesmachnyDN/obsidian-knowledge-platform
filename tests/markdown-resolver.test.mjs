import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { DOCX_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { fixtureReader } from "../tools/fixture-search.mjs";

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

const binaryCases = [
  {
    profile: PDF_PROFILE,
    extension: ".pdf",
    unit: {
      id: "p2l1",
      locator: {
        kind: "pdf-page",
        page: 2,
        line: 1,
        startWord: 0,
        endWord: 2,
        box: [10, 20, 30, 40],
      },
      excerpt: "KEY PDF",
    },
    outcome: { outcome: "partial", reason: "native-text-only" },
  },
  {
    profile: DOCX_PROFILE,
    extension: ".docx",
    unit: {
      id: "word/document.xml:0.1.1.0.1",
      locator: {
        kind: "docx-structure",
        part: "word/document.xml",
        path: [0, 1, 1, 0, 1],
        startChar: 0,
        endChar: 7,
        cellRange: [0, 1, 0, 2],
      },
      label: "text",
      excerpt: "KEY 😀 Я",
    },
    outcome: { outcome: "complete", reasons: [] },
  },
];

for (const { profile, extension, unit, outcome } of binaryCases) {
  test("typed original resolution: " + extension, (t) => {
    const { root, db, reader } = fixture(t);
    const bytes = Buffer.from("synthetic original identity " + extension);
    const revision = sourceDigest(bytes);
    let conversions = 0;
    const extract = () => {
      conversions++;
      return { revision, profile, ...outcome, properties: [], units: [unit] };
    };
    const writer = persistentFixtureView(
      db,
      "public",
      profile === PDF_PROFILE ? { pdfExtractor: extract } : { docxExtractor: extract },
    );
    const restricted = persistentFixtureView(db, "restricted");
    t.after(() => {
      restricted.close();
      writer.close();
    });
    const { generation } = writer.stage("g09", revision, profile);
    assert.equal(
      writer.replace("g09", generation, () => bytes),
      true,
    );
    const reference = { sourceId: "g09", revision, id: unit.id, profile, locator: unit.locator };
    const hit = { ...reference, ...unit };
    const file = join(root, "g09" + extension);
    writeFileSync(file, bytes);
    // Same bytes under wrong extension must never satisfy a binary request.
    writeFileSync(join(root, "g09.md"), bytes);
    const read = (id, max, actualProfile) => {
      assert.equal(actualProfile, profile);
      return fixtureReader(root, actualProfile)(id, max);
    };
    const run = (action, args, scope = "public") =>
      spawnSync(process.execPath, ["tools/fixture-lifecycle.mjs", "--synthetic-db", db], {
        input: JSON.stringify({ action, scope, root, ...args }),
        encoding: "utf8",
        timeout: 5000,
      });
    const cli = (ref) => run("resolve", { reference: ref });
    assert.deepEqual(reader.resolve(reference, read), hit);
    assert.deepEqual(JSON.parse(cli(reference).stdout), hit);
    assert.throws(() => restricted.resolve(reference, denied), /evidence-unavailable/);
    const wrongLocator =
      profile === PDF_PROFILE
        ? { ...unit.locator, box: [11, 20, 30, 40] }
        : { ...unit.locator, cellRange: [0, 1, 0, 1] };
    assert.throws(
      () => reader.resolve({ ...reference, locator: wrongLocator }, denied),
      /evidence-unavailable/,
    );
    for (const bad of [
      { ...reference, profile: "unknown" },
      { ...reference, id: "h1" },
      { ...reference, sourceId: "../g09" },
      { ...reference, revision: "x" },
      { ...reference, sourcePath: "g10" },
      { ...reference, locator: { ...unit.locator, kind: "unknown" } },
      { ...reference, excerpt: "forged" },
    ])
      assert.throws(() => reader.resolve(bad, denied), /invalid-evidence-reference/);
    assert.throws(() => reader.resolve(reference, () => next), /evidence-unavailable/);
    assert.throws(() => reader.resolve(reference, () => Buffer.alloc(65537)), /source-limit/);
    rmSync(file);
    const missing = cli(reference);
    assert.equal(missing.status, 1);
    assert.equal(missing.stdout, "");
    assert(!missing.stderr.includes(root));
    symlinkSync(join(root, "g09.md"), file);
    assert.equal(cli(reference).status, 1);
    rmSync(file);
    writeFileSync(file, bytes);
    assert.equal(reader.replace("g09", generation, denied), false);
    assert.equal(restricted.remove("g09", generation), false);
    assert.equal(restricted.rename("g09", generation, "g10", denied), false);
    renameSync(file, join(root, "g10" + extension));
    const moved = JSON.parse(run("rename", { id: "g09", generation, target: "g10" }).stdout);
    assert(moved);
    assert.equal(reader.remove("g09", generation), false);
    assert.equal(reader.rename("g09", generation, "g11", denied), false);
    assert.deepEqual(reader.resolve(reference, read), { ...hit, sourcePath: "g10" });
    assert.deepEqual(JSON.parse(cli(reference).stdout), { ...hit, sourcePath: "g10" });
    assert.throws(
      () =>
        reader.resolve(reference, () => {
          assert.equal(
            JSON.parse(run("delete", { id: "g09", generation: moved.generation }).stdout),
            true,
          );
          const fresh = writer.stage("g09", revision, profile, "g10");
          assert.equal(
            writer.replace("g09", fresh.generation, () => bytes),
            true,
          );
          return bytes;
        }),
      /evidence-unavailable/,
    );
    assert.equal(conversions, 2);
    const pending = writer.stage("g09", sourceDigest(next), profile);
    assert.equal(reader.replace("g09", pending.generation, denied), false);
    assert.equal(
      writer.replace("g09", pending.generation, () => {
        assert.equal(
          JSON.parse(run("delete", { id: "g09", generation: pending.generation }).stdout),
          true,
        );
        return next;
      }),
      false,
    );
    assert.equal(reader.describe("g09"), null);
    assert.deepEqual(reader.search(unit.excerpt), []);
    assert.equal(conversions, 2);
    assert.equal(reader.integrity(), true);
    assert.throws(() => fixtureReader(root, "unknown"), /invalid-fixture-profile/);
  });
}
