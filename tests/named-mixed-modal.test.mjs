import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { registerNamedMixedPilot } from "../plugin/synthetic/observed-pilot.cjs";
import { startObservedNamedMixedFixture } from "../tools/fixture-current-client.mjs";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { MIXED_COORDINATES } from "../core/source-coordinates.mjs";
import { loadCatalog, saveCatalog } from "../tools/internal/markdown-catalog.mjs";
import { PDF_PROFILE, DOCX_PROFILE } from "../core/extraction-profile.mjs";
import { hostHarness } from "./support/pilot-host-harness.mjs";
import { markdownFramedPeer } from "./support/markdown-framed-peer.mjs";
import { initial, q } from "./support/markdown-pilot.mjs";
import {
  setup,
  pdfPath,
  docxPath,
  pdfLocator,
  docxLocator,
  editedPdf,
  readOnlyWitness,
  mixedCli,
} from "./support/named-mixed-pilot.mjs";

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

function expectedHits(f, predicate = null) {
  const cli = mixedCli(f.root, "--search-mixed", JSON.stringify(q("REQ-17", predicate)));
  if (supportedRuntime()) {
    assert.equal(cli.status, 0, cli.stderr);
    return JSON.parse(cli.stdout).hits;
  }
  assert.equal(cli.status, 1, cli.stderr);
  assert.equal(cli.stdout, "");
  return f.search("REQ-17", predicate).hits;
}

function mixedHarness(t, wrap = (session) => session, owned = false, verified = false) {
  const f = setup(t);
  f.refresh();
  const h = hostHarness(f),
    peers = [],
    opened = [],
    selected = [],
    retired = [],
    live = new Set();
  let retirement = () => true;
  let adaptLease = (lease) => lease;
  let expectQuarantine = false;
  let opening = async (target) => target;
  const start = () => {
    const mode = verified ? "named-mixed-verified" : "named-mixed";
    const peer = owned
      ? { session: startObservedNamedMixedFixture(f.root, verified ? "verified" : "strict") }
      : markdownFramedPeer(t, f, mode, mode);
    peers.push(peer);
    return wrap(peer.session);
  };
  const dispose = registerNamedMixedPilot(h.CaptureModal, h.plugin, f.root, start, (target) => {
    opened.push(target);
    const revision = sourceDigest(readFileSync(join(f.sources, target.path)));
    const token = {};
    let revoked = false;
    const ready = Promise.resolve(opening({ ...target, revision })).then((view) => {
      if (revoked) return undefined;
      live.add(token);
      return {
        ...view,
        select(locator) {
          assert(live.delete(token));
          selected.push(locator);
        },
      };
    });
    return adaptLease({
      ready,
      retire() {
        retired.push(target);
        revoked = true;
        live.delete(token);
        return retirement();
      },
    });
  });
  t.after(() => (expectQuarantine ? assert.rejects(dispose(), /UNRETIRED/u) : dispose()));
  return {
    f,
    h,
    peers,
    opened,
    selected,
    retired,
    live,
    setRetirement(fn) {
      retirement = fn;
      expectQuarantine = true;
    },
    setLease(fn, quarantined = false) {
      adaptLease = fn;
      expectQuarantine = quarantined;
    },
    dispose,
    run: h.commands[0].callback,
    setOpening(fn) {
      opening = fn;
    },
    async search() {
      h.modal.input.value = "REQ-17";
      await h.modal.search();
      return h.modal.hits;
    },
  };
}

async function checkModal(t, owned = false, verified = false) {
  const m = mixedHarness(t, undefined, owned, verified),
    { f, h } = m;
  const unchanged = readOnlyWitness(f);
  for (const profile of [PDF_PROFILE, DOCX_PROFILE, undefined]) {
    m.run();
    m.run();
    const hits = await m.search();
    assert.deepEqual(hits, expectedHits(f));
    assert.equal(hits.length, 3);
    const labels = h.modal.results.children.map((row) => row.children[0].textContent);
    assert(labels.some((label) => label.startsWith(pdfPath + ": page 1, line 3")));
    assert(labels.some((label) => label.startsWith(docxPath + ": word/document.xml [0.3]")));
    assert(labels.some((label) => label.startsWith(initial + ":")));
    if (verified) {
      assert.match(h.modal.coverage.textContent, /Verified candidates only/u);
      assert.match(h.modal.coverage.textContent, /freshness and completeness unverified/u);
      assert.match(h.modal.coverage.textContent, /Withheld: 0/u);
    } else assert.match(h.modal.coverage.textContent, /incomplete within plan/u);
    if (!profile) {
      h.modal.filter.key.value = "kind";
      h.modal.filter.type.value = "string";
      h.modal.filter.value.value = "adr";
      assert.deepEqual(
        await m.search(),
        expectedHits(f, { key: "kind", type: "string", value: "adr" }),
      );
      assert.equal(h.modal.hits.length, 1);
    }
    const index = h.modal.hits.findIndex((hit) => hit.profile === profile);
    await h.modal.results.children[index].children[0].handlers.click();
    assert(h.modal.closed);
    assert.equal(h.modal.shouldRestoreSelection, Boolean(profile));
    await m.peers.at(-1).session.exited;
    await nextTurn();
  }
  assert.equal(m.peers.length, 3);
  assert.deepEqual(m.opened, [
    { path: pdfPath, profile: PDF_PROFILE },
    { path: docxPath, profile: DOCX_PROFILE },
  ]);
  assert.deepEqual(m.selected, [pdfLocator, docxLocator]);
  assert.deepEqual(m.retired, []);
  assert.equal(m.live.size, 0);
  assert.deepEqual(h.selected, [
    { from: { line: 3, ch: 0 }, to: { line: 3, ch: "Решение REQ-17".length } },
  ]);
  const editor = h.leaf.view.editor;
  assert.equal(editor.getSelection(), "Решение REQ-17");
  assert.deepEqual(editor.getCursor("from"), h.selected[0].from);
  assert.deepEqual(editor.getCursor("to"), h.selected[0].to);
  assert.equal(editor.focused, true);
  assert.deepEqual(editor.scrolled, { range: h.selected[0], center: true });
  unchanged();
}
test(
  "named mixed modal preserves ordered hits, exact paths, Properties and typed originals",
  checkModal,
);
test(
  "pinned mixed child and CLI match the modal and typed originals",
  { skip: !supportedRuntime() },
  (t) => checkModal(t, true),
);

test("verified mixed modal keeps exact ordered evidence and original navigation", (t) =>
  checkModal(t, supportedRuntime(), true));

for (const change of [
  "focus invalidates",
  "focus dismisses",
  "scroll replaces editor",
  "scroll changes text",
  "selection revokes access",
  "readback text mismatch",
  "readback endpoint mismatch",
  "replacement before completion",
]) {
  test(`Markdown keeps ordinary modal restoration when ${change}`, async (t) => {
    const { h, run, search } = mixedHarness(t);
    run();
    h.modal.filter.key.value = "kind";
    h.modal.filter.type.value = "string";
    h.modal.filter.value.value = "adr";
    const [hit] = await search();
    assert.equal(hit.excerpt, "Решение REQ-17");
    const editor = h.leaf.view.editor;
    const select = editor.setSelection.bind(editor);
    const replace = () => (h.leaf.view.editor = { ...editor });
    if (change === "focus invalidates")
      editor.focus = () => h.handlers.get("modify")({ path: initial });
    if (change === "focus dismisses") editor.focus = () => h.modal.close();
    if (change === "scroll replaces editor") editor.scrollIntoView = replace;
    if (change === "scroll changes text") editor.scrollIntoView = () => (h.editorText = "stale");
    if (change === "selection revokes access") {
      editor.setSelection = (...args) => {
        select(...args);
        h.root = "/not-admitted";
      };
    }
    if (change === "readback text mismatch") editor.getSelection = () => "REQ-17";
    if (change === "readback endpoint mismatch") editor.getCursor = () => ({ line: 0, ch: 0 });
    if (change === "replacement before completion") {
      editor.setSelection = (...args) => {
        select(...args);
        queueMicrotask(replace);
      };
    }
    await h.modal.results.children[0].children[0].handlers.click();
    assert.equal(h.modal.shouldRestoreSelection, true);
    assert.equal(h.modal.closed, change === "focus dismisses");
    assert.equal(h.selected.length, /^(focus|scroll)/u.test(change) ? 0 : 1);
    if (!h.modal.closed) {
      assert.equal(h.modal.hits.length, 0);
      h.modal.close();
    }
    assert.equal(h.modal.shouldRestoreSelection, true);
  });
}

test("ordinary dismissal restores the saved editor selection", async (t) => {
  const { h, run, search } = mixedHarness(t);
  h.editorText = "previous selection";
  const editor = h.leaf.view.editor;
  const from = { line: 0, ch: 0 };
  const to = { line: 0, ch: 8 };
  editor.setSelection(from, to);
  run();
  await search();
  editor.setSelection(to, to);
  h.modal.close();
  assert.equal(h.modal.shouldRestoreSelection, true);
  assert.equal(editor.getSelection(), "previous");
  assert.deepEqual(editor.getCursor("from"), from);
  assert.deepEqual(editor.getCursor("to"), to);
});

test("named mixed navigation refuses changed bytes, wrong viewer and invalidated selection", async (t) => {
  for (const reason of [
    "changed",
    "wrong-path",
    "wrong-profile",
    "wrong-revision",
    "event",
    "root",
    "catalogue",
  ]) {
    const m = mixedHarness(t),
      { f, h } = m;
    m.run();
    const hits = await m.search();
    const hit = hits.find((row) => row.profile === PDF_PROFILE);
    m.setOpening(async (target) => {
      if (reason === "changed") writeFileSync(join(f.sources, pdfPath), editedPdf);
      if (reason === "event") h.handlers.get("modify")({ path: pdfPath });
      if (reason === "root") h.root = "/unadmitted";
      if (reason === "wrong-path") return { ...target, path: docxPath };
      if (reason === "wrong-profile") return { ...target, profile: DOCX_PROFILE };
      if (reason === "wrong-revision") return { ...target, revision: "0".repeat(64) };
      if (reason === "catalogue")
        saveCatalog(f.catalog, loadCatalog(f.catalog, MIXED_COORDINATES), MIXED_COORDINATES);
      return target;
    });
    await h.modal.select(hit);
    assert.equal(m.opened.length, 1);
    assert.deepEqual(m.selected, []);
    assert.equal(m.retired.length, 1);
    assert.equal(m.live.size, 0);
    assert.deepEqual(h.selected, []);
    assert.deepEqual(f.calls(), [1, 1]);
    await m.dispose();
  }
});

async function pendingSelection(m) {
  m.run();
  const hits = await m.search();
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  m.setOpening(async (target) => {
    entered.resolve();
    await resume.promise;
    return target;
  });
  const selecting = m.h.modal.select(hits.find((row) => row.profile === DOCX_PROFILE));
  await entered.promise;
  return { selecting, resume };
}

test("named mixed close retires pending opener before reopening and ignores late completion", async (t) => {
  const m = mixedHarness(t);
  const { selecting, resume } = await pendingSelection(m);
  m.h.modal.close();
  m.run();
  assert.equal(m.peers.length, 1);
  await selecting;
  await m.peers[0].session.exited;
  await nextTurn();
  assert.equal(m.retired.length, 1);
  assert.equal(m.live.size, 0);
  m.run();
  assert.equal(m.peers.length, 2);
  resume.resolve();
  await nextTurn();
  assert.deepEqual(m.selected, []);
  assert.equal(m.live.size, 0);
  assert.equal((await m.search()).length, 3);
});

test("named mixed disposal cancels pending opener without waiting for its result", async (t) => {
  const m = mixedHarness(t);
  const { selecting, resume } = await pendingSelection(m);
  await m.dispose();
  await selecting;
  resume.resolve();
  await nextTurn();
  assert.equal(m.retired.length, 1);
  assert.deepEqual(m.selected, []);
  assert.equal(m.live.size, 0);
  m.run();
  assert.equal(m.peers.length, 1);
});

test("named mixed invalidation retires pending opener and permits another search", async (t) => {
  for (const edit of [false, true]) {
    const m = mixedHarness(t);
    const { selecting, resume } = await pendingSelection(m);
    if (edit) {
      m.h.modal.input.value = "other";
      m.h.modal.input.handlers.input();
    } else {
      m.h.handlers.get("modify")({ path: docxPath });
    }
    await selecting;
    assert.equal(m.retired.length, 1);
    assert.deepEqual(m.h.modal.hits, []);
    if (edit) resume.reject(Error("LATE_FAILURE"));
    else resume.resolve();
    await nextTurn();
    assert.equal(m.live.size, 0);
    assert.deepEqual(m.selected, []);
    assert.equal((await m.search()).length, 3);
    await m.dispose();
  }
});

test("named mixed stalled opener reaches deadline, retires and permits another search", async (t) => {
  const m = mixedHarness(t);
  const { selecting, resume } = await pendingSelection(m);
  await selecting;
  assert.equal(m.retired.length, 1);
  assert.match(m.h.modal.status.textContent, /unavailable/u);
  resume.resolve();
  await nextTurn();
  assert.equal(m.live.size, 0);
  assert.deepEqual(m.selected, []);
  assert.equal((await m.search()).length, 3);
});

test("named mixed rejected opener is retired without selection", async (t) => {
  const m = mixedHarness(t);
  m.run();
  const hits = await m.search();
  m.setOpening(async () => {
    throw Error("OPEN_FAILED");
  });
  await m.h.modal.select(hits.find((row) => row.profile === PDF_PROFILE));
  assert.equal(m.retired.length, 1);
  assert.equal(m.live.size, 0);
  assert.deepEqual(m.selected, []);
  assert.match(m.h.modal.status.textContent, /unavailable/u);
});

test("named mixed invalid retirement acknowledgements quarantine without unhandled rejection", async (t) => {
  for (const [name, retire] of [
    ["false", () => false],
    [
      "throw",
      () => {
        throw Error("RETIRE_FAILED");
      },
    ],
    [
      "rejected promise",
      async () => {
        throw Error("ASYNC_RETIRE_FAILED");
      },
    ],
    ["fulfilled promise", async () => true],
    ["pending promise", () => new Promise(() => {})],
  ]) {
    await t.test(name, async (sub) => {
      const m = mixedHarness(sub);
      const { selecting, resume } = await pendingSelection(m);
      m.setRetirement(retire);
      m.h.modal.close();
      await selecting;
      await m.peers[0].session.exited;
      await nextTurn();
      m.run();
      assert.equal(m.peers.length, 1);
      await assert.rejects(m.dispose(), /UNRETIRED/u);
      resume.resolve();
      await nextTurn();
      assert.deepEqual(m.selected, []);
      assert.equal(m.retired.length, 1);
      assert.equal(m.live.size, 0);
    });
  }
});

test("named mixed malformed readiness is retired and acknowledged cleanup permits recovery", async (t) => {
  for (const [name, adapt] of [
    ["missing then", (lease) => ({ ...lease, ready: null })],
    [
      "throwing ready",
      (lease) => ({
        retire: lease.retire,
        get ready() {
          throw Error("READY_ACCESS_FAILED");
        },
      }),
    ],
    [
      "throwing then",
      (lease) => ({
        ...lease,
        ready: new Proxy(
          {},
          {
            get(_target, key) {
              assert.equal(key, "then");
              throw Error("THEN_ACCESS_FAILED");
            },
          },
        ),
      }),
    ],
  ]) {
    await t.test(name, async (sub) => {
      const m = mixedHarness(sub);
      m.run();
      const hits = await m.search();
      m.setLease(adapt);
      await m.h.modal.select(hits.find((row) => row.profile === PDF_PROFILE));
      await nextTurn();
      assert.equal(m.retired.length, 1);
      assert.equal(m.live.size, 0);
      assert.deepEqual(m.selected, []);
      assert.equal(m.h.modal.closed, false);
      assert.match(m.h.modal.status.textContent, /unavailable/u);
      m.setLease((lease) => lease);
      const fresh = await m.search();
      await m.h.modal.select(fresh.find((row) => row.profile === PDF_PROFILE));
      assert.deepEqual(m.selected, [pdfLocator]);
      await m.peers[0].session.exited;
      await nextTurn();
      m.run();
      assert.equal(m.peers.length, 2);
    });
  }
});

test("named mixed malformed leases without provable retirement quarantine", async (t) => {
  for (const [name, adapt] of [
    ["missing retire", (lease) => ({ ready: lease.ready })],
    [
      "missing retire with rejected readiness",
      (lease) => ({
        ready: lease.ready.then(() => {
          throw Error("READY_FAILED");
        }),
      }),
    ],
    [
      "throwing retire accessor",
      (lease) => ({
        ready: lease.ready.then(() => {
          throw Error("READY_FAILED");
        }),
        get retire() {
          throw Error("RETIRE_ACCESS_FAILED");
        },
      }),
    ],
    ["rejected invalid lease", () => Promise.reject(Error("NOT_A_LEASE"))],
    ["null lease", () => null],
  ]) {
    await t.test(name, async (sub) => {
      const m = mixedHarness(sub);
      m.run();
      const hits = await m.search();
      m.setLease(adapt, true);
      await m.h.modal.select(hits.find((row) => row.profile === PDF_PROFILE));
      await nextTurn();
      assert(m.h.modal.closed);
      assert.deepEqual(m.selected, []);
      await m.peers[0].session.exited;
      m.run();
      assert.equal(m.peers.length, 1);
      await assert.rejects(m.dispose(), /UNRETIRED/u);
    });
  }
});

test("named mixed registration rejects mismatched mode and unadmitted root", async (t) => {
  const m = mixedHarness(t, (session) => ({ ...session, searchMode: "strict" }));
  assert.throws(m.run, /PILOT_UNAVAILABLE/u);
  await m.peers[0].session.exited;
  assert.throws(
    () =>
      registerNamedMixedPilot(
        m.h.CaptureModal,
        m.h.plugin,
        "/unadmitted",
        () => {},
        () => {},
      ),
    /REVOKED/u,
  );
  assert.throws(
    () => registerNamedMixedPilot(m.h.CaptureModal, m.h.plugin, m.f.root, () => {}, undefined),
    /REVOKED/u,
  );
});
