import assert from "node:assert/strict";
import { test } from "node:test";
import navigation from "../plugin/synthetic/native-pdf-handoff.cjs";
import { PDF_PROFILE, DOCX_PROFILE } from "../core/extraction-profile.mjs";
import { pdfLocator, pdfPath } from "./support/named-mixed-pilot.mjs";

const { nativePdfHandoff } = navigation;
const original = { path: pdfPath, profile: PDF_PROFILE, locator: { ...pdfLocator, page: 2 } };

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
