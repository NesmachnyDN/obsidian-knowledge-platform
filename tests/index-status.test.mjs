import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import statusApi from "../plugin/desktop/index-status.cjs";

const { registerIndexStatus, registerDesktopStatusPilot, VIEW_TYPE } = statusApi;

class Element {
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
  createEl(tag, { text }) {
    this.children.push({ tag, text });
  }
  empty() {
    this.children = [];
  }
  remove() {
    this.removed = true;
  }
}

class ItemView {
  contentEl = new Element();
  constructor(leaf) {
    this.leaf = leaf;
  }
}

function harness(t, standalone = true) {
  let factory,
    admitted = true,
    reveal = 0,
    created = 0,
    beforeState = async () => {},
    beforeReveal = async () => {};
  const items = [],
    leaves = [];
  const unrelated = {
    getViewState: () => ({ type: "other-plugin" }),
    detach: () => assert.fail("unrelated view detached"),
  };
  leaves.push(unrelated);
  function newLeaf() {
    const leaf = {
      type: "empty",
      detached: false,
      getViewState() {
        return { type: this.type };
      },
      async setViewState(state) {
        await beforeState();
        this.type = state.type;
        this.view = factory(this);
        if (!leaves.includes(this)) leaves.push(this);
        await this.view.onOpen();
      },
      detach() {
        this.detached = true;
        const at = leaves.indexOf(this);
        if (at >= 0) leaves.splice(at, 1);
        void this.view?.onClose();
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
      assert.equal(type, VIEW_TYPE);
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
          assert.equal(leaf.type, VIEW_TYPE);
          reveal++;
          await beforeReveal();
        },
      },
    },
  };
  const status = standalone ? registerIndexStatus(plugin, ItemView, () => admitted) : undefined;
  t.after(() => status?.dispose());
  return {
    status,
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
      return reveal;
    },
    set admitted(value) {
      admitted = value;
    },
    set beforeState(fn) {
      beforeState = fn;
    },
    set beforeReveal(fn) {
      beforeReveal = fn;
    },
    get panel() {
      return leaves.find((leaf) => leaf.type === VIEW_TYPE)?.view;
    },
  };
}

const reply = (hits = 2, withheld = 1) => ({
  basis: "verified-index-candidates",
  corpusFreshness: "unverified",
  completeWithinPlan: false,
  hits: Array.from({ length: hits }, () => ({
    sourcePath: "DO-NOT-DISPLAY.md",
    excerpt: "SECRET-QUERY",
  })),
  withheld,
});
const text = (view) => view.contentEl.children.map((row) => row.text).join(" ");

function surfaces(h) {
  return [h.item.textContent, h.item.title, h.item.attributes.get("aria-label"), text(h.panel)];
}

function unavailableSurfaces() {
  const details = [
    "Unavailable",
    "Corpus freshness and completeness: unverified",
    "Source totals and index size: unknown",
    "Last verified query: unavailable",
  ];
  const tooltip = details.join(". ") + ". Open OKP index details.";
  return ["OKP: unavailable", tooltip, tooltip, details.join(" ")];
}

function foreignStatusLeaf(h) {
  const leaf = {
    getViewState: () => ({ type: VIEW_TYPE }),
    detach: () => assert.fail("unowned same-type view detached"),
  };
  leaf.view = new ItemView(leaf);
  h.leaves.push(leaf);
  return leaf;
}

test("compact status reflects existing lifecycle without implying corpus completeness", (t) => {
  const { status, item, items } = harness(t);
  assert.equal(items.length, 1);
  assert.equal(item.textContent, "OKP: pending");
  assert.equal(item.attributes.get("role"), "button");
  assert.equal(item.tabIndex, 0);
  for (const [state, label] of [
    ["checking", "checking"],
    ["checked", "search"],
    ["stale", "changes"],
    ["failed", "error"],
    ["unavailable", "unavailable"],
  ]) {
    status.state(state);
    assert.equal(item.textContent, "OKP: " + label);
    assert.match(item.title, /completeness: unverified/u);
    assert.match(item.title, /Source totals and index size: unknown/u);
  }
  status.query(reply(), 15.6);
  assert.equal(item.textContent, "OKP: 2 hits");
  assert.match(item.title, /Last verified query: 2 returned, 1 withheld, 16 ms/u);
  assert.doesNotMatch(item.title, /DO-NOT-DISPLAY|SECRET-QUERY/u);
  const renders = item.renders;
  status.state("checked");
  status.query(reply(), 15.6);
  assert.equal(item.renders, renders);
  status.state("stale");
  assert.match(item.title, /Last verified query: unavailable/u);
  for (let i = 0; i < 50; i++) status.state("stale");
  assert.equal(item.renders, renders + 1);
});

test("unknown or nonverified response cannot populate index or last-query counts", (t) => {
  const { status, item } = harness(t);
  for (const [value, elapsed] of [
    [{ ...reply(), completeWithinPlan: true }, 1],
    [{ ...reply(), corpusFreshness: "current" }, 1],
    [reply(5, 1), 1],
    [reply(0, -1), 1],
    [reply(), Infinity],
    [null, 1],
  ]) {
    status.query(reply(), 5);
    status.query(value, elapsed);
    assert.equal(item.textContent, "OKP: unavailable");
    assert.match(item.title, /Last verified query: unavailable/u);
  }
  status.query(reply(0, 0), 0);
  assert.equal(item.textContent, "OKP: 0 hits");
  assert.match(item.title, /Last verified query: 0 returned, 0 withheld/u);
});

test("explicit click and keyboard reveal one right leaf, share snapshot and retire only own view", async (t) => {
  const h = harness(t);
  assert.equal(h.created, 0);
  assert.equal(h.revealed, 0);
  h.status.query(reply(), 12);
  h.item.listeners.get("click")();
  h.item.listeners.get("click")();
  await turn();
  assert.equal(h.created, 1);
  assert.equal(h.revealed, 1);
  assert.match(text(h.panel), /2 returned, 1 withheld, 12 ms/u);
  let prevented = 0;
  const keydown = h.item.listeners.get("keydown");
  keydown({ key: "x", preventDefault: () => prevented++ });
  keydown({ key: "Enter", preventDefault: () => prevented++ });
  await turn();
  assert.equal(prevented, 1);
  assert.equal(h.created, 1);
  assert.equal(h.revealed, 2);
  h.admitted = false;
  h.item.listeners.get("click")();
  await turn();
  assert.match(text(h.panel), /Unavailable/u);
  assert.doesNotMatch(text(h.panel), /2 returned/u);
  const owned = h.panel.leaf;
  const foreign = foreignStatusLeaf(h);
  h.status.dispose();
  assert.equal(h.item.removed, true);
  assert.equal(h.item.listeners.size, 0);
  assert.equal(owned.detached, true);
  assert.equal(h.leaves.length, 2);
  assert.equal(h.leaves[0].getViewState().type, "other-plugin");
  assert.equal(h.leaves[1], foreign);
  h.status.query(reply(), 5);
  assert.doesNotMatch(h.item.title, /2 returned/u);
});

test("scope revocation during sidebar creation clears every surface and cached query", async (t) => {
  const h = harness(t);
  const ready = Promise.withResolvers();
  h.beforeState = () => ready.promise;
  h.status.query(reply(), 37);
  h.item.listeners.get("click")();
  assert.equal(h.created, 1);
  assert.equal(h.item.textContent, "OKP: 2 hits");
  h.admitted = false;
  ready.resolve();
  await turn();
  const afterOpen = surfaces(h);
  h.status.state("unavailable");
  assert.deepEqual([afterOpen, surfaces(h)], [unavailableSurfaces(), unavailableSurfaces()]);

  h.status.state("checked");
  h.status.query(reply(3, 0), 91);
  assert.deepEqual(surfaces(h), unavailableSurfaces());
  h.admitted = true;
  h.item.listeners.get("click")();
  await turn();
  assert.deepEqual(surfaces(h), unavailableSurfaces());
  h.status.state("checked");
  assert.equal(h.item.textContent, "OKP: search");
  for (const surface of surfaces(h).slice(1))
    assert.match(surface, /Last verified query: unavailable/u);
  h.status.query(reply(1, 0), 8);
  assert.equal(h.item.textContent, "OKP: 1 hits");
  for (const surface of surfaces(h).slice(1))
    assert.match(surface, /1 returned, 0 withheld, 8 ms/u);
  assert.equal(h.created, 1);
});

test("scope revocation while revealing an opened sidebar clears every surface", async (t) => {
  const h = harness(t);
  const ready = Promise.withResolvers();
  h.beforeReveal = () => ready.promise;
  h.status.query(reply(), 23);
  h.item.listeners.get("click")();
  await turn();
  assert.equal(h.revealed, 1);
  for (const surface of surfaces(h).slice(1))
    assert.match(surface, /2 returned, 1 withheld, 23 ms/u);
  h.admitted = false;
  ready.resolve();
  await turn();
  assert.deepEqual(surfaces(h), unavailableSurfaces());
});

test("closing a sidebar rechecks admission and retains the query only while authorized", async (t) => {
  const h = harness(t);
  h.status.query(reply(), 19);
  h.item.listeners.get("click")();
  await turn();
  h.panel.leaf.detach();
  assert.equal(h.item.textContent, "OKP: 2 hits");
  h.item.listeners.get("click")();
  await turn();
  h.admitted = false;
  const panel = h.panel;
  panel.leaf.detach();
  assert.equal(text(panel), "");
  assert.deepEqual(
    [h.item.textContent, h.item.title, h.item.attributes.get("aria-label")],
    unavailableSurfaces().slice(0, 3),
  );
});

test("view registration collision retires the status item and preserves preexisting leaves", (t) => {
  const h = harness(t, false);
  const foreign = foreignStatusLeaf(h);
  const original = [...h.leaves];
  const collision = Error("view type already registered");
  h.plugin.registerView = () => {
    throw collision;
  };
  assert.throws(() => registerIndexStatus(h.plugin, ItemView, () => true), collision);
  assert.deepEqual(h.leaves, original);
  assert.equal(h.leaves[1], foreign);
  assert.equal(h.item.removed, true);
  assert.equal(h.item.listeners.size, 0);
});

test("disposing a pending reveal preserves a leaf whose view was replaced", async (t) => {
  const h = harness(t);
  const ready = Promise.withResolvers();
  h.beforeReveal = () => ready.promise;
  h.item.listeners.get("click")();
  await turn();
  const leaf = h.panel.leaf;
  await leaf.view.onClose();
  leaf.view = new ItemView(leaf);
  h.status.dispose();
  ready.resolve();
  await turn();
  assert.equal(leaf.detached, false);
  assert.ok(h.leaves.includes(leaf));
  assert.equal(h.item.listeners.size, 0);
});

test("late leaf creation after unload is detached without reveal or leaked query aggregates", async (t) => {
  const h = harness(t);
  const ready = Promise.withResolvers();
  h.beforeState = () => ready.promise;
  h.status.query(reply(), 15);
  h.item.listeners.get("click")();
  assert.equal(h.created, 1);
  h.status.dispose();
  ready.resolve();
  await turn();
  assert.equal(h.revealed, 0);
  assert.equal(h.leaves.length, 1);
  assert.equal(h.item.listeners.size, 0);
});

test("failed right-leaf opening retires the created leaf and permits the next click", async (t) => {
  const h = harness(t);
  h.beforeState = async () => {
    throw Error("synthetic view failure");
  };
  h.item.listeners.get("click")();
  await turn();
  assert.equal(h.leaves.length, 1);
  assert.equal(h.revealed, 0);
  h.beforeState = async () => {};
  h.item.listeners.get("click")();
  await turn();
  assert.equal(h.created, 2);
  assert.equal(h.revealed, 1);
});

function desktopFixture(t, support = true) {
  const h = harness(t, false);
  const root = "/tmp/okp-markdown-pilot-StatusTest";
  let sourceRoot = root + "/sources";
  const events = new Map(),
    commands = [],
    calls = [];
  Object.assign(h.plugin, {
    addCommand: (command) => commands.push(command),
    registerEvent: (ref) => assert(events.has(ref)),
  });
  h.plugin.app.vault = {
    adapter: { getBasePath: () => sourceRoot },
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
    scope: "public",
    sourceRoot,
    verify() {
      calls.push("verify");
    },
    selected() {
      assert.fail("not needed");
    },
    reconcile() {
      calls.push("reconcile");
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
      sourceRoot = "/tmp/not-admitted";
    },
  };
}

test("desktop composition preserves search commands, lifecycle and reload; status alone does no index I/O", async (t) => {
  const f = desktopFixture(t);
  for (let i = 0; i < 2; i++) {
    const registration = f.register();
    assert.equal(f.h.item.textContent, "OKP: pending");
    assert.equal(f.h.items.filter((item) => !item.removed).length, 1);
    assert.deepEqual(f.calls, Array(i).fill("close"));
    f.events.get("modify")({ path: "Note.md" });
    assert.equal(f.h.item.textContent, "OKP: changes");
    await registration.dispose();
    assert.equal(f.h.item.removed, true);
    assert.equal(f.h.item.listeners.size, 0);
    assert.deepEqual(f.calls, Array(i + 1).fill("close"));
  }
  assert.equal(f.commands.length, 2);
});

test("desktop status reflects actual maintenance error and revoked scope", async (t) => {
  const f = desktopFixture(t);
  const registration = f.register();
  await assert.rejects(f.commands[0].callback(), /PILOT_UNAVAILABLE/u);
  assert.deepEqual(f.calls, ["verify", "reconcile"]);
  assert.equal(f.h.item.textContent, "OKP: error");
  f.revoke();
  await f.commands[0].callback();
  assert.equal(f.h.item.textContent, "OKP: unavailable");
  await registration.dispose();
  assert.deepEqual(f.calls, ["verify", "reconcile", "close"]);
});

test("optional status initialization failure never prevents managed search registration or retirement", async (t) => {
  const f = desktopFixture(t, false);
  const registration = f.register();
  assert.equal(f.commands.length, 1);
  await assert.rejects(f.commands[0].callback(), /PILOT_UNAVAILABLE/u);
  await registration.dispose();
  assert.deepEqual(f.calls, ["verify", "reconcile", "close"]);
});
