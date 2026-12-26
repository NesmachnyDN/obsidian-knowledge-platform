import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { createHash } from "node:crypto";
import fs, { createReadStream, Dir, fstatSync, lstatSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { refreshMarkdownPilot, refreshChangedMarkdown } from "../tools/markdown-pilot.mjs";
import { executeMarkdownMaintenance } from "../tools/internal/markdown-maintenance-operation.mjs";
import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  chmodSync,
  copyFileSync,
  cpSync,
  readFileSync,
} from "node:fs";
import {
  hostHarness,
  statusHost,
  ItemView,
  searchStringProperty,
} from "./support/pilot-host-harness.mjs";
import { enableOrdinary } from "../tools/internal/ordinary-grant.mjs";
import { markdownObservedReply } from "../tools/internal/current-fixture-reply.mjs";
import { bindNamedPilotAuthority } from "../tools/internal/named-pilot-authority.mjs";
import { createDesktopPlugin, ordinaryHostAllowed } from "../plugin/desktop/entry.cjs";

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

test("ordinary discovery never reads an outside note after its parent is replaced", async (t) => {
  const { vault, source } = folder(t);
  const nested = join(source, "Nested");
  const outside = join(vault, "Outside");
  mkdirSync(nested);
  mkdirSync(outside);
  writeFileSync(join(nested, "A.md"), "INSIDE-17");
  const sentinel = join(outside, "A.md");
  writeFileSync(sentinel, "OUTSIDE-17");
  const root = await enableOrdinary(vault, "Work/Ideas");
  const catalogue = readFileSync(join(root, "identity.json"));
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
    assert.throws(() => refreshMarkdownPilot(root), /fixture-inventory-changed/u);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.equal(swapped, true);
  assert.equal(outsideReads, 0);
  assert.deepEqual(readFileSync(join(root, "identity.json")), catalogue);
  rmSync(nested);
  renameSync(nested + "-old", nested);
  assert.equal(refreshMarkdownPilot(root).changes.processed, 1);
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

function preparePortablePayload(vault) {
  const directory = join(vault, ".obsidian/plugins/okp-basic-search");
  const payload = join(directory, "payload");
  const members = readFileSync("tools/pilot-payload.files", "utf8").trim().split("\n");
  for (const file of members) {
    mkdirSync(join(payload, file, ".."), { recursive: true, mode: 0o700 });
    copyFileSync(file, join(payload, file));
  }
  cpSync("node_modules/yaml", join(payload, "node_modules/yaml"), { recursive: true });
  mkdirSync(join(payload, "runtime"));
  const node = join(payload, "runtime/node");
  copyFileSync(process.execPath, node);
  chmodSync(node, 0o500);
  return { payload, node };
}

function expectCompleteOutcomes(status, count) {
  assert.match(
    status.item.title,
    new RegExp(`${count} complete, 0 empty, 0 partial, 0 pending, 0 failed, 0 unsupported`, "u"),
  );
}

test("packaged portable owner uses restricted subtree through modal, worker and editor", async (t) => {
  const { vault, source } = folder(t);
  const { payload, node } = preparePortablePayload(vault);
  const require = createRequire(import.meta.url);
  const h = hostHarness({ sources: vault });
  const status = statusHost("okp-index-status");
  h.plugin.addStatusBarItem = status.plugin.addStatusBarItem;
  h.plugin.registerView = status.plugin.registerView;
  h.plugin.app.workspace.getLeavesOfType = status.plugin.app.workspace.getLeavesOfType;
  class FileSystemAdapter {
    getBasePath() {
      return vault;
    }
    on(...args) {
      return h.plugin.app.vault.on(...args);
    }
  }
  const previous = process.type;
  process.type = "renderer";
  t.after(() => {
    if (previous === undefined) delete process.type;
    else process.type = previous;
  });
  const Plugin = createDesktopPlugin({
    Plugin: class {},
    Modal: h.CaptureModal,
    ItemView,
    FileSystemAdapter,
    apiVersion: "1.16.2",
  });
  function instance() {
    const plugin = Object.assign(new Plugin(), h.plugin);
    plugin.app.vault.adapter = new FileSystemAdapter();
    plugin.app.vault.configDir = ".obsidian";
    plugin.manifest = { id: "okp-basic-search", dir: ".obsidian/plugins/okp-basic-search" };
    return plugin;
  }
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
  writeFileSync(note, body);
  chmodSync(note, 0o400);
  writeFileSync(join(source, ".hidden.md"), body);
  writeFileSync(join(vault, "outside.md"), body);
  writeFileSync(join(source, "other.pdf"), body);
  symlinkSync(note, join(vault, "outside-link"));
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
    await run();
    const modal = h.modal;
    await searchStringProperty(modal, "kind", "adr", "REQ-17");
    assert.equal(modal.hits.length, 1);
    assert.equal(status.item.textContent, "OKP: 1 hits");
    assert.match(status.item.title, /Catalogued Markdown sources at last check: 1;/u);
    assert.match(status.item.title, /Last completed maintenance: Full reconciliation at /u);
    expectCompleteOutcomes(status, 1);
    assert.match(status.item.title, /logical index size at last check: [1-9][0-9]* bytes/u);
    assert.equal(modal.hits[0].sourcePath, "A.md");
    assert.match(modal.coverage.textContent, /Selected subtree only/u);
    checkReply(root, modal.hits);
    h.handlers.get("modify")({ path: "outside.md" });
    assert.equal(modal.hits.length, 1);
    assert.equal(status.item.textContent, "OKP: 1 hits");
    assert.match(status.item.title, /Catalogued Markdown sources at last check: 1;/u);
    await modal.select(modal.hits[0]);
    assert.equal(h.opened[0].state.file, "Work/Ideas/A.md");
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
  } finally {
    plugin.onunload();
    await plugin.retirement;
  }
  assert.equal(status.item.removed, true);
  await h.commands[0].callback();
  const enabled = instance();
  await enabled.onload();
  try {
    await h.commands[1].callback();
    writeFileSync(note, body);
    h.handlers.get("create")({ path: "Work/Ideas/A.md" });
    await h.commands[1].callback();
    h.modal.input.value = "REQ-17";
    await h.modal.search();
    assert.equal(h.modal.hits.length, 1);
    const hit = h.modal.hits[0];
    assert.match(status.item.title, /Catalogued Markdown sources at last check: 1;/u);
    rmSync(join(root, "grant.json"));
    await h.modal.select(hit);
    assert.equal(h.opened.length, 1);
    assert.match(status.item.title, /Source totals and index size: unknown/u);
    assert.doesNotMatch(status.item.title, /Catalogued Markdown sources/u);
  } finally {
    enabled.onunload();
    await enabled.retirement;
  }
  await assert.rejects(bindOrdinaryMarkdownPilot(vault));
});
