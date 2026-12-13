import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  readFileSync,
  readdirSync,
  existsSync,
  rmSync,
  writeFileSync,
  copyFileSync,
  chmodSync,
  renameSync,
  symlinkSync,
  linkSync,
  truncateSync,
} from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { test } from "node:test";

import { preparePilot } from "../tools/pilot-stage.mjs";
import { prepareObservedLauncher } from "../tools/fixture-current-client.mjs";
import { admitPinnedPortableNode } from "../tools/internal/pinned-portable-node.mjs";
import { FIXTURES, supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { registerObservedPilot } from "../tools/synthetic-plugin-fixture/observed-pilot.cjs";
import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { Modal } from "./support/modal-test-double.mjs";
import { session, cli } from "./support/observed-session.mjs";

function hostHarness(f) {
  const handlers = new Map(),
    commands = [],
    opened = [],
    selected = [];
  let modal,
    root = f.sources,
    editorText,
    afterOpen = async () => {};
  class CaptureModal extends Modal {
    open() {
      modal = this;
      super.open();
    }
  }
  const editor = {
    getValue: () => editorText,
    getRange(from, to) {
      return editorText.split("\n")[from.line].slice(from.ch, to.ch);
    },
    setSelection(from, to) {
      selected.push({ from, to });
    },
  };
  const leaf = {
    view: { editor },
    async setViewState(state) {
      opened.push(state);
      this.view.file = { path: state.state.file };
      editorText = readFileSync(join(f.sources, state.state.file), "utf8").replace(
        /\r\n|\r/gu,
        "\n",
      );
      await afterOpen();
    },
  };
  const plugin = {
    app: {
      vault: {
        adapter: { getBasePath: () => root },
        on(name, fn) {
          handlers.set(name, fn);
          return name;
        },
      },
      workspace: { getLeaf: () => leaf },
    },
    addCommand: (command) => commands.push(command),
    registerEvent: (ref) => assert(handlers.has(ref)),
  };
  return {
    CaptureModal,
    plugin,
    handlers,
    commands,
    opened,
    selected,
    get modal() {
      return modal;
    },
    set root(value) {
      root = value;
    },
    set afterOpen(value) {
      afterOpen = value;
    },
    set editorText(value) {
      editorText = value;
    },
    leaf,
  };
}

test("disabled public-only pilot profile seeds one index and navigates exact original through a real child", async (t) => {
  const f = preparePilot();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  assert.deepEqual(readdirSync(f.sources).sort(), [
    ".obsidian",
    "g01.md",
    "g02.md",
    "g18.md",
    "g99.md",
  ]);
  assert.deepEqual(
    JSON.parse(readFileSync(join(f.sources, ".obsidian", "community-plugins.json"), "utf8")),
    [],
  );
  assert.equal(existsSync(join(f.sources, ".obsidian", "plugins")), false);
  for (const entry of f.catalog)
    assert.equal(
      sourceDigest(readFileSync(join(f.sources, entry.id + ".md"))),
      FIXTURES[entry.id].revision,
    );
  const sourceBefore = f.catalog.map((entry) => readFileSync(join(f.sources, entry.id + ".md")));
  const h = hostHarness(f);
  const { plugin, handlers, commands, opened, selected } = h;
  const sessions = [];
  assert.throws(
    () => registerObservedPilot(h.CaptureModal, plugin, "/not-a-fixture", () => assert.fail()),
    /BAD_REQUEST/u,
  );
  const dispose = registerObservedPilot(h.CaptureModal, plugin, f.sources, () => {
    const c = session(t, f.root);
    sessions.push(c);
    return c;
  });
  assert.equal(commands.length, 1);
  assert.deepEqual([...handlers.keys()], ["modify", "create", "delete", "rename"]);
  const run = commands[0].callback;
  run();
  run();
  assert.equal(sessions.length, 1);
  const query = { term: "UTF8-ANCHOR", predicate: null, limit: 5 };
  h.modal.input.value = query.term;
  await h.modal.search();
  assert.deepEqual(h.modal.hits, cli(f, "public", query).hits);
  assert.equal(h.modal.hits[0].sourceId, "g18");
  assert.match(h.modal.coverage.textContent, /excluded: 1/u);
  for (const event of handlers.keys()) {
    handlers.get(event)();
    assert.deepEqual(h.modal.hits, []);
    assert.equal(h.modal.coverage.textContent, "");
    await h.modal.search();
  }
  const hit = h.modal.hits[0];
  assert.deepEqual([hit.start, hit.end, hit.line], [22, 48, 4]);
  const started = performance.now();
  await h.modal.select(hit);
  const navigationMs = performance.now() - started;
  assert.deepEqual(opened, [
    { type: "markdown", state: { file: "g18.md", mode: "source" }, active: true },
  ]);
  assert.deepEqual(selected, [{ from: { line: 3, ch: 0 }, to: { line: 3, ch: 19 } }]);
  assert.equal(h.modal.closed, true);
  await sessions[0].exited;
  await new Promise((resolve) => setImmediate(resolve));
  h.root = "/other-vault";
  run();
  assert.equal(sessions.length, 1);
  h.root = f.sources;
  run();
  assert.equal(sessions.length, 2);
  dispose();
  await sessions[1].exited;
  run();
  assert.equal(sessions.length, 2);
  assert.deepEqual(
    f.catalog.map((entry) => readFileSync(join(f.sources, entry.id + ".md"))),
    sourceBefore,
  );
  t.diagnostic("PILOT_PREPARATION " + JSON.stringify({ pinned: supportedRuntime(), navigationMs }));
});

test("pilot rejects wrong editor identity/content and changes during asynchronous navigation", async (t) => {
  const f = preparePilot();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const h = hostHarness(f);
  const sessions = [];
  const dispose = registerObservedPilot(h.CaptureModal, h.plugin, f.sources, () => {
    const c = session(t, f.root);
    sessions.push(c);
    return c;
  });
  const run = h.commands[0].callback;
  run();
  h.modal.input.value = "UTF8-ANCHOR";
  const path = join(f.sources, "g18.md");
  const raw = readFileSync(path);
  const scenarios = [
    () => {
      h.leaf.view.file = { path: "g01.md" };
    },
    () => {
      h.editorText = "different editor text";
    },
    () => {
      writeFileSync(path, "changed\n");
    },
    () => {
      h.handlers.get("modify")();
    },
  ];
  for (const change of scenarios) {
    await h.modal.search();
    assert.equal(h.modal.hits.length, 1);
    h.afterOpen = async () => change();
    await h.modal.select(h.modal.hits[0]);
    assert.deepEqual(h.selected, []);
    assert.deepEqual(h.modal.hits, []);
    assert.equal(h.modal.coverage.textContent, "");
    writeFileSync(path, raw);
  }
  await h.modal.search();
  h.afterOpen = async () => dispose();
  await h.modal.select(h.modal.hits[0]);
  assert.deepEqual(h.selected, []);
  assert.equal(h.modal.closed, true);
  await sessions[0].exited;
  run();
  assert.equal(sessions.length, 1);
});

test("pilot rejects wrong scope/root and startup failure without allowing overlapping owners", async (t) => {
  const f = preparePilot();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const h = hostHarness(f);
  let count = 0;
  let c;
  const dispose = registerObservedPilot(h.CaptureModal, h.plugin, f.sources, () => {
    count++;
    if (count === 1) throw Error("private diagnostic");
    c = session(t, f.root, "restricted");
    return c;
  });
  const run = h.commands[0].callback;
  assert.throws(run, /^Error: PILOT_UNAVAILABLE$/u);
  assert.throws(run, /^Error: PILOT_UNAVAILABLE$/u);
  run();
  assert.equal(count, 2);
  await c.exited;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.modal, undefined);
  assert.throws(run, /^Error: PILOT_UNAVAILABLE$/u);
  await c.exited;
  dispose();
});

test("portable pilot CLI stages only a new disabled profile on its qualified pair", (t) => {
  const args = ["tools/pilot-stage.mjs"];
  if (!supportedRuntime()) {
    assert.throws(
      () => execFileSync(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] }),
      /Pilot preparation failed/u,
    );
    return;
  }
  assert.throws(
    () =>
      execFileSync(process.execPath, [...args, "unexpected"], {
        stdio: ["ignore", "pipe", "pipe"],
      }),
    /Pilot preparation failed/u,
  );
  const f = JSON.parse(execFileSync(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] }));
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  assert.match(f.root, /^\/tmp\/okp-child-fixture-[A-Za-z0-9]+$/u);
  assert.deepEqual(
    f.catalog.map((entry) => entry.id),
    ["g01", "g02", "g18", "g99"],
  );
  assert.deepEqual(
    JSON.parse(readFileSync(join(f.sources, ".obsidian", "community-plugins.json"), "utf8")),
    [],
  );
  assert.equal(
    cli(f, "public", { term: "UTF8-ANCHOR", predicate: null, limit: 5 }).hits[0].sourceId,
    "g18",
  );
});

test("index-only revocation during editor opening suppresses selection even with unchanged original", async (t) => {
  const f = preparePilot();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const h = hostHarness(f);
  const c = session(t, f.root);
  registerObservedPilot(h.CaptureModal, h.plugin, f.sources, () => c);
  h.commands[0].callback();
  h.modal.input.value = "UTF8-ANCHOR";
  await h.modal.search();
  const hit = h.modal.hits[0];
  const raw = readFileSync(join(f.sources, "g18.md"));
  h.afterOpen = async () => {
    const writer = persistentFixtureView(f.db, "public");
    try {
      const stage = writer.stage("g18", hit.revision);
      assert.equal(writer.remove("g18", stage.generation), true);
    } finally {
      writer.close();
    }
  };
  await h.modal.select(hit);
  assert.deepEqual(h.selected, []);
  assert.deepEqual(h.modal.hits, []);
  assert.equal(h.modal.status.textContent, "Result unavailable. Search again.");
  assert.deepEqual(readFileSync(join(f.sources, "g18.md")), raw);
  h.modal.close();
  await c.exited;
});

test("trusted runtime preparation rejects unpinned or noncanonical executable inputs", async (t) => {
  const f = preparePilot();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const bad = join(f.root, "bad-node");
  const empty = join(f.root, "empty-node");
  const nonexec = join(f.root, "nonexec-node");
  const large = join(f.root, "large-node");
  const symlink = join(f.root, "node-symlink");
  const hardlink = join(f.root, "node-hardlink");
  writeFileSync(bad, "not the pinned runtime", { mode: 0o700 });
  writeFileSync(empty, "", { mode: 0o700 });
  writeFileSync(nonexec, "not executable", { mode: 0o600 });
  writeFileSync(large, "x", { mode: 0o700 });
  truncateSync(large, 128 * 1024 * 1024 + 1);
  symlinkSync(bad, symlink);
  await assert.rejects(prepareObservedLauncher(f.root, bad), /^Error: INCOMPATIBLE$/u);
  linkSync(bad, hardlink);
  for (const path of [
    undefined,
    "node",
    f.root,
    f.root + "/missing",
    f.root + "/../" + f.root.split("/").at(-1) + "/bad-node",
    bad,
    empty,
    nonexec,
    large,
    symlink,
    hardlink,
  ])
    await assert.rejects(admitPinnedPortableNode(path), /^Error: INCOMPATIBLE$/u);
  await assert.rejects(prepareObservedLauncher("/wrong-root", bad), /^Error: BAD_REQUEST$/u);
});

test("prepared external runtime owns an actual public child, matches CLI and refuses replaced authority", async (t) => {
  const f = preparePilot();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  if (!supportedRuntime()) {
    await assert.rejects(
      prepareObservedLauncher(f.root, process.execPath),
      /^Error: INCOMPATIBLE$/u,
    );
    t.diagnostic("PILOT_LAUNCHER unsupported development runtime refused");
    return;
  }
  const executable = join(f.root, "node-bin");
  copyFileSync(process.execPath, executable);
  const started = performance.now();
  const start = await prepareObservedLauncher(f.root, executable);
  const preparationMs = performance.now() - started;
  const h = hostHarness(f);
  let c;
  const dispose = registerObservedPilot(h.CaptureModal, h.plugin, f.sources, () => {
    c = start();
    t.after(() => c.revoke());
    return c;
  });
  h.commands[0].callback();
  await c.ready;
  assert.equal(c.scope, "public");
  h.modal.input.value = "UTF8-ANCHOR";
  await h.modal.search();
  const query = { term: "UTF8-ANCHOR", predicate: null, limit: 5 };
  assert.deepEqual(h.modal.hits, cli(f, "public", query).hits);
  assert.equal(h.modal.hits[0].sourceId, "g18");
  dispose();
  await c.exited;
  const catalog = join(f.root, "catalog.json");
  renameSync(catalog, catalog + ".old");
  copyFileSync(catalog + ".old", catalog);
  assert.throws(start, /^Error: REVOKED$/u);
  chmodSync(executable, 0o600);
  assert.throws(start, /^Error: INCOMPATIBLE$/u);
  t.diagnostic("PILOT_LAUNCHER pinned external executable " + JSON.stringify({ preparationMs }));
});
