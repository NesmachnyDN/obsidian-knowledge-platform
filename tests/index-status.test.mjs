import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import statusApi from "../plugin/desktop/index-status.cjs";
import { bindObservedSession } from "../tools/internal/observed-session.mjs";
import { bindSerializedPortablePilot } from "../tools/internal/portable-markdown-pilot.mjs";
import { fixture, initial } from "./support/markdown-pilot.mjs";
import { markdownFramedPeer } from "./support/markdown-framed-peer.mjs";
import { hostHarness, ItemView, statusHost } from "./support/pilot-host-harness.mjs";

const { registerIndexStatus, registerDesktopStatusPilot, VIEW_TYPE } = statusApi;

function harness(t, standalone = true) {
  const h = statusHost(VIEW_TYPE);
  if (standalone) {
    h.status = registerIndexStatus(h.plugin, ItemView, () => h.admitted);
    t.after(h.status.dispose);
  }
  return h;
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

test("click skips an existing foreign view and Enter reuses the owned singleton", async (t) => {
  const h = harness(t);
  const foreign = foreignStatusLeaf(h);
  h.item.listeners.get("click")();
  await turn();
  h.item.listeners.get("keydown")({ key: "Enter", preventDefault() {} });
  await turn();
  const owned = h.panel;
  assert.ok(owned);
  assert.equal(h.created, 1);
  assert.deepEqual(h.reveals, [owned, owned]);
  h.status.dispose();
  assert.ok(h.leaves.includes(foreign));
  assert.equal(owned.leaf.detached, true);
});

test("replacement during setViewState settlement is neither revealed nor detached", async (t) => {
  const h = harness(t);
  const replaced = Promise.withResolvers(),
    settle = Promise.withResolvers();
  h.afterState = async (leaf) => {
    await leaf.view.onClose();
    leaf.view = new ItemView(leaf);
    replaced.resolve(leaf);
    await settle.promise;
  };
  h.item.listeners.get("click")();
  const leaf = await replaced.promise;
  settle.resolve();
  await turn();
  h.status.dispose();
  assert.deepEqual(h.reveals, []);
  assert.equal(leaf.detached, false);
  assert.ok(h.leaves.includes(leaf));
});

test("Enter after a same-type replacement never reveals or detaches the foreign view", async (t) => {
  const h = harness(t);
  h.item.listeners.get("click")();
  await turn();
  const owned = h.panel;
  const leaf = owned.leaf;
  await owned.onClose();
  const foreign = new ItemView(leaf);
  leaf.view = foreign;
  h.item.listeners.get("keydown")({ key: "Enter", preventDefault() {} });
  await turn();
  assert.equal(h.reveals.length, 2);
  assert.notEqual(h.reveals[1], foreign);
  assert.equal(h.created, 2);
  h.status.dispose();
  assert.equal(leaf.detached, false);
  assert.ok(h.leaves.includes(leaf));
});

test("deferred SDK views are loaded before reveal and reuse their owned instance", async (t) => {
  const h = harness(t);
  h.deferViews = true;
  h.item.listeners.get("click")();
  await turn();
  const owned = h.panel;
  assert.deepEqual(h.reveals, [owned]);
  assert.equal(owned.leaf.isDeferred, false);
  h.item.listeners.get("click")();
  await turn();
  assert.equal(h.created, 1);
  assert.deepEqual(h.reveals, [owned, owned]);
});

for (const foreign of [false, true]) {
  test("existing deferred leaf is checked after load: foreign=" + foreign, async (t) => {
    const h = harness(t);
    h.deferViews = true;
    const leaf = h.plugin.app.workspace.getRightLeaf(false);
    await leaf.setViewState({ type: VIEW_TYPE, active: false });
    if (foreign)
      leaf.loadIfDeferred = async () => {
        leaf.isDeferred = false;
        leaf.view = new ItemView(leaf);
      };
    h.item.listeners.get("click")();
    await turn();
    if (foreign) assert.ok(!h.revealedLeaves.includes(leaf));
    else {
      assert.equal(h.created, 1);
      assert.deepEqual(h.reveals, [leaf.view]);
    }
    h.status.dispose();
    assert.equal(leaf.detached, !foreign);
  });
}

for (const foreign of [false, true]) {
  test(
    "late deferred load after disposal preserves only the foreign leaf: " + foreign,
    async (t) => {
      const h = harness(t);
      h.deferViews = true;
      const leaf = h.plugin.app.workspace.getRightLeaf(false);
      await leaf.setViewState({ type: VIEW_TYPE, active: false });
      const load = leaf.loadIfDeferred.bind(leaf);
      const ready = Promise.withResolvers();
      leaf.loadIfDeferred = async () => {
        await ready.promise;
        if (foreign) {
          leaf.isDeferred = false;
          leaf.view = new ItemView(leaf);
        } else await load();
      };
      h.item.listeners.get("click")();
      await turn();
      h.status.dispose();
      ready.resolve();
      await turn();
      assert.deepEqual(h.reveals, []);
      assert.equal(leaf.detached, !foreign);
    },
  );
}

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

function maintenance(sourceRoot) {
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

function connectDesktop(t, root, pilot) {
  const sources = root + "/sources";
  const h = harness(t, false);
  const host = hostHarness({ sources });
  Object.assign(h.plugin, {
    addCommand: host.plugin.addCommand,
    registerEvent: host.plugin.registerEvent,
  });
  h.plugin.app.vault = host.plugin.app.vault;
  h.plugin.app.workspace.getLeaf = host.plugin.app.workspace.getLeaf;
  const registration = registerDesktopStatusPilot(
    ItemView,
    host.CaptureModal,
    h.plugin,
    root,
    pilot.start,
    pilot.operations,
  );
  t.after(registration.dispose);
  return {
    h,
    host,
    async open(term = "single") {
      await host.commands[0].callback();
      host.modal.input.value = term;
      await host.modal.search();
      assert.equal(host.modal.hits.length, 1);
      h.item.listeners.get("click")();
      await turn();
      assert.equal(h.item.textContent, "OKP: 1 hits");
    },
  };
}

function managedStatusFixture(t) {
  const root = "/tmp/okp-markdown-pilot-StatusManaged";
  const sources = root + "/sources";
  const exited = Promise.withResolvers();
  let hold;
  const pilot = bindSerializedPortablePilot(maintenance(sources), () => ({
    ...bindObservedSession(
      {
        ready: Promise.resolve(),
        exited: exited.promise,
        async search(query) {
          const result = reply(query.term === "single" ? 1 : 2, 0);
          if (hold) {
            const blocked = hold;
            hold = undefined;
            blocked.entered.resolve();
            await blocked.release.promise;
          }
          return result;
        },
        revoke: () => exited.resolve(),
      },
      { async verifyAsync() {} },
      sources,
      "public",
      undefined,
      true,
      true,
    ),
    searchMode: "verified",
  }));
  const desktop = connectDesktop(t, root, pilot);
  const { host } = desktop;
  return {
    ...desktop,
    exited: exited.promise,
    block() {
      hold = { entered: Promise.withResolvers(), release: Promise.withResolvers() };
      return hold;
    },
    revoke: () => {
      host.root = "/unadmitted";
    },
    readmit: () => {
      host.root = sources;
    },
  };
}

for (const event of ["reveal", "closure"]) {
  test("pending query cannot cross observed sidebar " + event + " revocation", async (t) => {
    const f = managedStatusFixture(t);
    const { h, host } = f;
    await f.open();
    const held = f.block();
    host.modal.input.value = "double";
    const pending = host.modal.search();
    const reveal = Promise.withResolvers();
    try {
      await held.entered.promise;
      if (event === "reveal") {
        h.beforeReveal = () => reveal.promise;
        h.item.listeners.get("click")();
        await turn();
        assert.equal(h.revealed, 2);
        f.revoke();
        reveal.resolve();
        await turn();
        assert.deepEqual(surfaces(h), unavailableSurfaces());
      } else {
        f.revoke();
        const panel = h.panel;
        panel.leaf.detach();
        assert.equal(text(panel), "");
        assert.equal(h.item.textContent, "OKP: unavailable");
      }
      f.readmit();
      h.item.listeners.get("click")();
      await turn();
      assert.deepEqual(surfaces(h), unavailableSurfaces());

      held.release.resolve();
      await pending;
      assert.deepEqual(
        { surfaces: surfaces(h), hits: host.modal.hits, coverage: host.modal.coverage.textContent },
        { surfaces: unavailableSurfaces(), hits: [], coverage: "" },
      );
      await host.modal.search();
      assert.equal(host.modal.hits.length, 2);
      assert.equal(h.item.textContent, "OKP: 2 hits");
      for (const surface of surfaces(h).slice(1)) assert.match(surface, /2 returned, 0 withheld/u);
    } finally {
      reveal.resolve();
      held.release.resolve();
      await pending;
    }
  });
}

for (const scope of ["revoked", "readmitted", "authorized"]) {
  test("modal dismissal preserves aggregates only with current admission: " + scope, async (t) => {
    const f = managedStatusFixture(t);
    await f.open();
    const before = surfaces(f.h);
    if (scope !== "authorized") f.revoke();
    f.host.modal.close();
    if (scope === "readmitted") f.readmit();
    await f.exited;
    await turn();
    assert.deepEqual(surfaces(f.h), scope === "authorized" ? before : unavailableSurfaces());
  });
}

async function framedDesktop(t) {
  const f = fixture(t);
  let peer;
  const operations = maintenance(f.sources);
  operations.verifyAsync = async () => {};
  const pilot = bindSerializedPortablePilot(operations, () => {
    peer = markdownFramedPeer(t, f, "verified", "verified", true);
    return peer.session;
  });
  const desktop = connectDesktop(t, f.root, pilot);
  await desktop.open("REQ-17");
  return { ...desktop, peer, operations, f };
}

for (const order of ["dismiss first", "exit first", "after original", "authorized"]) {
  test("framed result navigation and reader retirement: " + order, async (t) => {
    const { h, host, peer } = await framedDesktop(t);
    const { disconnected, exit } = peer.holdExit();
    const verify = peer.binding.verifyAsync;
    const rejectAt = order === "after original" ? 4 : 3;
    let checks = 0;
    peer.binding.verifyAsync = async () => {
      // The exact-hit search recheck verifies before and after the frame.
      if (++checks === rejectAt && order !== "authorized") throw Error("REVOKED");
      await verify();
    };
    try {
      await host.modal.results.children[0].children[0].handlers.click();
      await disconnected;
      if (order === "authorized") {
        assert.equal(host.selected.length, 1);
        assert.equal(host.modal.closed, true);
      } else {
        assert.equal(checks, rejectAt);
        assert.deepEqual(host.opened, []);
        assert.deepEqual(host.selected, []);
        assert.equal(host.modal.status.textContent, "Result unavailable. Search again.");
        assert.deepEqual(surfaces(h), unavailableSurfaces());
        if (order !== "exit first") host.modal.close();
      }
    } finally {
      exit();
    }
    await peer.session.exited;
    await turn();
    if (order === "exit first") host.modal.close();
    h.item.listeners.get("click")();
    await turn();
    if (order === "authorized") {
      assert.deepEqual(peer.requests, [
        "search",
        "search",
        "original",
        "search",
        "original",
        "close",
      ]);
      assert.equal(h.item.textContent, "OKP: 1 hits");
      return;
    }
    const originals = order === "after original" ? ["original"] : [];
    assert.deepEqual(peer.requests, ["search", "search", ...originals, "close"]);
    assert.deepEqual(surfaces(h), unavailableSurfaces());
    await host.commands[0].callback();
    for (const surface of surfaces(h).slice(1))
      assert.match(surface, /Last verified query: unavailable/u);
    host.modal.input.value = "absent";
    await host.modal.search();
    assert.equal(h.item.textContent, "OKP: 0 hits");
  });
}

for (const [phase, action] of [
  ["maintenance", "dismiss"],
  ["maintenance", "modify"],
  ["maintenance", "revoke"],
  ["maintenance", "reject"],
  ["maintenance", "complete"],
  ["reader", "dismiss"],
  ["reader", "reject"],
  ["reader", "modify"],
]) {
  test("framed second search during " + phase + " verification: " + action, async (t) => {
    const { h, host, peer, operations, f } = await framedDesktop(t);
    const before = surfaces(h);
    const entered = Promise.withResolvers(),
      release = Promise.withResolvers();
    const verifier = phase === "maintenance" ? operations : peer.binding;
    verifier.verifyAsync = () => {
      entered.resolve();
      return release.promise;
    };
    host.modal.input.value = "absent";
    const pending = host.modal.search();
    await entered.promise;
    if (action === "modify") {
      writeFileSync(join(f.sources, initial), "EDIT-17\n");
      host.handlers.get("modify")({ path: initial });
    }
    if (action === "revoke") host.root = "/unadmitted";
    if (action !== "complete") host.modal.close();
    host.root = f.sources;
    if (action === "reject") release.reject(Error("REVOKED"));
    else release.resolve();
    await pending;
    if (action === "complete") host.modal.close();
    await peer.session.exited;
    await turn();
    const complete = action === "complete";
    assert.deepEqual(peer.requests, complete ? ["search", "search", "close"] : ["search", "close"]);
    if (action === "dismiss") assert.deepEqual(surfaces(h), before);
    if (action === "revoke" || action === "reject")
      assert.deepEqual(surfaces(h), unavailableSurfaces());
    if (["complete", "modify"].includes(action)) {
      assert.equal(h.item.textContent, complete ? "OKP: 0 hits" : "OKP: changes");
      for (const surface of surfaces(h).slice(1))
        assert.match(
          surface,
          complete ? /0 returned, 0 withheld/u : /Last verified query: unavailable/u,
        );
    }
  });
}
