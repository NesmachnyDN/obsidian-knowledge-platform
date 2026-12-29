import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import statusApi from "../plugin/desktop/index-status.cjs";
import { desktopFixture, ItemView, statusHost } from "./support/pilot-host-harness.mjs";

const { registerIndexStatus, VIEW_TYPE } = statusApi;

function button(view) {
  const buttons = view.contentEl.children.filter((child) => child.tag === "button");
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].text, "Search OKP");
  return buttons[0];
}

async function reveal(host) {
  host.item.listeners.get("click")();
  await turn();
  return button(host.reveals.at(-1));
}

test("sidebar search delegates explicitly, fences replaced controls and retires with its own view", async (t) => {
  const host = statusHost(VIEW_TYPE);
  let calls = 0;
  const status = registerIndexStatus(
    host.plugin,
    ItemView,
    () => host.admitted,
    async () => {
      calls++;
    },
  );
  t.after(status.dispose);
  const initial = await reveal(host);
  assert.equal(calls, 0);
  await initial.listeners.get("click")();
  assert.equal(calls, 1);
  status.state("checking");
  const current = button(host.panel);
  assert.equal(current, initial, "snapshot refresh keeps the native focus target mounted");
  await current.listeners.get("click")();
  assert.equal(calls, 2);
  const owned = host.panel;
  const { leaf } = owned;
  const retainedClick = current.listeners.get("click");
  const getViewState = leaf.getViewState;
  leaf.getViewState = () => {
    throw Error("synthetic leaf state failure");
  };
  try {
    await assert.doesNotReject(retainedClick());
    assert.equal(calls, 2, "unconfirmed ownership blocks search");
  } finally {
    leaf.getViewState = getViewState;
  }

  leaf.view = new ItemView(leaf);
  await retainedClick();
  assert.equal(calls, 2, "foreign replacement fences the original before close");

  await leaf.setViewState({ type: VIEW_TYPE, active: false });
  const replacement = leaf.view;
  assert.notEqual(replacement, owned);
  await retainedClick();
  assert.equal(calls, 2, "same-registration replacement fences the original before close");
  await button(replacement).listeners.get("click")();
  assert.equal(calls, 3);

  await owned.onClose();
  await retainedClick();
  assert.equal(calls, 3);
  const removedButton = button(replacement);
  const replacementClick = removedButton.listeners.get("click");
  removedButton.remove();
  await replacementClick();
  assert.equal(calls, 3, "a detached control cannot start work even while its view is current");
  await replacement.onClose();
  await replacementClick();
  assert.equal(calls, 3);
  await replacement.onOpen();
  assert.notEqual(button(replacement), removedButton);
  await replacementClick();
  assert.equal(calls, 3, "reopening does not reinstate a retired control");
  await replacement.onClose();
  leaf.view = new ItemView(leaf);
  const fresh = await reveal(host);
  assert.equal(calls, 3);
  status.dispose();
  await fresh.listeners.get("click")();
  assert.equal(calls, 3);
  assert.equal(leaf.detached, false);
});

test("both desktop entry points use the same guarded maintenance and revoked scope does no work", async (t) => {
  const f = desktopFixture();
  const registration = f.register();
  t.after(registration.dispose);
  const first = await reveal(f.h);
  assert.deepEqual(f.calls, []);
  await Promise.all([first.listeners.get("click")(), first.listeners.get("click")()]);
  assert.deepEqual(f.calls, ["verify", "reconcile"]);
  assert.equal(f.h.item.textContent, "OKP: error");
  await assert.rejects(f.commands[0].callback(), /PILOT_UNAVAILABLE/u);
  assert.deepEqual(f.calls, ["verify", "reconcile", "verify", "reconcile"]);
  const current = button(f.h.panel);
  f.revoke();
  await current.listeners.get("click")();
  assert.equal(f.h.item.textContent, "OKP: unavailable");
  assert.deepEqual(f.calls, ["verify", "reconcile", "verify", "reconcile"]);
  await registration.dispose();
  await current.listeners.get("click")();
  assert.deepEqual(f.calls, ["verify", "reconcile", "verify", "reconcile", "close"]);
});

test("sidebar groups canonical observations without replacing the mounted action", async (t) => {
  const host = statusHost(VIEW_TYPE);
  const status = registerIndexStatus(
    host.plugin,
    ItemView,
    () => host.admitted,
    async () => {},
  );
  t.after(status.dispose);
  const action = await reveal(host);
  const metrics = host.panel.contentEl.children[1];
  assert.equal(host.panel.indexControls, undefined);
  assert.equal(host.panel.contentEl.children.length, 2);
  assert.equal(host.panel.contentEl.children[0], action);
  const headings = () => metrics.children.filter((row) => row.tag === "h3").map((row) => row.text);
  assert.deepEqual(headings(), ["Index and coverage", "Search"]);
  const observation = {
    kind: "full",
    at: 0,
    outcomes: { complete: 1, empty: 0, partial: 0, pending: 0, failed: 0, unsupported: 0 },
    oversized: 2,
  };
  status.state("checked", 1, observation, 1000);
  assert.deepEqual(headings(), ["Index and coverage", "Maintenance", "Search"]);
  assert.equal(button(host.panel), action);
  const rows = metrics.children.filter((row) => row.tag === "p").map((row) => row.text);
  assert.ok(rows.some((text) => text.includes("1 complete")));
  assert.ok(rows.includes("Markdown excluded over 64 KiB at full reconciliation: 2"));
  assert.equal(host.item.title, rows.join(". ") + ". Open OKP index details.");
  status.state("checked", 1, { ...observation, oversized: -1 }, 1000);
  assert.match(host.item.title, /Markdown excluded over 64 KiB at full reconciliation: unknown/u);
  host.admitted = false;
  status.state("checking");
  assert.deepEqual(headings(), ["Index and coverage", "Search"]);
  assert.equal(button(host.panel), action);
  assert.equal(
    metrics.children.some((row) => row.text.includes("1 complete")),
    false,
  );
});

test("ordinary explicit refresh is single-flight, independent of search and fenced with its view", async (t) => {
  const release = Promise.withResolvers();
  let reconcile = () => release.promise;
  const f = desktopFixture(true, true, () => reconcile());
  const registration = f.register();
  t.after(async () => {
    release.resolve();
    await registration.dispose();
  });
  f.h.item.listeners.get("click")();
  await turn();
  const view = f.h.panel;
  const refresh = view.refreshButton;
  assert.equal(refresh.text, "Refresh Markdown index");
  assert.equal(f.commands[1].id, "refresh-ordinary-markdown-index");
  const click = refresh.listeners.get("click");
  const refreshing = click();
  await turn();
  assert.deepEqual(f.calls, ["verify", "reconcile"]);
  await Promise.all([f.commands[1].callback(), f.commands[0].callback(), click()]);
  assert.equal(view.refreshButton, refresh);
  assert.deepEqual(f.calls, ["verify", "reconcile"]);
  release.resolve();
  await refreshing;
  assert.equal(f.h.item.textContent, "OKP: search");
  await f.commands[1].callback();
  assert.deepEqual(f.calls, ["verify", "reconcile", "verify", "reconcile"]);
  reconcile = () => {
    throw Error("synthetic refusal");
  };
  await assert.rejects(f.commands[1].callback(), /PILOT_UNAVAILABLE/u);
  assert.equal(f.h.item.textContent, "OKP: error");
  const interrupted = Promise.withResolvers();
  reconcile = () => interrupted.promise;
  const pending = f.commands[1].callback();
  await turn();
  f.events.get("modify")({ path: "sources/changed.md" });
  interrupted.resolve();
  await pending;
  assert.equal(f.h.item.textContent, "OKP: changes");
  const expected = Array.from({ length: 4 }, () => ["verify", "reconcile"]).flat();
  assert.deepEqual(f.calls, expected);
  view.refreshButton.remove();
  await click();
  assert.deepEqual(f.calls, expected);
  f.revoke();
  await f.commands[1].callback();
  assert.equal(f.h.item.textContent, "OKP: unavailable");
  assert.deepEqual(f.calls, expected);
  await registration.dispose();
  await f.commands[1].callback();
  assert.deepEqual(f.calls, [...expected, "close"]);
});
