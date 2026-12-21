import assert from "node:assert/strict";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  registerManagedNamedMixedPilot,
  registerManagedNativeMixedPilot,
} from "../plugin/synthetic/observed-pilot.cjs";
import { startObservedNamedMixedFixture } from "../tools/fixture-current-client.mjs";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { hostHarness } from "./support/pilot-host-harness.mjs";
import { markdownFramedPeer } from "./support/markdown-framed-peer.mjs";
import { testNamedMixedMaintenance } from "./support/markdown-maintenance.mjs";
import { initial, q } from "./support/markdown-pilot.mjs";
import {
  setup,
  pdfPath,
  docxPath,
  docx,
  pdf,
  editedPdf,
  editedDocx,
  identity,
  mixedCli,
} from "./support/named-mixed-pilot.mjs";

function harness(t, wrap = (ops) => ops, native = false, lease) {
  const f = setup(t);
  f.refresh();
  const h = hostHarness(f),
    peers = [];
  const operations = wrap(testNamedMixedMaintenance(f));
  const start = () => {
    const session = supportedRuntime()
      ? startObservedNamedMixedFixture(f.root)
      : markdownFramedPeer(t, f, "named-mixed", "named-mixed").session;
    peers.push(session);
    return session;
  };
  const openBinary = lease ?? (() => assert.fail("unexpected binary open"));
  const register = (ops) =>
    native
      ? registerManagedNativeMixedPilot(
          h.CaptureModal,
          h.plugin,
          f.root,
          start,
          ops,
          undefined,
          h.Notice,
        )
      : registerManagedNamedMixedPilot(h.CaptureModal, h.plugin, f.root, start, ops, openBinary);
  for (const bad of [
    { ...operations, mixed: false },
    { ...operations, scope: "restricted" },
    { ...operations, sourceRoot: f.root },
  ])
    assert.throws(() => register(bad), /REVOKED/u);
  const registration = register(operations);
  t.after(() =>
    lease ? assert.rejects(registration.dispose(), /UNRETIRED/u) : registration.dispose(),
  );
  const event = (name, path) => h.handlers.get(name)({ path });
  const search = async (term) => {
    h.modal.input.value = term;
    await h.modal.search();
    if (!h.modal.closed) {
      assert.deepEqual(h.modal.hits, f.search(term).hits);
      if (supportedRuntime()) {
        const cli = mixedCli(f.root, "--search-mixed", JSON.stringify(q(term)));
        assert.equal(cli.status, 0, cli.stderr);
        assert.deepEqual(h.modal.hits, JSON.parse(cli.stdout).hits);
      }
    }
    return h.modal.hits;
  };
  return { f, h, peers, registration, event, search, run: h.commands[0].callback };
}

const turn = () => new Promise((resolve) => setImmediate(resolve));

test("managed mixed search actualizes all modified formats and reconciles structural hints", async (t) => {
  const selected = [];
  const m = harness(t, (ops) => ({
    ...ops,
    selected(paths) {
      selected.push(paths);
      return ops.selected(paths);
    },
  }));
  const { f, h } = m;
  const catalogue = readFileSync(f.catalog);
  const ids = identity(f);
  await m.run();
  assert.equal((await m.search("REQ-17")).length, 3);
  const old = h.modal.hits.find((hit) => hit.sourcePath === pdfPath);
  for (const [path, bytes] of [
    [initial, "EDIT-42\n"],
    [pdfPath, editedPdf],
    [docxPath, editedDocx],
  ]) {
    writeFileSync(join(f.sources, path), bytes);
    for (let i = 0; i < 20; i++) m.event("modify", path);
  }
  assert.deepEqual(h.modal.hits, []);
  assert.equal(f.search("EDIT-42").hits.length, 0);
  await h.modal.select(old);
  assert.equal((await m.search("EDIT-42")).length, 3);
  assert.deepEqual(selected, [[initial, pdfPath, docxPath]]);
  assert.equal(m.peers.length, 1);
  assert.deepEqual(readFileSync(f.catalog), catalogue);
  assert.deepEqual(identity(f), ids);
  const moved = "Renamed.pdf";
  renameSync(join(f.sources, pdfPath), join(f.sources, moved));
  m.event("rename", moved);
  rmSync(join(f.sources, docxPath));
  m.event("delete", docxPath);
  writeFileSync(join(f.sources, "Added.pdf"), pdf);
  m.event("create", "Added.pdf");
  assert(h.modal.closed);
  await m.peers[0].exited;
  await turn();
  await m.run();
  assert.equal((await m.search("EDIT-42")).length, 2);
  assert.equal(h.modal.hits.find((hit) => hit.sourcePath === moved).sourcePath, moved);
  assert.equal((await m.search("REQ-17")).length, 1);
  assert.equal(h.modal.hits[0].sourcePath, "Added.pdf");
  assert.equal(m.peers.length, 2);
  m.registration.uncertain();
  assert(h.modal.closed);
});

test("managed mixed invalidates a selected operation on an intervening hint and drains on dispose", async (t) => {
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  let closed = false;
  const m = harness(t, (ops) => ({
    ...ops,
    async selected(paths) {
      entered.resolve();
      await release.promise;
      return ops.selected(paths);
    },
    async close() {
      closed = true;
      await ops.close();
    },
  }));
  await m.run();
  await m.search("REQ-17");
  writeFileSync(join(m.f.sources, pdfPath), editedPdf);
  m.event("modify", pdfPath);
  m.h.modal.input.value = "EDIT-42";
  const searching = m.h.modal.search();
  await entered.promise;
  m.event("modify", docxPath);
  assert(m.h.modal.closed);
  const disposing = m.registration.dispose();
  await turn();
  assert.equal(closed, false);
  release.resolve();
  await searching;
  await disposing;
  assert(closed);
  assert.deepEqual(m.h.modal.hits, []);
  await m.run();
  assert.equal(m.peers.length, 1);
});

function nativeApi(m, open = async () => {}) {
  const { app } = m.h.plugin;
  const files = new Map([
    [pdfPath, { path: pdfPath, extension: "pdf" }],
    [docxPath, { path: docxPath, extension: "docx" }],
  ]);
  app.vault.getFileByPath = (path) => files.get(path);
  app.metadataCache = { getFirstLinkpathDest: (path) => files.get(path) };
  const calls = [];
  app.workspace.openLinkText = (...args) => {
    calls.push(args);
    return open();
  };
  return calls;
}

test("managed native mixed search dispatches PDF once and invalidates observed ABA", async (t) => {
  const m = harness(t, undefined, true);
  const nativeCalls = nativeApi(m);
  await m.run();
  const hits = await m.search("REQ-17");
  assert.equal(hits.length, 3);
  const old = hits.find((hit) => hit.sourcePath === pdfPath);
  const button = m.h.modal.results.children[hits.indexOf(old)].children[0];
  for (const bytes of [editedPdf, pdf]) {
    writeFileSync(join(m.f.sources, pdfPath), bytes);
    m.event("modify", pdfPath);
  }
  await button.handlers.click();
  assert.deepEqual(nativeCalls, []);
  assert.deepEqual(m.h.modal.hits, []);
  const current = await m.search("REQ-17");
  await m.h.modal.select(current.find((hit) => hit.sourcePath === pdfPath));
  assert.equal(m.h.modal.closed, true);
  assert.deepEqual(nativeCalls, [[pdfPath + "#page=1", "", true]]);
  assert.deepEqual(m.h.opened, []);
  assert.deepEqual(m.h.selected, []);
  await m.peers[0].exited;
  await turn();
  await m.run();
  const beforeEdit = await m.search("REQ-17");
  const stale = beforeEdit.find((hit) => hit.sourcePath === pdfPath);
  writeFileSync(join(m.f.sources, pdfPath), editedPdf);
  // No event yet: canonical recheck must reject a changed revision.
  await m.h.modal.select(stale);
  assert.equal(nativeCalls.length, 1);
  m.event("modify", pdfPath);
  const edited = await m.search("EDIT-42");
  await m.h.modal.select(edited.find((hit) => hit.sourcePath === pdfPath));
  assert.equal(nativeCalls.length, 2);
  assert(m.h.modal.closed);
});

test("native PDF and DOCX handoffs refuse invalidation at the dispatch boundary", async (t) => {
  for (const [mode, path] of ["source", "root", "dispose"].flatMap((mode) =>
    [pdfPath, docxPath].map((path) => [mode, path]),
  )) {
    const m = harness(t, undefined, true);
    const nativeCalls = nativeApi(m);
    await m.run();
    const hits = await m.search("REQ-17");
    const { app } = m.h.plugin;
    const resolve = app.metadataCache.getFirstLinkpathDest;
    let closing;
    app.metadataCache.getFirstLinkpathDest = (...args) => {
      if (mode === "source") m.event("modify", path);
      if (mode === "root") m.h.root = "/unadmitted";
      if (mode === "dispose") closing = m.registration.dispose();
      return resolve(...args);
    };
    await m.h.modal.select(hits.find((hit) => hit.sourcePath === path));
    await closing;
    const modal = m.h.modal;
    assert.deepEqual((modal.closed ? modal.contentEl : modal.results).children, []);
    assert.deepEqual(nativeCalls, []);
    assert.deepEqual(m.h.opened, []);
    assert.deepEqual(m.h.selected, []);
    assert.deepEqual(m.h.notices, []);
    await m.registration.dispose();
  }
});

test("managed DOCX handoff refuses stale source bytes and an observed ABA", async (t) => {
  const m = harness(t, undefined, true);
  const nativeCalls = nativeApi(m);
  await m.run();
  const hits = await m.search("REQ-17");
  const hit = hits.find((row) => row.sourcePath === docxPath);
  const click = m.h.modal.results.children[hits.indexOf(hit)].children[0].handlers.click;
  writeFileSync(join(m.f.sources, docxPath), editedDocx);
  await click();
  assert.deepEqual(nativeCalls, []);
  assert.deepEqual(m.h.notices, []);
  writeFileSync(join(m.f.sources, docxPath), docx);
  m.event("modify", docxPath);
  const before = await m.search("REQ-17");
  const previous = before.find((row) => row.sourcePath === docxPath);
  const oldClick = m.h.modal.results.children[before.indexOf(previous)].children[0].handlers.click;
  for (const bytes of [editedDocx, docx]) {
    writeFileSync(join(m.f.sources, docxPath), bytes);
    m.event("modify", docxPath);
  }
  await oldClick();
  assert.deepEqual(nativeCalls, []);
  const fresh = await m.search("REQ-17");
  await m.h.modal.select(fresh.find((row) => row.sourcePath === docxPath));
  assert.deepEqual(nativeCalls, [[docxPath, "", true]]);
  assert.equal(m.h.modal.closed, true);
  assert.equal(m.h.notices.length, 1);
  await m.registration.dispose();
  assert(m.h.notices[0].hidden);
});

for (const path of [pdfPath, docxPath]) {
  test(
    "managed native handoff never repeats busy click or waits for host-owned tab on unload: " +
      path,
    async (t) => {
      const entered = Promise.withResolvers(),
        late = Promise.withResolvers();
      const m = harness(t, undefined, true);
      const nativeCalls = nativeApi(m, () => {
        entered.resolve();
        return late.promise;
      });
      await m.run();
      const hits = await m.search("REQ-17");
      const hit = hits.find((row) => row.sourcePath === path);
      const opening = m.h.modal.select(hit);
      await entered.promise;
      await m.h.modal.select(hit);
      assert.equal(nativeCalls.length, 1);
      await m.registration.dispose();
      await opening;
      assert(m.h.modal.closed);
      late.resolve();
      await turn();
      assert.equal(nativeCalls.length, 1);
      assert.deepEqual(m.h.opened, []);
      assert.deepEqual(m.h.selected, []);
      assert.deepEqual(m.h.notices, []);
    },
  );

  test(
    "managed native request failure clears stale actions without a verified-display claim: " + path,
    async (t) => {
      const m = harness(t, undefined, true);
      const nativeCalls = nativeApi(m, () => {
        throw Error("viewer unavailable");
      });
      await m.run();
      const hits = await m.search("REQ-17");
      const hit = hits.find((row) => row.sourcePath === path);
      const click = m.h.modal.results.children[hits.indexOf(hit)].children[0].handlers.click;
      await click();
      assert.equal(m.h.modal.closed, false);
      assert.match(
        m.h.modal.status.textContent,
        path === pdfPath
          ? /PDF opening request failed/u
          : /DOCX opening request failed.*compatible viewer/u,
      );
      assert.deepEqual(m.h.modal.hits, []);
      await click();
      assert.equal(nativeCalls.length, 1);
      assert.deepEqual(m.h.selected, []);
      assert.deepEqual(m.h.notices, []);
    },
  );
}

test("managed unproved binary retirement retains maintenance reservation and refuses replacement", async (t) => {
  const ready = Promise.withResolvers(),
    entered = Promise.withResolvers();
  let closes = 0,
    retires = 0;
  const m = harness(
    t,
    (ops) => ({
      ...ops,
      async close() {
        closes++;
        await ops.close();
      },
    }),
    false,
    () => {
      entered.resolve();
      return {
        ready: ready.promise,
        retire() {
          retires++;
          return false;
        },
      };
    },
  );
  await m.run();
  const hits = await m.search("REQ-17");
  const selecting = m.h.modal.select(hits.find((hit) => hit.sourcePath === pdfPath));
  // Wait for entry into the opener, not a wall-clock timeout.
  await entered.promise;
  m.h.modal.close();
  await selecting;
  await m.peers[0].exited;
  ready.resolve(undefined);
  await assert.rejects(m.registration.dispose(), /UNRETIRED/u);
  assert.equal(retires, 1);
  assert.equal(closes, 0);
  await m.run();
  assert.equal(m.peers.length, 1);
  if (supportedRuntime()) assert.throws(() => testNamedMixedMaintenance(m.f), /BUSY/u);
});
