import assert from "node:assert/strict";
import { test } from "node:test";
import controls from "../plugin/desktop/copied-index-controls.cjs";
import { Modal } from "./support/modal-test-double.mjs";

function harness(t, locale = "en") {
  const root = new Modal().contentEl;
  const calls = [];
  let snapshot = { phase: "idle" };
  const pending = Promise.withResolvers();
  function report(phase) {
    snapshot = { phase };
    mounted.render(phase);
  }
  const owner = {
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
  const mounted = controls.mountIndexControls(
    root,
    owner,
    () => true,
    locale,
    () => {
      mounted.render(snapshot.phase);
    },
  );
  t.after(mounted.dispose);
  const [progress, actions] = root.children[0].children;
  const [start, pause, resume] = actions.children;
  root.contains = (button) => actions.children.includes(button);
  report("idle");
  return { progress, start, pause, resume, calls, pending, report, mounted, owner };
}

test("native actions track window boundaries and exact phase enablement", async (t) => {
  const h = harness(t);
  for (const [phase, enabled] of [
    ["idle", ["start"]],
    ["discovering", ["pause"]],
    ["indexing", ["pause"]],
    ["pausing", ["resume"]],
    ["finalizing", []],
    ["paused", ["resume"]],
    ["reconciled", ["start"]],
    ["unavailable", []],
    ["unknown", []],
  ]) {
    h.report(phase);
    for (const action of ["start", "pause", "resume"])
      assert.equal(h[action].disabled, !enabled.includes(action), `${phase} ${action}`);
    assert.equal(
      h.progress.hidden,
      !["discovering", "indexing", "pausing", "finalizing"].includes(phase),
    );
  }
  h.report("idle");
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
  assert.equal(h.progress.hidden, false);
  assert.equal(h.pause.disabled, true);
  assert.equal(h.resume.disabled, false);
  assert.equal(h.resume.textContent, "Cancel pause request");
  const cancelled = h.resume.activate();
  assert.equal(h.resume.disabled, true);
  assert.equal(h.pause.disabled, false);
  const pausingAgain = h.pause.activate();
  h.report("finalizing");
  assert.ok([h.start, h.pause, h.resume].every((button) => button.disabled));
  assert.equal(h.progress.hidden, false);
  h.report("paused");
  h.pending.resolve();
  await Promise.all([running, pausing, cancelled, pausingAgain]);
  assert.equal(h.progress.hidden, true);
  await h.resume.activate();
  assert.deepEqual(h.calls, ["start", "pause", "resume", "pause", "resume"]);
  h.report("reconciled");
  assert.equal(h.start.disabled, false);
  assert.equal(h.start.textContent, "Start reconciliation");
});

test("rejection hides private details and disables every action", async (t) => {
  const h = harness(t);
  const running = h.start.activate();
  h.pending.reject(Error("private path and token"));
  await running;
  h.report("idle");
  assert.equal(h.progress.hidden, true);
  assert.ok([h.start, h.pause, h.resume].every((button) => button.disabled));
});

for (const locale of ["en", "ru"]) {
  test(`only a verified recovery transition enables retry in ${locale}`, async (t) => {
    const h = harness(t, locale);
    const running = h.start.activate();
    h.owner.snapshot = () => ({ phase: "retryable", reason: "enrollment" });
    h.report("retryable");
    h.pending.reject(Error("private path and token"));
    await running;
    assert.equal(h.progress.hidden, true);
    assert.ok(h.start.disabled && h.pause.disabled && !h.resume.disabled);
    assert.equal(
      h.resume.textContent,
      locale === "ru" ? "Повторить сверку" : "Retry reconciliation",
    );
    h.owner.resume = async () => h.report("indexing");
    await h.resume.activate();
    assert.ok(h.resume.disabled && !h.pause.disabled);
    h.report("unavailable");
    assert.ok(h.start.disabled && h.pause.disabled && h.resume.disabled);
  });
}

test("cleanup removes listeners and fences retained callbacks and late settlements", async (t) => {
  const h = harness(t);
  const retained = h.start.handlers.click;
  const running = h.start.activate();
  h.mounted.dispose();
  assert.equal(h.start.handlers.click, undefined);
  h.report("reconciled");
  h.pending.resolve();
  await running;
  await retained();
  assert.deepEqual(h.calls, ["start"]);
  assert.equal(h.progress.hidden, false);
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
