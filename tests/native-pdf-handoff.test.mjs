import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import navigation from "../plugin/synthetic/native-file-handoff.cjs";
import { PDF_PROFILE, DOCX_PROFILE } from "../core/extraction-profile.mjs";
import { MIXED_COORDINATES } from "../core/source-coordinates.mjs";
import { bindObservedSession } from "../tools/internal/observed-session.mjs";
import { bindSerializedPortablePilot } from "../tools/internal/portable-markdown-pilot.mjs";
import {
  pdf,
  pdfLocator,
  pdfPath,
  pdfResult,
  docx,
  docxLocator,
  docxPath,
  docxResult,
} from "./support/named-mixed-pilot.mjs";
import {
  connectDesktop,
  maintenance,
  surfaces,
  unavailableSurfaces,
} from "./support/pilot-host-harness.mjs";

const { nativePdfHandoff, nativeDocxHandoff } = navigation;
const original = { path: pdfPath, profile: PDF_PROFILE, locator: { ...pdfLocator, page: 2 } };
const docxOriginal = { path: docxPath, profile: DOCX_PROFILE, locator: docxLocator };

function mixedDesktop(t, office = false, cell = false) {
  const root = "/tmp/okp-markdown-pilot-PdfStatus";
  const sources = root + "/sources";
  const native = harness(office ? docxOriginal : original);
  const exit = Promise.withResolvers();
  const terminal = Promise.withResolvers();
  const reads = [];
  const { revision, profile, units } = office ? docxResult(docx) : pdfResult(pdf);
  const path = office ? docxPath : pdfPath;
  const hit = {
    ...units[0],
    revision,
    profile,
    sourcePath: path,
    sourceId: "00000000-0000-4000-8000-000000000001",
  };
  if (cell) {
    hit.locator = { ...hit.locator, path: [0, 3, 0, 2, 1], cellRange: [0, 1, 2, 4] };
    hit.id = "word/document.xml:0.3.0.2.1";
  }
  const summary = {
    basis: MIXED_COORDINATES.basis,
    planned: 1,
    excluded: 0,
    unplanned: 0,
    outcomes: {
      pending: 0,
      complete: Number(office),
      partial: Number(!office),
      empty: 0,
      failed: 0,
      unsupported: 0,
    },
    freshness: { current: 1, stale: 0, unverified: 0 },
    completeWithinPlan: office,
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
      return { path, profile, locator: hit.locator };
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
  assert.equal(host.modal.shouldRestoreSelection, true);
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

function harness(target = original) {
  const calls = [];
  const file = { path: target.path, extension: target.profile === PDF_PROFILE ? "pdf" : "docx" };
  const handoff = target.profile === PDF_PROFILE ? nativePdfHandoff : nativeDocxHandoff;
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
    run(candidate = target) {
      return handoff(
        app,
        candidate,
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

test("DOCX handoff opens exact canonical file without a visual fragment", async () => {
  const target = { ...docxOriginal, path: "Folder/" + docxPath };
  const h = harness(target);
  const cell = { ...docxLocator, path: [0, 3, 0, 2, 1], cellRange: [0, 1, 2, 4] };
  assert.deepEqual(await h.run({ ...target, locator: cell }), {
    kind: "native-docx-handoff",
    status: "accepted",
  });
  assert.deepEqual(h.calls, [
    ["verify"],
    ["file", target.path],
    ["resolve", target.path, ""],
    ["open", target.path, "", true],
  ]);
  h.app.metadataCache.getFirstLinkpathDest = () => ({ path: docxPath, extension: "docx" });
  await assert.rejects(h.run(), /MISMATCH/u);
  assert.equal(h.calls.filter(([kind]) => kind === "open").length, 1);
});

test("DOCX handoff refuses invalid path, profile, locator and lost authority", async () => {
  const h = harness(docxOriginal);
  for (const candidate of [
    ...["../A.docx", "a#b.docx", "a%23b.docx", "a[b].docx", "a.xlsx", "a.pdf"].map((path) => ({
      ...docxOriginal,
      path,
    })),
    { ...docxOriginal, profile: PDF_PROFILE },
    { ...docxOriginal, locator: { ...docxLocator, path: [9] } },
    { ...docxOriginal, locator: pdfLocator },
  ])
    await assert.rejects(h.run(candidate));
  assert(h.calls.every(([kind]) => kind === "verify"));
  h.setVerify(async () => {
    throw Error("STALE");
  });
  await assert.rejects(h.run(), /STALE/u);
  h.setVerify(async () => {});
  h.app.vault.getFileByPath = () => null;
  await assert.rejects(h.run(), /MISMATCH/u);
  h.app.vault.getFileByPath = () => h.file;
  h.app.metadataCache.getFirstLinkpathDest = () => {
    h.controller.abort();
    return h.file;
  };
  await assert.rejects(h.run(), { name: "AbortError" });
  assert(h.calls.every(([kind]) => kind !== "open"));
});

test("mixed desktop DOCX retains exact passage in a dismissible receipt after modal closes", async (t) => {
  const { host, h, open, native, reads, dispose } = mixedDesktop(t, true);
  await open("REQ-17");
  const hit = host.modal.hits[0];
  await host.modal.select(hit);
  assert(host.modal.closed);
  assert.equal(host.modal.shouldRestoreSelection, true);
  assert.deepEqual(native.calls, [
    ["file", docxPath],
    ["resolve", docxPath, ""],
    ["open", docxPath, "", true],
  ]);
  assert.deepEqual(reads, ["search", "search", "original", "search", "original"]);
  const [notice] = host.notices;
  assert.equal(notice.duration, 0);
  assert.equal(notice.hidden, false);
  assert.equal(
    notice.text,
    "Obsidian accepted the DOCX request. Display unconfirmed. A compatible viewer is required.\n" +
      docxPath +
      ": word/document.xml [0.3]\n" +
      hit.excerpt,
  );
  assert.doesNotMatch(surfaces(h).join(" "), /REQ-17|\.docx/u);
  host.handlers.get("modify")({ path: docxPath });
  assert(notice.hidden);
  await dispose();
});

test("DOCX cell handoff reports pending request and exact structural range, observes late rejection", async (t) => {
  const { host, h, open, native, dispose } = mixedDesktop(t, true, true);
  const entered = Promise.withResolvers(),
    late = Promise.withResolvers();
  h.plugin.app.workspace.openLinkText = (...args) => {
    native.calls.push(["open", ...args]);
    entered.resolve();
    return late.promise;
  };
  const logger = t.mock.method(console, "error", () => {});
  await open("REQ-17");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const hit = host.modal.hits[0];
  const pending = host.modal.select(hit);
  await entered.promise;
  t.mock.timers.tick(1001);
  await pending;
  const [notice] = host.notices;
  assert(host.modal.closed);
  assert.match(
    notice.text,
    /^DOCX request sent\. Display unconfirmed\. A compatible viewer is required\./u,
  );
  assert(notice.text.includes("word/document.xml [0.3.0.2.1] cell [0,1,2,4)"));
  assert(notice.text.endsWith(hit.excerpt));
  late.reject(Error("missing viewer"));
  await turn();
  assert.equal(logger.mock.callCount(), 1);
  assert.equal(native.calls.filter(([kind]) => kind === "open").length, 1);
  await dispose();
  assert(notice.hidden);
});

test("DOCX receipt fallback preserves the accepted request and clears stale actions", async (t) => {
  const { host, open, native } = mixedDesktop(t, true);
  host.Notice.beforeShow = () => {
    throw Error("notice unavailable");
  };
  await open("REQ-17");
  const hit = host.modal.hits[0];
  await host.modal.select(hit);
  assert.equal(host.modal.closed, false);
  assert.deepEqual(host.modal.hits, []);
  assert.match(
    host.modal.status.textContent,
    /^Obsidian accepted the DOCX request\. Display unconfirmed\. A compatible viewer is required\./u,
  );
  assert(host.modal.status.textContent.endsWith(hit.excerpt));
  assert.equal(native.calls.filter(([kind]) => kind === "open").length, 1);
});

test("DOCX receipt immediately retires if source invalidates during presentation", async (t) => {
  const { host, open, native } = mixedDesktop(t, true);
  host.Notice.beforeShow = () => host.handlers.get("modify")({ path: docxPath });
  await open("REQ-17");
  await host.modal.select(host.modal.hits[0]);
  assert(host.notices[0].hidden);
  assert.deepEqual(host.modal.hits, []);
  assert.match(host.modal.status.textContent, /Sources or access changed/u);
  assert.equal(native.calls.filter(([kind]) => kind === "open").length, 1);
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

test("PDF and DOCX handoffs bound waiting and observe late settlement without replay", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const logger = t.mock.method(console, "error", () => {});
  for (const [mode, target] of ["timeout", "abort"].flatMap((mode) =>
    [original, docxOriginal].map((target) => [mode, target]),
  )) {
    const h = harness(target);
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
  assert.equal(logger.mock.callCount(), 2);
});
