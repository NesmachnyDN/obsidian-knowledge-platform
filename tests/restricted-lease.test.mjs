import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { bindMarkdownActualization } from "../tools/internal/markdown-actualization.mjs";
import { ownMaintenanceChild } from "../tools/internal/markdown-maintenance-child.mjs";
import { executeRestrictedPracticalMaintenance } from "../tools/internal/markdown-maintenance-operation.mjs";
import {
  reconciliationRequired,
  RESTRICTED_HARD_DEADLINE_MS,
} from "../tools/internal/markdown-maintenance-protocol.mjs";
import { spawnOwnedWorker } from "../tools/internal/owned-reader-launch.mjs";
import statusApi from "../plugin/desktop/index-status.cjs";
import { ItemView, statusHost } from "./support/pilot-host-harness.mjs";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { countDiscoveryWrites } from "./support/restricted-discovery.mjs";

import {
  admissionToken,
  retiredAdmission,
  validPendingAdmission,
} from "../core/admission-token.mjs";
import { MD_SCALE_DESCRIPTOR, MD_SCALE_PROFILE } from "../core/extraction-profile.mjs";
import { bindRestrictedAuthority } from "../tools/internal/named-pilot-authority.mjs";
import { enableOrdinary } from "../tools/internal/ordinary-grant.mjs";
import {
  maintainRestrictedMarkdown,
  refreshRestrictedPracticalMarkdown,
  refreshSelectedRestrictedPracticalMarkdown,
} from "../tools/internal/candidate-named-mixed.mjs";
import { openRestrictedLease } from "../tools/internal/restricted-lease.mjs";
import { openDiscoveryCheckpoint } from "../tools/internal/restricted-discovery.mjs";
import { bindWalPressure } from "../tools/internal/restricted-reconcile.mjs";
import { sourceDigest } from "../core/source-primitives.mjs";

async function context(t) {
  const temp = mkdtempSync("/tmp/okp-lease-");
  t.after(() => rmSync(temp, { force: true, recursive: true }));
  const saved = Object.fromEntries(
    ["XDG_CACHE_HOME", "TMPDIR", "SQLITE_TMPDIR"].map((key) => [key, process.env[key]]),
  );
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const vault = join(temp, "Vault"),
    notes = join(vault, "Notes");
  mkdirSync(notes, { recursive: true, mode: 0o700 });
  process.env.XDG_CACHE_HOME = temp;
  const root = await enableOrdinary(vault, "Notes", MD_SCALE_PROFILE);
  process.env.TMPDIR = root;
  process.env.SQLITE_TMPDIR = root;
  return { root, notes, lease: join(root, "restricted-lease.sqlite") };
}

function token(root) {
  const authority = bindRestrictedAuthority(root);
  try {
    return authority.token;
  } finally {
    authority.close();
  }
}

const childProgram = String.raw`
import { DatabaseSync } from "node:sqlite";
import { writeSync } from "node:fs";
import { maintainRestrictedMarkdown } from "./tools/internal/candidate-named-mixed.mjs";
const [root, token, selected, mode] = process.argv.slice(1);
const observer = new DatabaseSync(root + "/index.sqlite", { readOnly: true });
const stmt = Object.getPrototypeOf(observer.prepare("SELECT 1"));
const run = stmt.run;
let reserved = false, observations = 0;
stmt.run = function (...args) {
  const result = run.apply(this, args);
  if (mode === "discovery") {
    if (this.sourceSQL.includes("INSERT INTO observation") && ++observations === 16)
      reserved = true;
  } else if (this.sourceSQL.includes("UPDATE source SET detail=?") && args[0] !== "{}" && result.changes === 1)
    reserved = true;
  return result;
};
const connection = Object.getPrototypeOf(observer);
const exec = connection.exec;
connection.exec = function (sql) {
  const result = exec.call(this, sql);
  if (reserved && sql === "COMMIT") {
    writeSync(1, "CLAIM\n");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  }
  return result;
};
await maintainRestrictedMarkdown(root, token, selected === "yes" ? ["held.md"] : undefined);
`;

async function holdAfterCommit(t, root, current, selected, mode = "claim") {
  const child = spawn(
    process.execPath,
    ["--input-type=module", "-e", childProgram, root, current, selected ? "yes" : "no", mode],
    { cwd: new URL("..", import.meta.url), stdio: ["ignore", "pipe", "pipe"] },
  );
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
  const closed = once(child, "close");
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await closed;
  });
  const ready = new Promise((resolve) =>
    child.stdout.on("data", (chunk) => {
      if (chunk.toString().includes("CLAIM")) resolve(true);
    }),
  );
  assert.equal(await Promise.race([ready, closed.then(() => stderr || false)]), true);
  return async () => {
    assert(child.kill("SIGKILL"));
    assert.deepEqual(await closed, [null, "SIGKILL"]);
  };
}

for (const selected of [false, true]) {
  test(
    "restricted " + (selected ? "selected" : "full") + " recovers only a retired exact generation",
    { timeout: 15000 },
    async (t) => {
      const { root, notes } = await context(t);
      writeFileSync(join(notes, "held.md"), "OLDER");
      writeFileSync(join(notes, "stable.md"), "STABLE");
      const initial = await maintainRestrictedMarkdown(root, token(root));
      const current = initial.token;
      writeFileSync(join(notes, "held.md"), "NEWER");
      const peer = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
      t.after(() => peer.close());
      const row = peer.prepare("SELECT * FROM source WHERE path_key=?");
      const stable = row.get("stable.md");
      const kill = await holdAfterCommit(t, root, current, selected);
      const held = row.get("held.md");
      assert.equal(held.outcome, "pending");
      assert(validPendingAdmission(JSON.parse(held.detail), true));
      assert(!validPendingAdmission(JSON.parse(held.detail), false));
      const fresh = () =>
        maintainRestrictedMarkdown(root, current, selected ? ["held.md"] : undefined);
      await assert.rejects(maintainRestrictedMarkdown(root, current), /restricted-writer-busy/u);
      await assert.rejects(
        maintainRestrictedMarkdown(root, current, ["held.md"]),
        /restricted-writer-busy/u,
      );
      await assert.rejects(
        refreshRestrictedPracticalMarkdown(root, current),
        /restricted-writer-busy/u,
      );
      await assert.rejects(
        refreshSelectedRestrictedPracticalMarkdown(root, ["held.md"], current),
        /restricted-writer-busy/u,
      );
      assert.deepEqual(row.get("held.md"), held);
      await kill();
      await fresh();
      const complete = row.get("held.md");
      assert.equal(complete.id, held.id);
      assert.notEqual(complete.generation, held.generation);
      assert.equal(complete.rev, held.rev);
      assert.equal(complete.outcome, "complete");
      assert.deepEqual(row.get("stable.md"), stable);
      assert.equal(
        peer.prepare("SELECT count(*) AS n FROM evidence WHERE source=?").get(held.id).n,
        1,
      );
      await fresh();
      assert.deepEqual(row.get("held.md"), complete);
    },
  );
}

test(
  "replacement lease never proves retirement of a tagged orphan",
  { timeout: 15000 },
  async (t) => {
    const { root, notes, lease } = await context(t);
    writeFileSync(join(notes, "held.md"), "TOKEN");
    const initial = await maintainRestrictedMarkdown(root, token(root));
    writeFileSync(join(notes, "held.md"), "CHANGED TOKEN");
    const kill = await holdAfterCommit(t, root, initial.token, true);
    await kill();
    const peer = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
    t.after(() => peer.close());
    const row = peer.prepare("SELECT * FROM source");
    const held = row.get();
    const old = lease + ".retained";
    renameSync(lease, old);
    await assert.rejects(maintainRestrictedMarkdown(root, initial.token), /refresh-not-ready/u);
    assert.deepEqual(row.get(), held);
    // Only restore the known original synthetic lease after both writers retired.
    rmSync(lease);
    renameSync(old, lease);
    // The failed foreign-lease scan left a known disposable synthetic memo.
    // First prove that restoring the lease does not silently adopt it.
    await assert.rejects(
      maintainRestrictedMarkdown(root, initial.token),
      /invalid-discovery-checkpoint/u,
    );
    assert.deepEqual(row.get(), held);
    rmSync(join(root, "restricted-discovery.sqlite"));
    await maintainRestrictedMarkdown(root, initial.token);
    assert.equal(row.get().outcome, "complete");
  },
);

test("restricted lease refuses replaced or unsafe file identity and never admits a foreign claim", async (t) => {
  const { root, lease } = await context(t);
  const target = lease + ".untrusted";
  writeFileSync(target, "synthetic untrusted", { mode: 0o600 });
  const original = readFileSync(target);
  symlinkSync(target, lease);
  assert.throws(() => openRestrictedLease(root), /invalid-restricted-lease/u);
  assert.deepEqual(readFileSync(target), original);
  rmSync(lease);
  const first = openRestrictedLease(root);
  const held = admissionToken(first);
  assert(!retiredAdmission(held, first));
  assert.throws(() => openRestrictedLease(root), /restricted-writer-busy/u);
  first.close();
  assert.throws(first.verify, /invalid-restricted-lease/u);
  const next = openRestrictedLease(root);
  assert(retiredAdmission(held, next));
  assert(!retiredAdmission(admissionToken(), next));
  assert(!retiredAdmission(admissionToken({ id: "a".repeat(64), holder: first.holder }), next));
  assert(!validPendingAdmission({ fixtureAdmission: "bad" }, true));
  renameSync(lease, lease + ".retained");
  assert.throws(next.verify, /ENOENT|invalid-restricted-lease/u);
  next.close();
});

test(
  "a deleted source with a retired exact claim is removed without extraction",
  { timeout: 15000 },
  async (t) => {
    const { root, notes } = await context(t);
    writeFileSync(join(notes, "held.md"), "TOKEN");
    const initial = await maintainRestrictedMarkdown(root, token(root));
    writeFileSync(join(notes, "held.md"), "CHANGED TOKEN");
    const kill = await holdAfterCommit(t, root, initial.token, true);
    await kill();
    rmSync(join(notes, "held.md"));
    const result = await maintainRestrictedMarkdown(root, initial.token);
    assert.equal(result.changes.removed, 1);
    assert.equal(result.changes.processed, 0);
    assert.equal(result.summary.planned, 0);
    const peer = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
    try {
      assert.equal(peer.prepare("SELECT count(*) AS n FROM source").get().n, 0);
      assert.equal(peer.prepare("SELECT count(*) AS n FROM evidence").get().n, 0);
    } finally {
      peer.close();
    }
  },
);

test(
  "hard worker retirement preserves bounded committed pre-publication discovery metadata",
  { timeout: 15000 },
  async (t) => {
    const { root, notes } = await context(t);
    for (let i = 0; i < 24; i++) writeFileSync(join(notes, i + ".md"), "TOKEN " + i);
    const initial = token(root);
    const checkpoint = join(root, "restricted-discovery.sqlite");
    const stop = await holdAfterCommit(t, root, initial, false, "discovery");
    await stop();
    const memo = new DatabaseSync(checkpoint, { readOnly: true });
    assert.equal(memo.prepare("SELECT count(*) AS n FROM observation").get().n, 16);
    memo.close();
    const peer = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
    t.after(() => peer.close());
    assert.equal(peer.prepare("SELECT count(*) AS n FROM source").get().n, 0);
    assert.equal(token(root), initial);
    const observations = countDiscoveryWrites(t, peer);
    const result = await maintainRestrictedMarkdown(root, initial);
    assert.equal(observations(), 8);
    assert.equal(result.summary.outcomes.complete, 24);
    assert.equal(result.summary.completeWithinPlan, true);
    assert(!existsSync(checkpoint));
  },
);

function fixedMaintenance(root, request) {
  const script = fileURLToPath(
    new URL("../tools/markdown-maintenance-worker.mjs", import.meta.url),
  );
  const child = spawnOwnedWorker(process.execPath, script, root, ["ordinary-practical-markdown"], {
    TMPDIR: root,
    SQLITE_TMPDIR: root,
  });
  return ownMaintenanceChild(child, request, {
    ordinary: true,
    profile: MD_SCALE_PROFILE,
    timeoutMs: RESTRICTED_HARD_DEADLINE_MS,
  }).done;
}

for (const [reason, bytes] of [
  ["invalid-utf8", Buffer.from([255])],
  ["unit-limit", "x\n".repeat(MD_SCALE_DESCRIPTOR.maxUnits + 1)],
]) {
  test(`fixed selected worker reports ${reason} and blocks managed search until recovery`, async (t) => {
    const { root, notes } = await context(t);
    const key = "held.md";
    const file = join(notes, key);
    writeFileSync(file, "SEARCHABLE");
    const h = statusHost(statusApi.VIEW_TYPE);
    const status = statusApi.registerIndexStatus(
      h.plugin,
      ItemView,
      () => true,
      undefined,
      undefined,
      MD_SCALE_PROFILE,
    );
    t.after(status.dispose);
    let current = token(root);
    const operations = {
      profile: MD_SCALE_PROFILE,
      async verify() {
        assert.equal(token(root), current);
      },
      async reconcile() {
        const reply = await fixedMaintenance(root, { op: "reconcile", token: current });
        current = reply.token;
        return reply.result;
      },
      async selected(paths) {
        const reply = await fixedMaintenance(root, { op: "selected", token: current, paths });
        assert.deepEqual(reply.result, {
          ...reconciliationRequired(),
          status: "failed",
          failed: 1,
        });
        return reply.result;
      },
      cataloguedCount: () => 1,
      async close() {},
    };
    const coordinator = bindMarkdownActualization(operations, undefined, status.state);
    t.after(() => coordinator.close());
    assert(await coordinator.flush(true));
    const peer = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
    t.after(() => peer.close());
    const row = peer.prepare("SELECT generation,outcome,detail FROM source");
    const count = peer.prepare("SELECT count(*) AS n FROM evidence");
    assert.equal(count.get().n, 1);
    writeFileSync(file, bytes);
    coordinator.hint("modify", key);
    assert.equal(await coordinator.flush(false), false);
    assert.equal(h.item.textContent, "OKP: error");
    assert.match(h.item.title, /Selected refresh: 1 Markdown extraction failures/u);
    const failed = row.get();
    assert.equal(failed.outcome, "failed");
    assert.equal(JSON.parse(failed.detail).reason, reason);
    assert.equal(count.get().n, 0);
    assert.equal(await coordinator.flush(false), false);
    assert.equal(await coordinator.flush(true), false);
    assert.match(h.item.title, /Full reconciliation: 1 Markdown extraction failures/u);
    assert.deepEqual(row.get(), failed);
    writeFileSync(file, "RESTORED");
    assert(await coordinator.flush(true));
    assert.equal(h.item.textContent, "OKP: search");
    assert.equal(row.get().outcome, "complete");
    assert.equal(count.get().n, 1);
  });
}

test("fixed selected executor refuses reserve pressure after the final commit", async (t) => {
  const { root, notes } = await context(t);
  const file = join(notes, "held.md");
  writeFileSync(file, "OLDER");
  const initial = await maintainRestrictedMarkdown(root, token(root));
  const request = { op: "selected", token: initial.token, paths: ["held.md"] };
  const index = join(root, "index.sqlite");
  const peer = new DatabaseSync(index, { readOnly: true });
  t.after(() => peer.close());
  peer.exec("BEGIN");
  const row = peer.prepare("SELECT generation,outcome,rev FROM source");
  const before = row.get();
  writeFileSync(file, "NEWER");
  const wal = index + "-wal";
  const size = () => lstatSync(wal, { bigint: true, throwIfNoEntry: false })?.size ?? 0n;
  const statfs = fs.statfsSync;
  const exec = DatabaseSync.prototype.exec;
  let beforeCommit, afterCommit;
  t.mock.method(DatabaseSync.prototype, "exec", function (sql) {
    if (sql !== "COMMIT" || this.location("main") !== index) return exec.call(this, sql);
    const prior = size();
    const result = exec.call(this, sql);
    const row = this.prepare("SELECT outcome,rev FROM source").get();
    if (
      afterCommit === undefined &&
      row.outcome === "complete" &&
      row.rev === sourceDigest(Buffer.from("NEWER"))
    ) {
      beforeCommit = prior;
      afterCommit = size();
    }
    return result;
  });
  t.mock.method(fs, "statfsSync", (path, options) => {
    const stat = statfs(path, options);
    if (afterCommit !== undefined) stat.bavail = 0n;
    return stat;
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(
      executeRestrictedPracticalMaintenance(root, request, true),
      /index-storage-pressure/u,
    );
    assert(afterCommit > beforeCommit);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.deepEqual(row.get(), before);
  peer.exec("ROLLBACK");
  const committed = row.get();
  assert.equal(committed.outcome, "complete");
  assert.notEqual(committed.generation, before.generation);
  assert.equal(committed.rev, sourceDigest(Buffer.from("NEWER")));
  const retry = await fixedMaintenance(root, request);
  assert.deepEqual(retry.result.changes, { processed: 0, unchanged: 1 });
  assert.deepEqual(row.get(), committed);
});

test("WAL pressure refuses excess bytes and unsafe sidecar replacement", (t) => {
  const root = mkdtempSync("/tmp/okp-wal-pressure-");
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const path = join(root, "index.sqlite-wal");
  const check = bindWalPressure(root, 400n);
  check();
  writeFileSync(path, Buffer.alloc(100));
  check();
  writeFileSync(path, Buffer.alloc(101));
  assert.throws(check, /index-storage-pressure/u);
  rmSync(path);
  symlinkSync("missing", path);
  assert.throws(check, /index-storage-pressure/u);
});

test("discovery checkpoint refuses unsafe coordinates and altered digest proof without reading original bytes", async (t) => {
  const { root, notes } = await context(t);
  const path = join(root, "restricted-discovery.sqlite");
  const outside = path + ".untrusted";
  writeFileSync(outside, "UNTRUSTED", { mode: 0o600 });
  const original = readFileSync(outside);
  symlinkSync(outside, path);
  const lease = openRestrictedLease(root);
  t.after(() => lease.close());
  assert.throws(
    () => openDiscoveryCheckpoint(root, lease, lease.verify),
    /invalid-discovery-checkpoint/u,
  );
  assert.deepEqual(readFileSync(outside), original);
  rmSync(path);
  const key = "note.md",
    note = join(notes, key);
  writeFileSync(note, "SYNTHETIC");
  const stamp = lstatSync(note, { bigint: true });
  const memo = openDiscoveryCheckpoint(root, lease, lease.verify);
  memo.remember(key, stamp, sourceDigest(Buffer.from("SYNTHETIC")));
  memo.flush();
  const current = token(root);
  memo.advance(current, "");
  assert.deepEqual(memo.page(current), [key]);
  assert.deepEqual(memo.page("0".repeat(64)), []);
  memo.close();
  const peer = new DatabaseSync(path);
  peer.prepare("UPDATE observation SET revision=? WHERE path_key=?").run("a".repeat(64), key);
  peer.prepare("UPDATE progress SET cursor=?").run(key);
  peer.close();
  const reopened = openDiscoveryCheckpoint(root, lease, lease.verify);
  try {
    assert.throws(() => reopened.page(current), /invalid-discovery-checkpoint/u);
    assert.throws(() => reopened.lookup(key, stamp), /invalid-discovery-checkpoint/u);
    writeFileSync(note, "CHANGED SYNTHETIC");
    assert.equal(reopened.lookup(key, lstatSync(note, { bigint: true })), undefined);
  } finally {
    reopened.close();
  }
  assert(existsSync(path));
});
