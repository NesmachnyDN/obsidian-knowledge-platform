import assert from "node:assert/strict";
import { test } from "node:test";
import { registerManagedMarkdownPilot } from "../plugin/synthetic/observed-pilot.cjs";
import { hostHarness } from "./support/pilot-host-harness.mjs";

const root = "/tmp/okp-markdown-pilot-Registration";
const events = ["modify", "create", "delete", "rename"];

function failRegistration(stage) {
  const h = hostHarness({ root, sources: root + "/sources" });
  const original = Error("registration failure");
  const release = Promise.withResolvers();
  let closes = 0,
    starts = 0,
    work = 0;
  const early = [];
  const operations = {
    sourceRoot: root + "/sources",
    scope: "public",
    verify() {
      work++;
    },
    selected() {
      work++;
    },
    reconcile() {
      work++;
    },
    close() {
      closes++;
      return release.promise;
    },
  };
  const { plugin } = h;
  const { vault } = plugin.app;
  const addCommand = plugin.addCommand;
  plugin.addCommand = (command) => {
    addCommand(command);
    early.push(command.callback());
    if (stage === "command") throw original;
  };
  const on = vault.on;
  vault.on = (event, callback) => {
    const ref = on(event, callback);
    callback({ path: "Early.md" });
    if (stage === "on-" + event) throw original;
    return ref;
  };
  const registerEvent = plugin.registerEvent;
  plugin.registerEvent = (ref) => {
    registerEvent(ref);
    if (stage === "register-" + ref) throw original;
  };
  let retirement;
  assert.throws(
    () =>
      registerManagedMarkdownPilot(
        h.CaptureModal,
        plugin,
        root,
        () => {
          starts++;
          throw Error("unexpected reader");
        },
        operations,
      ),
    (error) => {
      assert.equal(error.message, "PILOT_UNAVAILABLE");
      assert.equal(error.cause, original);
      assert(error.retirement instanceof Promise);
      retirement = error.retirement;
      return true;
    },
  );
  return { h, retirement, release, early, counts: () => [closes, starts, work] };
}

for (const stage of [
  "command",
  ...events.flatMap((event) => ["on-" + event, "register-" + event]),
]) {
  test("partial managed registration retires on " + stage, async () => {
    const { h, retirement, release, early, counts } = failRegistration(stage);
    let retired = false;
    const settled = retirement.then(() => {
      retired = true;
    });
    try {
      await Promise.all(early);
      for (const callback of h.handlers.values()) callback({ path: "Late.md" });
      await h.commands[0].callback();
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(counts(), [1, 0, 0]);
      assert.equal(h.modal, undefined);
      assert.equal(retired, false);
    } finally {
      release.resolve();
      await settled;
    }
    assert.equal(retired, true);
    assert.deepEqual(counts(), [1, 0, 0]);
  });
}

test("failed retirement remains observable to the owner", async () => {
  const { retirement, release, early, counts } = failRegistration("register-rename");
  const failed = assert.rejects(retirement, /unretired/u);
  await Promise.all(early);
  release.reject(Error("unretired"));
  await failed;
  assert.deepEqual(counts(), [1, 0, 0]);
});
