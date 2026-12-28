import assert from "node:assert/strict";
import { test } from "node:test";
import controls from "../plugin/desktop/copied-index-controls.cjs";
import { Modal } from "./support/modal-test-double.mjs";

function harness(t) {
  const root = new Modal().contentEl;
  const calls = [];
  const listeners = new Set();
  let snapshot = { phase: "idle", aggregate: null };
  const pending = Promise.withResolvers();
  function report(phase, aggregate = null) {
    snapshot = { phase, aggregate };
    for (const listener of listeners) listener(snapshot);
  }
  const owner = {
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start() {
      calls.push("start");
      report("indexing");
      return pending.promise;
    },
    pause() {
      calls.push("pause");
      report("pausing");
      return pending.promise;
    },
    resume() {
      calls.push("resume");
      report("indexing");
      return pending.promise;
    },
  };
  const mounted = controls.mountIndexControls(root, owner, () => true);
  t.after(mounted.dispose);
  const [status, progress, actions] = root.children[0].children;
  const [start, pause, resume] = actions.children;
  return { status, progress, start, pause, resume, calls, listeners, pending, report, mounted };
}

test("native actions track window boundaries and only show reconciled counts", async (t) => {
  const h = harness(t);
  assert.equal(h.status.attr.role, "status");
  assert.equal(h.progress.tag, "progress");
  assert.equal(h.progress.hidden, true);
  assert.equal(h.start.attr.type, "button");
  assert.match(h.start.textContent, /Start \/ resume/u);
  assert.equal(h.pause.disabled, true);
  assert.equal(h.resume.disabled, true);
  const running = h.start.activate(" ");
  assert.equal(h.progress.hidden, false);
  assert.equal(h.progress.attr.value, undefined);
  assert.equal(h.start.disabled, true);
  h.start.activate();
  const pausing = h.pause.activate();
  assert.match(h.status.textContent, /current window/u);
  assert.equal(h.pause.disabled, true);
  assert.equal(h.resume.disabled, true);
  h.report("paused", { status: "reconciled", planned: 42 });
  h.pending.resolve();
  await Promise.all([running, pausing]);
  assert.equal(h.progress.hidden, true);
  assert.doesNotMatch(h.status.textContent, /42/u);
  await h.resume.activate();
  assert.deepEqual(h.calls, ["start", "pause", "resume"]);
  h.report("reconciled", {
    status: "reconciled",
    planned: 42,
    outcomes: { failed: 2, partial: 1 },
  });
  assert.match(h.status.textContent, /42 catalogued.*1 partial.*2 failed/u);
  assert.doesNotMatch(h.status.textContent, /%/u);
  assert.match(h.status.textContent, /Coverage incomplete/u);
  assert.equal(h.start.disabled, false);
  h.report("indexing");
  assert.doesNotMatch(h.status.textContent, /42/u);
});

test("rejection hides private details and disables every action", async (t) => {
  const h = harness(t);
  const running = h.start.activate();
  h.pending.reject(Error("private path and token"));
  await running;
  assert.match(h.status.textContent, /unavailable/u);
  assert.doesNotMatch(h.status.textContent, /private/u);
  assert.equal(h.progress.hidden, true);
  assert.ok([h.start, h.pause, h.resume].every((button) => button.disabled));
});

test("cleanup removes listeners and fences retained callbacks and late settlements", async (t) => {
  const h = harness(t);
  const retained = h.start.handlers.click;
  const running = h.start.activate();
  h.mounted.dispose();
  assert.equal(h.listeners.size, 0);
  assert.equal(h.start.handlers.click, undefined);
  h.report("reconciled");
  h.pending.resolve();
  await running;
  await retained();
  assert.deepEqual(h.calls, ["start"]);
  assert.match(h.status.textContent, /Reconciling/u);
});

test("vault events forward original coordinates once and retire on partial registration", () => {
  const refs = new Map();
  const calls = [];
  const vault = {
    on(event, callback) {
      refs.set(event, callback);
      return event;
    },
    offref(ref) {
      refs.delete(ref);
    },
  };
  const plugin = { app: { vault }, registerEvent() {} };
  const owner = { notify: (...args) => calls.push(args) };
  const dispose = controls.forwardVaultChanges(plugin, owner);
  assert.deepEqual([...refs.keys()], ["modify", "create", "delete", "rename"]);
  const rename = refs.get("rename");
  rename({ path: ".hidden/note.md" }, "note.md");
  dispose();
  rename({ path: "other.md" }, "note.md");
  assert.deepEqual(calls, [["rename", ".hidden/note.md", "note.md"]]);
  assert.equal(refs.size, 0);
  plugin.registerEvent = () => {
    throw Error("registration failed");
  };
  assert.throws(() => controls.forwardVaultChanges(plugin, owner), /registration failed/u);
  assert.equal(refs.size, 0);
});

test("single event subscription spans initial asynchronous binding and retires with owner", async () => {
  const refs = new Map(),
    pending = Promise.withResolvers(),
    notifications = [];
  const vault = {
    on: (event, callback) => {
      refs.set(event, callback);
      return event;
    },
    offref: (ref) => refs.delete(ref),
  };
  const plugin = { app: { vault }, registerEvent() {} };
  let retired = false;
  const binding = controls.bindOperationalEvents(
    plugin,
    () => pending.promise,
    (path) => typeof path === "string" && !path.startsWith("."),
  );
  refs.get("modify")({ path: ".obsidian/app.json" });
  refs.get("modify")({ path: "test.md" });
  refs.get("rename")({ path: "second.md" }, "test.md");
  pending.resolve({
    notify: (...args) => notifications.push(args),
    dispose: () => {
      retired = true;
    },
  });
  const owner = await binding;
  assert.deepEqual(notifications, [["modify", "test.md", undefined]]);
  refs.get("delete")({ path: "second.md" });
  assert.equal(notifications.length, 2);
  await owner.dispose();
  assert.equal(refs.size, 0);
  assert.equal(retired, true);
});
