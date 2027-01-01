import assert from "node:assert/strict";
import { readFileSync, mkdirSync, copyFileSync, cpSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { setImmediate as turn } from "node:timers/promises";
import { createDesktopPlugin, loadPayload } from "../../plugin/desktop/entry.cjs";
import statusApi from "../../plugin/desktop/index-status.cjs";
import { Modal } from "./modal-test-double.mjs";

export function hostHarness(f) {
  const handlers = new Map(),
    commands = [],
    opened = [],
    selected = [],
    notices = [];
  let modal,
    root = f.sources,
    editorText,
    afterOpen = async () => {};
  const caret = { line: 0, ch: 0 };
  let selection = { from: caret, to: caret };
  class CaptureModal extends Modal {
    shouldRestoreSelection = true;
    open() {
      modal = this;
      this.savedSelection = selection;
      super.open();
    }
    close() {
      super.close();
      if (this.shouldRestoreSelection) selection = this.savedSelection;
    }
  }
  class Notice {
    constructor(text, duration) {
      Notice.beforeShow?.();
      Object.assign(this, { messageEl: { textContent: text }, duration, hidden: false });
      notices.push(this);
      Notice.afterShow?.(this);
    }
    get text() {
      return this.messageEl.textContent;
    }
    hide() {
      this.hidden = true;
    }
  }
  const editor = {
    getValue: () => editorText,
    getRange(from, to) {
      return editorText.split("\n")[from.line].slice(from.ch, to.ch);
    },
    setSelection(from, to) {
      selection = { from, to };
      selected.push(selection);
    },
    getSelection() {
      return this.getRange(selection.from, selection.to);
    },
    getCursor(side) {
      return selection[side];
    },
    focus() {
      this.focused = true;
    },
    scrollIntoView(range, center) {
      this.scrolled = { range, center };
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
    Notice,
    notices,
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

class Element {
  ownerDocument = {
    defaultView: {
      ResizeObserver: class {
        constructor(callback) {
          this.callback = callback;
        }
        observe(target) {
          assert.equal(target.observer, undefined);
          target.observer = this;
          this.target = target;
        }
        disconnect() {
          this.target.observer = undefined;
        }
        resize(width) {
          this.callback([{ target: this.target, contentRect: { width } }]);
        }
      },
    },
  };
  focus() {
    this.parent.activeElement = this;
    this.ownerDocument.activeElement = this;
  }
  children = [];
  listeners = new Map();
  attributes = new Map();
  renders = 0;
  set textContent(value) {
    this.text = value;
    this.renders++;
  }
  get textContent() {
    return this.text;
  }
  setAttribute(name, value) {
    this.attributes.set(name, value);
  }
  addEventListener(name, fn) {
    this.listeners.set(name, fn);
  }
  removeEventListener(name, fn) {
    assert.equal(this.listeners.get(name), fn);
    this.listeners.delete(name);
  }
  createEl(tag, { text, attr = {} }) {
    const child = new Element();
    child.ownerDocument = this.ownerDocument;
    if (tag === "details") child.open = false;
    for (const [name, value] of Object.entries(attr)) child.setAttribute(name, value);
    Object.assign(child, { tag, text, parent: this });
    this.children.push(child);
    return child;
  }
  empty() {
    this.children = [];
  }
  contains(child) {
    return this.children.includes(child);
  }
  remove() {
    this.removed = true;
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
  }
}

export class ItemView {
  contentEl = new Element();
  constructor(leaf) {
    this.leaf = leaf;
  }
}

export function statusHost(viewType) {
  let factory,
    admitted = true,
    created = 0,
    deferViews = false,
    beforeState = async () => {},
    afterState = async () => {},
    beforeReveal = async () => {};
  const items = [],
    leaves = [],
    reveals = [],
    revealedLeaves = [];
  const unrelated = {
    getViewState: () => ({ type: "other-plugin" }),
    detach: () => assert.fail("unrelated view detached"),
  };
  leaves.push(unrelated);
  function newLeaf() {
    const leaf = {
      type: "empty",
      detached: false,
      isDeferred: false,
      getViewState() {
        return { type: this.type };
      },
      async setViewState(state) {
        await beforeState();
        this.type = state.type;
        if (!leaves.includes(this)) leaves.push(this);
        this.isDeferred = true;
        this.view = new ItemView(this);
        if (!deferViews) await this.loadIfDeferred();
        await afterState(this);
      },
      async loadIfDeferred() {
        if (!this.isDeferred) return;
        this.isDeferred = false;
        this.view = factory(this);
        await this.view.onOpen();
      },
      detach() {
        this.detached = true;
        const at = leaves.indexOf(this);
        if (at >= 0) leaves.splice(at, 1);
        void this.view?.onClose?.();
      },
    };
    leaves.push(leaf);
    created++;
    return leaf;
  }
  const plugin = {
    addStatusBarItem() {
      const item = new Element();
      items.push(item);
      return item;
    },
    registerView(type, create) {
      assert.equal(type, viewType);
      factory = create;
    },
    app: {
      workspace: {
        getLeavesOfType(type) {
          return leaves.filter((leaf) => leaf.getViewState().type === type);
        },
        getRightLeaf(split) {
          assert.equal(split, false);
          return newLeaf();
        },
        async revealLeaf(leaf) {
          revealedLeaves.push(leaf);
          reveals.push(leaf.view);
          assert.equal(leaf.getViewState().type, viewType);
          await leaf.loadIfDeferred?.();
          await beforeReveal();
        },
      },
    },
  };
  return {
    get admitted() {
      return admitted;
    },
    plugin,
    get item() {
      return items.at(-1);
    },
    items,
    leaves,
    get created() {
      return created;
    },
    get revealed() {
      return reveals.length;
    },
    reveals,
    revealedLeaves,
    set admitted(value) {
      admitted = value;
    },
    set beforeState(fn) {
      beforeState = fn;
    },
    set afterState(fn) {
      afterState = fn;
    },
    set deferViews(value) {
      deferViews = value;
    },
    set beforeReveal(fn) {
      beforeReveal = fn;
    },
    get panel() {
      return leaves.find((leaf) => leaf.type === viewType)?.view;
    },
  };
}

const { registerDesktopStatusPilot, VIEW_TYPE } = statusApi;

export function desktopFixture(support = true, restricted = false, reconcile) {
  const h = statusHost(VIEW_TYPE);
  const root = "/tmp/okp-markdown-pilot-StatusTest";
  const sourceRoot = root + "/sources";
  const vaultRoot = restricted ? root : sourceRoot;
  let admittedRoot = vaultRoot;
  const events = new Map(),
    commands = [],
    calls = [];
  Object.assign(h.plugin, {
    addCommand: (command) => commands.push(command),
    registerEvent: (ref) => assert(events.has(ref)),
  });
  h.plugin.app.vault = {
    adapter: { getBasePath: () => admittedRoot },
    on(name, callback) {
      events.set(name, callback);
      return name;
    },
  };
  if (!support)
    h.plugin.addStatusBarItem = () => {
      throw Error("status unavailable");
    };
  const ops = {
    scope: restricted ? "restricted" : "public",
    sourceRoot,
    ...(restricted ? { vault: root, subtree: "sources", checkCoordinates() {} } : {}),
    verify() {
      calls.push("verify");
    },
    selected() {
      assert.fail("not needed");
    },
    reconcile() {
      calls.push("reconcile");
      if (reconcile) return reconcile();
      throw Error("synthetic maintenance failure");
    },
    close() {
      calls.push("close");
    },
  };
  function register() {
    return registerDesktopStatusPilot(
      ItemView,
      class {},
      h.plugin,
      root,
      () => assert.fail("not needed"),
      ops,
    );
  }
  return {
    h,
    events,
    commands,
    calls,
    register,
    revoke: () => {
      admittedRoot = "/tmp/not-admitted";
    },
  };
}

export function maintenance(sourceRoot) {
  return {
    scope: "public",
    sourceRoot,
    async verify() {},
    async selected() {
      assert.fail("unexpected selected maintenance");
    },
    async reconcile() {},
    async close() {},
  };
}

export function connectDesktop(t, root, pilot, mixed = false, statusAvailable = true) {
  const sources = root + "/sources";
  const h = statusHost(VIEW_TYPE);
  const host = hostHarness({ sources });
  Object.assign(h.plugin, {
    addCommand: host.plugin.addCommand,
    registerEvent: host.plugin.registerEvent,
  });
  h.plugin.app.vault = host.plugin.app.vault;
  h.plugin.app.workspace.getLeaf = host.plugin.app.workspace.getLeaf;
  if (!statusAvailable)
    h.plugin.registerView = () => {
      throw Error("view collision");
    };
  const registration = registerDesktopStatusPilot(
    ItemView,
    host.CaptureModal,
    h.plugin,
    root,
    pilot.start,
    pilot.operations,
    mixed,
    host.Notice,
  );
  t.after(registration.dispose);
  return {
    h,
    host,
    dispose: registration.dispose,
    async open(term = "single") {
      await host.commands[0].callback();
      host.modal.input.value = term;
      await host.modal.search();
      assert.equal(host.modal.hits.length, 1);
      if (!statusAvailable) {
        assert(h.item.removed);
        return;
      }
      h.item.listeners.get("click")();
      await turn();
      assert.equal(h.item.textContent, mixed ? "OKP: search" : "OKP: 1 hits");
    },
  };
}

export const panelText = (view) =>
  (view.metrics?.children ?? view.contentEl.children.flatMap((element) => element.children))
    .flatMap((row) => {
      if (row.tag === "details") {
        const [summary] = row.children;
        return [summary.text + " ·", ...summary.children.map((child) => child.text)];
      }
      if (row.tag === "dl") {
        return row.children.flatMap((term, i) =>
          term.tag === "dt" ? [row.children[i + 1].text + " " + term.text] : [],
        );
      }
      if (row.tag === "div" && row.attributes.get("role") === "heading") return [row.text + " ·"];
      return row.tag === "p" ? [row.text] : [];
    })
    .join(" ");

export function surfaces(h) {
  return [
    h.item.textContent,
    h.item.title,
    h.item.attributes.get("aria-label"),
    panelText(h.panel),
  ];
}

export function unavailableSurfaces() {
  const details = [
    "Unavailable",
    "Corpus freshness and completeness: unverified",
    "Source totals and index size: unknown",
    "Last verified query: unavailable",
  ];
  const tooltip = details.join(". ") + ". Open OKP index details.";
  return ["OKP: unavailable", tooltip, tooltip, details.join(" ")];
}

export async function reopenAfterFailure(h, host) {
  const previous = host.modal;
  await host.commands[0].callback();
  assert.notEqual(host.modal, previous);
  assert.equal(h.item.textContent, "OKP: search");
  for (const surface of surfaces(h).slice(1))
    assert.match(surface, /Last verified query: unavailable/u);
  host.modal.input.value = "absent";
  await host.modal.search();
  assert.equal(h.item.textContent, "OKP: 0 hits");
}

export async function searchStringProperty(modal, key, value, query) {
  modal.filter.key.value = key;
  modal.filter.type.value = "string";
  modal.filter.value.value = value;
  modal.input.value = query;
  await modal.search();
}

export async function checkPracticalRetirement(host) {
  const { h, getReaderExit, reconciliationCount } = host;
  const modal = h.modal;
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  h.afterOpen = () => {
    entered.resolve();
    return release.promise;
  };
  const selecting = modal.select(modal.hits[0]);
  const before = reconciliationCount();
  const selections = h.selected.length;
  const exited = getReaderExit();
  let refreshing;
  try {
    await Promise.race([
      entered.promise,
      selecting.then(() => assert.fail("navigation did not block")),
    ]);
    refreshing = h.commands[1].callback();
    await exited;
    await turn();
    assert.equal(modal.closed, true);
    assert.deepEqual(modal.hits, []);
    assert.equal(reconciliationCount(), before);
    await h.commands[0].callback();
    assert.equal(h.modal, modal);
  } finally {
    release.resolve();
    h.afterOpen = async () => {};
    await Promise.all([selecting, refreshing]);
  }
  assert.equal(h.selected.length, selections);
  assert.equal(reconciliationCount(), before + 1);
  await h.commands[0].callback();
  assert.notEqual(h.modal, modal);
  assert.notEqual(getReaderExit(), exited);
  h.modal.input.value = "UPDATED-17";
  await h.modal.search();
  assert.equal(h.modal.hits.length, 1);
}

export function createOrdinaryHost(t, vault) {
  const h = hostHarness({ sources: vault });
  const copied = process.env.OKP_COPIED_READ_ONLY === "1";
  const status = statusHost(copied ? "okp-search" : "okp-index-status");
  if (copied) {
    h.plugin.addRibbonIcon = () => ({ remove() {} });
    h.plugin.app.workspace.getLeftLeaf = status.plugin.app.workspace.getRightLeaf;
    h.plugin.app.workspace.revealLeaf = status.plugin.app.workspace.revealLeaf;
  }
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
  let reconciliations = 0,
    readerExit;
  function countReconciliations(...args) {
    const loaded = loadPayload(...args);
    return {
      ...loaded,
      async bind(root) {
        const pilot = await loaded.bind(root);
        const { start } = pilot;
        pilot.start = async (...args) => {
          const session = await start(...args);
          readerExit = session.exited;
          return session;
        };
        const { reconcile } = pilot.operations;
        if (typeof reconcile !== "function") return pilot;
        pilot.operations.reconcile = (current) => {
          reconciliations++;
          return reconcile(current);
        };
        return pilot;
      },
    };
  }
  const Plugin = createDesktopPlugin(
    {
      Plugin: class {},
      Modal: h.CaptureModal,
      ItemView,
      Notice: h.Notice,
      FileSystemAdapter,
      apiVersion: "1.16.2",
    },
    undefined,
    countReconciliations,
  );
  function instance() {
    const plugin = Object.assign(new Plugin(), h.plugin);
    plugin.app.vault.adapter = new FileSystemAdapter();
    plugin.app.vault.configDir = ".obsidian";
    plugin.manifest = { id: "okp-basic-search", dir: ".obsidian/plugins/okp-basic-search" };
    return plugin;
  }
  return {
    h,
    status,
    instance,
    reconciliationCount: () => reconciliations,
    getReaderExit: () => readerExit,
  };
}

export async function refreshDiscovery(root, profile) {
  if (!profile) {
    const { refreshMarkdownPilot } = await import("../../tools/markdown-pilot.mjs");
    return refreshMarkdownPilot(root);
  }
  const { refreshRestrictedPracticalMarkdown } =
    await import("../../tools/internal/candidate-named-mixed.mjs");
  const { bindNamedPilotAuthority } =
    await import("../../tools/internal/named-pilot-authority.mjs");
  const { PRACTICAL_COORDINATES } = await import("../../core/source-coordinates.mjs");
  const owner = bindNamedPilotAuthority(
    root,
    undefined,
    PRACTICAL_COORDINATES,
    undefined,
    undefined,
    profile,
  );
  owner.close();
  return refreshRestrictedPracticalMarkdown(root, owner.token);
}

export function preparePortablePayload(vault) {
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
