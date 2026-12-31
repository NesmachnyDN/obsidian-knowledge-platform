import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { test } from "node:test";
import { dirname, join } from "node:path";
import { syncBuiltinESMExports } from "node:module";
import fs, { rmSync, statSync, writeFileSync } from "node:fs";
import { canonicalCoordinate } from "../tools/fixture-inventory.mjs";
import { openCopiedCorpusReader } from "../tools/internal/copied-corpus.mjs";
import { COPIED_CORPUS_PROFILE } from "../core/source-coordinates.mjs";
import { bindRestrictedAuthority } from "../tools/internal/named-pilot-authority.mjs";
import { RestrictedWorkWindowExpired } from "../tools/internal/markdown-maintenance-protocol.mjs";
import { q } from "./support/markdown-pilot.mjs";
import {
  context,
  corpus,
  currentToken,
  expireDiscovery,
  markdownCopy,
  withDatabase,
  walkStatus,
} from "./support/copied-corpus.mjs";

function countCoordinates(t, root) {
  const grant = join(root, "grant.json");
  const lstat = fs.lstatSync;
  const counts = { roots: 0, grants: 0 };
  t.mock.method(fs, "lstatSync", (path, ...args) => {
    if (path === root) counts.roots++;
    if (path === grant) counts.grants++;
    return lstat(path, ...args);
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  return counts;
}

test("copied coordinate checks use validated root devices and revalidate on every call", async (t) => {
  const { vault } = context(t);
  const { root, token } = await markdownCopy(vault);
  const authority = bindRestrictedAuthority(root, token, undefined, COPIED_CORPUS_PROFILE);
  t.after(() => authority.close());
  const counts = countCoordinates(t, root);
  for (let call = 1; call <= 2; call++) {
    authority.checkCoordinates();
    assert.equal(counts.grants, 2 * call);
    // Owned root, private cache before and after the grant, final root identity.
    assert.equal(counts.roots, 4 * call);
  }
  rmSync(join(root, "grant.json"));
  assert.throws(authority.checkCoordinates, /REVOKED/u);
});

test("copied coordinates reject a symlink ancestor even with the original subtree identity", async (t) => {
  const { vault: original } = context(t);
  const parent = join(dirname(original), "parent");
  fs.mkdirSync(parent, { mode: 0o700 });
  const vault = join(parent, "Copy");
  fs.renameSync(original, vault);
  const { root, token } = await markdownCopy(vault);
  const authority = bindRestrictedAuthority(root, token, undefined, COPIED_CORPUS_PROFILE);
  t.after(() => authority.close());
  const paths = [vault, join(vault, "Notes")];
  const identities = paths.map((path) => {
    const stat = fs.lstatSync(path, { bigint: true });
    assert.ok(stat.isDirectory());
    return [stat.dev, stat.ino];
  });
  fs.renameSync(parent, parent + "-moved");
  fs.symlinkSync(parent + "-moved", parent);
  try {
    assert.ok(fs.lstatSync(parent).isSymbolicLink());
    assert.deepEqual(
      paths.map((path) => {
        const stat = fs.lstatSync(path, { bigint: true });
        assert.ok(stat.isDirectory());
        return [stat.dev, stat.ino];
      }),
      identities,
    );
    assert.throws(authority.checkCoordinates, /REVOKED/u);
  } finally {
    fs.unlinkSync(parent);
    fs.renameSync(parent + "-moved", parent);
  }
  assert.throws(authority.checkCoordinates, /REVOKED/u);
});

test("copied coordinates reject a byte-distinct canonical path on revalidation", async (t) => {
  const { vault: original } = context(t);
  const vault = join(dirname(original), "Copy-\uFFFD");
  fs.renameSync(original, vault);
  const { root, token } = await markdownCopy(vault);
  const authority = bindRestrictedAuthority(root, token, undefined, COPIED_CORPUS_PROFILE);
  t.after(() => authority.close());
  const resolve = fs.realpathSync.native;
  const alias = Buffer.concat([Buffer.from(vault.slice(0, -1)), Buffer.from([255])]);
  assert.equal(alias.toString(), vault);
  assert.notDeepEqual(alias, Buffer.from(vault));
  t.mock.method(fs.realpathSync, "native", (path, options) => {
    if (path === vault) return alias;
    return resolve(path, options);
  });
  assert.throws(authority.checkCoordinates, /REVOKED/u);
  t.mock.restoreAll();
  assert.throws(authority.checkCoordinates, /REVOKED/u);
});

test("canonical coordinate rejects a lone surrogate before native resolution", (t) => {
  const input = "/tmp/copy-\uD800";
  assert.equal(input.isWellFormed(), false);
  const mock = t.mock.method(fs.realpathSync, "native", (path) => Buffer.from(path));
  assert.equal(canonicalCoordinate(input), false);
  assert.equal(mock.mock.callCount(), 0);
});

test("copied coordinate checks reject a grant or catalogue on a different device", async (t) => {
  const { vault } = context(t);
  const { root, token } = await markdownCopy(vault);
  const lstat = fs.lstatSync;
  for (const name of ["grant.json", "identity.json"]) {
    const authority = bindRestrictedAuthority(root, token, undefined, COPIED_CORPUS_PROFILE);
    const differentDevice = join(root, name);
    const mock = t.mock.method(fs, "lstatSync", (path, ...args) => {
      const stat = lstat(path, ...args);
      if (path === differentDevice) stat.dev += typeof stat.dev === "bigint" ? 1n : 1;
      return stat;
    });
    syncBuiltinESMExports();
    try {
      assert.throws(authority.checkCoordinates, /REVOKED/u);
    } finally {
      authority.close();
      mock.mock.restore();
      syncBuiltinESMExports();
    }
  }
});

test("copied coordinate checks reject cache changes during grant admission", async (t) => {
  const { vault } = context(t);
  const { root, token } = await markdownCopy(vault);
  const authority = bindRestrictedAuthority(root, token, undefined, COPIED_CORPUS_PROFILE);
  const grant = join(root, "grant.json");
  const lstat = fs.lstatSync;
  t.mock.method(fs, "lstatSync", (path, ...args) => {
    const stat = lstat(path, ...args);
    if (path === grant) fs.chmodSync(root, 0o755);
    return stat;
  });
  syncBuiltinESMExports();
  try {
    assert.throws(authority.checkCoordinates, /REVOKED/u);
    assert.equal(statSync(root).mode & 0o777, 0o755);
  } finally {
    authority.close();
    t.mock.restoreAll();
    syncBuiltinESMExports();
    fs.chmodSync(root, 0o700);
  }
});

function countSpoolWrites(t, root) {
  const spool = join(root, "restricted-discovery.sqlite");
  const statements = withDatabase(root, "index.sqlite", true, (db) =>
    Object.getPrototypeOf(db.prepare("SELECT 1")),
  );
  const execute = statements.run;
  const exec = DatabaseSync.prototype.exec;
  const counts = { groups: [], commits: 0, stateChanges: 0 };
  let sealed = 0;
  t.mock.method(statements, "run", function (...args) {
    const result = execute.apply(this, args);
    if (this.sourceSQL.startsWith("INSERT INTO walk")) {
      if (args[0] === "state") counts.stateChanges += result.changes;
      if (args[0] === "directory") sealed += result.changes;
    }
    return result;
  });
  t.mock.method(DatabaseSync.prototype, "exec", function (sql) {
    const result = exec.call(this, sql);
    if (sql === "COMMIT" && this.location() === spool) {
      counts.commits++;
      if (sealed) counts.groups.push(sealed);
      sealed = 0;
    }
    return result;
  });
  return counts;
}

test("warm directory-rich discovery halves durable directory commits", async (t) => {
  const { vault, notes } = context(t);
  const keys = Array.from({ length: 128 }, (_, i) => {
    const name = "d" + (100 + i);
    fs.mkdirSync(join(notes, name));
    writeFileSync(join(notes, name, "note.md"), "DIRECTORY " + i);
    return name + "/note.md";
  });
  const { root, run, token } = await markdownCopy(vault);
  const first = await run(token);
  const sources = () =>
    withDatabase(root, "index.sqlite", true, (db) =>
      db.prepare("SELECT path_key,id,rev,generation FROM source ORDER BY path_key").all(),
    );
  const before = sources();
  assert.deepEqual(
    before.map(({ path_key }) => path_key),
    keys,
  );
  const counts = countSpoolWrites(t, root);
  const warm = await run(first.token).finally(() => t.mock.restoreAll());
  const { groups, commits } = counts;
  const directories = groups.reduce((sum, size) => sum + size, 0);
  t.diagnostic(JSON.stringify({ directories, directoryCommits: groups.length, commits, groups }));
  assert.equal(warm.token, first.token);
  assert.equal(warm.changes.unchanged, keys.length);
  assert.deepEqual(warm.summary, first.summary);
  assert.deepEqual(sources(), before);
  assert.equal(directories, keys.length + 1);
  assert.ok(groups.length * 2 <= directories, "one durable commit per directory");
  assert.deepEqual(groups, [1, ...Array(8).fill(16)]);
});

test("directory work includes hidden entries and stops at the raw entry budget", async (t) => {
  const { vault, notes } = context(t);
  for (const name of ["a", "b", "c"]) {
    fs.mkdirSync(join(notes, name));
    for (let i = 0; i < 32; i++) writeFileSync(join(notes, name, "." + i), "hidden");
  }
  writeFileSync(join(notes, "note.md"), "VISIBLE");
  const { root, run, token } = await markdownCopy(vault);
  const counts = countSpoolWrites(t, root);
  const result = await run(token).finally(() => t.mock.restoreAll());
  assert.deepEqual(counts.groups, [3, 1]);
  assert.equal(result.summary.planned, 1);
  assert.equal(result.summary.excluded, 96);
});

test("directory expiry seals the prefix and rolls back only the stalled directory", async (t) => {
  const { vault, notes } = context(t);
  for (const name of ["a", "b", "c"]) {
    fs.mkdirSync(join(notes, name));
    writeFileSync(join(notes, name, "note.md"), name);
  }
  const { root, run, token } = await markdownCopy(vault);
  const opened = [];
  const open = fs.opendirSync;
  t.mock.method(fs, "opendirSync", (path, options) => {
    opened.push(fs.realpathSync(path));
    return open(path, options);
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  // Root takes four checks, a takes two. Expire after b has queued its file.
  await expireDiscovery(t, run, token, "walkEntries", 8);
  const walk = walkStatus(root);
  assert.deepEqual(walk.directories, ["", "a"]);
  assert.deepEqual(walk.state.members, { directories: 4, files: 1 });
  assert.equal(walk.state.pressure, "directory:b");
  withDatabase(root, "restricted-discovery.sqlite", true, (db) => {
    const queued = db.prepare("SELECT path_key FROM walk WHERE kind=? ORDER BY path_key");
    assert.deepEqual(
      queued.all("file").map(({ path_key }) => path_key),
      ["a/note.md"],
    );
    assert.deepEqual(
      queued.all("pending").map(({ path_key }) => path_key),
      ["b", "c"],
    );
  });
  await assert.rejects(
    expireDiscovery(t, run, token, "walkEntries", 2),
    /discovery-window-pressure/u,
  );
  assert.deepEqual(walkStatus(root), walk);
  const result = await run(token);
  assert.equal(result.summary.planned, 3);
  assert.equal(result.summary.completeWithinPlan, true);
  assert.deepEqual(opened, [notes, ...["a", "b", "b", "b", "c"].map((name) => join(notes, name))]);
});

test("interrupted directory commit replays only the uncommitted group", async (t) => {
  const { vault, notes } = context(t);
  const names = Array.from({ length: 18 }, (_, i) => "d" + (10 + i));
  for (const name of names) fs.mkdirSync(join(notes, name));
  writeFileSync(join(notes, names.at(-1), "note.md"), "REPLAY");
  const { root, run, token } = await markdownCopy(vault);
  const exec = DatabaseSync.prototype.exec;
  let units = 0;
  t.mock.method(DatabaseSync.prototype, "exec", function (sql) {
    if (this.location() === join(root, "restricted-discovery.sqlite")) {
      if (sql === "SAVEPOINT directory_unit") units++;
      if (sql === "COMMIT" && units === names.length + 1)
        throw new RestrictedWorkWindowExpired("maintenance-window-expired");
    }
    return exec.call(this, sql);
  });
  const paused = await run(token).finally(() => t.mock.restoreAll());
  assert.deepEqual(paused, { token, paused: true });
  const walk = walkStatus(root);
  assert.deepEqual(walk.directories, ["", ...names.slice(0, 15)]);
  assert.deepEqual(walk.state.members, { directories: 19, files: 0 });
  const result = await run(token);
  assert.equal(result.summary.planned, 1);
  assert.equal(result.summary.completeWithinPlan, true);
});

for (const change of ["membership", "revocation"]) {
  test("directory batch fails closed on " + change, async (t) => {
    const { vault, notes } = context(t);
    fs.mkdirSync(join(notes, "a"));
    fs.mkdirSync(join(notes, "b"));
    writeFileSync(join(notes, "a", "note.md"), "ORIGINAL");
    const { root, run, token } = await markdownCopy(vault);
    const catalogue = join(root, "identity.json");
    const before = fs.readFileSync(catalogue);
    const open = fs.opendirSync;
    t.mock.method(fs, "opendirSync", (path, options) => {
      if (fs.realpathSync(path) === join(notes, "b")) {
        if (change === "membership") writeFileSync(join(notes, "a", "new.md"), "NEW");
        else rmSync(join(root, "grant.json"));
      }
      return open(path, options);
    });
    syncBuiltinESMExports();
    try {
      await assert.rejects(
        run(token),
        change === "membership" ? /fixture-inventory-changed/u : /REVOKED/u,
      );
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.deepEqual(fs.readFileSync(catalogue), before);
    const walk = walkStatus(root);
    assert.deepEqual(walk.directories, []);
    assert.deepEqual(walk.observed, []);
    if (change === "membership") assert.equal(walk.state, undefined);
    else assert.deepEqual(walk.state.members, { directories: 1, files: 0 });
  });
}

test("warm mixed discovery bounds durable commits without re-extraction", async (t) => {
  const { root, notes, run, calls } = await corpus(t);
  for (let i = 0; i < 128; i++) writeFileSync(join(notes, i + ".md"), "WARMTEST");
  const first = await run();
  const writes = countSpoolWrites(t, root);
  const statfs = fs.statfsSync;
  const counts = countCoordinates(t, root);
  let headroom = 0;
  t.mock.method(fs, "statfsSync", (...args) => {
    headroom++;
    return statfs(...args);
  });
  syncBuiltinESMExports();
  const start = performance.now();
  const cpu = process.cpuUsage();
  const result = await run(first.token).finally(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const { user, system } = process.cpuUsage(cpu);
  const { commits, stateChanges } = writes;
  t.diagnostic(
    JSON.stringify({
      ...counts,
      headroom,
      commits,
      stateChanges,
      wallMs: performance.now() - start,
      cpuMs: (user + system) / 1000,
    }),
  );
  assert.equal(result.changes.unchanged, 130);
  assert.deepEqual(calls, ["pdf", "docx"]);
  assert.equal(walkStatus(root).state, undefined);
  assert.ok(commits > 0 && commits <= 20, String(commits));
  assert.ok(stateChanges > 0 && stateChanges <= commits, String(stateChanges));
  const paused = await expireDiscovery(t, run, result.token, "summary", 20);
  assert.equal(walkStatus(root).state.coverage.planned, 16);
  const resumed = await run(paused.token);
  assert.deepEqual(resumed.summary, result.summary);
  assert.deepEqual(calls, ["pdf", "docx"]);
});

test("copied restart reuses verified digests but rediscovers membership and restored-mtime edits", async (t) => {
  const { vault, notes } = context(t);
  const count = 128;
  const body = "FIRSTMARK\n" + " ".repeat(256 * 1024);
  for (let i = 0; i < count; i++) writeFileSync(join(notes, i + ".md"), body);
  const path = join(notes, "0.md");
  const before = stamp(path);
  const { root, run, token } = await markdownCopy(vault);
  const read = fs.readSync;
  let bytes = 0;
  t.mock.method(fs, "readSync", (...args) => {
    const n = read(...args);
    if (new Error().stack.includes("observeOriginal")) bytes += n;
    return n;
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  async function measure(label, current) {
    bytes = 0;
    const start = performance.now();
    const cpu = process.cpuUsage();
    const result = await run(current);
    const { user, system } = process.cpuUsage(cpu);
    t.diagnostic(
      JSON.stringify({
        label,
        bytes,
        wallMs: performance.now() - start,
        cpuMs: (user + system) / 1000,
      }),
    );
    return result;
  }
  const first = await measure("initial", token);
  assert.equal(bytes, count * body.length);
  const restart = await measure("restart", first.token);
  assert.equal(restart.changes.unchanged, count);
  assert.equal(bytes, 0);
  assert.equal(walkStatus(root).state, undefined);
  writeFileSync(path, body.replace("FIRSTMARK", "OTHERMARK"));
  assertEdit(path, before, false);
  fs.renameSync(join(notes, "1.md"), join(notes, "renamed.md"));
  rmSync(join(notes, "2.md"));
  writeFileSync(join(notes, "new.md"), "NEWMARK");
  const changed = await measure("incremental", restart.token);
  assert.equal(bytes, 2 * body.length + 7);
  const reader = openCopiedCorpusReader(root, changed.token);
  try {
    assert.equal(reader.search(q("OTHERMARK")).hits[0].sourcePath, "0.md");
    assert.equal(reader.search(q("NEWMARK")).hits[0].sourcePath, "new.md");
  } finally {
    reader.close();
  }
  withDatabase(root, "restricted-discovery.sqlite", false, (db) => {
    assert.equal(db.prepare("SELECT count(*) AS n FROM observation").get().n, count);
    db.exec("UPDATE observation SET proof='' WHERE path_key='0.md'");
  });
  await assert.rejects(run(changed.token), /invalid-discovery-checkpoint/u);
});

const epoch = 1700000000;
function stamp(path) {
  fs.utimesSync(path, epoch, epoch);
  const stat = statSync(path, { bigint: true });
  assert.equal(stat.mtimeNs, BigInt(epoch) * 1000000000n);
  return stat;
}

function assertEdit(path, before, replaced) {
  const after = stamp(path);
  assert.equal(after.size, before.size);
  assert.equal(after.mtimeNs, before.mtimeNs);
  assert.equal(after.ino !== before.ino, replaced);
  assert.notEqual(after.ctimeNs, before.ctimeNs);
  for (const key of ["dev", "mode", "nlink"]) assert.equal(after[key], before[key]);
}

function search(root, token, term) {
  const reader = openCopiedCorpusReader(root, token);
  try {
    return reader.search(q(term));
  } finally {
    reader.close();
  }
}

test("cached groups and retirement roll back across reopened copied writers", async (t) => {
  const { vault, notes } = context(t);
  const keys = Array.from({ length: 19 }, (_, i) => `note${i + 10}.md`);
  for (const key of keys) writeFileSync(join(notes, key), key.slice(0, -3));
  const { root, run, token } = await markdownCopy(vault);
  const first = await run(token);
  const removed = keys.pop();
  rmSync(join(notes, removed));
  writeFileSync(join(notes, keys[16]), "BOUNDARY");
  // Directory, 16 cached files, then the miss and one cached tail member.
  const paused = await expireDiscovery(t, run, first.token, "discoverCopied", 19);
  const walk = walkStatus(root);
  assert.deepEqual(walk.observed, keys.slice(0, 16));
  assert.equal(walk.state.count, 16);
  assert.equal(walk.state.members.files, keys.length);
  const observations = () =>
    withDatabase(root, "restricted-discovery.sqlite", true, (db) =>
      db.prepare("SELECT path_key, revision FROM observation ORDER BY path_key").all(),
    );
  const original = observations();
  const exec = DatabaseSync.prototype.exec;
  const mock = t.mock.method(DatabaseSync.prototype, "exec", function (sql) {
    exec.call(this, sql);
    if (sql.startsWith("DELETE FROM observation WHERE")) throw Error("interrupted retirement");
  });
  try {
    await assert.rejects(run(paused.token), /interrupted retirement/u);
  } finally {
    mock.mock.restore();
  }
  assert.deepEqual(walkStatus(root).observed, keys);
  assert.equal(walkStatus(root).state.count, keys.length);
  const retained = observations();
  assert.deepEqual(
    retained.map((row) => row.path_key),
    [...keys, removed],
  );
  assert.notEqual(retained[16].revision, original[16].revision);
  const result = await run(currentToken(root));
  assert.equal(result.summary.planned, keys.length);
  assert.equal(result.summary.freshness.current, keys.length);
  assert.equal(result.summary.completeWithinPlan, true);
  assert.equal(walkStatus(root).state, undefined);
  assert.deepEqual(observations(), retained.slice(0, -1));
  for (const [i, key] of keys.entries()) {
    const term = i === 16 ? "BOUNDARY" : key.slice(0, -3);
    assert.deepEqual(
      search(root, result.token, term).hits.map((hit) => hit.sourcePath),
      [key],
    );
  }
  for (const term of ["note26", "note28"])
    assert.deepEqual(search(root, result.token, term).hits, []);
});

test("restored mtime replacement and cached selection race withhold stale evidence", async (t) => {
  const { vault, notes } = context(t);
  const path = join(notes, "a.md");
  writeFileSync(path, "FIRSTMARK");
  const before = stamp(path);
  const { root, run, token } = await markdownCopy(vault);
  const first = await run(token);
  const replacement = join(notes, "replacement");
  writeFileSync(replacement, "OTHERMARK");
  fs.renameSync(replacement, path);
  assertEdit(path, before, true);
  assert.deepEqual(search(root, first.token, "FIRSTMARK").hits, []);
  const second = await run(first.token);
  assert.equal(search(root, second.token, "OTHERMARK").hits[0].sourcePath, "a.md");
  const live = statSync(path, { bigint: true });
  const lstat = fs.lstatSync;
  let changed = false;
  const mock = t.mock.method(fs, "lstatSync", (...args) => {
    if (
      !changed &&
      String(args[0]).endsWith("/a.md") &&
      new Error().stack.includes("checkedInventoryFile") &&
      !new Error().stack.includes("at inventoryFile (") &&
      !new Error().stack.includes("finishInventoryFile") &&
      new Error().stack.includes("digestInventoryFile")
    ) {
      changed = true;
      writeFileSync(path, "FINALMARK");
      assertEdit(path, live, false);
    }
    return lstat(...args);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(run(second.token), /fixture-inventory-changed/u);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
  assert.ok(changed);
  assert.deepEqual(search(root, second.token, "OTHERMARK").hits, []);
  const recovered = await run(second.token);
  assert.equal(search(root, recovered.token, "FINALMARK").hits[0].sourcePath, "a.md");
  assert.deepEqual(search(root, recovered.token, "OTHERMARK").hits, []);
});
