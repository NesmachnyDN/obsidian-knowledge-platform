import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";

const raw = Buffer.from("---\nversion: 2\ntags: [обзор]\n---\n\nЖурнал CACHE-KEY\n");
const rev = sourceDigest(raw);
const helper = "tests/support/fixture-admission-child.mjs";

function preparation(t) {
  const root = mkdtempSync("/tmp/okp-admission-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const db = join(root, "fixture.sqlite");
  const audit = join(root, "entries.log");
  writeFileSync(join(root, "g01.md"), raw);
  const view = persistentFixtureView(db, "public", { create: true });
  const { generation } = view.stage("g01", rev);
  view.close();
  return { db, audit, generation, root };
}

async function startHeld(t, { db, root, generation, audit }) {
  const child = spawn(process.execPath, [helper, db, root, generation, audit, "hold"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exited = once(child, "close");
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  assert.equal((await lines.next()).value, "READ");
  return { child, lines, exited };
}

test(
  "actual concurrent processes count one source read, parser entry and canonical commit",
  { timeout: 5000 },
  async (t) => {
    const context = preparation(t);
    const held = await startHeld(t, context);
    const { child, lines, exited } = held;
    try {
      const { db, root, audit, generation } = context;
      const response = execFileSync(
        process.execPath,
        [helper, db, root, generation, audit, "resume"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 2500 },
      );
      assert.equal(JSON.parse(response), false);
      assert.equal(readFileSync(audit, "utf8"), "read\n");
      const actualCLI = execFileSync(
        process.execPath,
        ["tools/fixture-lifecycle.mjs", "--synthetic-db", db],
        {
          input: JSON.stringify({
            action: "apply",
            root: root + "/must-not-open",
            generation,
            id: "g01",
            scope: "public",
          }),
          timeout: 2500,
          stdio: ["pipe", "pipe", "pipe"],
        },
      );
      assert.equal(JSON.parse(actualCLI), false);
      child.stdin.end("G");
      assert.equal(JSON.parse((await lines.next()).value), true);
      assert.deepEqual(await exited, [0, null]);
      assert.equal(readFileSync(audit, "utf8"), "read\nparse\n");
      const reader = persistentFixtureView(db, "public");
      try {
        assert.deepEqual(reader.describe("g01").properties, [
          { key: "version", type: "number", value: 2 },
          { key: "tags", type: "list", value: ["обзор"] },
        ]);
        assert.deepEqual(reader.search("CACHE-KEY"), [
          {
            sourceId: "g01",
            revision: rev,
            id: "h1",
            start: 39,
            end: 61,
            line: 6,
            excerpt: "Журнал CACHE-KEY",
          },
        ]);
      } finally {
        reader.close();
      }
      const sql = new DatabaseSync(db, { readOnly: true });
      try {
        assert.equal(sql.prepare("SELECT count(*) AS total FROM evidence").get().total, 1);
      } finally {
        sql.close();
      }
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await exited;
    }
  },
);

test(
  "actually killed holder leaves pending; no blind replay; explicit invalidation allows retry",
  { timeout: 5000 },
  async (t) => {
    const { db, root, audit, generation } = preparation(t);
    const { child, exited } = await startHeld(t, { db, root, audit, generation });
    child.kill("SIGKILL");
    assert.deepEqual(await exited, [null, "SIGKILL"]);
    const view = persistentFixtureView(db, "public");
    try {
      assert.equal(view.describe("g01").outcome, "pending");
      assert.equal(
        view.replace("g01", generation, () => assert.fail("abandoned claim read")),
        false,
      );
      assert.equal(view.remove("g01", generation), true);
      const newGeneration = view.stage("g01", rev).generation;
      assert.notEqual(newGeneration, generation);
      assert.equal(
        view.replace("g01", newGeneration, () => raw),
        true,
      );
      assert.equal(view.integrity(), true);
    } finally {
      view.close();
    }
  },
);

test("source and parser faults leave no evidence and release admission to an explicit retry", (t) => {
  const { db, root, audit, generation } = preparation(t);
  const writer = persistentFixtureView(db, "public");
  try {
    assert.throws(
      () =>
        writer.replace("g01", generation, () => {
          throw Error("injected fixture read fault");
        }),
      /fixture read fault/u,
    );
    const failed = spawnSync(
      process.execPath,
      [helper, db, root, generation, audit, "parse-fault"],
      { encoding: "utf8", timeout: 2500 },
    );
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /synthetic parser fault/u);
    assert.deepEqual(writer.search("CACHE-KEY"), []);
    assert.equal(writer.describe("g01").outcome, "pending");
    assert.equal(
      writer.replace("g01", generation, () => raw),
      true,
    );
    assert.equal(writer.search("CACHE-KEY").length, 1);
  } finally {
    writer.close();
  }
});

test("write contention during failed source cleanup reports typed recovery with original failure", (t) => {
  const { db, generation } = preparation(t);
  const writer = persistentFixtureView(db, "public");
  const competitor = new DatabaseSync(db);
  const original = Error("synthetic original fixture read failure");
  try {
    assert.throws(
      () =>
        writer.replace("g01", generation, () => {
          competitor.exec("BEGIN IMMEDIATE");
          throw original;
        }),
      (error) => {
        assert.equal(error.code, "FIXTURE_ADMISSION_RECOVERY_REQUIRED");
        assert.equal(error.cause, original);
        assert.equal(error.generation, generation);
        return true;
      },
    );
    competitor.exec("ROLLBACK");
    assert.equal(writer.describe("g01").outcome, "pending");
    assert.deepEqual(writer.search("CACHE-KEY"), []);
    assert.equal(writer.remove("g01", generation), true);
    const fresh = writer.stage("g01", rev).generation;
    assert.notEqual(fresh, generation);
    assert.equal(
      writer.replace("g01", fresh, () => raw),
      true,
    );
  } finally {
    competitor.close();
    writer.close();
  }
});

// FTS-only recovery exercises the same persistent lifecycle and process barriers.
const repairRaw = Buffer.from("---\nkind: adr\n---\nПривет REPAIR-KEY\n");
const revision = sourceDigest(repairRaw);

function createRepairFixture(t, options = {}) {
  const root = mkdtempSync("/tmp/okp-repair-");
  const db = join(root, "fixture.sqlite");
  const file = join(root, "g01.md");
  writeFileSync(file, repairRaw);
  const writer = persistentFixtureView(db, "public", { ...options, create: true });
  t.after(() => {
    writer.close();
    rmSync(root, { recursive: true, force: true });
  });
  const generation = writer.stage("g01", revision).generation;
  assert.equal(
    writer.replace("g01", generation, () => repairRaw),
    true,
  );
  return { db, file, writer, generation };
}

function damage(db) {
  const sql = new DatabaseSync(db);
  try {
    sql.exec("INSERT INTO lexical(lexical) VALUES('delete-all')");
  } finally {
    sql.close();
  }
}

function inspect(db) {
  const sql = new DatabaseSync(db, { readOnly: true });
  try {
    return {
      sources: sql.prepare("SELECT * FROM source ORDER BY id").all(),
      evidence: sql.prepare("SELECT * FROM evidence ORDER BY rowid").all(),
    };
  } finally {
    sql.close();
  }
}

test("actual missing FTS rows repaired from canonical evidence without original reads", (t) => {
  const { db, file, writer, generation } = createRepairFixture(t);
  const before = inspect(db);
  const hits = writer.search("REPAIR-KEY", { key: "kind", type: "string", value: "adr" });
  assert.equal(hits.length, 1);
  damage(db);
  assert.deepEqual(writer.search("REPAIR-KEY"), []);
  assert.throws(() => writer.integrity());
  const result = execFileSync(
    process.execPath,
    ["tools/fixture-lifecycle.mjs", "--synthetic-db", db],
    {
      input: JSON.stringify({ action: "repair", scope: "public" }),
      timeout: 5000,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  assert.equal(JSON.parse(result), true);
  assert.deepEqual(inspect(db), before);
  assert.deepEqual(writer.search("REPAIR-KEY"), hits);
  assert.equal(writer.integrity(), true);
  assert.deepEqual(writer.stage("g01", revision), { generation, outcome: "complete" });
  assert.deepEqual(readFileSync(file), repairRaw);
  assert.equal(writer.repair(), true);
  assert.deepEqual(inspect(db), before);
});

test("repair refuses wrong scope, pending and bound fixture writers", (t) => {
  const { db, writer } = createRepairFixture(t);
  const other = persistentFixtureView(db, "restricted");
  try {
    assert.throws(() => other.repair(), /repair-not-quiescent/);
    const held = writer.stage("g02", revision);
    assert.throws(() => writer.repair(), /repair-not-quiescent/);
    assert.equal(writer.remove("g02", held.generation), true);
    other.stage("g03", revision);
    assert.throws(() => writer.repair(), /repair-not-quiescent/);
    assert.equal(writer.integrity(), true);
  } finally {
    other.close();
  }
  const binding = {
    scope: "public",
    epoch: "1".repeat(64),
    manifest: "2".repeat(64),
    revisions: Object.fromEntries(
      ["g01", "g02", "g03", "g18", "g99"].map((id) => [
        id,
        { scope: "public", allowed: [revision] },
      ]),
    ),
  };
  const bound = createRepairFixture(t, { boundWriter: binding });
  assert.throws(() => bound.writer.repair(), /invalid-binding/);
});

test("canonical orphan is rejected, not treated as an FTS-only repair", (t) => {
  const { db, writer } = createRepairFixture(t);
  const sql = new DatabaseSync(db);
  try {
    sql.exec("PRAGMA foreign_keys=OFF; DELETE FROM source WHERE id='g01'");
    assert.throws(() => writer.repair(), /canonical-integrity-failed/);
    assert.equal(sql.prepare("SELECT count(*) AS n FROM evidence").get().n, 1);
  } finally {
    sql.close();
  }
});

test(
  "real killed repair before commit rolls back; explicit repair recovers",
  { timeout: 10000 },
  async (t) => {
    const { db, writer } = createRepairFixture(t);
    const before = inspect(db);
    damage(db);
    const script = `
import { DatabaseSync } from "node:sqlite";
import { readSync } from "node:fs";
import { persistentFixtureView } from "./core/fixture-lifecycle.mjs";
const exec = DatabaseSync.prototype.exec;
DatabaseSync.prototype.exec = function(sql) {
  const result = exec.call(this, sql);
  if (sql === "INSERT INTO lexical(lexical) VALUES('rebuild')") {
    process.stdout.write("REBUILT\\n");
    readSync(0, Buffer.alloc(1));
  }
  return result;
};
const view = persistentFixtureView(process.argv[1], "public");
try { view.repair(); } finally { view.close(); }
`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", script, db], {
      stdio: ["pipe", "pipe", "inherit"],
    });
    const exited = once(child, "close");
    try {
      const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
      assert.equal((await lines.next()).value, "REBUILT");
      assert.deepEqual(writer.search("REPAIR-KEY"), []);
      child.kill("SIGKILL");
      assert.deepEqual(await exited, [null, "SIGKILL"]);
      assert.deepEqual(inspect(db), before);
      assert.deepEqual(writer.search("REPAIR-KEY"), []);
      assert.equal(writer.repair(), true);
      assert.equal(writer.search("REPAIR-KEY").length, 1);
      assert.deepEqual(inspect(db), before);
      assert.equal(writer.integrity(), true);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await exited;
    }
  },
);
