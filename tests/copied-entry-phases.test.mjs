import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import { fixture } from "./support/copied-desktop-fixture.mjs";
import { ItemView, statusHost } from "./support/pilot-host-harness.mjs";
import { loadCoordinator, reconciled, trialClock } from "./support/copied-operational-result.mjs";
import { phaseLimit, validPhases } from "../tools/internal/copied-maintenance-reply.mjs";

const require = createRequire(import.meta.url);
const root = "/pilot/Architecture-Knowledge-Pilot";
const token = "a".repeat(64);
const marker = "OKP_PHASES_V1 ";
const startup = [1, 1, 2, 3, 4, 5, 6, 7, 8, 40, 10, 0, 0, 1, 100, 100, 700];
const warm = [1, 1, 2, 3, 4, 5, 6, 7, 8, 40, 10, 0, 0, 0, 0, 100, 500];

function load(name, replacements, context = {}, suffix = "") {
  const path = require.resolve(`../plugin/desktop/${name}.cjs`);
  const local = createRequire(path);
  const module = { exports: {} };
  runInNewContext(readFileSync(path, "utf8") + suffix, {
    module,
    structuredClone,
    setTimeout,
    clearTimeout,
    console,
    ...context,
    require: (id) => (Object.hasOwn(replacements, id) ? replacements[id] : local(id)),
  });
  return module.exports;
}

function operational(f, state) {
  const clock = trialClock();
  const coordinator = loadCoordinator(load, {
    async reconcileCopiedWindow(current, signal, retire, measure) {
      assert.equal(current, token);
      assert.equal(state.writing, false);
      state.writing = true;
      state.windows.push(Boolean(measure));
      await state.gate?.promise;
      state.writing = false;
      if (state.sample) measure?.(state.sample);
      return {
        token,
        result: { ...reconciled, changes: { ...reconciled.changes, processed: 0, unchanged: 1 } },
      };
    },
  });
  f.operations.pinGeneration = () => f.operations.check;
  const owner = load("copied-operational-owner", {
    "../../tools/internal/copied-maintenance-reply.mjs": clock,
    "./copied-read.cjs": {
      copiedSnapshot: () => ({
        proof: { root, token, observed: token },
        grant: { stamp: "fixed" },
      }),
      bindCopiedRead: async () => ({ operations: f.operations, start: async () => f.session }),
    },
    "./copied-operational-receipt.cjs": {
      createCopiedOperationalReceipt: () => ({
        readReceipt() {
          if (state.denied) throw Error("private");
          return token;
        },
        pinReceipt: () => token,
        publishReceipt: () => {},
      }),
    },
    "./copied-index-coordinator.cjs": coordinator,
    "../../tools/fixture-inventory.mjs": { unchanged: assert.equal },
  });
  return {
    ...owner,
    async createCopiedOperationalOwner(...args) {
      state.owners++;
      state.sink = args[3];
      state.owner = await owner.createCopiedOperationalOwner(...args);
      return state.owner;
    },
  };
}

function installed(t, selector, mode = {}) {
  const f = fixture(t, "Exact copied note", "Note.md", "./okp-entry-");
  const { host } = f;
  const state = { windows: [], owners: 0, writing: false, sample: startup.slice(1, 11) };
  const env = { OKP_COPIED_READ_ONLY: "1", OKP_COPIED_OPERATIONAL: "1", ...mode };
  if (selector !== undefined) env.OKP_COPIED_PHASE_TRIAL = selector;
  const status = statusHost("okp-index-status");
  const search = statusHost("okp-search");
  class SearchView extends ItemView {
    contentEl = new host.CaptureModal().contentEl;
  }
  const payload = {
    "tools/internal/portable-markdown-pilot.mjs": {
      bindOrdinaryMarkdownPilot: () => ({ operations: { close() {} } }),
    },
    "plugin/desktop/index-status.cjs": {
      registerDesktopStatusPilot() {
        state.ordinary = true;
        return { dispose() {} };
      },
    },
    "plugin/desktop/copied-operational-owner.cjs": operational(f, state),
    "plugin/desktop/copied-index-controls.cjs": require("../plugin/desktop/copied-index-controls.cjs"),
    "plugin/desktop/copied-search-view.cjs": require("../plugin/desktop/copied-search-view.cjs"),
    "tools/internal/copied-maintenance-reply.mjs": { phaseLimit, validPhases },
  };
  class FileSystemAdapter {
    getBasePath() {
      return root;
    }
  }
  const api = {
    Plugin: class {},
    FileSystemAdapter,
    ItemView: SearchView,
    Modal: host.CaptureModal,
    Notice: host.Notice,
    apiVersion: "1.16.2",
  };
  const prefix = root + "/.obsidian/plugins/okp-basic-search/payload/";
  const timers = new Map();
  const Plugin = load(
    "entry",
    {
      obsidian: api,
      "node:fs": {
        lstatSync: () => ({ isDirectory: () => true, uid: 1, mode: 0o700 }),
        realpathSync: (path) => path,
      },
      ...Object.fromEntries(Object.entries(payload).map(([id, value]) => [prefix + id, value])),
    },
    {
      process: { env, type: "renderer", platform: "linux", arch: "x64", getuid: () => 1 },
      setTimeout(callback, delay) {
        timers.set(callback, delay);
        return callback;
      },
      clearTimeout(callback) {
        timers.delete(callback);
      },
    },
    '\nmodule.exports = module.exports.createDesktopPlugin(require("obsidian"));\n',
  );
  const plugin = Object.assign(new Plugin(), host.plugin, {
    manifest: { id: "okp-basic-search", dir: ".obsidian/plugins/okp-basic-search" },
    addStatusBarItem: status.plugin.addStatusBarItem,
    registerView(type, create) {
      (type === "okp-search" ? search : status).plugin.registerView(type, create);
    },
    addRibbonIcon: () => ({ remove() {} }),
  });
  const { vault, workspace } = plugin.app;
  vault.adapter = new FileSystemAdapter();
  vault.offref = (ref) => host.handlers.delete(ref);
  const sidebar = search.plugin.app.workspace;
  workspace.getLeavesOfType = sidebar.getLeavesOfType;
  workspace.getLeftLeaf = sidebar.getRightLeaf;
  workspace.revealLeaf = sidebar.revealLeaf;
  const command = (id) => host.commands.find((item) => item.id === id);
  async function plan(action) {
    assert.equal(command(action + "-okp-index").checkCallback(false), true);
    await turn();
    assert.equal(state.owner.snapshot().phase, "reconciled");
    assert.match(status.item.textContent, /Reconciled/u);
  }
  async function dispose() {
    state.gate?.resolve();
    plugin.onunload();
    assert.equal(timers.size, 0);
    await plugin.retirement;
    assert.equal(host.handlers.size, 0);
  }
  t.after(dispose);
  return { plugin, host, state, command, plan, dispose, f, search, env, timers };
}

test("the launch selector cannot enroll ordinary Markdown or bypass copied admission", async (t) => {
  const ordinary = installed(t, "startup", {
    OKP_COPIED_READ_ONLY: undefined,
    OKP_COPIED_OPERATIONAL: undefined,
  });
  await ordinary.plugin.onload();
  assert.equal(ordinary.state.ordinary, true);
  assert.equal(ordinary.state.owners, 0);
  assert.deepEqual(ordinary.host.notices, []);
  const denied = installed(t, "warm", { OKP_COPIED_READ_ONLY: undefined });
  await assert.rejects(denied.plugin.onload(), /HOST_NOT_ADMITTED/u);
  assert.equal(denied.state.owners, 0);
  assert.deepEqual(denied.host.notices, []);
});

test("a selector introduced while waiting for layout stays off", async (t) => {
  const { plugin, env, state, plan, host } = installed(t);
  let ready;
  plugin.app.workspace.layoutReady = false;
  plugin.app.workspace.onLayoutReady = (callback) => {
    ready = callback;
  };
  await plugin.onload();
  env.OKP_COPIED_PHASE_TRIAL = "startup";
  ready();
  await turn();
  await plan("resume");
  assert.deepEqual(state.windows, [false]);
  assert.deepEqual(host.notices, []);
});

for (const selector of [undefined, "", "WARM", "startup ", "unknown", "startup", "warm"]) {
  test("installed copied entry selects one plan for " + JSON.stringify(selector), async (t) => {
    const { plugin, host, state, plan, dispose, timers } = installed(t, selector);
    await plugin.onload();
    assert.equal(host.handlers.size, 4);
    assert.equal(host.commands.length, 5);
    await plan("resume");
    assert.equal(
      typeof state.sink,
      selector === "startup" || selector === "warm" ? "function" : "undefined",
    );
    const messages = () => host.notices.map((notice) => notice.text);
    const cold = marker + JSON.stringify(startup);
    assert.deepEqual(messages(), selector === "startup" ? [cold] : []);
    await plan("start");
    await plan("start");
    assert.equal(state.owners, 1);
    assert.deepEqual(state.windows, [selector === "startup", selector === "warm", false]);
    assert.deepEqual(
      messages(),
      selector === "warm" ? [marker + JSON.stringify(warm)] : selector === "startup" ? [cold] : [],
    );
    assert.ok(host.notices.every((notice) => notice.duration === 60000));
    assert.deepEqual(
      [...timers.values()],
      host.notices.map(() => 60000),
    );
    await dispose();
    assert.ok(host.notices.every((notice) => notice.hidden));
  });
}

test("the entry expires a persistent Notice once and rejects later deliveries", async (t) => {
  const { plugin, host, state, plan, timers, dispose } = installed(t, "startup");
  await plugin.onload();
  await plan("resume");
  const [notice] = host.notices;
  assert.equal(notice.hidden, false);
  let hides = 0;
  notice.hide = () => {
    hides++;
    notice.hidden = true;
  };
  assert.deepEqual([...timers.values()], [60000]);
  const [expire] = timers.keys();
  expire();
  assert.equal(notice.hidden, true);
  assert.equal(timers.size, 0);
  state.sink(warm);
  await plan("start");
  await dispose();
  assert.equal(host.notices.length, 1);
  assert.equal(hides, 1);
});

for (const selector of [undefined, "startup", "warm"]) {
  test("ordinary search and navigation with " + (selector ?? "default"), async (t) => {
    const { plugin, host, plan, command, f, dispose, search, state, timers } = installed(
      t,
      selector,
    );
    if (selector === "startup")
      host.Notice.beforeShow = () => {
        throw Error("private");
      };
    if (selector === "warm")
      host.Notice.prototype.hide = () => {
        throw Error("private");
      };
    await plugin.onload();
    await plan("resume");
    await command("copied-read-only-search").callback();
    await turn();
    const modal = search.panel.surface;
    if (selector === "warm") {
      state.gate = Promise.withResolvers();
      command("start-okp-index").checkCallback(false);
      await turn();
      assert.equal(state.owner.snapshot().phase, "discovering");
    }
    modal.input.value = "copied";
    await modal.search();
    assert.equal(modal.hits.length, 1);
    await modal.select(modal.hits[0]);
    assert.equal(host.selected.length, 1);
    if (selector === "warm") {
      state.gate.resolve();
      await turn();
      assert.equal(state.owner.snapshot().phase, "reconciled");
      assert.equal(host.notices[0].text, marker + JSON.stringify(warm));
      const [expire] = timers.keys();
      expire();
    } else assert.deepEqual(host.notices, []);
    state.sink?.(startup);
    assert.equal(host.notices.length, selector === "warm" ? 1 : 0);
    assert.equal(timers.size, 0);
    await dispose();
    assert.equal(f.revoked(), 1);
    assert.equal(search.panel, undefined);
  });
}

test("unload during Notice creation clears the surface and retires the owner", async (t) => {
  const { plugin, host, command, state, timers } = installed(t, "startup");
  await plugin.onload();
  host.Notice.afterShow = () => plugin.onunload();
  command("resume-okp-index").checkCallback(false);
  await turn();
  await plugin.retirement;
  assert.equal(host.notices[0].hidden, true);
  assert.equal(timers.size, 0);
  assert.equal(state.owners, 1);
  assert.equal(host.handlers.size, 0);
});

for (const sample of [
  undefined,
  [1, 2],
  [...startup.slice(1, 10), phaseLimit + 1],
  [...startup.slice(1, 9), 1, 10],
]) {
  test("no Notice for missing or invalid window " + JSON.stringify(sample), async (t) => {
    const { plugin, state, plan, host } = installed(t, "startup");
    state.sample = sample;
    await plugin.onload();
    await plan("resume");
    await plan("start");
    assert.deepEqual(host.notices, []);
    assert.deepEqual(state.windows, [true, false]);
  });
}

test("failed admission and unload during a plan suppress delivery", async (t) => {
  const failed = installed(t, "startup");
  failed.state.denied = true;
  await assert.rejects(failed.plugin.onload(), /LOCAL_PILOT_UNAVAILABLE/u);
  assert.equal(failed.host.handlers.size, 0);
  assert.deepEqual(failed.host.notices, []);
  const pending = installed(t, "startup");
  await pending.plugin.onload();
  pending.state.gate = Promise.withResolvers();
  pending.command("resume-okp-index").checkCallback(false);
  await turn();
  assert.equal(pending.state.writing, true);
  pending.plugin.onunload();
  await pending.dispose();
  assert.deepEqual(pending.host.notices, []);
});
