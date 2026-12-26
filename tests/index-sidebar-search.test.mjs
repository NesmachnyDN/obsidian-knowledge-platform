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
  await initial.listeners.get("click")();
  assert.equal(calls, 1);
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
  const replacementClick = button(replacement).listeners.get("click");
  await replacement.onClose();
  await replacementClick();
  assert.equal(calls, 3);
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
