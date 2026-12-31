import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { context, markdownCopy, retainIndexWal } from "./support/copied-corpus.mjs";
import { openCopiedCorpusReader } from "../tools/internal/copied-corpus.mjs";
import { q } from "./support/markdown-pilot.mjs";
import fs from "node:fs";
import { EventEmitter } from "node:events";
import { retireUnboundReader } from "../tools/internal/owned-reader-launch.mjs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { readInventoryFile } from "../tools/fixture-inventory.mjs";
import { readCopiedRotation } from "../tools/internal/named-pilot-authority.mjs";
import { COPIED_CORPUS_PROFILE } from "../core/source-coordinates.mjs";
import { createHash } from "node:crypto";
import observed from "../plugin/synthetic/observed-pilot.cjs";
import { fixture as desktopFixture } from "./support/copied-desktop-fixture.mjs";
import coordinator from "../plugin/desktop/copied-index-coordinator.cjs";
import { reconciled } from "./support/copied-operational-result.mjs";

const require = createRequire(import.meta.url);
const a = "a".repeat(64);
const b = "b".repeat(64);
const vault = "/pilot/Copy";
const root = `/pilot/cache/okp-basic-search/${createHash("sha256").update(vault).digest("hex")}`;
const control = "/pilot/control";
const receipt = `${control}/token.json`;
const canonical = (token) => JSON.stringify({ root, token });

// Load the public modules in a test-only context. Only the fixed control
// names are translated. Descriptor-relative operations use real Linux files.
function load(name, replacements) {
  const path = require.resolve(`../plugin/desktop/${name}.cjs`);
  const local = createRequire(path);
  const module = { exports: {} };
  runInNewContext(fs.readFileSync(path, "utf8"), {
    module,
    structuredClone,
    require: (id) => (Object.hasOwn(replacements, id) ? replacements[id] : local(id)),
    Buffer,
    TextDecoder,
    process: {
      getuid: () => process.getuid(),
      env: {
        OKP_COPIED_READ_ONLY: "1",
        XDG_CACHE_HOME: "/pilot/cache",
      },
    },
  });
  return module.exports;
}

function stageRotation({ base, directory, catalog, record, state }, renamed) {
  const temporary = join(base, "staged");
  const bytes = Buffer.from(
    '{"version":1,"sources":[{"id":"00000000-0000-4000-8000-000000000001","pathKey":"new.md"}]}\n',
  );
  fs.writeFileSync(temporary, bytes, { mode: 0o600 });
  const stat = fs.statSync(temporary, { bigint: true });
  const dir = fs.statSync(directory, { bigint: true });
  const body = {
    version: 1,
    root,
    grant: state.grant.stamp,
    control: `${dir.dev}:${dir.ino}`,
    original: a,
    coordinates: ["1:2", "1:3", "1:4", state.grant.stamp],
    staged: [stat.dev, stat.ino, stat.size, stat.mtimeNs].map(String),
    digest: createHash("sha256").update(bytes).digest("hex"),
  };
  const checksum = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  fs.writeFileSync(record, JSON.stringify({ ...body, checksum }), { mode: 0o600 });
  if (renamed) {
    fs.renameSync(temporary, catalog);
    state.token = b;
  }
}

function generationFiles(other, catalog, indexRoot) {
  const paths = require("../tools/internal/named-pilot-paths.mjs");
  const lease = require("../tools/internal/restricted-lease.mjs");
  return {
    "../../tools/internal/named-pilot-paths.mjs": {
      ...paths,
      pilotIndexStamp: (_, profile) =>
        indexRoot
          ? paths.pilotIndexStamp(indexRoot, profile)
          : [fs.lstatSync(other, { bigint: true }), null, null, null],
    },
    "../../tools/internal/restricted-lease.mjs": {
      privateRestrictedMetadataFile: (_, device) =>
        indexRoot
          ? lease.privateRestrictedMetadataFile(join(indexRoot, "restricted-lease.sqlite"), device)
          : fs.lstatSync(catalog, { bigint: true }),
    },
  };
}

function fixture(t, copy) {
  const base = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "okp-receipt-")));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const directory = join(base, "control");
  const path = join(directory, "token.json");
  const other = join(base, "other");
  const catalog = join(base, "identity.json");
  const record = join(directory, "rotation.json");
  fs.writeFileSync(catalog, '{"version":1,"sources":[]}\n', { mode: 0o600 });
  fs.mkdirSync(directory, { mode: 0o700 });
  fs.writeFileSync(path, canonical(copy?.token ?? a), { mode: 0o600 });
  fs.writeFileSync(other, "untouched", { mode: 0o600 });
  const state = {
    token: copy?.token ?? a,
    empty: true,
    grant: { vault, subtree: "Notes", sources: `${vault}/Notes`, stamp: "original" },
    syncs: [],
    closes: 0,
  };
  const visible = "/pilot/Architecture-Knowledge-Pilot";
  const mapping = join(base, "mapping");
  fs.mkdirSync(mapping);
  const translate = (name) => {
    if (name === root) return base;
    if (name === visible || name === state.grant.sources) return mapping;
    return name === control ? directory : name === receipt ? path : name;
  };
  const files = {
    ...fs,
    lstatSync: (name, options) => fs.lstatSync(translate(name), options),
    realpathSync(name) {
      const actual = fs.realpathSync(translate(name));
      return actual === translate(name) ? name : actual;
    },
    openSync: (name, ...args) => fs.openSync(translate(name), ...args),
    fsync(fd, callback) {
      try {
        const kind = fs.fstatSync(fd).isDirectory() ? "directory" : "file";
        state.syncs.push(kind);
        state.onSync?.(kind);
        fs.fsync(fd, callback);
      } catch (error) {
        callback(error);
      }
    },
    renameSync(from, to) {
      if (state.failRename) throw Error("private");
      fs.renameSync(from, to);
    },
  };
  const stage = (renamed = true) =>
    stageRotation({ base, directory, catalog, record, state }, renamed);
  const authority = {
    readCopiedRotation,
    async bindCopiedRotationAsync(value, previous, rotation) {
      if (rotation.coordinates[2] !== "1:4" || state.coordinateChanged) throw Error("private");
      const stat = fs.statSync(catalog, { bigint: true });
      const digest = createHash("sha256").update(fs.readFileSync(catalog)).digest("hex");
      const expected = rotation.matches({ stat, digest }) ? b : rotation.original;
      if (previous !== rotation.original && previous !== expected) throw Error("private");
      return authority.bindRestrictedAuthorityAsync(value, expected, COPIED_CORPUS_PROFILE);
    },
    checkCopiedGrant(value) {
      assert.equal(value, root);
      if (state.invalidGrant) throw Error("private");
    },
    async bindRestrictedAuthorityAsync(value, expected, profile) {
      assert.equal(value, root);
      assert.equal(profile, COPIED_CORPUS_PROFILE);
      if (expected !== state.token) throw Error("private");
      return {
        token: expected,
        checkCoordinates() {
          if (expected !== state.token) throw Error("private");
        },
        close() {
          state.closes++;
        },
      };
    },
  };
  const shared = {
    "node:fs": files,
    "../../tools/internal/named-pilot-authority.mjs": authority,
  };
  const read = load("copied-read", {
    ...shared,
    "node:os": { networkInterfaces: () => ({ lo: [{ internal: true, address: "::1" }] }) },
    "../../tools/fixture-inventory.mjs": {
      ...require("../tools/fixture-inventory.mjs"),
      readInventoryFile: (name, ...args) => readInventoryFile(translate(name), ...args),
    },
    "../../tools/internal/ordinary-grant.mjs": {
      cacheRoot(value) {
        assert.equal(value, vault);
        return root;
      },
      readGrant(value, profile) {
        assert.equal(value, root);
        assert.equal(profile, COPIED_CORPUS_PROFILE);
        return state.grant;
      },
    },
    "node:fs/promises": {
      opendir: (name, options) => fs.promises.opendir(translate(name), options),
    },
    ...generationFiles(other, catalog, copy?.root),
    "../../tools/internal/portable-worker.mjs": {
      admitPortableWorker: async () => ({}),
      checkPortableWorker() {},
    },
    "../../tools/internal/named-pilot-reader.mjs": {
      startPortableCopiedCorpusReader: () => state.startReader(),
    },
  });
  const { createCopiedOperationalReceipt } = load("copied-operational-receipt", {
    ...shared,
    "./copied-read.cjs": {
      copiedSnapshot: read.copiedSnapshot,
      async checkCopiedMapping() {
        state.onMapping?.();
        return () => {
          if (state.mappingChanged) throw Error("private");
        };
      },
    },
    "../../tools/internal/native-host.mjs": {
      admitCopiedMaintenanceHost(value) {
        assert.equal(value, root);
        return { empty: () => state.empty };
      },
    },
  });
  return {
    ...createCopiedOperationalReceipt(),
    read,
    visible,
    mapping,
    reopen: createCopiedOperationalReceipt,
    stage,
    record,
    catalog,
    bind: () => read.bindCopiedRead(visible),
    state,
    directory,
    path,
    other,
    bytes: () => fs.readFileSync(path, "utf8"),
  };
}

const revoked = { message: "REVOKED" };

for (const stage of ["before offer", "before retry"]) {
  test(`recovery checks exclusive writer ownership ${stage}`, async (t) => {
    const { RetiredEnrollmentTimeout } =
      await import("../tools/internal/markdown-maintenance-child.mjs");
    const h = fixture(t);
    const runWindow = t.mock.fn(async () => {
      if (stage === "before offer") h.state.empty = false;
      throw new RetiredEnrollmentTimeout("TIMEOUT");
    });
    const index = coordinator.createCopiedIndexCoordinator({
      admitted: () => true,
      readReceipt: h.readReceipt,
      retireReader: async () => {},
      runWindow,
      publishReceipt: h.publishReceipt,
      restoreReader: () => assert.fail(),
    });
    await assert.rejects(index.start(), /INDEX_UNAVAILABLE/u);
    assert.equal(index.snapshot().phase, stage === "before offer" ? "unavailable" : "retryable");
    h.state.empty = false;
    await assert.rejects(index.resume(), /INDEX_UNAVAILABLE/u);
    assert.equal(index.snapshot().reason, "receipt");
    assert.equal(index.canSearch(), false);
    assert.equal(runWindow.mock.callCount(), 1);
    await index.dispose();
  });
}

for (const confirmed of [true, false]) {
  test(`concurrent copied startup waits for ${confirmed ? "confirmed" : "rejected"} retirement`, async (t) => {
    const h = fixture(t);
    const { host } = desktopFixture(t);
    const bound = await h.bind();
    const retirement = Promise.withResolvers();
    const startup = Promise.withResolvers();
    h.state.startReader = () => startup.promise;
    const reader = observed.registerCopiedReadPilot(
      host.CaptureModal,
      host.plugin,
      bound.operations.vault,
      bound.start,
      bound.operations,
      host.Notice,
      { callbacks: false },
    );
    const windows = t.mock.fn(async () => ({ token: a, result: { status: "paused" } }));
    const index = coordinator.createCopiedIndexCoordinator({
      admitted: () => true,
      readReceipt: () => a,
      retireReader: reader.dispose,
      runWindow: windows,
      publishReceipt: async () => {},
      restoreReader: async () => {},
    });
    const searching = assert.rejects(reader.searchIn(host.CaptureModal), /PILOT_UNAVAILABLE/u);
    const running = index.start();
    await Promise.resolve();
    startup.reject(Object.assign(Error("private"), { retirement: retirement.promise }));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(windows.mock.callCount(), 0);
    assert.equal(h.state.closes, 1);
    if (confirmed) {
      index.pause();
      retirement.resolve();
      await running;
      await index.dispose();
    } else {
      retirement.reject(Error("private"));
      await assert.rejects(running, /INDEX_RETIREMENT_UNVERIFIED/u);
      await assert.rejects(index.dispose(), /INDEX_RETIREMENT_UNVERIFIED/u);
    }
    await searching;
    assert.equal(windows.mock.callCount(), 0);
  });
}

test("read, rotate after retirement, verify canonical bytes and replay unchanged token", async (t) => {
  const h = fixture(t);
  assert.equal(await h.readReceipt(), a);
  const original = fs.statSync(h.path).ino;
  h.stage();
  await h.publishReceipt(a, b);
  assert.equal(h.bytes(), canonical(b));
  const published = fs.statSync(h.path);
  assert.notEqual(published.ino, original);
  assert.equal(published.mode & 0o7777, 0o600);
  assert.equal(published.nlink, 1);
  assert.deepEqual(h.state.syncs, ["directory", "file", "directory", "directory"]);
  await h.publishReceipt(b, b);
  assert.equal(fs.statSync(h.path).ino, published.ino);
  assert.equal(await h.readReceipt(), b);
  assert.equal(h.state.closes, 4);
  assert.deepEqual(fs.readdirSync(h.directory), ["token.json"]);
});

for (const [label, change] of [
  ["invalid token", (h) => fs.writeFileSync(h.path, canonical("bad"))],
  ["noncanonical bytes", (h) => fs.appendFileSync(h.path, "\n")],
  ["wrong root", (h) => fs.writeFileSync(h.path, JSON.stringify({ root: "/other", token: a }))],
  [
    "wrong grant",
    (h) => {
      h.state.grant.subtree = "Other";
    },
  ],
  [
    "invalid grant",
    (h) => {
      h.state.invalidGrant = true;
    },
  ],
  [
    "stale authority",
    (h) => {
      h.state.token = b;
    },
  ],
  [
    "writer present",
    (h) => {
      h.state.empty = false;
    },
  ],
  ["wrong mode", (h) => fs.chmodSync(h.path, 0o400)],
  ["nonprivate directory", (h) => fs.chmodSync(h.directory, 0o755)],
  ["hard link", (h) => fs.linkSync(h.path, join(h.directory, "alias"))],
  [
    "symlink",
    (h) => {
      fs.unlinkSync(h.path);
      fs.symlinkSync(h.other, h.path);
    },
  ],
]) {
  test(`read rejects ${label}`, async (t) => {
    const h = fixture(t);
    change(h);
    await assert.rejects(h.readReceipt(), revoked);
    assert.deepEqual(h.state.syncs, []);
    assert.equal(fs.readFileSync(h.other, "utf8"), "untouched");
  });
}

for (const [label, expected, next, change] of [
  ["old CAS", b, b],
  ["invalid next", a, "bad"],
  [
    "unbound next",
    a,
    b,
    (h) => {
      h.state.token = a;
    },
  ],
  [
    "changed grant",
    a,
    b,
    (h) => {
      h.state.grant.stamp = "changed";
    },
  ],
  [
    "active writer",
    a,
    b,
    (h) => {
      h.state.empty = false;
    },
  ],
  [
    "changed mapping",
    a,
    b,
    (h) => {
      h.state.mappingChanged = true;
    },
  ],
  [
    "same bytes on another inode",
    a,
    b,
    (h) => {
      fs.renameSync(h.path, join(h.directory, "old"));
      fs.writeFileSync(h.path, canonical(a), { mode: 0o600 });
    },
  ],
]) {
  test(`publication rejects ${label}`, async (t) => {
    const h = fixture(t);
    await h.readReceipt();
    h.stage();
    change?.(h);
    await assert.rejects(h.publishReceipt(expected, next), revoked);
    assert.equal(h.bytes(), canonical(a));
    await assert.rejects(h.readReceipt(), revoked);
  });
}

for (const boundary of ["before rename", "after rename", "after receipt"]) {
  test(`fresh owner recovers the same cache ${boundary}`, async (t) => {
    const h = fixture(t);
    await h.readReceipt();
    h.stage(boundary !== "before rename");
    if (boundary === "after receipt") fs.writeFileSync(h.path, canonical(b));
    const expected = boundary === "before rename" ? a : b;
    const inode = fs.statSync(h.path).ino;
    const owner = h.reopen();
    assert.equal(await owner.readReceipt(), expected);
    assert.equal(h.bytes(), canonical(expected));
    assert.equal(fs.existsSync(h.record), false);
    assert.equal(fs.statSync(h.path).ino === inode, boundary !== "after rename");
    assert.equal(await h.reopen().readReceipt(), expected);
  });
}

for (const [label, change] of [
  ["missing proof", (h) => fs.unlinkSync(h.record)],
  ["malformed proof", (h) => fs.appendFileSync(h.record, "\n")],
  ["changed grant", (h) => (h.state.grant.stamp = "other")],
  ["changed physical coordinates", (h) => (h.state.coordinateChanged = true)],
  ["active writer", (h) => (h.state.empty = false)],
  [
    "substituted catalogue",
    (h) => {
      fs.renameSync(h.catalog, h.other);
      fs.copyFileSync(h.other, h.catalog);
    },
  ],
  ["changed bytes", (h) => fs.writeFileSync(h.catalog, "different")],
]) {
  test(`fresh owner refuses ${label} after rotation`, async (t) => {
    const h = fixture(t);
    h.stage();
    change(h);
    await assert.rejects(h.reopen().readReceipt(), revoked);
    assert.equal(h.bytes(), canonical(a));
    assert.deepEqual(h.state.syncs, []);
  });
}

test("publication requires a prior read and excludes overlapping calls", async (t) => {
  const fresh = fixture(t);
  await assert.rejects(fresh.publishReceipt(a, a), revoked);
  const h = fixture(t);
  const reading = h.readReceipt();
  await assert.rejects(h.publishReceipt(a, b), revoked);
  assert.equal(await reading, a);
  assert.equal(h.bytes(), canonical(a));
});

for (const failure of ["file sync", "rename", "writer return", "directory sync"]) {
  test(`${failure} failure leaves a whole receipt and revokes the owner`, async (t) => {
    const h = fixture(t);
    await h.readReceipt();
    h.stage();
    h.state.failRename = failure === "rename";
    h.state.onSync = (kind) => {
      if (h.state.syncs.length === 1) return;
      if (failure === `${kind} sync`) throw Error("private");
      if (failure === "writer return") h.state.empty = false;
    };
    await assert.rejects(h.publishReceipt(a, b), revoked);
    assert.equal(h.bytes(), canonical(failure === "directory sync" ? b : a));
    assert.deepEqual(fs.readdirSync(h.directory).sort(), ["rotation.json", "token.json"]);
    await assert.rejects(h.readReceipt(), revoked);
    h.state.onSync = undefined;
    h.state.failRename = false;
    h.state.empty = true;
    assert.equal(await h.reopen().readReceipt(), b);
    assert.equal(h.bytes(), canonical(b));
    assert.equal(fs.existsSync(h.record), false);
  });
}

for (const redirect of ["receipt", "temporary", "directory"]) {
  test(`redirected ${redirect} is never overwritten or removed`, async (t) => {
    const h = fixture(t);
    await h.readReceipt();
    h.stage();
    let redirected;
    h.state.onSync = (kind) => {
      if (kind !== "file") return;
      if (redirect === "directory") {
        fs.renameSync(h.directory, `${h.directory}-old`);
        redirected = h.directory;
      } else {
        redirected =
          redirect === "receipt"
            ? h.path
            : join(
                h.directory,
                fs.readdirSync(h.directory).find((name) => name.startsWith(".token-")),
              );
        fs.unlinkSync(redirected);
      }
      fs.symlinkSync(h.other, redirected);
    };
    await assert.rejects(h.publishReceipt(a, b), revoked);
    assert.equal(fs.readlinkSync(redirected), h.other);
    assert.equal(fs.readFileSync(h.other, "utf8"), "untouched");
    if (redirect === "temporary") assert.equal(h.bytes(), canonical(a));
    if (redirect === "directory") {
      assert.equal(fs.readFileSync(join(`${h.directory}-old`, "token.json"), "utf8"), canonical(a));
    }
  });
}

test("an unbound owned child retirement requires its own close event", async () => {
  const child = new EventEmitter();
  let signal;
  child.kill = (value) => {
    signal = value;
  };
  let retired = false;
  const drain = retireUnboundReader(child).then(() => {
    retired = true;
  });
  assert.equal(signal, "SIGKILL");
  await Promise.resolve();
  assert.equal(retired, false);
  child.emit("close");
  await drain;
  assert.equal(retired, true);
});

test("a missing exit receipt rejects instead of admitting a writer", async () => {
  const child = new EventEmitter();
  child.kill = () => false;
  await assert.rejects(retireUnboundReader(child, 5), /READER_RETIREMENT_UNVERIFIED/u);
});

for (const name of ["receipt", "mapping", "index", "lease"]) {
  test(`write barrier rejects changed ${name} without an intervening search`, async (t) => {
    const h = fixture(t);
    const protocol = require("../tools/internal/markdown-maintenance-protocol.mjs");
    let approved = false;
    const replace = () => {
      const path = { receipt: h.path, mapping: h.mapping, index: h.other, lease: h.catalog }[name];
      fs.renameSync(path, path + ".old");
      if (name === "mapping") fs.mkdirSync(path);
      else fs.copyFileSync(path + ".old", path);
    };
    const index = load("copied-index-coordinator", {
      "../../tools/internal/markdown-maintenance-protocol.mjs": {
        ...protocol,
        validMaintenanceReply: (reply, request, ...args) =>
          protocol.validMaintenanceReply(reply, structuredClone(request), ...args),
      },
      "../../tools/internal/copied-maintenance-launcher.mjs": {
        async reconcileCopiedWindow(token, signal, retire) {
          if (h.active && name === "receipt") replace();
          await retire().catch(() => {
            throw Error("MAINTENANCE_FAILED");
          });
          if (h.active) approved = true;
          return { token, result: reconciled };
        },
      },
    });
    const { createCopiedOperationalOwner } = load("copied-operational-owner", {
      "./copied-read.cjs": h.read,
      "./copied-index-coordinator.cjs": index,
      "./copied-operational-receipt.cjs": { createCopiedOperationalReceipt: () => h },
      "../synthetic/observed-pilot.cjs": {
        registerCopiedReadPilot(Modal, plugin, visible, start, operations) {
          return {
            checkAdmission() {
              operations.check();
              return true;
            },
            async dispose() {
              operations.close();
              if (name !== "receipt") replace();
            },
          };
        },
      },
    });
    const plugin = {
      app: { vault: { configDir: ".obsidian", adapter: { getBasePath: () => h.visible } } },
    };
    const owner = await createCopiedOperationalOwner(class {}, plugin);
    t.after(owner.dispose);
    await owner.resume();
    h.active = true;
    await assert.rejects(owner.start(), /INDEX_UNAVAILABLE/u);
    assert.equal(approved, false);
  });
}

test("fresh generation pin and counted search after copied WAL recovery", async (t) => {
  const { vault, notes } = context(t);
  fs.writeFileSync(join(notes, "a.md"), "RECOVERY");
  const copy = await markdownCopy(vault);
  const initial = await copy.run(copy.token);
  const search = () => {
    const reader = openCopiedCorpusReader(copy.root, initial.token);
    try {
      const query = { ...q("RECOVERY"), selection: { kind: "sources", offset: 0, count: true } };
      return reader.search(query, "verified", true);
    } finally {
      reader.close();
    }
  };
  const expected = search();
  assert.equal(expected.window.total, 1);
  const release = retainIndexWal(copy.root);
  release();
  const index = join(copy.root, "index.sqlite");
  const idle = new DatabaseSync(index, { readOnly: true });
  try {
    idle.prepare("SELECT count(*) FROM source").get();
    const result = await copy.run(initial.token);
    assert.deepEqual(result.summary, initial.summary);
    assert.equal(result.changes.unchanged, 1);
  } finally {
    idle.close();
  }
  const bytes = fs.statSync(index + "-wal", { throwIfNoEntry: false })?.size ?? 0;
  t.diagnostic("WAL after retirement " + bytes);
  const h = fixture(t, { root: copy.root, token: initial.token });
  const bound = await h.bind();
  t.after(bound.operations.close);
  const verify = bound.operations.pinGeneration();
  assert.equal(bytes, 0);
  assert.deepEqual(search(), expected);
  verify();
});

test("reader generation pin rejects replacement of the index or lease", async (t) => {
  for (const name of ["other", "identity.json"]) {
    const h = fixture(t);
    const reader = await h.bind();
    reader.operations.pinGeneration();
    const file = join(h.directory, "..", name);
    fs.renameSync(file, file + ".old");
    fs.copyFileSync(file + ".old", file);
    assert.throws(reader.operations.check, revoked);
    assert.throws(reader.operations.pinGeneration, revoked);
  }
});

test("reader pin does not repeat the mapping or catalogue walk", async (t) => {
  const h = fixture(t);
  let mappings = 0;
  h.state.onMapping = () => {
    mappings++;
  };
  assert.equal(await h.pinReceipt(), a);
  assert.equal(await h.pinReceipt(), a);
  assert.equal(mappings, 0);
  assert.equal(h.state.closes, 0);
  const reader = await h.bind();
  reader.operations.check();
  reader.operations.close();
  assert.equal(h.state.closes, 1);
  assert.equal(await h.readReceipt(), a);
  assert.equal(mappings, 1);
  assert.equal(h.state.closes, 2);
  h.state.empty = false;
  await assert.rejects(h.pinReceipt(), revoked);
});
