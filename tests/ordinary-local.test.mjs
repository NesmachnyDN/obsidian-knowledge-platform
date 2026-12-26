import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs, { createReadStream, Dir, fstatSync, lstatSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  refreshMarkdownPilot,
  refreshChangedMarkdown,
  searchMarkdownPilot,
  searchVerifiedMarkdownCandidates,
} from "../tools/markdown-pilot.mjs";
import { MAX_SOURCE_BYTES, MAX_CORPUS_BYTES } from "../core/source-primitives.mjs";
import { executeMarkdownMaintenance } from "../tools/internal/markdown-maintenance-operation.mjs";
import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  linkSync,
  chmodSync,
  copyFileSync,
  cpSync,
  readFileSync,
} from "node:fs";
import {
  checkPracticalRetirement,
  createOrdinaryHost,
  preparePortablePayload,
  refreshDiscovery,
  searchStringProperty,
} from "./support/pilot-host-harness.mjs";
import {
  enableOrdinary,
  readGrant,
  readDeclaredGrantProfile,
} from "../tools/internal/ordinary-grant.mjs";
import { MD_SCALE_PROFILE, MD_SCALE_DESCRIPTOR } from "../core/extraction-profile.mjs";
import { markdownObservedReply } from "../tools/internal/current-fixture-reply.mjs";
import { bindNamedPilotAuthority } from "../tools/internal/named-pilot-authority.mjs";
import { ordinaryHostAllowed } from "../plugin/desktop/entry.cjs";

function folder(t) {
  const dir = mkdtempSync("/tmp/okp-local-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const previous = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = previous;
  });
  const vault = join(dir, "Notes");
  const source = join(vault, "Work/Ideas");
  mkdirSync(source, { recursive: true, mode: 0o700 });
  mkdirSync(join(vault, ".obsidian/plugins/okp-basic-search"), { recursive: true, mode: 0o700 });
  return { vault, source };
}

test("ordinary host is explicit and refuses hidden, escape, symlink and replaced coordinates", async (t) => {
  const runtime = { env: {}, type: "renderer", platform: "linux", arch: "x64" };
  assert.equal(ordinaryHostAllowed("1.16.2", runtime), true);
  assert.equal(ordinaryHostAllowed("1.16.1", runtime), false);
  runtime.env.OKP_SYNTHETIC_HOST = "1";
  assert.equal(ordinaryHostAllowed("1.16.2", runtime), false);
  const { vault, source } = folder(t);
  symlinkSync(source, join(vault, "link"));
  for (const selection of ["", ".obsidian", "../Notes", "Work/../Work", "link", "/Work"])
    await assert.rejects(enableOrdinary(vault, selection));
  process.env.XDG_CACHE_HOME = vault;
  await assert.rejects(enableOrdinary(vault, "Work/Ideas"));
  process.env.XDG_CACHE_HOME = join(vault, "..");
  const root = await enableOrdinary(vault, "Work/Ideas");
  assert.throws(() => readGrant(root, MD_SCALE_PROFILE), /REVOKED/);
  assert.notEqual(readDeclaredGrantProfile(root), MD_SCALE_PROFILE);
  await assert.rejects(enableOrdinary(vault, "Work"));
  chmodSync(root, 0o755);
  assert.throws(() => bindNamedPilotAuthority(root));
  chmodSync(root, 0o700);
  const grant = join(root, "grant.json");
  chmodSync(grant, 0o644);
  assert.throws(() => bindNamedPilotAuthority(root));
  chmodSync(grant, 0o600);
  const authority = bindNamedPilotAuthority(root);
  const token = authority.token;
  const link = join(source, "outside.md");
  symlinkSync(join(vault, "link"), link);
  assert.throws(() => executeMarkdownMaintenance(root, { op: "reconcile", token }));
  rmSync(link);
  assert.throws(() =>
    executeMarkdownMaintenance(root, { op: "selected", paths: ["../outside.md"], token }),
  );
  assert.throws(() => executeMarkdownMaintenance(root, { op: "reconcile", token, root: vault }));
  assert.equal(authority.scope, "restricted");
  assert.throws(() => bindNamedPilotAuthority(root, undefined, true));
  renameSync(source, source + "-old");
  mkdirSync(source);
  assert.throws(authority.verify, /REVOKED/u);
  renameSync(source, source + "-new");
  renameSync(source + "-old", source);
  const db = join(root, "index.sqlite");
  const dbAuthority = bindNamedPilotAuthority(root);
  renameSync(db, db + ".old");
  copyFileSync(db + ".old", db);
  assert.throws(dbAuthority.verify, /REVOKED/u);
  rmSync(db);
  renameSync(db + ".old", db);
  const next = bindNamedPilotAuthority(root);
  renameSync(root, root + "-old");
  cpSync(root + "-old", root, { recursive: true });
  assert.throws(next.verify, /REVOKED/u);
  assert.throws(() => bindNamedPilotAuthority(root));
});

test("restricted checked index size reuses the admitted DB and sidecar stats", async (t) => {
  const { vault } = folder(t);
  const root = await enableOrdinary(vault, "Work/Ideas");
  const path = join(root, "index.sqlite");
  const paths = ["", "-wal", "-shm", "-journal"].map((suffix) => path + suffix);
  const oracle = () =>
    paths.reduce((sum, name) => sum + (lstatSync(name, { throwIfNoEntry: false })?.size ?? 0), 0);
  const authority = bindNamedPilotAuthority(root);
  try {
    assert.equal(authority.checkedIndexBytes(), oracle());
    const writer = new DatabaseSync(path);
    try {
      writer.exec("PRAGMA journal_mode=WAL; CREATE TABLE size_probe (value TEXT);");
      assert(lstatSync(path + "-wal").size > 0);
      assert(lstatSync(path + "-shm").size > 0);
      const expected = oracle();
      const originalStat = fs.lstatSync;
      let calls = 0;
      fs.lstatSync = (name, ...args) => {
        if (paths.includes(name)) calls++;
        return originalStat(name, ...args);
      };
      syncBuiltinESMExports();
      try {
        await authority.verifyAsync();
        assert.equal(calls, 12, "two existing grant, coordinate and identity checks only");
        assert.equal(authority.checkedIndexBytes(), expected);
        assert.equal(calls, 12, "reporting performs no stat");
      } finally {
        fs.lstatSync = originalStat;
        syncBuiltinESMExports();
      }
    } finally {
      writer.close();
    }
    authority.verify();
    assert.equal(authority.checkedIndexBytes(), oracle());
    rmSync(join(root, "grant.json"));
    assert.throws(authority.verify, /REVOKED/u);
    assert.throws(authority.checkedIndexBytes, /REVOKED/u);
  } finally {
    authority.close();
  }
  assert.throws(authority.checkedIndexBytes, /REVOKED/u);
});

for (const profile of [undefined, MD_SCALE_PROFILE]) {
  const mode = profile ? "practical" : "legacy";
  test(`ordinary ${mode} discovery never reads an outside note after its parent is replaced`, (t) =>
    checkDiscoverySwap(t, profile));
}

async function checkDiscoverySwap(t, profile) {
  const { vault, source } = folder(t);
  const nested = join(source, "Nested");
  const outside = join(vault, "Outside");
  mkdirSync(nested);
  mkdirSync(outside);
  writeFileSync(join(nested, "A.md"), "INSIDE-17");
  const sentinel = join(outside, "A.md");
  writeFileSync(sentinel, "OUTSIDE-17");
  const root = await enableOrdinary(vault, "Work/Ideas", profile);
  const catalogue = readFileSync(join(root, "identity.json"));
  const refresh = () => refreshDiscovery(root, profile);
  const target = lstatSync(sentinel, { bigint: true });
  const enumerate = Dir.prototype.readSync;
  const read = fs.readSync;
  let swapped = false;
  let outsideReads = 0;
  t.mock.method(Dir.prototype, "readSync", function () {
    const entry = enumerate.call(this);
    if (entry?.name === "A.md" && !swapped) {
      renameSync(nested, nested + "-old");
      symlinkSync(outside, nested);
      swapped = true;
    }
    return entry;
  });
  t.mock.method(fs, "readSync", (fd, ...args) => {
    const stat = fstatSync(fd, { bigint: true });
    if (stat.dev === target.dev && stat.ino === target.ino) outsideReads++;
    return read(fd, ...args);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(refresh(), /fixture-inventory-changed/u);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.equal(swapped, true);
  assert.equal(outsideReads, 0);
  assert.deepEqual(readFileSync(join(root, "identity.json")), catalogue);
  rmSync(nested);
  renameSync(nested + "-old", nested);
  assert.equal((await refresh()).changes.processed, 1);
}

test("ordinary oversized Markdown is omitted without body reads, retired on growth and readmitted on shrink", async (t) => {
  const { vault, source } = folder(t);
  const a = join(source, "A.md"),
    b = join(source, "B.md"),
    c = join(source, "C.md");
  const sized = (term, size) => term + "\n" + " ".repeat(size - term.length - 1);
  writeFileSync(a, sized("SHARED", MAX_SOURCE_BYTES));
  writeFileSync(b, "SHARED\n");
  writeFileSync(c, sized("EXCLUDED", MAX_SOURCE_BYTES + 1));
  const root = await enableOrdinary(vault, "Work/Ideas");
  const read = fs.readSync;
  let oversizedReads = 0;
  t.mock.method(fs, "readSync", (fd, ...args) => {
    const stat = fstatSync(fd, { bigint: true });
    if (stat.size > BigInt(MAX_SOURCE_BYTES)) oversizedReads++;
    return read(fd, ...args);
  });
  syncBuiltinESMExports();
  try {
    const query = (term) => ({ term, predicate: null, limit: 5 });
    const first = refreshMarkdownPilot(root);
    assert.equal(first.oversized, 1);
    assert.equal(first.summary.planned, 2);
    assert.equal(first.summary.excluded, 1);
    assert.equal(first.summary.outcomes.complete, 2);
    assert.equal(searchMarkdownPilot(root, query("EXCLUDED")).hits.length, 0);
    const hits = () => searchVerifiedMarkdownCandidates(root, query("SHARED"));
    assert.deepEqual(
      hits()
        .hits.map((h) => h.sourcePath)
        .sort(),
      ["A.md", "B.md"],
    );
    writeFileSync(b, sized("SHARED", MAX_SOURCE_BYTES + 1));
    const stale = hits();
    assert.deepEqual(
      stale.hits.map((h) => h.sourcePath),
      ["A.md"],
    );
    assert.equal(stale.withheld, 1);
    assert.equal(
      refreshChangedMarkdown(root, { paths: ["B.md"] }).status,
      "reconciliation-required",
    );
    const retired = refreshMarkdownPilot(root);
    assert.equal(retired.oversized, 2);
    assert.equal(retired.changes.removed, 1);
    assert.equal(retired.summary.planned, 1);
    assert.equal(retired.summary.outcomes.complete, 1);
    assert.equal(hits().withheld, 0);
    assert.deepEqual(
      hits().hits.map((h) => h.sourcePath),
      ["A.md"],
    );
    writeFileSync(b, "SHARED\n");
    assert.equal(
      refreshChangedMarkdown(root, { paths: ["B.md"] }).status,
      "reconciliation-required",
    );
    assert.equal(refreshMarkdownPilot(root).oversized, 1);
    assert.deepEqual(
      hits()
        .hits.map((h) => h.sourcePath)
        .sort(),
      ["A.md", "B.md"],
    );
    assert.equal(oversizedReads, 0);
    linkSync(c, join(source, "hardlink.md"));
    assert.throws(() => refreshMarkdownPilot(root), /invalid-fixture-file/u);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test("ordinary oversized exclusion does not relax the admitted corpus byte budget", async (t) => {
  const { vault, source } = folder(t);
  const root = await enableOrdinary(vault, "Work/Ideas");
  const bytes = Buffer.alloc(MAX_SOURCE_BYTES, 32);
  for (let i = 0; i <= MAX_CORPUS_BYTES / MAX_SOURCE_BYTES; i++)
    writeFileSync(join(source, "note-" + i + ".md"), bytes);
  assert.throws(() => refreshMarkdownPilot(root), /invalid-fixture-file/u);
  assert.deepEqual(JSON.parse(readFileSync(join(root, "identity.json"))).sources, []);
});

test("ordinary oversized exclusion rechecks the observed stamp before publication", async (t) => {
  const { vault, source } = folder(t);
  const root = await enableOrdinary(vault, "Work/Ideas");
  const file = join(source, "Race.md");
  writeFileSync(file, Buffer.alloc(MAX_SOURCE_BYTES + 1, 32));
  const before = readFileSync(join(root, "identity.json"));
  const stat = fs.lstatSync;
  let changed = false;
  t.mock.method(fs, "lstatSync", (path, ...args) => {
    const result = stat(path, ...args);
    if (
      !changed &&
      typeof path === "string" &&
      path.startsWith("/proc/self/fd/") &&
      path.endsWith("/Race.md")
    ) {
      changed = true;
      writeFileSync(file, "RE_ADMITTED");
    }
    return result;
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => refreshMarkdownPilot(root), /fixture-inventory-changed/u);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert(changed);
  assert.deepEqual(readFileSync(join(root, "identity.json")), before);
  assert.equal(refreshMarkdownPilot(root).summary.outcomes.complete, 1);
});

// The existing owner checks are deliberately driven from a second SQLite
// connection: the claim is durable, but new evidence is not yet committed.
function changeAtCommit(root, authority, check, change, groupSize = 1) {
  const db = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
  let checks = 0;
  const guard = () => {
    const { total } = db
      .prepare("SELECT count(*) AS total FROM source WHERE detail LIKE '%fixtureAdmission%'")
      .get();
    // Each claim is checked twice during preparation and once at commit.
    if (total && ++checks === 3 * groupSize + 1) {
      assert.equal(total, groupSize);
      change();
    }
    authority[check]();
  };
  return {
    admitted: { ...authority, [check]: guard },
    verify() {
      assert.equal(checks, 3 * groupSize + 1);
      assert.equal(db.prepare("SELECT count(*) AS total FROM source").get().total, groupSize);
      assert.equal(db.prepare("SELECT count(*) AS total FROM evidence").get().total, 0);
      assert.equal(
        db.prepare("SELECT count(*) AS total FROM source WHERE outcome <> 'pending'").get().total,
        0,
      );
      assert.equal(
        db.prepare("SELECT count(*) AS total FROM source WHERE detail <> '{}'").get().total,
        0,
      );
    },
    close: () => db.close(),
  };
}

test("ordinary full refresh refuses a revoked grant before catalogue publication", async (t) => {
  const { vault, source } = folder(t);
  const root = await enableOrdinary(vault, "Work/Ideas");
  const original = readFileSync(join(root, "identity.json"));
  writeFileSync(join(source, "A.md"), "PRIVATE-SYNTHETIC-EVIDENCE");
  const authority = bindNamedPilotAuthority(root);
  let checks = 0;
  const admitted = {
    ...authority,
    verify() {
      if (++checks === 3) rmSync(join(root, "grant.json"));
      authority.verify();
    },
  };
  try {
    assert.throws(() => refreshMarkdownPilot(root, undefined, admitted), /REVOKED/u);
    assert.equal(checks, 3);
    assert.deepEqual(readFileSync(join(root, "identity.json")), original);
  } finally {
    authority.close();
  }
});

for (const selected of [false, true]) {
  test(`ordinary ${selected ? "selected" : "full"} refresh rolls back revoked evidence at commit`, async (t) => {
    const { vault, source } = folder(t);
    const root = await enableOrdinary(vault, "Work/Ideas");
    const note = join(source, "A.md");
    if (selected) {
      writeFileSync(note, "PREVIOUS-SYNTHETIC-EVIDENCE");
      refreshMarkdownPilot(root);
    }
    writeFileSync(note, "NEW-SYNTHETIC-EVIDENCE");
    const authority = bindNamedPilotAuthority(root);
    const fence = changeAtCommit(
      root,
      authority,
      selected ? "checkCoordinates" : "verifyCoordinates",
      () => rmSync(join(root, "grant.json")),
    );
    try {
      assert.throws(
        () =>
          selected
            ? refreshChangedMarkdown(root, { paths: ["A.md"] }, fence.admitted)
            : refreshMarkdownPilot(root, undefined, fence.admitted),
        /REVOKED/u,
      );
      fence.verify();
      assert.throws(() => bindNamedPilotAuthority(root));
    } finally {
      fence.close();
      authority.close();
    }
  });
}

async function checkOriginalChange(t, selected, action) {
  const { vault, source } = folder(t);
  const root = await enableOrdinary(vault, "Work/Ideas");
  const nested = join(source, "Nested");
  mkdirSync(nested);
  const paths = ["A.md", "Nested/B.md"];
  const note = join(source, paths[1]);
  if (selected) {
    for (const path of paths) writeFileSync(join(source, path), "PREVIOUS-17");
    refreshMarkdownPilot(root);
  }
  writeFileSync(join(source, paths[0]), "STABLE-17");
  writeFileSync(note, "OBSOLETE-17");
  const authority = bindNamedPilotAuthority(root);
  const fence = changeAtCommit(
    root,
    authority,
    selected ? "checkCoordinates" : "verifyCoordinates",
    () => {
      if (action === "delete") rmSync(note);
      else if (action === "edit") writeFileSync(note, "CURRENT-17");
      else {
        renameSync(nested, nested + "-old");
        mkdirSync(nested);
        copyFileSync(join(nested + "-old", "B.md"), note);
      }
    },
    paths.length,
  );
  try {
    assert.throws(
      () =>
        selected
          ? refreshChangedMarkdown(root, { paths }, fence.admitted)
          : refreshMarkdownPilot(root, undefined, fence.admitted),
      action === "delete" ? /ENOENT|fixture-inventory-changed/u : /fixture-inventory-changed/u,
    );
    fence.verify();
    authority.verifyCoordinates();
  } finally {
    fence.close();
    authority.close();
  }
  if (action === "replace-parent") rmSync(nested + "-old", { recursive: true });
  refreshMarkdownPilot(root);
  const db = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
  try {
    const rows = db.prepare("SELECT path_key, rev, outcome FROM source ORDER BY path_key").all();
    const remaining = action === "delete" ? paths.slice(0, 1) : paths;
    assert.deepEqual(
      rows.map((row) => row.path_key),
      remaining,
    );
    for (const row of rows) {
      assert.equal(row.outcome, "complete");
      const bytes = readFileSync(join(source, row.path_key));
      assert.equal(row.rev, createHash("sha256").update(bytes).digest("hex"));
    }
  } finally {
    db.close();
  }
}

for (const selected of [false, true]) {
  for (const action of ["edit", "delete", "replace-parent"]) {
    test(`ordinary ${selected ? "selected" : "full"} refresh rolls back group on ${action} at commit`, (t) =>
      checkOriginalChange(t, selected, action));
  }
}

function checkReply(root, hits) {
  const binding = bindNamedPilotAuthority(root);
  const validate = markdownObservedReply(binding.sources, "verified", binding.scope);
  binding.close();
  const reply = {
    v: 1,
    id: 1,
    ok: true,
    result: {
      basis: "verified-index-candidates",
      corpusFreshness: "unverified",
      completeWithinPlan: false,
      withheld: 0,
      hits: hits,
    },
  };
  assert.equal(validate(reply, "search", 1, "restricted", 5), true);
  assert.equal(validate(reply, "search", 1, "public", 5), false);
  const forged = structuredClone(reply);
  forged.result.hits[0].sourcePath = "../outside.md";
  assert.equal(validate(forged, "search", 1, "restricted", 5), false);
}

function expectCompleteOutcomes(status, count) {
  assert.match(status.item.title, /Markdown excluded over 64 KiB at full reconciliation: 1/u);
  assert.match(
    status.item.title,
    new RegExp(`${count} complete, 0 empty, 0 partial, 0 pending, 0 failed, 0 unsupported`, "u"),
  );
}

function prepareOrdinarySources(vault, source, note, body) {
  writeFileSync(note, body);
  chmodSync(note, 0o400);
  writeFileSync(join(source, ".hidden.md"), body);
  writeFileSync(join(vault, "outside.md"), body);
  writeFileSync(join(source, "other.pdf"), body);
  writeFileSync(join(source, "oversize.md"), Buffer.alloc(MAX_SOURCE_BYTES + 1, 32));
  symlinkSync(note, join(vault, "outside-link"));
}

async function openAfterExplicitRefresh(h, status, run, refresh) {
  await Promise.all([refresh(), refresh(), run()]);
  assert.equal(h.modal, undefined, "explicit refresh does not open search");
  expectCompleteOutcomes(status, 1);
  await run();
  return h.modal;
}

async function exerciseExplicitRefresh(host, source, run, refresh, modal) {
  const { h, status, reconciliationCount, getReaderExit } = host;
  const oversized = join(source, "oversize.md");
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  h.afterOpen = () => {
    entered.resolve();
    return release.promise;
  };
  const selecting = modal.select(modal.hits[0]);
  await entered.promise;
  const before = reconciliationCount();
  writeFileSync(oversized, "READMITTED-17\n");
  const refreshing = refresh();
  try {
    await getReaderExit();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(modal.closed, true);
    assert.deepEqual(modal.hits, []);
    assert.equal(reconciliationCount(), before, "reader exit alone must not admit reconciliation");
  } finally {
    release.resolve();
    h.afterOpen = async () => {};
    await Promise.all([selecting, refreshing]);
  }
  assert.deepEqual(h.selected, []);
  assert.equal(reconciliationCount(), before + 1);
  assert.equal(h.modal, modal, "refresh retires old search without a new modal");
  assert.deepEqual(modal.hits, []);
  assert.match(status.item.title, /Catalogued Markdown sources at last check: 2;/u);
  assert.match(status.item.title, /Markdown excluded over 64 KiB at full reconciliation: 0/u);
  await run();
  h.modal.input.value = "READMITTED-17";
  await h.modal.search();
  assert.equal(h.modal.hits[0].sourcePath, "oversize.md");
  writeFileSync(oversized, Buffer.alloc(MAX_SOURCE_BYTES + 1, 32));
  await refresh();
  expectCompleteOutcomes(status, 1);
  await run();
  h.modal.input.value = "READMITTED-17";
  await h.modal.search();
  assert.deepEqual(h.modal.hits, []);
  await searchStringProperty(h.modal, "kind", "adr", "REQ-17");
}

test("packaged portable owner uses restricted subtree through modal, worker and editor", async (t) => {
  const { vault, source } = folder(t);
  const { payload, node } = preparePortablePayload(vault);
  const require = createRequire(import.meta.url);
  const host = createOrdinaryHost(t, vault);
  const { h, status, instance, reconciliationCount } = host;
  const inactive = instance();
  await assert.rejects(inactive.onload(), /LOCAL_PILOT_UNAVAILABLE/u);
  assert.equal(h.commands.length, 0);
  const { bindOrdinaryMarkdownPilot } = require(
    join(payload, "tools/internal/portable-markdown-pilot.mjs"),
  );
  await assert.rejects(bindOrdinaryMarkdownPilot(vault));
  const root = await enableOrdinary(vault, "Work/Ideas");
  const note = join(source, "A.md");
  const body = "---\nkind: adr\n---\nREQ-17\n";
  prepareOrdinarySources(vault, source, note, body);
  const { PORTABLE_NODE_SHA256, admitPortableWorker } = require(
    join(payload, "tools/internal/portable-worker.mjs"),
  );
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(node)) hash.update(chunk);
  assert.equal(hash.digest("hex"), PORTABLE_NODE_SHA256, "CI Node differs from the pinned worker");
  const plugin = instance();
  try {
    await plugin.onload();
  } catch (error) {
    // The desktop entry deliberately hides local details. Diagnose the failed
    // admission against this disposable fixture without logging its paths.
    await admitPortableWorker(root, vault);
    const authority = bindNamedPilotAuthority(root);
    authority.close();
    throw error;
  }
  try {
    await assert.rejects(bindOrdinaryMarkdownPilot(vault), /BUSY/u);
    const run = h.commands[0].callback;
    const refresh = h.commands[1].callback;
    const modal = await openAfterExplicitRefresh(h, status, run, refresh);
    assert.equal(reconciliationCount(), 1, "opening reuses the explicit refresh");
    await searchStringProperty(modal, "kind", "adr", "REQ-17");
    assert.equal(modal.hits.length, 1);
    await modal.search();
    assert.equal(modal.hits.length, 1);
    assert.equal(reconciliationCount(), 1, "repeated searches need no reconciliation");
    assert.equal(status.item.textContent, "OKP: 1 hits");
    assert.match(status.item.title, /Catalogued Markdown sources at last check: 1;/u);
    assert.match(status.item.title, /Last completed maintenance: Full reconciliation at /u);
    expectCompleteOutcomes(status, 1);
    assert.match(status.item.title, /logical index size at last check: [1-9][0-9]* bytes/u);
    assert.equal(modal.hits[0].sourcePath, "A.md");
    assert.match(modal.coverage.textContent, /Selected subtree only/u);
    checkReply(root, modal.hits);
    await exerciseExplicitRefresh(host, source, run, refresh, modal);
    h.handlers.get("modify")({ path: "outside.md" });
    assert.equal(h.modal.hits.length, 1);
    assert.equal(status.item.textContent, "OKP: 1 hits");
    assert.match(status.item.title, /Catalogued Markdown sources at last check: 1;/u);
    await h.modal.select(h.modal.hits[0]);
    assert.equal(h.opened[1].state.file, "Work/Ideas/A.md");
    assert.equal(h.selected.length, 1);
    assert.equal(readFileSync(note, "utf8"), body);
    await run();
    chmodSync(note, 0o600);
    writeFileSync(note, body.replace("REQ-17", "EDIT-17"));
    h.handlers.get("modify")({ path: "Work/Ideas/A.md" });
    assert.doesNotMatch(status.item.title, /Catalogued Markdown sources/u);
    assert.doesNotMatch(status.item.title, /logical index size at last check/u);
    assert.deepEqual(h.modal.hits, []);
    h.modal.input.value = "EDIT-17";
    await h.modal.search();
    assert.equal(h.modal.hits.length, 1);
    assert.match(status.item.title, /Catalogued Markdown sources at last check: 1;/u);
    assert.match(status.item.title, /Selected refresh: 1 processed, 0 unchanged/u);
    assert.match(status.item.title, /Markdown outcomes at full reconciliation: unknown/u);
    assert.doesNotMatch(status.item.title, /Markdown excluded over 64 KiB/u);
    renameSync(note, join(source, "B.md"));
    h.handlers.get("rename")({ path: "Work/Ideas/B.md" });
    await run();
    h.modal.input.value = "EDIT-17";
    await h.modal.search();
    assert.equal(h.modal.hits[0].sourcePath, "B.md");
    assert.match(status.item.title, /Catalogued Markdown sources at last check: 1;/u);
    rmSync(join(source, "B.md"));
    h.handlers.get("delete")({ path: "Work/Ideas/B.md" });
    await run();
    h.modal.input.value = "EDIT-17";
    await h.modal.search();
    assert.deepEqual(h.modal.hits, []);
    assert.match(status.item.title, /Catalogued Markdown sources at last check: 0;/u);
    expectCompleteOutcomes(status, 0);
    const emptyModal = h.modal;
    const beforeRefresh = reconciliationCount();
    const added = join(source, "Added.md");
    writeFileSync(added, "ADDED-17\n");
    await refresh();
    assert.equal(reconciliationCount(), beforeRefresh + 1);
    assert.equal(h.modal, emptyModal, "refresh from checked empty state opens no modal");
    assert.equal(emptyModal.closed, true);
    assert.match(status.item.title, /Catalogued Markdown sources at last check: 1;/u);
    assert.match(status.item.title, /Last completed maintenance: Full reconciliation at /u);
    expectCompleteOutcomes(status, 1);
    await run();
    assert.notEqual(h.modal, emptyModal);
    h.modal.input.value = "ADDED-17";
    await h.modal.search();
    assert.equal(h.modal.hits.length, 1);
    assert.equal(h.modal.hits[0].sourcePath, "Added.md");
    assert.equal(reconciliationCount(), beforeRefresh + 1);
    rmSync(added);
  } finally {
    plugin.onunload();
    await plugin.retirement;
  }
  assert.equal(status.item.removed, true);
  await h.commands[0].callback();
  const enabled = instance();
  await enabled.onload();
  try {
    await h.commands[2].callback();
    writeFileSync(note, body);
    h.handlers.get("create")({ path: "Work/Ideas/A.md" });
    await h.commands[2].callback();
    h.modal.input.value = "REQ-17";
    await h.modal.search();
    assert.equal(h.modal.hits.length, 1);
    const hit = h.modal.hits[0];
    assert.match(status.item.title, /Catalogued Markdown sources at last check: 1;/u);
    rmSync(join(root, "grant.json"));
    await h.modal.select(hit);
    assert.equal(h.opened.length, 2);
    assert.match(status.item.title, /Source totals and index size: unknown/u);
    assert.doesNotMatch(status.item.title, /Catalogued Markdown sources/u);
  } finally {
    enabled.onunload();
    await enabled.retirement;
  }
  await assert.rejects(bindOrdinaryMarkdownPilot(vault));
});

test("packaged practical grant uses large Markdown through fixed workers and desktop editor", async (t) => {
  const { vault, source } = folder(t);
  const { payload, node } = preparePortablePayload(vault);
  const host = createOrdinaryHost(t, vault);
  const { h, status, instance } = host;
  const note = join(source, "A.md");
  const prefix = "---\nflag: true\n---\n" + ("x".repeat(511) + "\n").repeat(2045);
  const suffix = " Привет 😀 LATE-17";
  const padding = MD_SCALE_DESCRIPTOR.maxBytes - Buffer.byteLength(prefix + suffix + "\n");
  const line = "x".repeat(padding) + suffix;
  const lineNo = prefix.split("\n").length - 1;
  const body = prefix + line + "\n";
  assert.equal(Buffer.byteLength(body), 1024 ** 2);
  writeFileSync(note, body);
  writeFileSync(join(source, "over.md"), Buffer.alloc(MD_SCALE_DESCRIPTOR.maxBytes + 1, 120));
  writeFileSync(join(vault, "outside.md"), "LATE-17");
  writeFileSync(join(source, "ignored.pdf"), "LATE-17");
  execFileSync(node, [
    join(payload, "tools/enable-ordinary.mjs"),
    vault,
    "Work/Ideas",
    "--practical-markdown",
  ]);
  const { cacheRoot } = await import("../tools/internal/ordinary-grant.mjs");
  const root = cacheRoot(vault);
  assert.equal(readDeclaredGrantProfile(root), MD_SCALE_PROFILE);
  assert.throws(() => readGrant(root), /REVOKED/);
  const plugin = instance();
  await plugin.onload();
  try {
    await h.commands[1].callback();
    assert.match(status.item.title, /Markdown excluded over 1 MiB at full reconciliation: 1/u);
    assert.match(status.item.title, /Catalogued Markdown sources at last check: 1;/u);
    await h.commands[0].callback();
    const { filter } = h.modal;
    filter.key.value = "flag";
    filter.type.value = "boolean";
    filter.value.value = "false";
    h.modal.input.value = "LATE-17";
    await h.modal.search();
    assert.deepEqual(h.modal.hits, []);
    filter.value.value = "true";
    await h.modal.search();
    assert.equal(h.modal.hits.length, 1);
    const hit = h.modal.hits[0];
    assert.equal(hit.start, Buffer.byteLength(prefix));
    assert.equal(hit.end, 1024 ** 2 - 1);
    assert.equal(hit.preview.kind, "fts-match");
    assert.equal(hit.preview.length, line.length);
    assert.equal(hit.preview.offset, line.length - 512);
    assert.equal(hit.excerpt, line.slice(-512));
    assert.equal(hit.preview.digest, createHash("sha256").update(line).digest("hex"));
    await h.modal.select(hit);
    assert.equal(h.leaf.view.editor.getSelection(), line);
    assert.deepEqual(h.selected.at(-1).to, { line: lineNo, ch: line.length });
    assert.equal(h.opened.at(-1).state.file, "Work/Ideas/A.md");
    assert.deepEqual(h.selected.at(-1).from, { line: lineNo, ch: 0 });
    assert.equal(readFileSync(note, "utf8"), body);
    await h.commands[0].callback();
    writeFileSync(note, prefix + "UPDATED-17\n");
    h.handlers.get("modify")({ path: "Work/Ideas/A.md" });
    h.modal.input.value = "UPDATED-17";
    await h.modal.search();
    assert.equal(h.modal.hits.length, 1);
    assert.match(status.item.title, /Selected refresh: 1 processed, 0 unchanged/u);
    await checkPracticalRetirement(host);
  } finally {
    plugin.onunload();
    await plugin.retirement;
  }
});
