import assert from "node:assert/strict";
import { test } from "node:test";
import navigation from "../plugin/synthetic/native-pdf-navigation.cjs";
import { PDF_PROFILE, DOCX_PROFILE } from "../core/extraction-profile.mjs";
import { pdfLocator, pdfPath } from "./support/named-mixed-pilot.mjs";

const { handoffNativePdf } = navigation;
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
  let quarantined = 0;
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
    get quarantined() {
      return quarantined;
    },
    run(target = original) {
      return handoffNativePdf(
        app,
        target,
        () => admitted,
        () => verify(),
        controller.signal,
        () => quarantined++,
      );
    },
  };
}

test("native PDF handoff rechecks authority and exact file before opening a page in a new tab", async () => {
  const h = harness();
  await h.run();
  assert.deepEqual(h.calls, [
    ["verify"],
    ["file", pdfPath],
    ["resolve", pdfPath, ""],
    ["open", pdfPath + "#page=2", "", true],
    ["verify"],
  ]);
  assert.equal(h.quarantined, 0);
});

test("native PDF handoff rejects ambiguous coordinates, wrong profile and invalid locator", async () => {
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

test("native PDF handoff rejects missing, wrong or ambiguously resolved file", async () => {
  for (const alter of [
    (h) => (h.app.vault.getFileByPath = () => null),
    (h) => (h.file.path = "other.pdf"),
    (h) => (h.file.extension = "md"),
    (h) => (h.app.metadataCache.getFirstLinkpathDest = () => ({ ...h.file })),
  ]) {
    const h = harness();
    alter(h);
    await assert.rejects(h.run(), /MISMATCH/u);
    assert(!h.calls.some(([op]) => op === "open"));
  }
});

test("native PDF handoff cannot dispatch after invalidation or cancellation", async () => {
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
  const opening = pending.run();
  pending.revoke();
  verification.resolve();
  await assert.rejects(opening, /REVOKED/u);
  assert.deepEqual(pending.calls, []);
  const duringResolution = harness();
  duringResolution.app.metadataCache.getFirstLinkpathDest = () => {
    duringResolution.controller.abort();
    return duringResolution.file;
  };
  await assert.rejects(duringResolution.run(), { name: "AbortError" });
  assert(!duringResolution.calls.some(([op]) => op === "open"));
});

test("native PDF handoff refuses stale or failed post-dispatch acknowledgement", async () => {
  const stale = harness();
  let verifications = 0;
  stale.setVerify(async () => {
    if (++verifications === 2) throw Error("STALE");
  });
  await assert.rejects(stale.run(), /STALE/u);
  assert.equal(verifications, 2);
  assert.equal(stale.calls.filter(([op]) => op === "open").length, 1);
  const failed = harness();
  failed.app.workspace.openLinkText = async () => {
    throw Error("HOST_FAILURE");
  };
  await assert.rejects(failed.run(), /HOST_FAILURE/u);
  assert.equal(failed.quarantined, 0);
});

test("native PDF handoff never reports late OKP success and awaits an actual host settlement", async () => {
  const h = harness();
  const entered = Promise.withResolvers();
  const host = Promise.withResolvers();
  h.app.workspace.openLinkText = () => {
    entered.resolve();
    return host.promise;
  };
  const opening = h.run();
  await entered.promise;
  h.controller.abort();
  const rejected = assert.rejects(opening, { name: "AbortError" });
  let settled = false;
  void rejected.then(() => (settled = true));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  host.resolve();
  await rejected;
  assert.equal(h.calls.filter(([op]) => op === "verify").length, 1);
});

test("native PDF deadline quarantines but does not invent a settled host handoff", async () => {
  const h = harness();
  const host = Promise.withResolvers();
  const entered = Promise.withResolvers();
  h.app.workspace.openLinkText = () => {
    entered.resolve();
    return host.promise;
  };
  const opening = h.run();
  const rejected = assert.rejects(opening, /TIMEOUT/u);
  let settled = false;
  void rejected.then(() => (settled = true));
  await entered.promise;
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal(h.quarantined, 1);
  assert.equal(settled, false);
  host.resolve();
  await rejected;
  assert.equal(h.quarantined, 1);
});
