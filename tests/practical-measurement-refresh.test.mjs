import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { test } from "node:test";
import { persistentPracticalView } from "../core/fixture-lifecycle.mjs";
import {
  PERF_STORAGE_ENVELOPE as mode,
  PRACTICAL_COORDINATES as coordinates,
} from "../core/source-coordinates.mjs";
import {
  refreshPracticalNamedMixed,
  refreshSelectedPracticalMixed,
} from "../tools/internal/candidate-named-mixed.mjs";
import { saveCatalog } from "../tools/internal/markdown-catalog.mjs";
import { bindNamedPilotAuthority } from "../tools/internal/named-pilot-authority.mjs";
import { fixture, discardDerived, initial } from "./support/markdown-pilot.mjs";
import { markdownFramedPeer } from "./support/markdown-framed-peer.mjs";
import { executePracticalMixedMaintenance } from "../tools/internal/markdown-maintenance-operation.mjs";
import { pdfUnits, publishWire } from "./support/practical-pdf.mjs";

function measurement(t) {
  const f = fixture(t);
  discardDerived(f);
  saveCatalog(f.catalog, [], coordinates, mode);
  return {
    ...f,
    refresh: (token) =>
      refreshPracticalNamedMixed(f.root, undefined, undefined, undefined, mode, token),
    token() {
      const authority = bindNamedPilotAuthority(f.root, undefined, coordinates, mode);
      authority.close();
      return authority.token;
    },
  };
}

function syncMocks(t) {
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
}

function replaceFile(path) {
  fs.copyFileSync(path, path + ".replacement");
  fs.renameSync(path + ".replacement", path);
}

for (const phase of ["after absence", "after exclusive create", "before SQLite initialization"]) {
  test("measurement refuses an appearing compatible index " + phase, async (t) => {
    const f = measurement(t);
    const peer = join(f.root, "peer.sqlite");
    persistentPracticalView(peer, "public", { create: true }).close();
    const bytes = fs.readFileSync(peer);
    const stat = fs.lstatSync;
    const open = fs.openSync;
    let swapped = false;
    function substitute() {
      fs.renameSync(peer, f.db);
      swapped = true;
    }
    if (phase === "after absence") {
      t.mock.method(fs, "lstatSync", (path, ...args) => {
        try {
          return stat(path, ...args);
        } catch (error) {
          if (!swapped && path === f.db && error.code === "ENOENT") substitute();
          throw error;
        }
      });
    } else if (phase === "after exclusive create") {
      t.mock.method(fs, "openSync", (path, flags, ...args) => {
        const fd = open(path, flags, ...args);
        if (path === f.db && flags === "wx") substitute();
        return fd;
      });
    }
    if (phase === "before SQLite initialization") {
      const readFile = fs.readFileSync;
      t.mock.method(fs, "readFileSync", (path, ...args) => {
        if (!swapped && path instanceof URL && path.pathname.endsWith("/0007-index.sql"))
          substitute();
        return readFile(path, ...args);
      });
    }
    const exec = t.mock.method(DatabaseSync.prototype, "exec");
    syncMocks(t);
    await assert.rejects(f.refresh(), /EEXIST|REVOKED/);
    assert.ok(swapped);
    assert.equal(exec.mock.callCount(), 0);
    assert.deepEqual(fs.readFileSync(f.db), bytes);
    assert.equal(fs.existsSync(f.db + "-wal"), false);
    assert.deepEqual(JSON.parse(fs.readFileSync(f.catalog)).sources, []);
  });
}

test("bootstrap refuses a same-content catalogue replacement after observing absence", async (t) => {
  const f = measurement(t);
  const stat = fs.lstatSync;
  let swapped = false;
  t.mock.method(fs, "lstatSync", (path, ...args) => {
    try {
      return stat(path, ...args);
    } catch (error) {
      if (!swapped && path === f.db && error.code === "ENOENT") {
        replaceFile(f.catalog);
        swapped = true;
      }
      throw error;
    }
  });
  syncMocks(t);
  await assert.rejects(f.refresh(), /fixture-inventory-changed/);
  assert.ok(swapped);
  assert.equal(fs.existsSync(f.db), false);
});

test("measurement retains the original catalogue across unchanged publication", async (t) => {
  const f = measurement(t);
  await f.refresh();
  const token = f.token();
  const stat = fs.lstatSync;
  // The full plan verifies originals after opening its writer and before handoff.
  const path = join(f.sources, initial);
  let opened = false,
    swapped = false;
  const prepare = DatabaseSync.prototype.prepare;
  t.mock.method(DatabaseSync.prototype, "prepare", function (sql) {
    opened = true;
    return prepare.call(this, sql);
  });
  t.mock.method(fs, "lstatSync", (file, ...args) => {
    if (opened && !swapped && file === path) {
      replaceFile(f.catalog);
      swapped = true;
    }
    return stat(file, ...args);
  });
  syncMocks(t);
  await assert.rejects(f.refresh(token), /REVOKED/);
  assert.ok(swapped);
});

function committedRows(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return {
      sources: db.prepare("SELECT * FROM source ORDER BY id").all(),
      evidence: db.prepare("SELECT * FROM evidence ORDER BY rowid").all(),
    };
  } finally {
    db.close();
  }
}

for (const [envelope, selected] of [
  [undefined, true],
  [undefined, false],
  [mode, true],
  [mode, false],
]) {
  test(`${envelope ?? "ordinary"} ${selected ? "selected" : "full"} writer refuses a substituted index`, async (t) => {
    const f = envelope === mode ? measurement(t) : fixture(t);
    if (envelope === mode) await f.refresh();
    else {
      discardDerived(f);
      await refreshPracticalNamedMixed(f.root);
    }
    const owner = bindNamedPilotAuthority(f.root, undefined, coordinates, envelope);
    const { token } = owner;
    owner.close();
    const before = committedRows(f.db);
    assert.equal(before.sources.length, 1);
    assert.ok(before.evidence.length > 0);
    const bytes = fs.readFileSync(f.db);
    const catalogue = fs.readFileSync(f.catalog);
    fs.writeFileSync(join(f.sources, initial), "changed Markdown evidence");
    const stat = fs.lstatSync;
    let opening = false,
      swapped = false;
    const adapters = {
      get batchedPdfExtractor() {
        // All originals are Markdown. This getter is reached by the writer
        // after owner verification, before storage's own path check.
        opening = true;
        return undefined;
      },
    };
    t.mock.method(fs, "lstatSync", (path, ...args) => {
      const observed = stat(path, ...args);
      if (opening && !swapped && path === f.db) {
        replaceFile(f.db);
        swapped = true;
      }
      return observed;
    });
    const exec = t.mock.method(DatabaseSync.prototype, "exec");
    syncMocks(t);
    const request = selected
      ? { op: "selected", paths: [initial], token }
      : { op: "reconcile", token };
    const refresh = executePracticalMixedMaintenance(
      f.root,
      request,
      adapters,
      undefined,
      envelope,
    );
    await assert.rejects(refresh, /REVOKED/);
    assert.ok(swapped);
    assert.deepEqual(committedRows(f.db), before, "replacement generation and evidence changed");
    assert.equal(exec.mock.callCount(), 0, "replacement reached SQLite initialization");
    assert.deepEqual(fs.readFileSync(f.db), bytes);
    assert.deepEqual(fs.readFileSync(f.catalog), catalogue);
  });
}

for (const target of ["catalogue", "index"]) {
  test("measurement rejects substituted " + target + " at catalogue rotation", async (t) => {
    const f = measurement(t);
    await f.refresh();
    const token = f.token();
    fs.writeFileSync(join(f.sources, "new.md"), "new");
    const rename = fs.renameSync;
    let swapped = false;
    t.mock.method(fs, "renameSync", (from, to) => {
      rename(from, to);
      if (to !== f.catalog || swapped) return;
      swapped = true;
      replaceFile(target === "catalogue" ? f.catalog : f.db);
    });
    syncMocks(t);
    await assert.rejects(f.refresh(token), /REVOKED|fixture-inventory-changed/);
    assert.ok(swapped);
    const db = new DatabaseSync(f.db, { readOnly: true });
    try {
      assert.equal(db.prepare("SELECT count(*) AS n FROM source").get().n, 1);
    } finally {
      db.close();
    }
  });
}

test("sixteen measurement hints cost the same whole-tree passes as one", async (t) => {
  const f = measurement(t);
  const paths = Array.from({ length: 16 }, (_, i) => "hint-" + i + ".md");
  for (const path of paths) fs.writeFileSync(join(f.sources, path), path);
  await f.refresh();
  const token = f.token();
  let checks = 0;
  const stat = fs.lstatSync;
  const sentinel = join(f.sources, initial);
  t.mock.method(fs, "lstatSync", (file, ...args) => {
    if (file === sentinel) checks++;
    return stat(file, ...args);
  });
  syncMocks(t);
  async function measure(hints) {
    checks = 0;
    const result = await refreshSelectedPracticalMixed(
      f.root,
      hints,
      undefined,
      undefined,
      mode,
      token,
    );
    assert.equal(result.changes.unchanged, hints.length);
    return checks;
  }
  const one = await measure(paths.slice(0, 1));
  assert.ok(one > 0);
  const sixteen = await measure(paths);
  t.diagnostic(`Unselected file lstat calls: one hint ${one}, sixteen hints ${sixteen}`);
  assert.equal(sixteen, one);
});

test("selected measurement refuses a changed original before publishing its extraction", async (t) => {
  const f = measurement(t);
  const key = "selected.pdf";
  const path = join(f.sources, key);
  fs.writeFileSync(path, "first");
  const extract = (_path, revision, sink) => publishWire(revision, sink, pdfUnits);
  await refreshPracticalNamedMixed(
    f.root,
    { batchedPdfExtractor: extract },
    undefined,
    undefined,
    mode,
  );
  const token = f.token();
  fs.writeFileSync(path, "second");
  const adapters = {
    batchedPdfExtractor(admitted, revision, sink) {
      assert.equal(admitted, path);
      const receipt = extract(admitted, revision, sink);
      replaceFile(path);
      return receipt;
    },
  };
  await assert.rejects(
    refreshSelectedPracticalMixed(f.root, [key], adapters, undefined, mode, token),
    /fixture-inventory-changed/,
  );
  const db = new DatabaseSync(f.db, { readOnly: true });
  try {
    assert.equal(
      db
        .prepare(
          "SELECT count(*) AS n FROM evidence JOIN source ON evidence.source=source.id WHERE source.path_key=?",
        )
        .get(key).n,
      0,
    );
  } finally {
    db.close();
  }
  const retry = await refreshSelectedPracticalMixed(
    f.root,
    [key],
    { batchedPdfExtractor: extract },
    undefined,
    mode,
    token,
  );
  assert.equal(retry.changes.processed, 1);
});

test("measurement maintenance and retained framed readers share the exact rotated authority", async (t) => {
  const f = measurement(t);
  const initialReceipt = await f.refresh();
  const request = { op: "reconcile", token: initialReceipt.token };
  const run = (request, signal) =>
    executePracticalMixedMaintenance(f.root, request, undefined, signal, mode);
  fs.writeFileSync(join(f.sources, "second.md"), "Needle второе");
  await assert.rejects(run({ ...request, token: "0".repeat(64) }), /REVOKED/);
  await assert.rejects(run({ op: "reconcile" }), /BAD_REQUEST/);
  await assert.rejects(
    executePracticalMixedMaintenance(f.root, request),
    /invalid-markdown-catalog/,
  );
  const { token } = await run(request);
  assert.notEqual(token, request.token);
  assert.equal(token, f.token());
  await assert.rejects(run(request), /REVOKED/);
  const selected = { op: "selected", paths: ["second.md"], token };
  fs.writeFileSync(join(f.sources, "second.md"), "Revised needle");
  await assert.rejects(run(selected, AbortSignal.abort()), { name: "AbortError" });
  assert.equal((await run(selected)).result.changes.processed, 1);
  const query = { term: "needle", predicate: null, limit: 5 };
  let strict;
  for (const name of [mode, mode + "-verified"]) {
    const peer = markdownFramedPeer(t, f, name, name, true);
    await peer.session.ready;
    const { hits } = await peer.session.search(query);
    assert.equal(hits.length, 1);
    const target = await peer.session.original(hits[0]);
    assert.equal(target.path, "second.md");
    if (strict) assert.deepEqual({ hits, target }, strict);
    strict = { hits, target };
    if (name === mode) {
      const withheld = peer.holdReply("search");
      const pending = peer.session.search(query);
      const refused = assert.rejects(pending, /CANCELLED|REVOKED/);
      await withheld;
      assert.equal(peer.session.cancel(), true);
      await refused;
    }
    await peer.session.close();
    await peer.session.exited;
  }
  replaceFile(f.db);
  await assert.rejects(run(selected), /REVOKED/);
});
