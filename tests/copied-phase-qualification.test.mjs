import assert from "node:assert/strict";
import { test } from "node:test";
import controls from "../plugin/desktop/copied-index-controls.cjs";
import { qualify, withRetiredOwner } from "./support/copied-phase-qualification.mjs";

// Exercise the handoff seam only. These groups confer no host admission.
const idle = () => ({ empty: () => true });

test("the installed caller refuses a non-renderer before touching the plugin", async () => {
  let touched = false;
  const plugin = {
    onunload() {
      touched = true;
    },
  };
  await assert.rejects(
    qualify(plugin, { apiVersion: "1.16.2" }, "a".repeat(64), true),
    /^Error: QUALIFICATION_RENDERER$/u,
  );
  assert.equal(touched, false);
});

test("binding waits for the actual retirement receipt and delivery waits for disposal", async () => {
  const normal = Promise.withResolvers();
  const disposal = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const calls = [];
  const plugin = {
    onunload() {
      calls.push("unload");
      this.retirement = normal.promise;
    },
  };
  const result = withRetiredOwner(
    plugin,
    () => {
      calls.push("admit");
      return { empty: () => calls.push("empty") > 0 };
    },
    async () => {
      calls.push("bind");
      return {
        dispose() {
          calls.push("dispose");
          entered.resolve();
          return disposal.promise;
        },
      };
    },
    () => [1],
  ).then((value) => {
    calls.push("deliver");
    return value;
  });
  const barrier = ["admit", "empty"];
  assert.deepEqual(calls, [...barrier, "unload"]);
  normal.resolve();
  await entered.promise;
  const draining = [...barrier, "unload", ...barrier, "bind", "dispose"];
  assert.deepEqual(calls, draining);
  disposal.resolve();
  assert.deepEqual(await result, [1]);
  assert.deepEqual(calls, [...draining, ...barrier, "deliver"]);
});

for (const [failure, refuse] of [
  [
    "admission",
    () => {
      throw Error("private");
    },
  ],
  ["populated", () => ({ empty: () => false })],
  [
    "throwing",
    () => ({
      empty: () => {
        throw Error("private");
      },
    }),
  ],
  ["indeterminate", () => ({ empty: () => undefined })],
  ["truthy", () => ({ empty: () => 1 })],
]) {
  for (const [stage, barrier, expected] of [
    ["before unload", 1, []],
    ["after retirement", 2, ["unload"]],
    ["after disposal", 3, ["unload", "bind", "sample", "dispose"]],
  ]) {
    test(stage + " refuses " + failure + " without delivery", async () => {
      const calls = [];
      let admissions = 0,
        checks = 0;
      const plugin = {
        onunload() {
          calls.push("unload");
          this.retirement = Promise.resolve();
        },
      };
      const run = () =>
        withRetiredOwner(
          plugin,
          () => {
            const group = ++admissions === barrier ? refuse() : idle();
            return {
              empty() {
                checks++;
                return group.empty();
              },
            };
          },
          () => {
            calls.push("bind");
            return {
              async dispose() {
                calls.push("dispose");
              },
            };
          },
          () => {
            calls.push("sample");
            return [1];
          },
        ).then(() => calls.push("deliver"));
      await assert.rejects(run(), /^Error: QUALIFICATION_HOLD$/u);
      assert.equal(admissions, barrier);
      assert.equal(checks, barrier - Number(failure === "admission"));
      assert.deepEqual(calls, expected);
      await assert.rejects(run(), /^Error: QUALIFICATION_HOLD$/u);
      assert.equal(admissions, barrier);
      assert.deepEqual(calls, expected);
    });
  }
}

test("missing, rejected, ambiguous or already consumed retirement prevents binding", async () => {
  for (const status of ["missing", "rejected", "ambiguous", "retired", "replaced", "throw"]) {
    const plugin = {
      retirement: status === "retired" ? Promise.resolve() : undefined,
      onunload() {
        if (status === "throw") throw Error("private");
        if (status === "replaced") {
          this.retirement = Promise.resolve().then(() => {
            this.retirement = Promise.resolve();
          });
        }
        if (status === "rejected") this.retirement = Promise.reject(Error("private"));
        if (status === "ambiguous") this.retirement = Promise.resolve(false);
      },
    };
    let binds = 0;
    const run = () =>
      withRetiredOwner(plugin, idle, () => {
        binds++;
        throw Error("private");
      });
    await assert.rejects(run(), /^Error: QUALIFICATION_HOLD$/u);
    await assert.rejects(run(), /^Error: QUALIFICATION_HOLD$/u);
    assert.equal(binds, 0);
  }
});

test("a failed plan drains once and uncertain disposal suppresses delivery", async () => {
  for (const outcome of ["plan", "rejection", "missing", "ambiguous", "replaced"]) {
    const plugin = {
      onunload() {
        this.retirement = Promise.resolve();
      },
    };
    let disposals = 0;
    let deliveries = 0;
    await assert.rejects(
      withRetiredOwner(
        plugin,
        idle,
        () => ({
          dispose() {
            disposals++;
            if (outcome === "rejection") return Promise.reject(Error("private"));
            if (outcome === "missing") return;
            if (outcome === "replaced") plugin.retirement = Promise.resolve();
            return Promise.resolve(outcome === "ambiguous" ? false : undefined);
          },
        }),
        () => {
          if (outcome === "plan") throw Error("private");
          return [1];
        },
      ).then(() => deliveries++),
      /^Error: QUALIFICATION_HOLD$/u,
    );
    assert.equal(disposals, 1);
    assert.equal(deliveries, 0);
  }
});

test("event teardown failure fences retained callbacks, drains once and suppresses delivery", async () => {
  const callbacks = [];
  let drains = 0,
    notifications = 0,
    deliveries = 0;
  const plugin = {
    app: {
      vault: {
        on(event, callback) {
          callbacks.push(callback);
          return event;
        },
        offref() {
          throw Error("private");
        },
      },
    },
    registerEvent() {},
    onunload() {
      this.retirement = Promise.resolve();
    },
  };
  const bind = () =>
    controls.bindOperationalEvents(
      plugin,
      () => ({
        notify() {
          notifications++;
        },
        async dispose() {
          drains++;
        },
      }),
      () => true,
    );
  const result = withRetiredOwner(plugin, idle, bind, () => {
    callbacks[0]({ path: "note.md" });
    return [1];
  }).then(() => deliveries++);
  await assert.rejects(result, /^Error: QUALIFICATION_HOLD$/u);
  assert.equal(callbacks.length, 4);
  for (const callback of callbacks) callback({ path: "note.md" });
  assert.equal(notifications, 1);
  assert.equal(drains, 1);
  assert.equal(deliveries, 0);
});
