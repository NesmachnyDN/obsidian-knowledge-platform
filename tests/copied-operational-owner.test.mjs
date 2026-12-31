import {
  reconciled as complete,
  testCoordinator,
  loadCoordinator,
  measuredWriter,
  modalReader,
  trialClock,
  assertTrial,
} from "./support/copied-operational-result.mjs";
import assert from "node:assert/strict";
import { hostHarness } from "./support/pilot-host-harness.mjs";
import { context, preparePrivateCopy } from "./support/copied-corpus.mjs";
import { join } from "node:path";
import { writeFileSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { COPIED_CORPUS_PROFILE } from "../core/source-coordinates.mjs";

const require = createRequire(import.meta.url);
const root = "/pilot/Architecture-Knowledge-Pilot";
const a = "a".repeat(64);
const b = "b".repeat(64);

function load(name, replacements) {
  const path = require.resolve(`../plugin/desktop/${name}.cjs`);
  const local = createRequire(path);
  const module = { exports: {} };
  runInNewContext(readFileSync(path, "utf8"), {
    module,
    structuredClone,
    setTimeout,
    clearTimeout,
    require: (id) => (Object.hasOwn(replacements, id) ? replacements[id] : local(id)),
  });
  return module.exports;
}

function initialState() {
  return {
    token: a,
    stamp: "grant",
    generation: 0,
    commands: 0,
    events: 0,
    pins: 0,
    snapshots: 0,
  };
}

function fixture(withDiscovery = false) {
  const calls = [];
  const state = { ...initialState(), withDiscovery, clock: trialClock() };
  const vault = {
    adapter: { getBasePath: () => root },
    configDir: ".obsidian",
    on() {
      state.events++;
    },
  };
  const plugin = {
    app: { vault },
    addCommand() {
      state.commands++;
    },
    registerEvent() {},
  };
  const receipt = {
    async pinReceipt() {
      if (++state.pins === state.failPin) throw Error("private");
      return this.readReceipt();
    },
    async readReceipt() {
      state.reading?.resolve();
      await state.admission?.promise;
      if (state.invalid) throw Error("private");
      return state.token;
    },
    async publishReceipt(old, next) {
      assert.equal(state.writer, false);
      assert.equal(old, state.token);
      calls.push("publish");
      if (state.publishFailure) throw Error("private");
      state.token = next;
    },
  };
  const read = {
    checkCopiedMapping: async () => () => {},
    copiedSnapshot() {
      if (++state.snapshots === state.failSnapshot) throw Error("private");
      return {
        proof: { root: "fixed", token: state.token, observed: state.token },
        grant: { stamp: state.stamp },
      };
    },
    async bindCopiedRead(visible) {
      assert.equal(visible, root);
      const id = ++state.generation;
      calls.push(`bind:${id}`);
      if (state.failBind) throw Error("private");
      const token = state.token;
      await state.binding?.promise;
      state.onBind?.();
      let closed = false;
      return {
        start() {},
        operations: {
          vault: root,
          scope: "restricted",
          profile: COPIED_CORPUS_PROFILE,
          sourceRoot: "/pilot/Copy/Notes",
          pinFile() {},
          pinGeneration: state.withDiscovery ? () => () => {} : undefined,
          check() {
            if (closed || token !== state.token) throw Error("REVOKED");
          },
          close() {
            closed = true;
            calls.push(`close:${id}`);
            if (state.failClose) throw Error("private");
          },
        },
      };
    },
  };
  const registration = require("../plugin/synthetic/observed-registration.cjs");
  const pilot = {
    registerCopiedReadPilot(...args) {
      if (state.failRegistration) throw Error("private");
      return registration.registerCopiedReadPilot(
        (Modal, host, visible, start, operations, binary, status, options) => {
          const id = state.generation;
          let revoked = false;
          const admitted = () => !revoked && !state.failAdmission;
          const actions = registration.registerOwnedActions(host, {
            maintenance: operations,
            mixed: true,
            admitted,
            options,
            async prepare(refresh, Surface) {
              await state.search?.promise;
              if (admitted()) Surface(id);
            },
            async dispose() {
              revoked = true;
              calls.push(`revoke:${id}`);
              await state.retirement?.promise;
              operations.close();
            },
          });
          state.actions = actions;
          return actions;
        },
        ...args,
      );
    },
  };
  const coordinator = testCoordinator(load, state, calls);
  const { createCopiedOperationalOwner } = load("copied-operational-owner", {
    "../../tools/internal/copied-maintenance-reply.mjs": state.clock,
    "./copied-read.cjs": read,
    "./copied-operational-receipt.cjs": { createCopiedOperationalReceipt: () => receipt },
    "./copied-index-coordinator.cjs": coordinator,
    "../synthetic/observed-pilot.cjs": pilot,
    "../../tools/fixture-inventory.mjs": { unchanged: assert.equal },
  });
  const create = () =>
    createCopiedOperationalOwner(class {}, plugin, undefined, state.diagnostic, state.afterStartup);
  async function createReconciled() {
    const owner = await create();
    state.nextToken = state.token;
    assert.equal((await owner.resume()).phase, "reconciled");
    state.nextToken = undefined;
    calls.length = 0;
    return owner;
  }
  return { calls, state, vault, create, createReconciled };
}

test("startup trial releases its sink before the next reader generation", async () => {
  const h = fixture();
  const samples = [];
  h.state.diagnostic = (sample) => samples.push([...sample]);
  const owner = await h.createReconciled();
  await owner.start();
  assert.equal(samples.length, 1);
  assert.equal(samples[0][11], 0);
  assert.equal(samples[0][13], 1);
  await owner.dispose();
});

for (const fault of ["missing", "expiry", "failed bind", "paused"]) {
  test("trial drops incomplete observations on " + fault, async (t) => {
    const h = fixture();
    const samples = [];
    h.state.diagnostic = (sample) => samples.push([...sample]);
    h.state.missing = fault === "missing";
    h.state.failBind = fault === "failed bind";
    const owner = await h.create();
    t.after(() => owner.dispose());
    if (fault === "expiry") h.state.onBind = h.state.clock.expire;
    const plan = owner.resume();
    if (fault === "paused") owner.pause();
    if (h.state.failBind) await assert.rejects(plan, /INDEX_UNAVAILABLE/u);
    else await plan;
    assert.deepEqual(samples, []);
  });
}

for (const scenario of ["mutation", "retained", "late pause"]) {
  const latePause = scenario === "late pause";
  const retained = scenario === "retained";
  test(`desktop discovery serves a guarded query through the real copied registration and modal (${scenario})`, async (t) => {
    const { vault, notes } = context(t);
    const file = join(notes, "a.md");
    writeFileSync(file, "FIRST");
    writeFileSync(join(notes, "b.md"), "KEEP");
    const copy = await preparePrivateCopy(vault);
    const host = hostHarness({ sources: notes });
    host.root = root;
    host.plugin.app.vault.configDir = ".obsidian";
    const samples = [];
    const publications = [];
    const writer = measuredWriter(t, copy.root, latePause);
    let token = copy.token,
      starts = 0;
    const entered = Promise.withResolvers();
    const gate = Promise.withResolvers();
    const publication = Promise.withResolvers();
    const published = Promise.withResolvers();
    const receipt = {
      readReceipt: () => token,
      pinReceipt: () => token,
      async publishReceipt(old, next) {
        assert.equal(old, token);
        if (starts) {
          publications.push(next);
          published.resolve();
          await publication.promise;
        }
        token = next;
      },
    };
    const bind = modalReader(
      root,
      copy,
      () => token,
      () => starts++,
    );
    const coordinator = loadCoordinator(load, {
      async reconcileCopiedWindow(current, signal, retire, measure) {
        if (measure && (latePause || retained) && !writer.receipts.length) {
          entered.resolve();
          await gate.promise;
        }
        return writer.reconcileCopiedWindow(
          current,
          signal,
          retire &&
            (async () => {
              if (starts && !latePause) {
                entered.resolve();
                await gate.promise;
              }
              await retire();
            }),
          measure,
        );
      },
    });
    const { createCopiedOperationalOwner } = load("copied-operational-owner", {
      "../../tools/internal/copied-maintenance-reply.mjs": trialClock(),
      "./copied-read.cjs": {
        checkCopiedMapping: async () => () => {},
        copiedSnapshot: () => ({
          proof: { root: copy.root, token, observed: token },
          grant: { stamp: "grant" },
        }),
        bindCopiedRead: bind,
      },
      "./copied-operational-receipt.cjs": { createCopiedOperationalReceipt: () => receipt },
      "./copied-index-coordinator.cjs": coordinator,
      "../../tools/fixture-inventory.mjs": { unchanged: assert.equal },
    });
    const owner = await createCopiedOperationalOwner(
      host.CaptureModal,
      host.plugin,
      host.Notice,
      (sample) => samples.push([...sample]),
      true,
    );
    t.after(async () => {
      gate.resolve();
      publication.resolve();
      await owner.dispose();
    });
    await owner.resume();
    await owner.searchIn(host.CaptureModal);
    const modal = host.modal;
    const admittedToken = token;
    if (scenario === "mutation") writeFileSync(file, "SECOND");
    const run = owner.start();
    await Promise.race([entered.promise, run]);
    assert.equal(owner.snapshot().phase, "discovering");
    modal.input.value = "KEEP";
    await modal.search();
    assert.equal(modal.hits[0].sourcePath, "b.md");
    assert.match(modal.coverage.textContent, /unverified/u);
    modal.input.value = "FIRST";
    await modal.search();
    assert.equal(modal.hits.length, scenario === "mutation" ? 0 : 1);
    gate.resolve();
    await Promise.race([published.promise, run]);
    assert.equal(Boolean(modal.closed), !retained);
    assert.equal(owner.checkAdmission(), retained);
    publication.resolve();
    const final = await run;
    assert.equal(final.phase, "reconciled");
    assert.deepEqual(final.aggregate, writer.receipts.at(-1).result);
    assert.deepEqual(
      publications,
      writer.receipts.map((r) => r.token),
    );
    if (latePause)
      assert.deepEqual(writer.receipts[0], { token: admittedToken, result: { status: "paused" } });
    assert.deepEqual(
      writer.receipts.map((r) => r.result.status),
      latePause ? ["paused", "reconciled"] : ["reconciled"],
    );
    const expected = retained
      ? [1, 1, 1, 1, 1, 1, 1, 1, 1, 40, 10, 0, 0, 0, 0, 100, 500]
      : [1, 1, 1, 1, 1, 1, 1, 1, 1, 40, 10, 1, 100, 1, 100, 100, 900];
    assertTrial(samples, latePause ? [] : [expected]);
    if (retained) {
      assert.equal(starts, 1);
      assert.equal(token, admittedToken);
      await modal.search();
      assert.equal(modal.hits[0].sourcePath, "a.md");
      return;
    }
    await owner.searchIn(host.CaptureModal);
    host.modal.input.value = latePause ? "FIRST" : "SECOND";
    await host.modal.search();
    assert.equal(host.modal.hits[0].sourcePath, "a.md");
    assert.equal(starts, 2);
  });
}

test("desktop discovery retains verified search until the first write", async () => {
  const h = fixture(true);
  const samples = [];
  h.state.diagnostic = (sample) => samples.push([...sample]);
  h.state.afterStartup = true;
  const owner = await h.createReconciled();
  const hits = [];
  const search = () => owner.searchIn((id) => hits.push(id));
  h.state.unchanged = true;
  async function discover() {
    h.state.entered = Promise.withResolvers();
    h.state.discovery = Promise.withResolvers();
    const run = owner.start();
    await h.state.entered.promise;
    assert.equal(owner.snapshot().phase, "discovering");
    assert.equal(owner.snapshot().aggregate, null);
    await search();
    h.state.discovery.resolve();
    return { run };
  }
  const first = await discover();
  assert.equal((await first.run).phase, "reconciled");
  assert.deepEqual(h.calls, ["discovery", "publish"]);
  assert.equal(samples.length, 1);
  h.state.unchanged = false;
  h.state.retirement = Promise.withResolvers();
  const second = await discover();
  await new Promise(setImmediate);
  assert.deepEqual(hits, [1, 1]);
  assert.equal(owner.checkAdmission(), false);
  assert.equal(h.calls.at(-1), "revoke:1");
  h.state.retirement.resolve();
  assert.equal((await second.run).phase, "reconciled");
  assert.equal(samples.length, 1);
  assert.deepEqual(h.calls.slice(3), ["revoke:1", "close:1", "window", "publish", "bind:2"]);
  await owner.dispose();
});

test("retire the exact reader before writing, pause at the boundary, rebind and resume", async () => {
  const h = fixture();
  const owner = await h.createReconciled();
  await assert.rejects(h.create(), /REVOKED/u);
  const phases = [];
  const unsubscribe = owner.subscribe(({ phase }) => phases.push(phase));
  const results = [];
  h.state.search = Promise.withResolvers();
  const old = owner.searchIn((id) => results.push(id));
  h.state.retirement = Promise.withResolvers();
  h.state.entered = Promise.withResolvers();
  h.state.window = Promise.withResolvers();
  h.state.result = { status: "paused" };
  h.state.withDiscovery = true;
  const run = owner.start();
  assert.equal(owner.start(), run);
  assert.equal(owner.checkAdmission(), false);
  assert.deepEqual(h.calls, ["revoke:1"]);
  h.state.search.resolve();
  await old;
  await owner.searchIn((id) => results.push(id));
  assert.deepEqual(results, []);
  h.state.retirement.resolve();
  await h.state.entered.promise;
  assert.equal(owner.pause(), run);
  h.state.window.resolve();
  assert.equal((await run).phase, "paused");
  assert.deepEqual(h.calls, ["revoke:1", "close:1", "window", "publish", "bind:2"]);
  await owner.searchIn((id) => results.push(id));
  assert.deepEqual(results, [2]);
  h.state.writer = undefined;
  h.state.result = complete;
  const resumed = owner.resume();
  assert.equal(owner.snapshot().phase, "indexing");
  assert.equal((await resumed).phase, "reconciled");
  assert.equal(owner.checkAdmission(), true);
  assert.deepEqual(phases, [
    "indexing",
    "pausing",
    "finalizing",
    "paused",
    "indexing",
    "finalizing",
    "reconciled",
  ]);
  assert.equal(h.state.commands, 0);
  assert.equal(h.state.events, 0);
  unsubscribe();
  await owner.dispose();
});

test("Pause before launch preserves a visible change through an immediately paused Resume", async () => {
  const h = fixture();
  const owner = await h.createReconciled();
  const hits = [];
  const search = () => owner.searchIn((id) => hits.push(id));
  async function checkDirtyPause(operation) {
    assert.equal((await operation).phase, "paused");
    assert.equal(owner.snapshot().dirty, true);
    assert.equal(owner.snapshot().aggregate, null);
    assert.equal(owner.checkAdmission(), false);
    await search();
    assert.deepEqual(hits, []);
    assert.deepEqual(h.calls, ["revoke:1", "close:1"]);
  }

  h.state.retirement = Promise.withResolvers();
  const changed = owner.notify("modify", "a.md");
  assert.deepEqual(h.calls, ["revoke:1"]);
  assert.equal(owner.pause(), changed);
  h.state.retirement.resolve();
  await checkDirtyPause(changed);

  const resumed = owner.resume();
  assert.equal(owner.pause(), resumed);
  await checkDirtyPause(resumed);

  h.state.reading = Promise.withResolvers();
  h.state.admission = Promise.withResolvers();
  const admitting = owner.resume();
  await h.state.reading.promise;
  assert.equal(owner.pause(), admitting);
  h.state.admission.resolve();
  await checkDirtyPause(admitting);

  assert.equal((await owner.resume()).phase, "reconciled");
  assert.equal(owner.snapshot().dirty, undefined);
  assert.equal(owner.checkAdmission(), true);
  await search();
  assert.deepEqual(hits, [2]);
  assert.deepEqual(h.calls.slice(2), ["window", "publish", "bind:2"]);
  await owner.dispose();
});

test("same-cache restart fences search until Resume completes the pending plan", async () => {
  const h = fixture();
  const first = await h.createReconciled();
  const changed = first.notify("create", "new.md");
  assert.equal(first.pause(), changed);
  assert.equal((await changed).dirty, true);
  await first.dispose();
  assert.equal(h.state.token, a);
  assert.deepEqual(h.calls, ["revoke:1", "close:1"]);

  const reopened = await h.create();
  const hits = [];
  const search = () => reopened.searchIn((id) => hits.push(id));
  assert.equal(reopened.snapshot().phase, "paused");
  assert.equal(reopened.snapshot().dirty, true);
  assert.equal(reopened.checkAdmission(), false);
  await reopened.start();
  await search();
  assert.deepEqual(hits, []);
  assert.deepEqual(h.calls, ["revoke:1", "close:1"]);

  h.state.entered = Promise.withResolvers();
  h.state.window = Promise.withResolvers();
  h.state.result = { status: "paused" };
  const checkpoint = reopened.resume();
  await h.state.entered.promise;
  reopened.pause();
  h.state.window.resolve();
  assert.equal((await checkpoint).dirty, true);
  assert.equal(reopened.checkAdmission(), false);
  await search();
  assert.deepEqual(hits, []);
  assert.equal(h.state.generation, 1);

  h.state.result = complete;
  assert.equal((await reopened.resume()).phase, "reconciled");
  assert.equal(reopened.checkAdmission(), true);
  await search();
  assert.deepEqual(hits, [2]);
  assert.deepEqual(h.calls.slice(2), ["window", "publish", "window", "publish", "bind:2"]);
  await reopened.dispose();
});

test("visible changes fence a paused reader and only Resume restarts maintenance", async () => {
  const h = fixture();
  const owner = await h.createReconciled();
  h.state.entered = Promise.withResolvers();
  h.state.window = Promise.withResolvers();
  h.state.result = { status: "paused" };
  const run = owner.start();
  await h.state.entered.promise;
  owner.pause();
  h.state.window.resolve();
  await run;
  assert.equal(owner.checkAdmission(), true);
  const hits = [];
  h.state.search = Promise.withResolvers();
  const search = owner.searchIn((id) => hits.push(id));
  const changed = owner.notify("modify", "a.md");
  assert.equal(owner.checkAdmission(), false);
  assert.equal(h.calls.at(-1), "revoke:2");
  h.state.search.resolve();
  await Promise.all([search, changed]);
  await owner.notify("delete", "b.md");
  await owner.notify("rename", ".hidden/c.md", "c.md");
  await owner.start();
  await owner.searchIn((id) => hits.push(id));
  assert.deepEqual(hits, []);
  assert.equal(owner.snapshot().phase, "paused");
  assert.equal(owner.snapshot().dirty, true);
  assert.equal(h.calls.filter((call) => call === "window").length, 1);
  h.state.result = complete;
  assert.equal((await owner.resume()).phase, "reconciled");
  assert.equal(h.calls.filter((call) => call === "window").length, 2);
  assert.equal(owner.checkAdmission(), true);
  await owner.dispose();
});

test("visible changes coalesce, including a rename out of scope, with bounded follow-up", async () => {
  const h = fixture();
  const samples = [];
  h.state.afterStartup = true;
  h.state.diagnostic = (sample) => samples.push([...sample]);
  const owner = await h.createReconciled();
  for (const path of [".obsidian/app.json", "notes/.hidden/a.md", "../a.md", "/a.md"]) {
    assert.equal(owner.notify("modify", path), undefined);
  }
  assert.equal(owner.notify("other", "a.md"), undefined);
  h.state.entered = Promise.withResolvers();
  h.state.window = Promise.withResolvers();
  const run = owner.notify("rename", ".hidden/a.md", "a.md");
  assert.equal(owner.checkAdmission(), false);
  await h.state.entered.promise;
  for (const event of ["modify", "create", "delete"]) {
    assert.equal(owner.notify(event, "notes/a.md"), run);
  }
  h.state.writer = undefined;
  h.state.window.resolve();
  await run;
  assert.equal(h.calls.filter((call) => call === "window").length, 2);
  assert.deepEqual(samples, [[2, 2, 4, 6, 8, 10, 12, 14, 16, 80, 20, 1, 100, 1, 100, 200, 1300]]);
  assert.equal(owner.checkAdmission(), true);
  await owner.dispose();
  assert.equal(owner.notify("modify", "a.md"), undefined);
});

test("one explicit retry revalidates the checkpoint and restores search only after rebind", async () => {
  const h = fixture();
  const owner = await h.createReconciled();
  const hits = [];
  const search = () => owner.searchIn((id) => hits.push(id));
  h.state.enrollmentTimeout = true;
  await assert.rejects(owner.start(), /INDEX_UNAVAILABLE/u);
  assert.deepEqual(
    { ...owner.snapshot() },
    { phase: "retryable", aggregate: null, reason: "enrollment" },
  );
  await owner.notify("modify", "note.md");
  await assert.rejects(owner.start(), /INDEX_UNAVAILABLE/u);
  await search();
  assert.deepEqual(hits, []);
  assert.deepEqual(h.calls, ["revoke:1", "close:1", "window"]);
  h.state.enrollmentTimeout = false;
  h.state.entered = Promise.withResolvers();
  h.state.window = Promise.withResolvers();
  const retry = owner.resume();
  assert.equal(owner.resume(), retry);
  await h.state.entered.promise;
  await search();
  assert.deepEqual(hits, []);
  h.state.window.resolve();
  assert.equal((await retry).phase, "reconciled");
  await search();
  assert.deepEqual(hits, [2]);
  assert.deepEqual(h.calls.slice(3), ["window", "publish", "bind:2"]);
  assert.equal((await owner.start()).phase, "reconciled");
  await search();
  assert.deepEqual(hits, [2, 3]);
  await owner.dispose();
});

for (const failure of ["repeated timeout", "changed receipt", "revoked vault"]) {
  test(`recovery blocks on ${failure}`, async () => {
    const h = fixture();
    const owner = await h.create();
    h.state.enrollmentTimeout = true;
    await assert.rejects(owner.resume(), /INDEX_UNAVAILABLE/u);
    assert.equal(owner.snapshot().phase, "retryable");
    if (failure === "changed receipt") h.state.token = b;
    if (failure === "revoked vault") h.vault.configDir = "other";
    await assert.rejects(owner.resume(), /INDEX_UNAVAILABLE/u);
    assert.equal(owner.snapshot().phase, "unavailable");
    assert.equal(owner.checkAdmission(), false);
    await assert.rejects(owner.resume(), /INDEX_UNAVAILABLE/u);
    assert.deepEqual(h.calls, failure === "repeated timeout" ? ["window", "window"] : ["window"]);
    await owner.dispose();
  });
}

for (const failure of ["publishFailure", "workerFailure", "invalid", "failedReply"]) {
  test(`${failure} prevents rebind and retains failure on unload`, async () => {
    const h = fixture();
    const owner = await h.createReconciled();
    h.state[failure] = true;
    await assert.rejects(owner.start(), /INDEX_UNAVAILABLE/u);
    assert.equal(owner.snapshot().phase, "unavailable");
    assert.equal(
      owner.snapshot().reason,
      {
        publishFailure: "publication",
        workerFailure: "worker",
        invalid: "receipt",
        failedReply: "reply",
      }[failure],
    );
    assert.equal(owner.checkAdmission(), false);
    assert.equal(h.state.generation, 1);
    await assert.rejects(owner.resume(), /INDEX_UNAVAILABLE/u);
    const disposal = owner.dispose();
    assert.equal(disposal, owner.dispose());
    if (failure === "workerFailure") {
      await assert.rejects(disposal, /INDEX_RETIREMENT_UNVERIFIED/u);
      await assert.rejects(h.create(), /REVOKED/u);
    } else await disposal;
  });
}

test("partial reader cleanup and later admission loss preserve the first failure", async () => {
  const h = fixture();
  const owner = await h.create();
  h.state.failClose = true;
  h.state.failPin = 2;
  await assert.rejects(owner.resume(), /INDEX_RETIREMENT_UNVERIFIED/u);
  const failure = {
    phase: "unavailable",
    aggregate: null,
    reason: "readerRepin",
    retirementUnverified: true,
  };
  assert.deepEqual({ ...owner.snapshot() }, failure);
  h.vault.configDir = "revoked";
  assert.equal(owner.checkAdmission(), false);
  assert.deepEqual({ ...owner.snapshot() }, { ...failure, admissionLost: true });
  h.vault.configDir = ".obsidian";
  assert.deepEqual({ ...owner.snapshot() }, { ...failure, admissionLost: true });
  assert.equal(owner.checkAdmission(), false);
  await owner.searchIn(() => assert.fail("stale disclosure"));
  await assert.rejects(owner.start(), /INDEX_UNAVAILABLE/u);
  await assert.rejects(owner.resume(), /INDEX_UNAVAILABLE/u);
  assert.deepEqual(h.calls, ["window", "publish", "bind:1", "close:1"]);
  await assert.rejects(owner.dispose(), /INDEX_RETIREMENT_UNVERIFIED/u);
  await assert.rejects(h.create(), /REVOKED/u);
});

test("a rejected reader retirement prevents the writer and retains the reservation", async () => {
  const h = fixture();
  const samples = [];
  h.state.afterStartup = true;
  h.state.diagnostic = (sample) => samples.push([...sample]);
  const owner = await h.createReconciled();
  h.state.retirement = Promise.withResolvers();
  const running = owner.start();
  h.state.retirement.reject(Error("private"));
  await assert.rejects(running, /INDEX_RETIREMENT_UNVERIFIED/u);
  assert.equal(owner.snapshot().reason, "readerRetirement");
  await assert.rejects(owner.dispose(), /INDEX_RETIREMENT_UNVERIFIED/u);
  assert.deepEqual(samples, []);
  assert.ok(!h.calls.includes("window"));
  await assert.rejects(h.create(), /REVOKED/u);
});

test("startup rejects an invalid receipt before binding or launching maintenance", async () => {
  const h = fixture();
  h.state.invalid = true;
  await assert.rejects(h.create(), /PILOT_UNAVAILABLE/u);
  assert.deepEqual(h.calls, []);
  h.state.invalid = false;
  const owner = await h.create();
  assert.equal(owner.checkAdmission(), false);
  await owner.dispose();
});

test("grant replacement during bind closes the partial reader", async () => {
  const h = fixture();
  h.state.onBind = () => {
    h.state.stamp = "replacement";
  };
  const owner = await h.create();
  await assert.rejects(owner.resume(), /INDEX_UNAVAILABLE/u);
  assert.equal(owner.checkAdmission(), false);
  assert.deepEqual(h.calls, ["window", "publish", "bind:1", "close:1"]);
  assert.equal(owner.snapshot().reason, "readerVerification");
  await owner.dispose();
});

for (const [reason, fault, cleanup] of [
  ["readerPin", { failPin: 1 }],
  ["readerSnapshot", { failSnapshot: 3 }],
  ["readerBind", { failBind: true }],
  ["readerRepin", { failPin: 2 }, ["close:1"]],
  ["readerVerification", { failSnapshot: 4 }, ["close:1"]],
  ["readerRegistration", { failRegistration: true }, ["close:1"]],
  ["readerAdmission", { failAdmission: true }, ["revoke:1", "close:1"]],
]) {
  test(`finalization identifies ${reason} and retires any acquired reader`, async () => {
    const h = fixture();
    const owner = await h.create();
    Object.assign(h.state, fault);
    await assert.rejects(owner.resume(), /INDEX_UNAVAILABLE/u);
    assert.deepEqual({ ...owner.snapshot() }, { phase: "unavailable", aggregate: null, reason });
    assert.equal(owner.checkAdmission(), false);
    await assert.rejects(owner.start(), /INDEX_UNAVAILABLE/u);
    await assert.rejects(owner.resume(), /INDEX_UNAVAILABLE/u);
    assert.deepEqual(h.calls, [
      "window",
      "publish",
      ...(h.state.generation ? ["bind:1"] : []),
      ...(cleanup ?? []),
    ]);
    await owner.dispose();
  });
}

test("unload during a window waits for publication and skips restoration", async () => {
  const h = fixture();
  const samples = [];
  h.state.afterStartup = true;
  h.state.diagnostic = (sample) => samples.push([...sample]);
  const owner = await h.createReconciled();
  h.state.entered = Promise.withResolvers();
  h.state.window = Promise.withResolvers();
  const run = owner.start();
  await h.state.entered.promise;
  const disposal = owner.dispose();
  assert.equal(owner.checkAdmission(), false);
  h.state.window.resolve();
  await run;
  await disposal;
  assert.deepEqual(samples, []);
  assert.equal(h.calls.at(-1), "publish");
  assert.equal(h.state.generation, 1);
});

test("default copied registration still installs the command and four listeners", () => {
  const { registerOwnedActions } = require("../plugin/synthetic/observed-registration.cjs");
  const commands = [],
    events = [];
  const plugin = {
    app: { vault: { on: (event) => event } },
    addCommand: ({ id }) => commands.push(id),
    registerEvent: (event) => events.push(event),
  };
  registerOwnedActions(plugin, { maintenance: { profile: COPIED_CORPUS_PROFILE } });
  assert.deepEqual(commands, ["copied-read-only-search"]);
  assert.deepEqual(events, ["modify", "create", "delete", "rename"]);
});
