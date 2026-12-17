import assert from "node:assert/strict";
import { test } from "node:test";
import navigation from "../plugin/synthetic/native-pdf-reference.cjs";
import { PDF_PROFILE, DOCX_PROFILE } from "../core/extraction-profile.mjs";
import { pdfLocator, pdfPath } from "./support/named-mixed-pilot.mjs";

const { nativePdfReference } = navigation;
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
    get workspace() {
      throw Error("reference must never dispatch a viewer operation");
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
    prepare(target = original) {
      return nativePdfReference(
        app,
        target,
        () => admitted,
        () => verify(),
        controller.signal,
      );
    },
    async run(target = original) {
      const outcome = await this.prepare(target);
      assert.equal(outcome.kind, "native-pdf-reference");
      return outcome.getLink();
    },
  };
}

test("PDF reference rechecks authority and exact file, returns inert native page wikilink", async () => {
  const h = harness();
  const result = await h.prepare();
  assert.equal(result.kind, "native-pdf-reference");
  assert.deepEqual(h.calls, [["verify"]]);
  assert.equal(result.getLink(), "[[" + pdfPath + "#page=2]]");
  assert.deepEqual(h.calls, [["verify"], ["file", pdfPath], ["resolve", pdfPath, ""]]);
});

test("PDF reference rejects ambiguous coordinates, wrong profile and invalid locator", async () => {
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

test("PDF reference rejects missing, wrong or ambiguously resolved file", async () => {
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

test("PDF reference cannot be prepared or disclosed after cancellation or invalidation", async () => {
  const revoked = harness();
  revoked.revoke();
  await assert.rejects(revoked.prepare(), /REVOKED/u);
  assert.deepEqual(revoked.calls, []);
  const aborted = harness();
  aborted.controller.abort();
  await assert.rejects(aborted.prepare(), { name: "AbortError" });
  assert.deepEqual(aborted.calls, []);
  const pending = harness();
  const verification = Promise.withResolvers();
  pending.setVerify(() => verification.promise);
  const preparing = pending.prepare();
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

test("PDF reference checks currency and resolution again at actual publication boundary", async () => {
  for (const revoke of [
    (h) => h.revoke(),
    (h) => h.controller.abort(),
    (h) => (h.file.path = "other.pdf"),
    (h) => (h.app.vault.getFileByPath = () => null),
  ]) {
    const h = harness();
    const outcome = await h.prepare();
    revoke(h);
    assert.throws(() => outcome.getLink());
  }
  const stale = harness();
  stale.setVerify(async () => {
    throw Error("STALE");
  });
  await assert.rejects(stale.prepare(), /STALE/u);
  assert.deepEqual(stale.calls, []);
});
