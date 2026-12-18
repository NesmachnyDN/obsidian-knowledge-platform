import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import navigation from "../plugin/synthetic/native-pdf-handoff.cjs";
import { PDF_PROFILE, DOCX_PROFILE } from "../core/extraction-profile.mjs";
import { MIXED_COORDINATES } from "../core/source-coordinates.mjs";
import { bindObservedSession } from "../tools/internal/observed-session.mjs";
import { bindSerializedPortablePilot } from "../tools/internal/portable-markdown-pilot.mjs";
import { pdf, pdfLocator, pdfPath, pdfResult } from "./support/named-mixed-pilot.mjs";
import {
  connectDesktop,
  maintenance,
  surfaces,
  unavailableSurfaces,
} from "./support/pilot-host-harness.mjs";

const { nativePdfHandoff } = navigation;
const original = { path: pdfPath, profile: PDF_PROFILE, locator: { ...pdfLocator, page: 2 } };

function mixedDesktop(t) {
  const root = "/tmp/okp-markdown-pilot-PdfStatus";
  const sources = root + "/sources";
  const native = harness();
  const exit = Promise.withResolvers();
  const terminal = Promise.withResolvers();
  const reads = [];
  const { revision, profile, units } = pdfResult(pdf);
  const hit = {
    ...units[0],
    revision,
    profile,
    sourcePath: pdfPath,
    sourceId: "00000000-0000-4000-8000-000000000001",
  };
  const summary = {
    basis: MIXED_COORDINATES.basis,
    planned: 1,
    excluded: 0,
    unplanned: 0,
    outcomes: { pending: 0, complete: 0, partial: 1, empty: 0, failed: 0, unsupported: 0 },
    freshness: { current: 1, stale: 0, unverified: 0 },
    completeWithinPlan: false,
  };
  let failed = false;
  const binding = { async verifyAsync() {} };
  const reader = bindObservedSession(
    {
      ready: Promise.resolve(),
      exited: exit.promise,
      failed: () => failed,
      onTerminal: (notify) => terminal.promise.then(notify),
      revoke: () => exit.resolve(),
      async search() {
        reads.push("search");
        return { hits: [hit], summary };
      },
    },
    binding,
    sources,
    "public",
    async () => {
      reads.push("original");
      return { path: pdfPath, profile, locator: hit.locator };
    },
    true,
    true,
  );
  const pilot = bindSerializedPortablePilot({ ...maintenance(sources), mixed: true }, () => ({
    ...reader,
    mixed: true,
    searchMode: "named-mixed",
  }));
  const desktop = connectDesktop(t, root, pilot, true);
  const { app } = desktop.h.plugin;
  Object.assign(app.vault, native.app.vault);
  Object.assign(app.workspace, native.app.workspace);
  app.metadataCache = native.app.metadataCache;
  return {
    ...desktop,
    native,
    reads,
    binding,
    interrupt() {
      failed = true;
      terminal.resolve(true);
    },
  };
}

test("mixed desktop shares one status view, keeps strict coverage and dismisses on PDF handoff", async (t) => {
  const { host, h, open, dispose, native, reads } = mixedDesktop(t);
  assert.deepEqual(
    host.commands.map(({ id }) => id),
    ["named-mixed-search-fixture"],
  );
  assert.equal(h.items.length, 1);
  assert.equal(h.created, 0);
  assert.equal(h.revealed, 0);
  await open("REQ-17");
  assert.match(host.modal.coverage.textContent, /partial: 1/u);
  const before = surfaces(h);
  for (const surface of before.slice(1)) {
    assert.match(surface, /Last verified query: unavailable/u);
    assert.doesNotMatch(surface, /REQ-17|\.pdf|withheld|returned/u);
  }
  const click = host.modal.results.children[0].children[0].handlers.click;
  await Promise.all([click(), click()]);
  assert.equal(host.modal.closed, true);
  assert.deepEqual(reads, ["search", "search", "original", "search", "original"]);
  assert.deepEqual(native.calls, [
    ["file", pdfPath],
    ["resolve", pdfPath, ""],
    ["open", pdfPath + "#page=1", "", true],
  ]);
  assert.equal(h.revealed, 1);
  h.item.listeners.get("click")();
  await turn();
  assert.equal(h.created, 1);
  assert.equal(h.revealed, 2);
  assert.deepEqual(surfaces(h), before);
  host.handlers.get("modify")({ path: pdfPath });
  assert.equal(h.item.textContent, "OKP: changes");
  const leaf = h.panel.leaf;
  await dispose();
  assert.ok(leaf.detached && h.item.removed);
});

test("final PDF authority refusal survives ordinary dismissal and clears status", async (t) => {
  const { host, h, open, binding, reads, native } = mixedDesktop(t);
  await open("REQ-17");
  const entered = Promise.withResolvers();
  const check = Promise.withResolvers();
  binding.verifyAsync = async () => {
    if (reads.filter((op) => op === "original").length === 2) {
      entered.resolve();
      await check.promise;
    }
  };
  const selecting = host.modal.select(host.modal.hits[0]);
  await entered.promise;
  host.modal.close();
  assert.equal(h.item.textContent, "OKP: search");
  check.reject(Error("REVOKED"));
  await selecting;
  await turn();
  assert.deepEqual(native.calls, []);
  assert.deepEqual(surfaces(h), unavailableSurfaces());
});

for (const cause of ["sidebar ABA", "reader failure"]) {
  test("mixed PDF dispatch is fenced during link resolution: " + cause, async (t) => {
    const { host, h, open, native, interrupt } = mixedDesktop(t);
    await open("REQ-17");
    native.app.metadataCache.getFirstLinkpathDest = () => {
      if (cause === "reader failure") interrupt();
      else {
        const root = h.plugin.app.vault.adapter.getBasePath();
        host.root = "/unadmitted";
        h.item.listeners.get("click")();
        host.root = root;
      }
      return native.file;
    };
    await host.modal.select(host.modal.hits[0]);
    host.modal.close();
    await turn();
    assert.deepEqual(native.calls, [["file", pdfPath]]);
    assert.deepEqual(surfaces(h), unavailableSurfaces());
  });
}

function harness() {
  const calls = [];
  const file = { path: original.path, extension: "pdf" };
  const controller = new AbortController();
  const app = {
    vault: {
      getFileByPath(path) {
        calls.push(["file", path]);
        return file;
      },
    },
    metadataCache: {
      getFirstLinkpathDest(path, from) {
        calls.push(["resolve", path, from]);
        return file;
      },
    },
    workspace: {
      async openLinkText(...args) {
        calls.push(["open", ...args]);
      },
    },
  };
  let admitted = true;
  let verify = async () => {
    calls.push(["verify"]);
  };
  return {
    app,
    file,
    calls,
    controller,
    revoke() {
      admitted = false;
    },
    setVerify(fn) {
      verify = fn;
    },
    run(target = original) {
      return nativePdfHandoff(
        app,
        target,
        () => admitted,
        () => verify(),
        controller.signal,
      );
    },
  };
}

test("PDF handoff verifies authority and resolves exact page before one native request", async () => {
  const h = harness();
  assert.deepEqual(await h.run(), { kind: "native-pdf-handoff", status: "accepted" });
  assert.deepEqual(h.calls, [
    ["verify"],
    ["file", pdfPath],
    ["resolve", pdfPath, ""],
    ["open", pdfPath + "#page=2", "", true],
  ]);
});

test("PDF handoff rejects ambiguous coordinates, wrong profile and invalid locator", async () => {
  for (const target of [
    ...[
      "../A.pdf",
      ".hidden/A.pdf",
      "/A.pdf",
      "a#b.pdf",
      "a%23b.pdf",
      "a|b.pdf",
      "a[b].pdf",
      "a?b.pdf",
      "a.docx",
    ].map((path) => ({ ...original, path })),
    { ...original, profile: DOCX_PROFILE },
    { ...original, locator: { ...pdfLocator, page: 3 } },
  ]) {
    const h = harness();
    await assert.rejects(h.run(target));
    assert.deepEqual(h.calls, [["verify"]]);
  }
});

test("PDF handoff rejects missing, wrong or ambiguously resolved file", async () => {
  for (const alter of [
    (h) => (h.app.vault.getFileByPath = () => null),
    (h) => (h.file.path = "other.pdf"),
    (h) => (h.file.extension = "md"),
    (h) => (h.app.metadataCache.getFirstLinkpathDest = () => ({ ...h.file })),
  ]) {
    const h = harness();
    alter(h);
    await assert.rejects(h.run(), /MISMATCH/u);
  }
});

test("PDF handoff cannot dispatch after cancellation or invalidation", async () => {
  const revoked = harness();
  revoked.revoke();
  await assert.rejects(revoked.run(), /REVOKED/u);
  assert.deepEqual(revoked.calls, []);
  const aborted = harness();
  aborted.controller.abort();
  await assert.rejects(aborted.run(), { name: "AbortError" });
  assert.deepEqual(aborted.calls, []);
  const pending = harness();
  const verification = Promise.withResolvers();
  pending.setVerify(() => verification.promise);
  const preparing = pending.run();
  pending.revoke();
  verification.resolve();
  await assert.rejects(preparing, /REVOKED/u);
  assert.deepEqual(pending.calls, []);
  const duringResolution = harness();
  duringResolution.app.metadataCache.getFirstLinkpathDest = () => {
    duringResolution.controller.abort();
    return duringResolution.file;
  };
  await assert.rejects(duringResolution.run(), { name: "AbortError" });
});

test("PDF handoff rejects stale canonical verification and observed ABA before dispatch", async () => {
  const stale = harness();
  stale.setVerify(async () => {
    throw Error("STALE");
  });
  await assert.rejects(stale.run(), /STALE/u);
  assert.deepEqual(stale.calls, []);
  const h = harness();
  let epoch = 0;
  const verification = Promise.withResolvers();
  const running = nativePdfHandoff(
    h.app,
    original,
    () => epoch === 0,
    () => verification.promise,
    h.controller.signal,
  );
  epoch++;
  epoch++;
  verification.resolve();
  await assert.rejects(running, /REVOKED/u);
  assert.deepEqual(h.calls, []);
});

test("PDF handoff distinguishes dispatch error from native acceptance", async (t) => {
  const h = harness();
  h.app.workspace.openLinkText = () => {
    throw Error("host error");
  };
  assert.equal((await h.run()).status, "failed");
  const logger = t.mock.method(console, "error", () => {});
  h.app.workspace.openLinkText = async () => {
    throw Error("host rejection");
  };
  assert.equal((await h.run()).status, "failed");
  assert.equal(logger.mock.callCount(), 1);
});

test("PDF handoff bounds waiting and observes late settlement without replay", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const logger = t.mock.method(console, "error", () => {});
  for (const mode of ["timeout", "abort"]) {
    const h = harness();
    const entered = Promise.withResolvers(),
      late = Promise.withResolvers();
    let count = 0;
    h.app.workspace.openLinkText = () => {
      count++;
      entered.resolve();
      return late.promise;
    };
    const pending = h.run();
    await entered.promise;
    if (mode === "timeout") t.mock.timers.tick(1001);
    else h.controller.abort();
    assert.equal((await pending).status, "requested");
    assert.equal(count, 1);
    if (mode === "timeout") late.reject(Error("late"));
    else late.resolve();
    await Promise.resolve();
    assert.equal(count, 1);
  }
  assert.equal(logger.mock.callCount(), 1);
});
