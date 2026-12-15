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

function mixedHarness(t, wrap = (session) => session, owned = false) {
  const f = setup(t);
  f.refresh();
  const h = hostHarness(f),
    peers = [],
    opened = [],
    selected = [];
  let opening = async (target) => target;
  const start = () => {
    const peer = owned
      ? { session: startObservedNamedMixedFixture(f.root) }
      : markdownFramedPeer(t, f, "named-mixed", "named-mixed");
    peers.push(peer);
    return wrap(peer.session);
  };
  const dispose = registerNamedMixedPilot(
    h.CaptureModal,
    h.plugin,
    f.root,
    start,
    async (target) => {
      opened.push(target);
      const revision = sourceDigest(readFileSync(join(f.sources, target.path)));
      const view = await opening({ ...target, revision });
      return { ...view, select: (locator) => selected.push(locator) };
    },
  );
  t.after(dispose);
  return {
    f,
    h,
    peers,
    opened,
    selected,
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

async function checkModal(t, owned = false) {
  const m = mixedHarness(t, undefined, owned),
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
    assert.match(h.modal.coverage.textContent, /incomplete within plan/u);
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
    await h.modal.select(h.modal.hits.find((hit) => hit.profile === profile));
    assert(h.modal.closed);
    await m.peers.at(-1).session.exited;
    await nextTurn();
  }
  assert.equal(m.peers.length, 3);
  assert.deepEqual(m.opened, [
    { path: pdfPath, profile: PDF_PROFILE },
    { path: docxPath, profile: DOCX_PROFILE },
  ]);
  assert.deepEqual(m.selected, [pdfLocator, docxLocator]);
  assert.deepEqual(h.selected, [
    { from: { line: 3, ch: 0 }, to: { line: 3, ch: "Решение REQ-17".length } },
  ]);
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
    assert.deepEqual(h.selected, []);
    assert.deepEqual(f.calls(), [1, 1]);
    await m.dispose();
  }
});

test("named mixed disposal waits for navigation and never admits another owner", async (t) => {
  const m = mixedHarness(t),
    { h } = m;
  m.run();
  const hits = await m.search();
  const entered = Promise.withResolvers(),
    resume = Promise.withResolvers();
  m.setOpening(async (target) => {
    entered.resolve();
    await resume.promise;
    return target;
  });
  const selecting = h.modal.select(hits.find((row) => row.profile === DOCX_PROFILE));
  await entered.promise;
  h.modal.close();
  await m.peers[0].session.exited;
  m.run();
  assert.equal(m.peers.length, 1);
  let disposed = false;
  const closing = m.dispose().then(() => {
    disposed = true;
  });
  await nextTurn();
  assert.equal(disposed, false);
  resume.resolve();
  await selecting;
  await closing;
  assert.deepEqual(m.selected, []);
  m.run();
  assert.equal(m.peers.length, 1);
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
