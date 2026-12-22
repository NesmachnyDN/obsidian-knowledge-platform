// Supplemental actual installed-artifact witness. Run in a fresh nonroot,
// offline PID/network namespace, with the development host's SQLite disabled.
import assert from "node:assert/strict";
import childProcess, { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import fsPromises from "node:fs/promises";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import entry from "../plugin/desktop/entry.cjs";
import {
  installDisabledPlugin,
  removeDisabledPlugin,
  verifyArtifact,
} from "../tools/local-plugin.mjs";
import { hostHarness } from "./support/pilot-host-harness.mjs";
import {
  checkInstalledMixedModal,
  checkPortableFactoryClose,
  checkPortableReaderClose,
  startMixedMaintenancePeer,
} from "./support/mixed-maintenance-peer.mjs";

const [artifact, digest] = process.argv.slice(2);
assert.equal(process.argv.length, 4);
assert.notEqual(process.getuid(), 0);
assert.deepEqual(Object.keys(networkInterfaces()), ["lo"]);
// Reproduce ZenBook's directory-copy permission regression deterministically.
process.umask(0o002);
await assert.rejects(import("node:sqlite"), { code: "ERR_UNKNOWN_BUILTIN_MODULE" });
await verifyArtifact(artifact, digest);
const worker = join(artifact, "payload/runtime/node");
const cli = join(artifact, "payload/tools/markdown-pilot.mjs");
function execute(node, script, args, input) {
  return JSON.parse(
    execFileSync(node, [script, ...args], { input, encoding: "utf8", env: {}, timeout: 10000 }),
  );
}
function liveWorkers() {
  return readdirSync("/proc")
    .filter((name) => /^\d+$/u.test(name))
    .filter((name) => {
      if (Number(name) === process.pid) return false;
      try {
        return /\/tools\/markdown-(?:read|maintenance)-worker\.mjs/u.test(
          readFileSync(`/proc/${name}/cmdline`, "utf8"),
        );
      } catch {
        return false;
      }
    });
}
// Deterministic interruption after real portable maintenance has reserved
// ownership but before its asynchronous authority check can launch a child.
async function checkManagedCancellation({ bind, register, fixture, notePath, oracle }, op, cause) {
  const pilot = await bind(fixture.root),
    h = hostHarness(fixture);
  const originalSpawn = childProcess.spawn;
  const startup = op === "start";
  let registration,
    closing,
    interrupted = false,
    armed = false,
    lateLaunches = 0;
  childProcess.spawn = function (command, args, ...rest) {
    if (
      interrupted &&
      args?.some((arg) =>
        String(arg).endsWith(
          startup ? "markdown-read-worker.mjs" : "markdown-maintenance-worker.mjs",
        ),
      )
    )
      lateLaunches++;
    return originalSpawn.call(this, command, args, ...rest);
  };
  syncBuiltinESMExports();
  try {
    function interrupt(pending) {
      if (armed) {
        interrupted = true;
        if (cause === "dispose") closing = registration.dispose();
        else if (cause === "root") h.root = "/unadmitted";
        else h.handlers.get("modify")({ path: notePath });
      }
      return pending;
    }
    const operations = startup
      ? pilot.operations
      : {
          ...pilot.operations,
          [op](...args) {
            return interrupt(pilot.operations[op](...args));
          },
        };
    const start = startup ? (...args) => interrupt(pilot.start(...args)) : pilot.start;
    registration = register(h.CaptureModal, h.plugin, fixture.root, start, operations);
    const run = h.commands[0].callback;
    if (op === "selected") await run();
    const term = "NO-LATE-" + op.toUpperCase() + "-" + cause.toUpperCase();
    writeFileSync(join(fixture.sources, notePath), term + "\n");
    if (op === "selected") h.handlers.get("modify")({ path: notePath });
    assert.deepEqual(oracle(term), []);
    armed = true;
    if (op === "selected") {
      h.modal.input.value = term;
      await h.modal.search();
    } else await run();
    await closing;
    assert.equal(interrupted, true);
    assert.equal(lateLaunches, 0);
    if (!startup) assert.deepEqual(oracle(term), []);
    else assert.equal(h.modal, undefined);
    assert.deepEqual(h.modal?.hits ?? [], []);
  } finally {
    try {
      await (registration ? registration.dispose() : pilot.operations.close());
      assert.deepEqual(liveWorkers(), []);
    } finally {
      childProcess.spawn = originalSpawn;
      syncBuiltinESMExports();
    }
  }
}

// Replace the catalogue with identical bytes but a different physical identity
// after the maintenance verification, before the reader binds its authority.
async function checkReaderContinuity(bind, fixture) {
  const pilot = await bind(fixture.root),
    identity = join(fixture.root, "identity.json");
  const originalSpawn = childProcess.spawn;
  let changed = false,
    launches = 0,
    session;
  childProcess.spawn = function (command, args, ...rest) {
    if (args?.some((arg) => String(arg).endsWith("markdown-read-worker.mjs"))) launches++;
    return originalSpawn.call(this, command, args, ...rest);
  };
  syncBuiltinESMExports();
  try {
    await assert.rejects(
      pilot
        .start(() => {
          if (!changed) {
            const bytes = readFileSync(identity);
            renameSync(identity, identity + ".continuity");
            changed = true;
            writeFileSync(identity, bytes, { mode: 0o600 });
          }
          return true;
        })
        .then((reader) => {
          session = reader;
        }),
      /REVOKED/u,
    );
    assert.equal(changed, true);
    assert.equal(launches, 0);
  } finally {
    try {
      if (session) {
        session.revoke();
        await session.exited;
      }
      await pilot.operations.close();
      if (changed) {
        rmSync(identity, { force: true });
        renameSync(identity + ".continuity", identity);
      }
    } finally {
      childProcess.spawn = originalSpawn;
      syncBuiltinESMExports();
    }
  }
}

async function checkRebind({ bindMaintenance, ticket, fixture, oracle }) {
  const owner = await bindMaintenance(fixture.root, ticket);
  const identity = join(fixture.root, "identity.json");
  const notes = ["Rebind-proof.md", "Rebind-cancel.md"].map((name) => join(fixture.sources, name));
  const originalOpen = fsPromises.open,
    originalSpawn = childProcess.spawn;
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  let childClosed = false,
    pending,
    closing;
  try {
    const before = await owner.verifyAsync();
    writeFileSync(notes[0], "REBIND-PROOF-17\n");
    assert.deepEqual(oracle("REBIND-PROOF-17"), []);
    assert.equal(await owner.reconcile(), null);
    const adopted = await owner.verifyAsync();
    assert.notEqual(adopted, before);
    assert.equal(oracle("REBIND-PROOF-17").length, 1);
    writeFileSync(notes[1], "REBIND-CANCEL-17\n");
    assert.deepEqual(oracle("REBIND-CANCEL-17"), []);
    childProcess.spawn = function (command, args, ...rest) {
      const child = originalSpawn.call(this, command, args, ...rest);
      if (args?.some((arg) => String(arg).endsWith("markdown-maintenance-worker.mjs")))
        child.once("close", () => {
          childClosed = true;
        });
      return child;
    };
    fsPromises.open = async function (path, ...args) {
      if (childClosed && path === identity) {
        entered.resolve();
        await release.promise;
      }
      return originalOpen.call(this, path, ...args);
    };
    syncBuiltinESMExports();
    pending = owner.reconcile();
    await Promise.race([
      entered.promise,
      pending.then(() => assert.fail("rebind completed before hold")),
    ]);
    assert.deepEqual(liveWorkers(), []);
    assert.equal(oracle("REBIND-CANCEL-17").length, 1);
    const rejected = assert.rejects(pending, /MAINTENANCE_FAILED/u);
    await assert.rejects(owner.verifyAsync(), /BUSY/u);
    closing = owner.close();
    let retired = false;
    void closing.then(() => {
      retired = true;
    });
    await assert.rejects(bindMaintenance(fixture.root, ticket), /BUSY/u);
    assert.equal(retired, false);
    release.resolve();
    await rejected;
    await closing;
    await assert.rejects(owner.verifyAsync(), /CLOSED/u);
    assert.deepEqual(liveWorkers(), []);
    const next = await bindMaintenance(fixture.root, ticket);
    try {
      assert.notEqual(await next.verifyAsync(), adopted);
      assert.equal(oracle("REBIND-CANCEL-17").length, 1);
    } finally {
      await next.close();
    }
  } finally {
    release.resolve();
    await pending?.catch(() => {});
    await (closing ?? owner.close());
    fsPromises.open = originalOpen;
    childProcess.spawn = originalSpawn;
    syncBuiltinESMExports();
    for (const note of notes) rmSync(note, { force: true });
  }
}

// The actual installed payload must reserve its existing writer slot before
// awaiting executable admission, even when the host does not await unload.
async function checkActivationHandoff({ create, h, installed, oracle }) {
  const instances = Array.from({ length: 5 }, create);
  const [first, overlapping, replacement, failed, recovered] = instances;
  const runtime = join(installed, "payload/runtime/node");
  const originalOpen = fsPromises.open;
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  let held = false,
    firstLoading,
    firstRetired = false;
  const baseline = h.commands.length;
  fsPromises.open = async function (path, ...args) {
    if (!held && path === runtime) {
      held = true;
      entered.resolve();
      await release.promise;
    }
    return originalOpen.call(this, path, ...args);
  };
  syncBuiltinESMExports();
  try {
    firstLoading = first.onload();
    await Promise.race([
      entered.promise,
      firstLoading.then(() => assert.fail("admission not held")),
    ]);
    first.onunload();
    void first.retirement.then(() => {
      firstRetired = true;
    });
    await assert.rejects(overlapping.onload(), /BUSY/u);
    overlapping.onunload();
    await overlapping.retirement;
    assert.equal(firstRetired, false);
    assert.equal(h.commands.length, baseline);
    release.resolve();
    await Promise.all([firstLoading, first.retirement]);
    assert.equal(firstRetired, true);
    await replacement.onload();
    assert.equal(h.commands.length, baseline + 1);
    await h.commands.at(-1).callback();
    h.modal.input.value = "INSTALL-17";
    await h.modal.search();
    assert.deepEqual(h.modal.hits, oracle("INSTALL-17"));
    assert.equal(h.modal.hits.length, 1);
    replacement.onunload();
    await replacement.retirement;
    assert.deepEqual(liveWorkers(), []);
    fsPromises.open = function (path, ...args) {
      if (path === runtime) return Promise.reject(Error("injected admission failure"));
      return originalOpen.call(this, path, ...args);
    };
    syncBuiltinESMExports();
    await assert.rejects(failed.onload(), /INCOMPATIBLE/u);
    failed.onunload();
    await failed.retirement;
    assert.equal(h.commands.length, baseline + 1);
    fsPromises.open = originalOpen;
    syncBuiltinESMExports();
    await recovered.onload();
    assert.equal(h.commands.length, baseline + 2);
    recovered.onunload();
    await recovered.retirement;
  } finally {
    release.resolve();
    fsPromises.open = originalOpen;
    syncBuiltinESMExports();
    await firstLoading?.catch(() => {});
    for (const owner of instances) {
      owner.onunload();
      await owner.retirement?.catch(() => {});
    }
    assert.deepEqual(liveWorkers(), []);
  }
}

// The installed host owner is exercised with the existing fixed synthetic
// mixed maintenance child; no native parser or desktop viewer is admitted.
async function checkPortableMixedMaintenance({
  load,
  node,
  f,
  expected,
  oracle,
  evidenceReference,
}) {
  const { bindPortableNamedMixedPilot, bindPortableMarkdownPilot } = await load(
    "portable-markdown-pilot.mjs",
  );
  let child,
    starts = 0,
    session;
  const launch = (executable, root) => {
    assert.equal(executable, node);
    assert.equal(root, f.root);
    assert.equal(child, undefined);
    assert.deepEqual(liveWorkers(), []);
    starts++;
    child = startMixedMaintenancePeer(root, executable, dirname(dirname(executable)));
    child.once("close", () => {
      child = undefined;
    });
    return child;
  };
  const pilot = await bindPortableNamedMixedPilot(f.root, launch);
  const ops = pilot.operations;
  try {
    assert.equal(ops.mixed, true);
    await assert.rejects(bindPortableNamedMixedPilot(f.root, launch), /BUSY/u);
    await assert.rejects(bindPortableMarkdownPilot(f.root), /BUSY/u);
    const token = await ops.verifyAsync();
    session = await pilot.start();
    await session.ready;
    assert.equal(session.mixed, true);
    assert.equal(session.searchMode, "named-mixed-verified");
    const q = { term: "REQ-17", predicate: null, limit: 5 };
    const initial = await session.search(q);
    assert.deepEqual(initial, oracle("--search-mixed-verified", q));
    assert.deepEqual(initial.hits, expected.hits);
    assert.equal(initial.completeWithinPlan, false);
    assert.equal(initial.withheld, 0);
    await assert.rejects(ops.reconcile(), /BUSY/u);
    const pdf = expected.hits.find((h) => h.locator?.kind === "pdf-page");
    const docx = expected.hits.find((h) => h.locator?.kind === "docx-structure");
    const paths = [pdf.sourcePath, docx.sourcePath];
    writeFileSync(join(f.sources, paths[0]), Buffer.from(f.editedPdf, "base64"));
    writeFileSync(join(f.sources, paths[1]), Buffer.from(f.editedDocx, "base64"));
    assert.deepEqual((await ops.selected(paths)).changes, { processed: 2, unchanged: 0 });
    assert.equal(await ops.verifyAsync(), token);
    assert.equal(session.mixed, true);
    assert.equal(starts, 1);
    await assert.rejects(session.original(pdf), /MISMATCH/u);
    const changed = { ...q, term: "EDIT-42" };
    const updated = await session.search(changed);
    assert.equal(updated.hits.length, 2);
    assert.deepEqual(updated, oracle("--search-mixed-verified", changed));
    assert.deepEqual(updated.hits, oracle("--search-mixed", changed).hits);
    for (const hit of updated.hits)
      assert.deepEqual(
        await session.original(hit),
        oracle("--resolve-mixed", evidenceReference(hit)).target,
      );
    assert.deepEqual((await ops.selected(paths)).changes, { processed: 0, unchanged: 2 });
    assert.equal(starts, 2);
    await session.close();
    session = undefined;
    await assert.rejects(
      ops.reconcile(() => false),
      /REVOKED/u,
    );
    assert.equal(starts, 2);
    writeFileSync(join(f.sources, "Reconcile-new.md"), "RECONCILE-MIXED-42\n", { mode: 0o600 });
    await ops.reconcile();
    assert.equal(starts, 3);
    assert.notEqual(await ops.verifyAsync(), token);
    session = await pilot.start();
    await session.ready;
    const added = { ...q, term: "RECONCILE-MIXED-42" };
    const result = await session.search(added);
    assert.equal(result.hits.length, 1);
    assert.deepEqual(result, oracle("--search-mixed-verified", added));
    assert.deepEqual(result.hits, oracle("--search-mixed", added).hits);
    // Premature owner close must revoke the actual reader before permitting
    // a different owner to reserve this root, even without modal disposal.
    const checking = assert.rejects(ops.verifyAsync(), /REVOKED|CLOSED/u);
    const closing = ops.close();
    assert.equal(ops.close(), closing);
    assert.throws(() => ops.verify(), /CLOSED/u);
    await assert.rejects(ops.verifyAsync(), /CLOSED/u);
    await checking;
    await assert.rejects(bindPortableNamedMixedPilot(f.root, launch), /BUSY/u);
    await assert.rejects(bindPortableMarkdownPilot(f.root), /BUSY/u);
    await Promise.all([closing, session.exited]);
    session = undefined;
    assert.equal(child, undefined);
    assert.deepEqual(liveWorkers(), []);
  } finally {
    try {
      if (session) await session.close();
    } finally {
      await ops.close();
    }
  }
  const next = await bindPortableNamedMixedPilot(f.root, launch);
  await next.operations.close();
  assert.equal(starts, 3);
  await checkPortableFactoryClose(
    f.root,
    node,
    bindPortableNamedMixedPilot,
    bindPortableMarkdownPilot,
    expected.hits.find((h) => h.locator?.kind === "pdf-page").sourcePath,
  );
  await checkPortableReaderClose(
    f.root,
    node,
    bindPortableNamedMixedPilot,
    bindPortableMarkdownPilot,
    launch,
  );
  assert.deepEqual(liveWorkers(), []);
  assert.equal(starts, 3);
  const { registerManagedNativeMixedPilot } = await load(
    "../../plugin/synthetic/observed-pilot.cjs",
  );
  await checkInstalledMixedModal(
    f,
    await bindPortableNamedMixedPilot(f.root, launch),
    registerManagedNativeMixedPilot,
    oracle,
  );
  assert.deepEqual(liveWorkers(), []);
  console.log(
    "Installed mixed owner: default verified CLI/modal parity, selected binary edits, canonical reuse, strict typed originals, serialized retirement, premature owner close, factory/predicate reentrant close without dispatch, search/original zero late frames, cancellation and reconcile token rotation PASS (opaque synthetic evidence)",
  );
}

// Exercise installed readers from the SQLite-free host with opaque fixtures.
async function checkPortableMixedReader(installed, markdownRoot) {
  const payload = join(installed, "payload");
  await (await import("./support/practical-install.mjs")).checkPracticalInstall(payload, execute);
  const node = join(payload, "runtime/node");
  const cli = join(payload, "tools/markdown-pilot.mjs");
  const load = (name) => import(pathToFileURL(join(payload, "tools/internal", name)).href);
  const { admitPortableWorker } = await load("portable-worker.mjs");
  const { bindNamedPilotAuthorityAsync } = await load("named-pilot-authority.mjs");
  const { startPortableNamedMixedFixture, startPortableMarkdownFixture } =
    await load("named-pilot-reader.mjs");
  const { evidenceReference } = await import(
    pathToFileURL(join(payload, "core/original-reference.mjs")).href
  );
  const markdown = await bindNamedPilotAuthorityAsync(markdownRoot);
  const mixed = await bindNamedPilotAuthorityAsync(markdownRoot, undefined, true);
  try {
    assert.notEqual(markdown.token, mixed.token);
    const ticket = await admitPortableWorker(markdownRoot);
    await assert.rejects(
      startPortableNamedMixedFixture(markdownRoot, ticket, markdown.token),
      /REVOKED/u,
    );
    await assert.rejects(
      startPortableMarkdownFixture(markdownRoot, ticket, mixed.token),
      /REVOKED/u,
    );
  } finally {
    mixed.close();
    markdown.close();
  }
  const f = execute(node, "/repo/tests/support/prepare-portable-mixed.mjs", []);
  let authority, session;
  try {
    authority = await bindNamedPilotAuthorityAsync(f.root, undefined, true);
    const ticket = await admitPortableWorker(f.root);
    const query = { term: "REQ-17", predicate: null, limit: 5 };
    const oracle = (action, input) => execute(node, cli, [action, f.root], JSON.stringify(input));
    const expected = oracle("--search-mixed", query);
    assert.equal(expected.hits.length, 3);
    const saved = new Map(
      [f.db, f.catalog, ...expected.hits.map((hit) => join(f.sources, hit.sourcePath))].map(
        (path) => [path, readFileSync(path)],
      ),
    );
    await assert.rejects(
      startPortableMarkdownFixture(f.root, ticket, authority.token),
      /BAD_REQUEST/u,
    );
    await assert.rejects(
      startPortableNamedMixedFixture(f.root, ticket, authority.token, () => false),
      /REVOKED/u,
    );
    assert.deepEqual(liveWorkers(), []);
    session = await startPortableNamedMixedFixture(f.root, ticket, authority.token);
    await session.ready;
    assert.equal(session.mixed, true);
    assert.equal(session.searchMode, "named-mixed");
    await assert.rejects(session.original(expected.hits[0]), /MISMATCH/u);
    const pending = session.search(query);
    query.term = "absent";
    assert.deepEqual(await pending, expected);
    for (const hit of expected.hits) {
      const resolved = oracle("--resolve-mixed", evidenceReference(hit));
      assert.deepEqual(resolved.hit, hit);
      const target = await session.original(hit);
      if (hit.profile) assert.deepEqual(target, resolved.target);
      else {
        const { path, from, to, text } = target;
        assert.deepEqual({ path, from, to }, resolved.target);
        assert.equal(text, saved.get(join(f.sources, path)).toString("utf8"));
      }
    }
    const typed = {
      term: "REQ-17",
      predicate: { key: "kind", type: "string", value: "adr" },
      limit: 5,
    };
    assert.deepEqual(await session.search(typed), oracle("--search-mixed", typed));
    const pdf = expected.hits.find((hit) => hit.locator?.kind === "pdf-page");
    assert(pdf);
    await assert.rejects(session.original(pdf), /MISMATCH/u);
    assert.deepEqual(await session.search({ ...query, term: "REQ-17" }), expected);
    const path = join(f.sources, pdf.sourcePath);
    writeFileSync(path, "opaque changed binary revision");
    try {
      await assert.rejects(session.original(pdf), /BAD_REQUEST/u);
      const refreshed = await session.search({ ...query, term: "REQ-17" });
      assert.equal(refreshed.hits.length, 2);
      assert(!refreshed.hits.some((hit) => hit.sourceId === pdf.sourceId));
    } finally {
      writeFileSync(path, saved.get(path));
    }
    await session.close();
    for (const [path, bytes] of saved) assert.deepEqual(readFileSync(path), bytes);
    assert.deepEqual(liveWorkers(), []);
    console.log(
      "Installed mixed reader: strict CLI parity, typed originals, async token isolation, stale refusal and retirement PASS (opaque synthetic evidence)",
    );
    await checkPortableMixedMaintenance({ load, node, f, expected, oracle, evidenceReference });
  } finally {
    if (session) await session.close();
    authority?.close();
    rmSync(f.root, { recursive: true });
  }
}

const fixture = execute(worker, cli, ["--prepare"]);
const config = ".local-okp-test",
  profile = join(fixture.sources, config);
const enabled = join(profile, "community-plugins.json"),
  plugins = join(profile, "plugins");
const notePath = "Архитектура/Решение 17.md",
  note = join(fixture.sources, notePath);
let plugin, installed;
try {
  mkdirSync(plugins, { recursive: true, mode: 0o700 });
  writeFileSync(enabled, "[]\n", { mode: 0o600 });
  const original = readFileSync(note);
  installed = await installDisabledPlugin(artifact, digest, fixture.root, config);
  assert.equal(installed, join(plugins, entry.PLUGIN_ID));
  await verifyArtifact(installed, digest);
  await assert.rejects(
    installDisabledPlugin(artifact, digest, fixture.root, config),
    /PLUGIN_ALREADY_PRESENT/u,
  );
  const h = hostHarness(fixture);
  class Plugin {
    constructor() {
      Object.assign(this, h.plugin);
      // Official PluginManifest.dir is Vault-relative, not an absolute OS path.
      this.manifest = { id: entry.PLUGIN_ID, dir: `${config}/plugins/${entry.PLUGIN_ID}` };
    }
  }
  class FileSystemAdapter {
    getBasePath() {
      return fixture.sources;
    }
  }
  const api = { Plugin, Modal: h.CaptureModal, FileSystemAdapter };
  h.plugin.app.vault.adapter = new FileSystemAdapter();
  h.plugin.app.vault.configDir = config;
  // Exercise the exact installed main.js with an API double. No production
  // override exists; the separately tested source factory admits only this double.
  const main = join(installed, "main.js"),
    module = { exports: {} };
  const require = createRequire(main);
  runInNewContext(readFileSync(main, "utf8"), {
    module,
    require: (name) => (name === "obsidian" ? api : require(name)),
    process,
    console,
  });
  const denied = new module.exports();
  await assert.rejects(denied.onload(), /HOST_NOT_ADMITTED/u);
  assert.equal(h.commands.length, 0);
  assert.deepEqual(liveWorkers(), []);
  assert.equal(module.exports.createDesktopPlugin, undefined);
  const C = entry.createDesktopPlugin(api, () => true);
  plugin = new C();
  await plugin.onload();
  assert.equal(h.commands.length, 1);
  const run = h.commands[0].callback;
  await run();
  const modal = h.modal;
  const oracle = (term) =>
    execute(
      join(installed, "payload/runtime/node"),
      join(installed, "payload/tools/markdown-pilot.mjs"),
      ["--search-verified", fixture.root],
      JSON.stringify({ term, predicate: null, limit: 5 }),
    ).hits;
  modal.input.value = "REQ-17";
  await modal.search();
  assert.deepEqual(modal.hits, oracle("REQ-17"));
  assert.equal(modal.hits.length, 1);
  const before = modal.hits[0];
  writeFileSync(note, "---\nkind: adr\n---\nINSTALL-17\n");
  h.handlers.get("modify")({ path: notePath });
  assert.deepEqual(modal.hits, []);
  modal.input.value = "INSTALL-17";
  await modal.search();
  assert.deepEqual(modal.hits, oracle("INSTALL-17"));
  assert.equal(modal.hits.length, 1);
  assert.equal(modal.hits[0].sourceId, before.sourceId);
  assert.notEqual(modal.hits[0].revision, before.revision);
  await modal.select(modal.hits[0]);
  assert.deepEqual(h.selected, [{ from: { line: 3, ch: 0 }, to: { line: 3, ch: 10 } }]);
  plugin.onunload();
  await plugin.retirement;
  await run();
  assert.deepEqual(liveWorkers(), []);
  await checkActivationHandoff({ create: () => new C(), h, installed, oracle });
  const { bindPortableMarkdownPilot } = await import(
    pathToFileURL(join(installed, "payload/tools/internal/portable-markdown-pilot.mjs")).href
  );
  const rebound = await bindPortableMarkdownPilot(fixture.root);
  const loadInstalled = (name) =>
    import(pathToFileURL(join(installed, "payload/tools/internal", name)).href);
  const { admitPortableWorker } = await loadInstalled("portable-worker.mjs");
  const { bindPortableMarkdownMaintenance } = await loadInstalled("markdown-maintenance.mjs");
  const ticket = await admitPortableWorker(fixture.root);
  const checking = rebound.operations.verifyAsync();
  const rejected = assert.rejects(checking, /REVOKED|CLOSED/u);
  const overlap = assert.rejects(rebound.operations.selected([notePath]), /BUSY/u);
  const closing = rebound.operations.close();
  await assert.rejects(bindPortableMarkdownMaintenance(fixture.root, ticket), /BUSY/u);
  await overlap;
  await rejected;
  await closing;
  const last = await bindPortableMarkdownMaintenance(fixture.root, ticket);
  const updating = last.selected([notePath]);
  const cancelled = assert.rejects(updating, /REVOKED|CLOSED/u);
  const retired = last.close();
  await assert.rejects(bindPortableMarkdownMaintenance(fixture.root, ticket), /BUSY/u);
  await cancelled;
  await retired;
  assert.deepEqual(liveWorkers(), []);
  const binding = bindPortableMarkdownMaintenance(fixture.root, ticket);
  await assert.rejects(bindPortableMarkdownMaintenance(fixture.root, ticket), /BUSY/u);
  await (await binding).close();
  const identity = join(fixture.root, "identity.json");
  const originalIdentity = readFileSync(identity);
  const failing = bindPortableMarkdownMaintenance(fixture.root, ticket);
  const failed = assert.rejects(failing);
  renameSync(identity, identity + ".saved");
  writeFileSync(identity, originalIdentity);
  try {
    await failed;
  } finally {
    rmSync(identity);
    renameSync(identity + ".saved", identity);
  }
  await (await bindPortableMarkdownMaintenance(fixture.root, ticket)).close();
  await checkReaderContinuity(bindPortableMarkdownPilot, fixture);
  await checkPortableMixedReader(installed, fixture.root);
  await checkRebind({ bindMaintenance: bindPortableMarkdownMaintenance, ticket, fixture, oracle });
  const { registerManagedMarkdownPilot } = await import(
    pathToFileURL(join(installed, "payload/plugin/synthetic/observed-pilot.cjs")).href
  );
  for (const op of ["selected", "reconcile", "start"]) {
    for (const cause of ["dispose", "notification", "root"]) {
      await checkManagedCancellation(
        {
          bind: bindPortableMarkdownPilot,
          register: registerManagedMarkdownPilot,
          fixture,
          notePath,
          oracle,
        },
        op,
        cause,
      );
    }
  }
  plugin = undefined;
  // Restore the synthetic note deliberately changed by the test. Installation
  // and removal themselves must not mutate notes or the disabled profile list.
  writeFileSync(note, original);
  const unknown = join(installed, "unknown.txt");
  writeFileSync(unknown, "preserve me", { mode: 0o600 });
  await assert.rejects(
    removeDisabledPlugin(digest, fixture.root, config),
    /ARTIFACT_CONTENT_MISMATCH/u,
  );
  assert.equal(readFileSync(unknown, "utf8"), "preserve me");
  rmSync(unknown);
  const receipt = join(installed, "integrity.json"),
    receiptBytes = readFileSync(receipt);
  for (const [path, originalMode, modifiedMode] of [
    [installed, 0o700, 0o755],
    [receipt, 0o600, 0o640],
    [join(installed, "payload"), 0o700, 0o750],
    [join(installed, "payload"), 0o700, 0o1700],
  ]) {
    chmodSync(path, modifiedMode);
    await assert.rejects(
      removeDisabledPlugin(digest, fixture.root, config),
      /ARTIFACT_MODE_MISMATCH/u,
    );
    assert.equal(lstatSync(path).mode & 0o7777, modifiedMode);
    assert.deepEqual(readFileSync(receipt), receiptBytes);
    assert.deepEqual(readFileSync(note), original);
    assert.equal(readFileSync(enabled, "utf8"), "[]\n");
    chmodSync(path, originalMode);
    await verifyArtifact(installed, digest);
  }
  writeFileSync(enabled, JSON.stringify([entry.PLUGIN_ID]));
  await assert.rejects(removeDisabledPlugin(digest, fixture.root, config), /PROFILE_NOT_DISABLED/u);
  writeFileSync(enabled, "[]\n");
  await removeDisabledPlugin(digest, fixture.root, config);
  assert.equal(existsSync(installed), false);
  assert.deepEqual(readdirSync(plugins), []);
  assert.deepEqual(readFileSync(note), original);
  assert.equal(readFileSync(enabled, "utf8"), "[]\n");
  installed = await installDisabledPlugin(artifact, digest, fixture.root, config);
  await removeDisabledPlugin(digest, fixture.root, config);
  assert.deepEqual(readdirSync(plugins), []);
  const defaultPlugins = join(fixture.sources, ".obsidian", "plugins");
  mkdirSync(defaultPlugins, { mode: 0o700 });
  const defaultInstall = await installDisabledPlugin(artifact, digest, fixture.root, ".obsidian");
  assert.equal(defaultInstall, join(defaultPlugins, entry.PLUGIN_ID));
  await verifyArtifact(defaultInstall, digest);
  await removeDisabledPlugin(digest, fixture.root, ".obsidian");
  assert.deepEqual(readdirSync(defaultPlugins), []);
  assert.deepEqual(readFileSync(note), original);
  console.log(
    "Installed main fail-closed; actual portable worker via source host double; search/CLI parity, update, navigation, unload, ownership, async bind reservation/failure recovery, reader exact-token continuity, real post-worker rebind cancellation and reacquisition, pending executable admission handoff and failed admission recovery, managed pre-dispatch cancellation (selected/reconcile/start x dispose/notification/root), content and mode-only tamper refusal/preservation, disabled default/custom config install/remove/reinstall with umask 0002 and original preservation PASS",
  );
} finally {
  if (plugin) {
    plugin.onunload();
    await plugin.retirement;
  }
  assert.deepEqual(liveWorkers(), []);
  rmSync(fixture.root, { recursive: true });
}
