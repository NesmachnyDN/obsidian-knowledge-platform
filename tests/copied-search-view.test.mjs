import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import viewApi from "../plugin/desktop/copied-search-view.cjs";
import observedModal from "../plugin/synthetic/observed-search-modal.cjs";
import { BATCHED_PDF_PROFILE } from "../core/extraction-profile.mjs";
import { ItemView, statusHost } from "./support/pilot-host-harness.mjs";
import statusApi from "../plugin/desktop/index-status.cjs";
import { setImmediate as turn } from "node:timers/promises";
import { fixture } from "./support/copied-desktop-fixture.mjs";

const { registerCopiedDesktopSearch, VIEW_TYPE } = viewApi;

function sidebarHosts(plugin, CaptureModal) {
  const h = statusHost(VIEW_TYPE);
  const workspace = h.plugin.app.workspace;
  const right = statusHost(statusApi.VIEW_TYPE);
  const rightWorkspace = right.plugin.app.workspace;
  Object.assign(plugin.app.workspace, {
    getLeavesOfType: (type) =>
      type === VIEW_TYPE ? workspace.getLeavesOfType(type) : rightWorkspace.getLeavesOfType(type),
    getLeftLeaf: workspace.getRightLeaf,
    getRightLeaf: rightWorkspace.getRightLeaf,
    revealLeaf: (leaf) =>
      leaf.getViewState().type === VIEW_TYPE
        ? workspace.revealLeaf(leaf)
        : rightWorkspace.revealLeaf(leaf),
  });
  plugin.registerView = (type, factory) =>
    type === VIEW_TYPE
      ? h.plugin.registerView(type, factory)
      : right.plugin.registerView(type, factory);
  plugin.addStatusBarItem = right.plugin.addStatusBarItem;
  plugin.addRibbonIcon = () => ({ remove() {} });
  const events = new Map();
  plugin.app.vault.on = (event, callback) => {
    events.set(event, callback);
    return event;
  };
  plugin.app.vault.offref = (event) => events.delete(event);
  plugin.registerEvent = () => {};
  class SearchItemView extends ItemView {
    contentEl = new CaptureModal().contentEl;
  }
  return { h, right, events, SearchItemView };
}

function operationalSidebars(t) {
  const f = fixture(t);
  const { plugin, commands, CaptureModal } = f.host;
  const { h, right, events, SearchItemView } = sidebarHosts(plugin, CaptureModal);
  const subscribers = new Set();
  let phase = "idle";
  let reader = f.register(undefined, { callbacks: false });
  const replacements = [];
  const owner = {
    snapshot: () => ({ phase, aggregate: null }),
    subscribe(callback) {
      subscribers.add(callback);
      return () => subscribers.delete(callback);
    },
    checkAdmission: () => phase !== "indexing" && reader.checkAdmission(),
    searchIn: (Surface) => reader.searchIn(Surface),
    async start() {
      phase = "indexing";
      const retired = reader.dispose();
      for (const callback of subscribers) callback();
      await retired;
      const next = fixture(t, "New verified note");
      replacements.push(t.mock.method(next.session, "search"));
      reader = next.register(undefined, { callbacks: false });
      phase = "reconciled";
      for (const callback of subscribers) callback();
    },
    notify(event, path) {
      if (event === "modify" && path === "Note.md") return this.start();
    },
    dispose: () => reader.dispose(),
  };
  const queries = t.mock.method(f.session, "search");
  const starts = t.mock.method(owner, "start");
  const registerOwner = t.mock.fn(() => owner);
  const desktop = registerCopiedDesktopSearch(SearchItemView, plugin, registerOwner, true);
  t.after(desktop.dispose);
  const setPhase = (next) => {
    phase = next;
  };
  const command = (id) => commands.find((item) => item.id === id);
  const ids = commands.map(({ id }) => id);
  assert.deepEqual(ids, [
    "open-okp-search",
    "copied-read-only-search",
    "start-okp-index",
    "pause-okp-index",
    "resume-okp-index",
  ]);
  const open = command("open-okp-search").callback;
  const legacy = command("copied-read-only-search").callback;
  const startCommand = command("start-okp-index").checkCallback;
  const pauseCommand = command("pause-okp-index").checkCallback;
  const resumeCommand = command("resume-okp-index").checkCallback;
  assert.equal(startCommand(true), true);
  assert.equal(pauseCommand(false), false);
  assert.equal(resumeCommand(true), true);
  setPhase("pausing");
  const cancel = t.mock.fn(async () => {
    setPhase("indexing");
  });
  owner.resume = cancel;
  assert.equal(resumeCommand(true), true);
  assert.equal(cancel.mock.callCount(), 0);
  assert.equal(pauseCommand(true), false);
  assert.equal(resumeCommand(false), true);
  assert.equal(cancel.mock.callCount(), 1);
  assert.equal(pauseCommand(true), true);
  setPhase("finalizing");
  assert.equal(resumeCommand(true), false);
  assert.equal(resumeCommand(false), false);
  assert.equal(cancel.mock.callCount(), 1);
  setPhase("retryable");
  assert.equal(startCommand(true), false);
  assert.equal(pauseCommand(true), false);
  assert.equal(resumeCommand(true), true);
  setPhase("idle");
  return {
    f,
    plugin,
    commands,
    ids,
    open,
    legacy,
    startCommand,
    pauseCommand,
    resumeCommand,
    h,
    right,
    events,
    subscribers,
    owner,
    queries,
    starts,
    replacements,
    registerOwner,
    desktop,
    setPhase,
  };
}

test("right index controls survive verified search retirement and rebind on the left", async (t) => {
  const {
    f,
    plugin,
    commands,
    ids,
    open,
    legacy,
    startCommand,
    pauseCommand,
    resumeCommand,
    h,
    right,
    events,
    subscribers,
    owner,
    queries,
    starts,
    replacements,
    registerOwner,
    desktop,
    setPhase,
  } = operationalSidebars(t);
  assert.equal(right.items.length, 1);
  assert.equal(right.created, 0);
  assert.equal(h.created, 0);
  right.item.listeners.get("click")();
  await turn();
  assert.equal(right.created, 1);
  assert.equal(h.created, 0);
  assert.match(right.item.textContent, /Index ready to start/u);

  const leaf = plugin.app.workspace.getLeftLeaf(false);
  await leaf.setViewState({ type: VIEW_TYPE, active: false });
  await turn();
  const restored = h.panel.surface;
  assert.ok(restored?.input && restored.filter.key);
  assert.ok(!restored.input.focused);
  assert.doesNotMatch(h.panel.contentEl.textContent, /Open OKP Search/u);
  assert.equal(f.starts(), 1);
  assert.equal(queries.mock.callCount(), 0);
  assert.equal(starts.mock.callCount(), 0);
  await legacy();
  assert.equal(h.panel.surface, restored);
  assert.equal(f.starts(), 1);
  assert.equal(restored.input.focused, true);
  const search = h.panel.contentEl;
  assert.equal(h.panel.indexControls, undefined);
  assert.doesNotMatch(search.textContent, /Index status|Start reconciliation|Pause after window/u);
  assert.equal(subscribers.size, 2);
  const group = right.panel.contentEl.children[0].children[0];
  const [progress, actions] = group.children;
  assert.equal(progress.tag, "progress");
  const [start, pause, resume] = actions.children;
  assert.equal(start.textContent, "Start / resume reconciliation");
  assert.equal(pause.textContent, "Pause after window");
  assert.equal(resume.textContent, "Resume");
  const surface = h.panel.surface;
  assert.equal(surface.contentEl, search);
  surface.input.value = "copied";
  await surface.search();
  assert.match(search.textContent, /Exact copied note/u);
  const running = start.handlers.click();
  assert.equal(progress.hidden, false);
  assert.equal(pause.disabled, false);
  assert.equal(h.panel.surface, undefined);
  assert.deepEqual(surface.hits, []);
  assert.doesNotMatch(search.textContent, /Exact copied note|Open OKP Search/u);
  assert.match(search.textContent, /Reconciling · search temporarily paused/u);
  await running;
  assert.equal(surface.closed, true);
  assert.doesNotMatch(search.textContent, /Exact copied note/u);
  assert.equal(progress.hidden, true);
  assert.match(right.item.textContent, /Coverage unavailable/u);
  assert.doesNotMatch(search.textContent, /Reconciled|Index status/u);
  await turn();
  assert.ok(h.panel.surface?.filter.key);
  assert.ok(!h.panel.surface.input.focused);
  assert.equal(h.panel.surface.results.children.length, 0);
  assert.equal(queries.mock.callCount(), 1);
  assert.equal(replacements[0].mock.callCount(), 0);
  assert.equal(starts.mock.callCount(), 1);
  await open();
  assert.notEqual(h.panel.surface, surface);
  assert.equal(h.panel.surface.contentEl, search);
  assert.equal(right.panel.contentEl.children[0].children[0].children[1].children[0], start);
  await legacy();
  assert.equal(commands.length, ids.length);
  assert.equal(events.size, 4);
  const paused = Promise.withResolvers();
  const resumed = Promise.withResolvers();
  owner.pause = async () => {
    setPhase("paused");
    paused.resolve();
  };
  owner.resume = async () => {
    setPhase("reconciled");
    resumed.resolve();
  };
  assert.equal(startCommand(false), true);
  assert.equal(starts.mock.callCount(), 2);
  assert.equal(startCommand(false), false);
  assert.equal(pauseCommand(false), true);
  await paused.promise;
  assert.equal(resumeCommand(false), true);
  await resumed.promise;
  await starts.mock.calls[1].result;
  await events.get("modify")({ path: "Note.md" });
  await turn();
  assert.ok(h.panel.surface?.input);
  assert.equal(h.panel.indexControls, undefined);
  assert.equal(registerOwner.mock.callCount(), 1);
  const retained = start.handlers.click;
  await desktop.dispose();
  await retained();
  assert.equal(events.size, 0);
  assert.equal(subscribers.size, 0);
  assert.equal(right.item.removed, true);
  assert.equal(right.panel, undefined);
  assert.equal(start.handlers.click, undefined);
  assert.equal(startCommand(false), false);
  assert.equal(pauseCommand(false), false);
  assert.equal(resumeCommand(false), false);
  await legacy();
  await open();
  assert.equal(h.panel, undefined);
  assert.equal(starts.mock.callCount(), 3);
});

test("operational entry waits for layout and registers one command set through unload", async () => {
  const require = createRequire(import.meta.url);
  const module = { exports: {} };
  const root = "/pilot/Architecture-Knowledge-Pilot";
  const env = { OKP_COPIED_READ_ONLY: "1", OKP_COPIED_OPERATIONAL: "1" };
  const calls = [];
  const commands = [];
  const owner = {
    snapshot: () => ({ phase: "idle" }),
    start: async () => calls.push("start"),
    dispose: async () => calls.push("dispose"),
  };
  const ready = Promise.withResolvers();
  const payload = {
    "copied-operational-owner.cjs": {
      visiblePath: () => true,
      createCopiedOperationalOwner: async () => owner,
    },
    "copied-search-view.cjs": viewApi,
    "copied-index-controls.cjs": require("../plugin/desktop/copied-index-controls.cjs"),
  };
  runInNewContext(readFileSync(require.resolve("../plugin/desktop/entry.cjs"), "utf8"), {
    module,
    console,
    process: { env, type: "renderer", platform: "linux", arch: "x64", getuid: () => 1 },
    require(id) {
      if (id === "node:fs")
        return {
          lstatSync: () => ({ isDirectory: () => true, uid: 1, mode: 0o700 }),
          realpathSync: (path) => path,
        };
      if (id.startsWith(`${root}/.obsidian/plugins/okp-basic-search/payload/plugin/desktop/`))
        return payload[id.split("/").at(-1)];
      return require(id);
    },
  });
  class FileSystemAdapter {
    getBasePath() {
      return root;
    }
  }
  const Plugin = module.exports.createDesktopPlugin({
    Plugin: class {},
    FileSystemAdapter,
    ItemView,
    apiVersion: "1.16.2",
  });
  const plugin = new Plugin();
  const events = new Map();
  let layout;
  plugin.manifest = { id: "okp-basic-search", dir: ".obsidian/plugins/okp-basic-search" };
  plugin.app = {
    vault: {
      adapter: new FileSystemAdapter(),
      configDir: ".obsidian",
      on(event, callback) {
        events.set(event, callback);
        return event;
      },
      offref: (event) => events.delete(event),
    },
    workspace: {
      layoutReady: false,
      onLayoutReady: (callback) => (layout = callback),
      getLeavesOfType: () => [],
    },
  };
  plugin.registerEvent = () => {};
  plugin.registerView = () => {};
  plugin.addCommand = (command) => commands.push(command);
  plugin.addRibbonIcon = () => {
    ready.resolve();
    return { remove() {} };
  };
  await plugin.onload();
  assert.equal(commands.length, 0);
  layout();
  layout();
  await ready.promise;
  assert.equal(events.size, 4);
  assert.equal(commands.length, 5);
  assert.equal(new Set(commands.map(({ id }) => id)).size, 5);
  const start = commands.find(({ id }) => id === "start-okp-index").checkCallback;
  assert.equal(start(false), true);
  plugin.onunload();
  await plugin.retirement;
  assert.equal(start(false), false);
  assert.equal(events.size, 0);
  assert.deepEqual(calls, ["start", "dispose"]);
});

function harness(t, failFirst = false) {
  const h = statusHost(VIEW_TYPE);
  const { plugin } = h;
  const commands = [];
  let ribbon,
    starts = 0,
    closed = 0,
    disposed = 0,
    focus = 0,
    surface;
  plugin.app.workspace.getLeftLeaf = plugin.app.workspace.getRightLeaf;
  plugin.addCommand = (command) => commands.push(command);
  plugin.addRibbonIcon = (icon, label, callback) => {
    ribbon = {
      icon,
      label,
      callback,
      removed: false,
      remove() {
        this.removed = true;
      },
    };
    return ribbon;
  };
  const registration = registerCopiedDesktopSearch(ItemView, plugin, () => ({
    checkAdmission: () => true,
    async searchIn(Surface) {
      starts++;
      if (failFirst && starts === 1) throw Error("private detail");
      surface = new (class extends Surface {
        input = {
          focus() {
            focus++;
          },
        };
        onOpen() {
          this.contentEl.createEl("p", { text: "controller content" });
        }
        onClose() {
          closed++;
          this.contentEl.empty();
        }
      })();
      surface.open();
    },
    dispose() {
      disposed++;
      surface?.close();
    },
  }));
  t.after(registration.dispose);
  return { h, ribbon, commands, registration, counts: () => ({ starts, closed, disposed, focus }) };
}

test("command and search ribbon share one native leaf and focus existing controller", async (t) => {
  const { h, ribbon, commands, counts, registration } = harness(t);
  assert.equal(commands[0].id, "open-okp-search");
  assert.equal(ribbon.label, "OKP Search");
  assert.equal(ribbon.icon, "search");
  await Promise.all([commands[0].callback(), ribbon.callback(), commands[0].callback()]);
  assert.equal(h.plugin.app.workspace.getLeavesOfType(VIEW_TYPE).length, 1);
  assert.equal(counts().starts, 1);
  await ribbon.callback();
  assert.equal(counts().starts, 1);
  assert.equal(counts().focus, 2);
  const [leaf] = h.plugin.app.workspace.getLeavesOfType(VIEW_TYPE);
  assert.equal(leaf.view.getDisplayText(), "OKP Search");
  assert.equal(leaf.view.contentEl.children[0].textContent, "controller content");
  leaf.detach();
  assert.equal(counts().closed, 1);
  await commands[0].callback();
  assert.equal(counts().starts, 2);
  registration.dispose();
  assert.equal(counts().closed, 2);
  assert.equal(ribbon.removed, true);
  assert.equal(h.plugin.app.workspace.getLeavesOfType(VIEW_TYPE).length, 0);
  await commands[0].callback();
  assert.equal(counts().starts, 2);
});

function registerAccessLossView(ItemView, f, operational) {
  const { plugin } = f.host;
  if (!operational) return registerCopiedDesktopSearch(ItemView, plugin, () => f.register());
  const reader = f.register(undefined, { callbacks: false });
  let phase = "idle";
  const owner = {
    ...reader,
    snapshot: () => ({ phase, aggregate: null }),
    subscribe: () => () => {},
    checkAdmission() {
      if (reader.checkAdmission()) return true;
      phase = "unavailable";
      return false;
    },
  };
  return registerCopiedDesktopSearch(ItemView, plugin, () => owner, true, false);
}

for (const entry of ["command", "ribbon", "operational command", "operational ribbon", "legacy"]) {
  const operational = entry !== "command" && entry !== "ribbon";
  for (const timing of ["before reveal", "during reveal", "during rejected reveal"]) {
    test(`native ${entry} withdraws retained hits on silent access loss ${timing}`, async (t) => {
      const f = fixture(t);
      const { plugin, commands, CaptureModal } = f.host;
      const h = statusHost(VIEW_TYPE);
      const workspace = h.plugin.app.workspace;
      Object.assign(plugin.app.workspace, workspace, { getLeftLeaf: workspace.getRightLeaf });
      plugin.registerView = h.plugin.registerView;
      let ribbon;
      plugin.addRibbonIcon = (icon, label, callback) => {
        ribbon = callback;
        return { remove() {} };
      };
      class SearchItemView extends ItemView {
        contentEl = new CaptureModal().contentEl;
      }
      const desktop = registerAccessLossView(SearchItemView, f, operational);
      t.after(desktop.dispose);
      const command = commands.find(({ id }) => id === "open-okp-search").callback;
      await command();
      const { surface } = h.panel;
      surface.input.value = "copied";
      await surface.search();
      assert.equal(surface.hits.length, 1);
      assert.match(h.panel.contentEl.textContent, /Exact copied note/u);
      const focus = t.mock.method(surface.input, "focus");
      const loseAccess = () => {
        f.host.root = "/pilot/Copy/Notes";
        if (timing === "during rejected reveal") throw Error("Reveal failed");
      };
      const activate = entry.endsWith("ribbon")
        ? ribbon
        : entry === "legacy"
          ? commands.find(({ id }) => id === "copied-read-only-search").callback
          : command;
      const beforeReveal = timing === "before reveal";
      const release = Promise.withResolvers();
      let observed;
      if (beforeReveal) {
        loseAccess();
        h.beforeReveal = async () => {
          observed = {
            closed: surface.closed,
            hits: [...surface.hits],
            text: h.panel.contentEl.textContent,
          };
          await release.promise;
        };
      } else h.beforeReveal = loseAccess;

      const activation = activate();
      if (beforeReveal) {
        await new Promise((resolve) => setImmediate(resolve));
        release.resolve();
      }
      await activation;
      assert.equal(h.revealed, beforeReveal && !operational ? 1 : 2);
      if (beforeReveal && operational) {
        assert.equal(observed.closed, true);
        assert.deepEqual(observed.hits, []);
        assert.doesNotMatch(observed.text, /Exact copied note/u);
        assert.match(observed.text, /OKP search is unavailable/u);
        assert.doesNotMatch(observed.text, /Index unavailable|Pause after window/u);
      } else if (beforeReveal) assert.equal(observed, undefined);
      assert.equal(focus.mock.callCount(), 0);
      assert.equal(surface.closed, true);
      assert.deepEqual(surface.hits, []);
      assert.doesNotMatch(h.panel.contentEl.textContent, /Exact copied note/u);
      assert.equal(f.revoked(), 1);
      await f.session.exited;

      h.beforeReveal = async () => {};
      f.host.root = f.operations.vault;
      await command();
      await ribbon();
      assert.equal(f.starts(), 1);
      assert.equal(f.revoked(), 1);
      assert.equal(h.panel.surface, undefined);
    });
  }
}

for (const [status, message] of [
  ["requested", "PDF request sent. Display unconfirmed."],
  ["accepted", "Obsidian accepted the PDF request. Display unconfirmed."],
]) {
  test(`copied PDF ${status} keeps sidebar results and closes the legacy modal`, async (t) => {
    for (const persistent of [true, false]) {
      const f = fixture(t, "Exact copied text", "Note.pdf");
      const { host, session, operations } = f;
      const search = session.search;
      const hit = {
        sourcePath: "Note.pdf",
        profile: BATCHED_PDF_PROFILE,
        locator: { page: 2, line: 1 },
        excerpt: "Exact copied text",
      };
      session.search = async () => ({ ...(await search()), hits: [hit] });
      session.pinFile = operations.pinFile;
      class Surface extends host.CaptureModal {
        persistent = persistent;
      }
      const modal = observedModal.createObservedSearchModal(
        Surface,
        host.plugin.app,
        session,
        async () => ({ kind: "native-pdf-handoff", status }),
        () => {},
        undefined,
        () => true,
      );
      modal.open();
      t.after(() => modal.close());
      modal.input.value = "copied";
      await modal.search();
      assert.deepEqual(modal.hits, [hit]);
      await modal.select(hit);
      assert.equal(modal.closed, !persistent);
      assert.equal(f.revoked(), persistent ? 0 : 1);
      if (persistent) {
        assert.equal(modal.status.textContent, message);
        assert.deepEqual(modal.hits, [hit]);
        assert.equal(modal.results.children.length, 1);
      } else {
        assert.deepEqual(modal.hits, []);
      }
    }
  });
}

test("unload during native leaf creation fences delayed activation and detaches owned leaf", async (t) => {
  const { h, commands, counts, registration } = harness(t);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  h.beforeState = async () => {
    entered.resolve();
    await release.promise;
  };
  const activation = commands[0].callback();
  await entered.promise;
  registration.dispose();
  release.resolve();
  await activation;
  assert.equal(counts().starts, 0);
  assert.equal(counts().disposed, 1);
  assert.equal(h.plugin.app.workspace.getLeavesOfType(VIEW_TYPE).length, 0);
});

function delayedSearch(t) {
  const f = fixture(t);
  const { plugin, commands, CaptureModal } = f.host;
  plugin.okpLocale = "ru";
  const { h, SearchItemView } = sidebarHosts(plugin, CaptureModal);
  const listeners = new Set();
  let phase = "paused";
  const change = (next) => {
    phase = next;
    for (const listener of listeners) listener();
  };
  const gates = Array.from({ length: 3 }, () => Promise.withResolvers());
  const owner = {
    snapshot: () => ({ phase, dirty: phase === "paused" }),
    start: t.mock.fn(),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    checkAdmission: () => phase === "reconciled",
    searchIn: t.mock.fn(async (Surface) => {
      const gate = gates.shift();
      await gate.promise;
      new (class extends Surface {
        input = { focus: t.mock.fn() };
        search = t.mock.fn();
        onOpen() {
          this.contentEl.createEl("p", { text: "mounted" });
        }
        onClose() {
          this.contentEl.empty();
        }
      })().open();
    }),
    dispose() {},
  };
  const desktop = registerCopiedDesktopSearch(SearchItemView, plugin, () => owner, true);
  t.after(desktop.dispose);
  return { plugin, commands, h, listeners, change, gates, owner };
}

for (const interruption of ["retirement", "close and reopen"]) {
  async function replaceConnection(view, change) {
    if (interruption === "retirement") {
      change("indexing");
      assert.match(view.contentEl.textContent, /поиск временно приостановлен/u);
      change("reconciled");
    } else {
      await view.onClose();
      await view.onOpen();
    }
  }

  for (const outcome of ["rejected", "resolved"]) {
    test(`${outcome} reveal preserves the pending replacement after ${interruption}`, async (t) => {
      const { plugin, commands, h, change, gates, owner } = delayedSearch(t);
      const [old, replacement] = gates;
      const open = commands.find(({ id }) => id === "open-okp-search").callback;
      const leaf = plugin.app.workspace.getLeftLeaf(false);
      await leaf.setViewState({ type: VIEW_TYPE, active: false });
      change("reconciled");
      old.resolve();
      await turn();
      const view = h.panel;
      assert.ok(view.surface);
      const reveal = Promise.withResolvers();
      h.beforeReveal = () => reveal.promise;
      const activation = open();
      await turn();
      assert.equal(h.revealed, 1);
      await replaceConnection(view, change);
      assert.equal(owner.searchIn.mock.callCount(), 2);
      assert.equal(view.surface, undefined);
      const connecting = view.contentEl.textContent;
      if (outcome === "rejected") reveal.reject(Error("Reveal failed"));
      else reveal.resolve();
      await turn();
      assert.equal(view.contentEl.textContent, connecting);
      replacement.resolve();
      await activation;
      await turn();
      const surface = view.surface;
      assert.equal(view.contentEl.textContent, "mounted");
      assert.equal(surface.input.focus.mock.callCount(), 0);
      assert.equal(surface.search.mock.callCount(), 0);
      assert.equal(owner.start.mock.callCount(), 0);
      h.beforeReveal = async () => {};
      await open();
      assert.equal(surface.input.focus.mock.callCount(), 1);
      assert.equal(owner.searchIn.mock.callCount(), 2);
    });
  }

  test(`stale activation leaves the replacement unfocused after ${interruption}`, async (t) => {
    const { plugin, commands, h, change, gates, owner } = delayedSearch(t);
    const [old, replacement] = gates;
    const open = commands.find(({ id }) => id === "open-okp-search").callback;
    const leaf = plugin.app.workspace.getLeftLeaf(false);
    await leaf.setViewState({ type: VIEW_TYPE, active: false });
    change("reconciled");
    const activation = open();
    await turn();
    const view = h.panel;
    assert.equal(owner.searchIn.mock.callCount(), 1);
    assert.equal(view.surface, undefined);
    await replaceConnection(view, change);
    assert.equal(owner.searchIn.mock.callCount(), 2);
    replacement.resolve();
    await turn();
    const surface = view.surface;
    assert.equal(surface.input.focus.mock.callCount(), 0);
    old.resolve();
    await activation;
    assert.equal(view.surface, surface);
    assert.equal(surface.input.focus.mock.callCount(), 0);
    assert.equal(surface.search.mock.callCount(), 0);
    assert.equal(owner.start.mock.callCount(), 0);
    await open();
    assert.equal(surface.input.focus.mock.callCount(), 1);
    assert.equal(owner.searchIn.mock.callCount(), 2);
  });
}

test("restored Russian leaf waits for admission and fences late mounts across retirement and close", async (t) => {
  const { plugin, commands, h, listeners, change, gates, owner } = delayedSearch(t);
  const leaf = plugin.app.workspace.getLeftLeaf(false);
  await leaf.setViewState({ type: VIEW_TYPE, active: false });
  assert.match(
    h.panel.contentEl.textContent,
    /Поиск недоступен. Возобновите сверку, чтобы проверить индекс/u,
  );
  assert.equal(owner.searchIn.mock.callCount(), 0);
  const [old, ready, closed] = gates;
  change("reconciled");
  await turn();
  change("indexing");
  change("reconciled");
  const reveal = Promise.withResolvers();
  h.beforeReveal = () => reveal.promise;
  const activation = commands[0].callback();
  await turn();
  assert.equal(h.revealed, 1);
  assert.equal(owner.searchIn.mock.callCount(), 2);
  ready.resolve();
  await turn();
  const surface = h.panel.surface;
  assert.equal(surface.input.focus.mock.callCount(), 0);
  reveal.resolve();
  await activation;
  assert.equal(h.panel.surface, surface);
  old.resolve();
  await turn();
  assert.equal(h.panel.contentEl.textContent, "mounted");
  assert.equal(h.panel.surface.input.focus.mock.callCount(), 1);
  change("indexing");
  change("reconciled");
  await turn();
  leaf.detach();
  closed.resolve();
  await turn();
  assert.equal(leaf.view.surface, undefined);
  assert.equal(leaf.view.contentEl.textContent, "");
  assert.equal(listeners.size, 1);
});

test("admitted startup error is localized and waits for explicit retry", async (t) => {
  const { h, commands, counts } = harness(t, true);
  await commands[0].callback();
  assert.match(h.panel.contentEl.children[0].textContent, /Search connection failed/u);
  assert.doesNotMatch(h.panel.contentEl.children[0].textContent, /private detail/u);
  assert.equal(counts().starts, 1);
  await commands[0].callback();
  assert.equal(counts().starts, 2);
  assert.equal(counts().focus, 1);
});
