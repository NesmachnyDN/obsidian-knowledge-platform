import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { runLifecycleRequest } from "../tools/fixture-lifecycle.mjs";
import { runFixtureSearch } from "../tools/fixture-search.mjs";

const first = Buffer.from("old-notice\n");
const next = Buffer.from("Новый new-notice\n");
const firstSha = "86aeec1adcf4743b661eb0542ebc5584c5f2baba848ee9ffbbf4de94b490791c";
const nextSha = "6b9e18ab76e0378b5cc940b2b5e9da9658d93a9fe348a93780d3a881f4d50401";

function directory(t) {
  const root = mkdtempSync(join(tmpdir(), "okp-lifecycle-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return root;
}

function perform(view, work) {
  try {
    return work(view);
  } finally {
    view.close();
  }
}

function call(path, action, scope, obj = {}) {
  const args = ["tools/fixture-lifecycle.mjs", "--synthetic-db", path];
  return JSON.parse(
    execFileSync(process.execPath, args, {
      input: JSON.stringify({ action, scope, ...obj }),
      stdio: ["pipe", "pipe", "pipe"],
    }),
  );
}

test("actual fixture CLI persists edits, scope, digest and original byte locator", (t) => {
  const root = directory(t);
  const path = join(root, "fixture.sqlite");
  assert.equal(call(path, "init", "public"), true);
  for (const [id, scope] of [
    ["g01", "public"],
    ["g02", "restricted"],
  ]) {
    const file = join(root, id + ".md");
    writeFileSync(file, first);
    const { generation, outcome } = call(path, "stage", scope, {
      id,
      revision: firstSha,
    });
    assert.equal(outcome, "pending");
    assert.equal(call(path, "apply", scope, { id, generation, root }), true);
    assert.deepEqual(call(path, "search", scope, { term: "old-notice" }), [
      {
        sourceId: id,
        revision: firstSha,
        id: "h1",
        start: 0,
        end: 10,
        line: 1,
        excerpt: "old-notice",
      },
    ]);
  }
  writeFileSync(join(root, "g01.md"), next);
  const revision = nextSha;
  const { generation } = call(path, "stage", "public", { id: "g01", revision });
  assert.deepEqual(call(path, "search", "public", { term: "old-notice" }), []);
  assert.deepEqual(call(path, "search", "public", { term: "new-notice" }), []);
  assert.deepEqual(call(path, "show", "public", { id: "g01" }), {
    revision,
    outcome: "pending",
    properties: [],
    units: [],
  });
  assert.equal(call(path, "show", "restricted", { id: "g01" }), null);
  assert.equal(call(path, "apply", "public", { id: "g01", generation, root }), true);
  const newHit = {
    sourceId: "g01",
    revision,
    id: "h1",
    start: 0,
    end: 21,
    line: 1,
    excerpt: "Новый new-notice",
  };
  assert.deepEqual(call(path, "search", "public", { term: "new-notice" }), [newHit]);

  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import {DatabaseSync} from "node:sqlite";
    const db = new DatabaseSync(process.argv[1]);
    db.exec("PRAGMA foreign_keys=ON; BEGIN IMMEDIATE; DELETE FROM source WHERE id='g01'");
    if (db.prepare("SELECT count(*) AS n FROM evidence WHERE source='g01'").get().n !== 0) process.exit(2);
    console.log("delete staged only");
    process.kill(process.pid, "SIGKILL");
  `,
      path,
    ],
    { encoding: "utf8" },
  );
  assert.equal(child.signal, "SIGKILL");
  assert.match(child.stdout, /delete staged only/);
  assert.deepEqual(call(path, "search", "public", { term: "new-notice" }), [newHit]);
  assert.equal(call(path, "delete", "public", { id: "g01", generation }), true);
  assert.deepEqual(call(path, "search", "public", { term: "new-notice" }), []);
  assert.equal(call(path, "show", "public", { id: "g01" }), null);
  assert.equal(call(path, "search", "restricted", { term: "old-notice" })[0].sourceId, "g02");
  assert.equal(call(path, "integrity", "public"), true);
});

test("valid UTF-8 excerpt and original bytes survive NUL and persistent reopen", (t) => {
  const root = directory(t);
  const path = join(root, "fixture.sqlite");
  const raw = Buffer.from("alpha\0beta\n");
  writeFileSync(join(root, "g01.md"), raw);
  const revision = sourceDigest(raw);
  const unit = { id: "h1", start: 0, end: 10, line: 1, excerpt: "alpha\0beta" };
  const expected = { sourceId: "g01", revision, ...unit };
  const plan = {
    scope: "public",
    sources: [{ id: "g01", scope: "public" }],
    queries: [{ term: "alpha" }, { term: "beta" }],
    inspect: ["g01"],
  };
  const ephemeral = runFixtureSearch(root, plan);
  assert.deepEqual(ephemeral.queries, [[expected], [expected]]);
  assert.deepEqual(ephemeral.sources.g01.units, [unit]);
  assert.deepEqual(
    Buffer.from(ephemeral.queries[0][0].excerpt),
    raw.subarray(unit.start, unit.end),
  );

  call(path, "init", "public");
  const { generation } = call(path, "stage", "public", { id: "g01", revision });
  assert.equal(call(path, "apply", "public", { id: "g01", generation, root }), true);
  for (const term of ["alpha", "beta"]) {
    const [persisted] = call(path, "search", "public", { term });
    assert.deepEqual(persisted, expected);
    assert.deepEqual(Buffer.from(persisted.excerpt), raw.subarray(persisted.start, persisted.end));
  }
  assert.deepEqual(call(path, "show", "public", { id: "g01" }).units, [unit]);
  assert.equal(call(path, "integrity", "public"), true);
});

test("stale and redundant work cannot read files or resurrect a deleted source", (t) => {
  const path = join(directory(t), "fixture.sqlite");
  const noRead = () => assert.fail("stale work must not read");
  perform(persistentFixtureView(path, "public", { create: true }), (view) => {
    const id = "g01";
    const rev = sourceDigest(first);
    const old = view.stage(id, rev);
    assert.deepEqual(view.stage(id, rev), old);
    const fresh = view.stage(id, sourceDigest(next));
    assert.notEqual(fresh.generation, old.generation);
    assert.equal(view.replace(id, old.generation, noRead), false);
    assert.equal(view.remove(id, old.generation), false);
    assert.throws(() => view.replace(id, fresh.generation, () => first), /revision-mismatch/);
    assert.equal(view.describe(id).outcome, "pending");
    assert.equal(view.remove(id, fresh.generation), true);
    const recreated = view.stage(id, rev);
    assert.notEqual(recreated.generation, old.generation);
    assert.equal(view.replace(id, old.generation, noRead), false);
    assert.equal(
      view.replace(id, recreated.generation, () => first),
      true,
    );
    assert.equal(view.stage(id, rev).outcome, "complete");
    assert.equal(view.replace(id, recreated.generation, noRead), false);
    assert.throws(() => view.stage("bad", rev), /invalid-source-id/);
    assert.throws(() => view.stage(id, "bad"), /invalid-revision/);
    assert.throws(() => view.remove(id, "bad"), /invalid-generation/);
  });
  perform(persistentFixtureView(path, "restricted"), (view) => {
    assert.throws(() => view.stage("g01", sourceDigest(first)), /fixture-scope-mismatch/);
  });
});

test("persisted typed Properties agree with the shared parser across reopen", (t) => {
  const path = join(directory(t), "fixture.sqlite");
  const raw = Buffer.from("---\nkind: adr\nversion: 2\n---\npersisted-marker");
  const generation = perform(
    persistentFixtureView(path, "public", { create: true }),
    (view) => view.stage("g01", sourceDigest(raw)).generation,
  );
  perform(persistentFixtureView(path, "public"), (view) => {
    assert.equal(
      view.replace("g01", generation, () => raw),
      true,
    );
  });
  assert.equal(
    runLifecycleRequest(path, {
      action: "search",
      scope: "public",
      term: "persisted-marker",
      predicate: { key: "version", type: "number", value: 2 },
    }).length,
    1,
  );
  assert.deepEqual(
    runLifecycleRequest(path, {
      action: "search",
      scope: "public",
      term: "persisted-marker",
      predicate: { key: "version", type: "string", value: "2" },
    }),
    [],
  );
});

test("a superseding stage during read fences the uncommitted replacement", (t) => {
  const path = join(directory(t), "fixture.sqlite");
  perform(persistentFixtureView(path, "public", { create: true }), (writer) => {
    const { generation } = writer.stage("g01", firstSha);
    perform(persistentFixtureView(path, "public"), (other) => {
      assert.equal(
        writer.replace("g01", generation, () => {
          other.stage("g01", nextSha);
          return first;
        }),
        false,
      );
      assert.deepEqual(other.search("old-notice"), []);
      assert.deepEqual(other.describe("g01"), {
        revision: nextSha,
        outcome: "pending",
        properties: [],
        units: [],
      });
    });
  });
});

test("a failing replacement transaction leaves only pending; foreign databases remain untouched", (t) => {
  const root = directory(t);
  const path = join(root, "fixture.sqlite");
  const source = perform(persistentFixtureView(path, "public", { create: true }), (view) =>
    view.stage("g01", sourceDigest(first)),
  );
  const corruptor = new DatabaseSync(path);
  try {
    corruptor.exec(`CREATE TRIGGER reject_test_evidence AFTER INSERT ON evidence
      BEGIN SELECT RAISE(ABORT,'fixture-injected-rollback'); END;`);
    perform(persistentFixtureView(path, "public"), (view) => {
      assert.throws(
        () => view.replace("g01", source.generation, () => first),
        /fixture-injected-rollback/,
      );
      assert.equal(view.describe("g01").outcome, "pending");
      assert.deepEqual(view.search("old-notice"), []);
    });
    corruptor.exec("DROP TRIGGER reject_test_evidence");
    corruptor.exec(`PRAGMA foreign_keys=ON; BEGIN IMMEDIATE;
      INSERT INTO evidence(source,unit,start,end,line,body)
      VALUES('g01','h1',0,10,1,'old-notice');
      UPDATE source SET outcome='complete', detail='{"properties":[]}' WHERE id='g01';`);
    perform(persistentFixtureView(path, "public"), (reader) => {
      assert.equal(reader.describe("g01").outcome, "pending");
      assert.deepEqual(reader.search("old-notice"), []);
    });
    corruptor.exec("ROLLBACK");
  } finally {
    corruptor.close();
  }
  assert.deepEqual(
    runLifecycleRequest(path, { action: "search", scope: "public", term: "old-notice" }),
    [],
  );
  assert.equal(runLifecycleRequest(path, { action: "integrity", scope: "public" }), true);

  const unrelated = join(root, "foreign.sqlite");
  const db = new DatabaseSync(unrelated);
  db.exec("CREATE TABLE unrelated(a INTEGER)");
  db.close();
  const prior = readFileSync(unrelated);
  assert.throws(() => persistentFixtureView(unrelated, "public"), /unrecognized-index/);
  assert.deepEqual(readFileSync(unrelated), prior);
  const broken = join(root, "broken.sqlite");
  const invalid = Buffer.from("deliberately not SQLite");
  writeFileSync(broken, invalid);
  assert.throws(() => persistentFixtureView(broken, "public"));
  assert.deepEqual(readFileSync(broken), invalid);
  const cliFailure = spawnSync(
    process.execPath,
    ["tools/fixture-lifecycle.mjs", "--synthetic-db", broken],
    { input: JSON.stringify({ action: "search", scope: "public", term: "old-notice" }) },
  );
  assert.equal(cliFailure.status, 1);
  assert.doesNotMatch(cliFailure.stderr.toString(), /broken\.sqlite|okp-lifecycle/);

  const linked = join(root, "linked.sqlite");
  symlinkSync(path, linked);
  assert.throws(() => persistentFixtureView(linked, "public"), /invalid-fixture-db-path/);
  assert.throws(() => persistentFixtureView(path, "nope"), /invalid-scope/);
  assert.throws(
    () => runLifecycleRequest(path, { action: "bad", scope: "public" }),
    /invalid-action/,
  );
});

test("explicit fixture rename retains canonical evidence and invalidates the old generation", (t) => {
  const root = directory(t);
  const path = join(root, "fixture.sqlite");
  const raw = Buffer.from("---\r\nversion: 2\r\n---\r\nНовый marker\0tail\r\n");
  const revision = sourceDigest(raw);
  writeFileSync(join(root, "g01.md"), raw);
  call(path, "init", "public");
  const { generation } = call(path, "stage", "public", { id: "g01", revision });
  assert.equal(call(path, "apply", "public", { id: "g01", generation, root }), true);
  const previous = call(path, "show", "public", { id: "g01" });
  const predicate = { key: "version", type: "number", value: 2 };
  const expected = call(path, "search", "public", { term: "marker", predicate });
  assert.deepEqual(expected, [
    {
      sourceId: "g01",
      revision,
      id: "h1",
      start: 22,
      end: 44,
      line: 4,
      excerpt: "Новый marker\0tail",
    },
  ]);
  assert.deepEqual(Buffer.from(expected[0].excerpt), raw.subarray(22, 44));
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  const rows = () =>
    db
      .prepare(
        "SELECT rowid,unit,start,end,line,CAST(body AS BLOB) AS body FROM evidence ORDER BY rowid",
      )
      .all();
  const priorRows = rows();
  renameSync(join(root, "g01.md"), join(root, "g03.md"));
  const renamed = call(path, "rename", "public", { id: "g01", target: "g03", generation, root });
  assert.equal(renamed.outcome, previous.outcome);
  assert.notEqual(renamed.generation, generation);
  assert.deepEqual(rows(), priorRows);
  assert.equal(call(path, "show", "public", { id: "g03" }), null);
  assert.deepEqual(call(path, "show", "public", { id: "g01" }), {
    ...previous,
    sourcePath: "g03",
  });
  assert.deepEqual(
    call(path, "search", "public", { term: "marker", predicate }),
    expected.map((hit) => ({ ...hit, sourcePath: "g03" })),
  );
  assert.equal(call(path, "delete", "public", { id: "g01", generation }), false);
  assert.equal(call(path, "apply", "public", { id: "g01", generation, root }), false);
  assert.equal(call(path, "integrity", "public"), true);
  assert.deepEqual(readFileSync(join(root, "g03.md")), raw);
  assert.deepEqual(call(path, "stage", "public", { id: "g01", revision }), renamed);
  assert.throws(() => call(path, "stage", "public", { id: "g04", revision, pathKey: "g03" }));
  writeFileSync(join(root, "g01.md"), raw);
  const independent = call(path, "stage", "public", { id: "g04", revision, pathKey: "g01" });
  assert.equal(
    call(path, "apply", "public", { id: "g04", generation: independent.generation, root }),
    true,
  );
  assert.deepEqual(call(path, "search", "public", { term: "marker", predicate }), [
    { ...expected[0], sourcePath: "g03" },
    { ...expected[0], sourceId: "g04", sourcePath: "g01" },
  ]);
  writeFileSync(join(root, "g03.md"), next);
  const edited = call(path, "stage", "public", { id: "g01", revision: nextSha });
  assert.equal(
    call(path, "apply", "public", { id: "g01", generation: edited.generation, root }),
    true,
  );
  assert.deepEqual(call(path, "search", "public", { term: "new-notice" }), [
    {
      sourceId: "g01",
      sourcePath: "g03",
      revision: nextSha,
      id: "h1",
      start: 0,
      end: 21,
      line: 1,
      excerpt: "Новый new-notice",
    },
  ]);
  assert.deepEqual(call(path, "search", "public", { term: "marker", predicate }), [
    { ...expected[0], sourceId: "g04", sourcePath: "g01" },
  ]);
  assert.equal(call(path, "integrity", "public"), true);
});

test("rename rejects stale, pending, occupied and changed targets and fences concurrent updates", (t) => {
  const path = join(directory(t), "fixture.sqlite");
  const noRead = () => assert.fail("ineligible rename must not read");
  perform(persistentFixtureView(path, "public", { create: true }), (view) => {
    const { generation } = view.stage("g01", firstSha);
    const rename = (target, read = noRead) => view.rename("g01", generation, target, read);
    assert.equal(rename("g03"), false);
    assert.equal(
      view.replace("g01", generation, () => first),
      true,
    );
    assert.throws(() => rename("bad"), /invalid-source-id/);
    assert.throws(() => rename("g01"), /invalid-rename-target/);
    assert.equal(view.rename("g03", generation, "g04", noRead), false);
    assert.throws(() => rename("g03", () => next), /revision-mismatch/);
    perform(persistentFixtureView(path, "restricted"), (other) => {
      other.stage("g02", firstSha);
      assert.equal(rename("g02"), false);
      assert.equal(other.rename("g01", generation, "g04", noRead), false);
    });
    perform(persistentFixtureView(path, "public"), (other) => {
      assert.equal(
        rename("g03", () => {
          other.stage("g03", firstSha);
          return first;
        }),
        false,
      );
      assert.equal(view.describe("g01").outcome, "complete");
      assert.equal(
        rename("g04", () => {
          other.stage("g01", nextSha);
          return first;
        }),
        false,
      );
      assert.equal(view.describe("g04"), null);
      assert.equal(view.describe("g01").outcome, "pending");
      assert.deepEqual(view.search("old-notice"), []);
      assert.equal(view.integrity(), true);
    });
  });
});

test("rename rolls back source and evidence together on transaction failure", (t) => {
  const path = join(directory(t), "fixture.sqlite");
  perform(persistentFixtureView(path, "public", { create: true }), (view) => {
    const { generation } = view.stage("g01", firstSha);
    assert.equal(
      view.replace("g01", generation, () => first),
      true,
    );
    const before = view.describe("g01");
    const db = new DatabaseSync(path);
    try {
      db.exec(`CREATE TRIGGER reject_rename BEFORE UPDATE OF path_key ON source
        BEGIN SELECT RAISE(ABORT,'fixture-injected-rename-rollback'); END;`);
      assert.throws(
        () => view.rename("g01", generation, "g03", () => first),
        /fixture-injected-rename-rollback/,
      );
      assert.deepEqual(view.describe("g01"), before);
      assert.equal(view.describe("g03"), null);
      assert.equal(view.search("old-notice")[0].sourceId, "g01");
      assert.equal(view.integrity(), true);
    } finally {
      db.close();
    }
  });
});
