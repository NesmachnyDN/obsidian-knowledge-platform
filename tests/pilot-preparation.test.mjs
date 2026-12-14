import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { Transform } from "node:stream";
import { readFileSync, readdirSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { test } from "node:test";

import { preparePilot } from "../tools/pilot-stage.mjs";
import {
  actualRuntime,
  FIXTURES,
  supportedRuntime,
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
} from "../tools/fixture-child-protocol.mjs";
import {
  navigateOriginal,
  registerObservedPilot,
} from "../tools/synthetic-plugin-fixture/observed-pilot.cjs";
import { createObservedSearchModal } from "../tools/synthetic-plugin-fixture/observed-search-modal.cjs";
import {
  prepareMarkdownPilot,
  refreshMarkdownPilot,
  refreshChangedMarkdown,
  searchVerifiedMarkdownCandidates,
  bindMarkdownPilotAuthority,
  searchMarkdownPilot,
} from "../tools/markdown-pilot.mjs";
import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { Modal } from "./support/modal-test-double.mjs";
import { session, cli } from "./support/observed-session.mjs";
import { fixturePipe } from "../tools/internal/fixture-stdio-channel.mjs";
import { bindMarkdownObservedChild } from "../tools/internal/markdown-observed-session.mjs";
import { bindMarkdownReadChannel } from "../tools/internal/markdown-read-channel.mjs";
import { loadCatalog, saveCatalog } from "../tools/internal/markdown-catalog.mjs";

function hostHarness(f) {
  const handlers = new Map(),
    commands = [],
    opened = [],
    selected = [];
  let modal,
    root = f.sources,
    editorText,
    afterOpen = async () => {};
  class CaptureModal extends Modal {
    open() {
      modal = this;
      super.open();
    }
  }
  const editor = {
    getValue: () => editorText,
    getRange(from, to) {
      return editorText.split("\n")[from.line].slice(from.ch, to.ch);
    },
    setSelection(from, to) {
      selected.push({ from, to });
    },
  };
  const leaf = {
    view: { editor },
    async setViewState(state) {
      opened.push(state);
      this.view.file = { path: state.state.file };
      editorText = readFileSync(join(f.sources, state.state.file), "utf8").replace(
        /\r\n|\r/gu,
        "\n",
      );
      await afterOpen();
    },
  };
  const plugin = {
    app: {
      vault: {
        adapter: { getBasePath: () => root },
        on(name, fn) {
          handlers.set(name, fn);
          return name;
        },
      },
      workspace: { getLeaf: () => leaf },
    },
    addCommand: (command) => commands.push(command),
    registerEvent: (ref) => assert(handlers.has(ref)),
  };
  return {
    CaptureModal,
    plugin,
    handlers,
    commands,
    opened,
    selected,
    get modal() {
      return modal;
    },
    set root(value) {
      root = value;
    },
    set afterOpen(value) {
      afterOpen = value;
    },
    set editorText(value) {
      editorText = value;
    },
    leaf,
  };
}

test("disabled public-only pilot profile seeds one index and navigates exact original through a real child", async (t) => {
  const f = preparePilot();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  assert.deepEqual(readdirSync(f.sources).sort(), [
    ".obsidian",
    "g01.md",
    "g02.md",
    "g18.md",
    "g99.md",
  ]);
  assert.deepEqual(
    JSON.parse(readFileSync(join(f.sources, ".obsidian", "community-plugins.json"), "utf8")),
    [],
  );
  assert.equal(existsSync(join(f.sources, ".obsidian", "plugins")), false);
  for (const entry of f.catalog)
    assert.equal(
      sourceDigest(readFileSync(join(f.sources, entry.id + ".md"))),
      FIXTURES[entry.id].revision,
    );
  const sourceBefore = f.catalog.map((entry) => readFileSync(join(f.sources, entry.id + ".md")));
  const h = hostHarness(f);
  const { plugin, handlers, commands, opened, selected } = h;
  const sessions = [];
  assert.throws(
    () => registerObservedPilot(h.CaptureModal, plugin, "/not-a-fixture", () => assert.fail()),
    /BAD_REQUEST/u,
  );
  const dispose = registerObservedPilot(h.CaptureModal, plugin, f.sources, () => {
    const c = session(t, f.root);
    sessions.push(c);
    return c;
  });
  assert.equal(commands.length, 1);
  assert.deepEqual([...handlers.keys()], ["modify", "create", "delete", "rename"]);
  const run = commands[0].callback;
  run();
  run();
  assert.equal(sessions.length, 1);
  const query = { term: "UTF8-ANCHOR", predicate: null, limit: 5 };
  h.modal.input.value = query.term;
  await h.modal.search();
  assert.deepEqual(h.modal.hits, cli(f, "public", query).hits);
  assert.equal(h.modal.hits[0].sourceId, "g18");
  assert.match(h.modal.coverage.textContent, /excluded: 1/u);
  for (const event of handlers.keys()) {
    handlers.get(event)();
    assert.deepEqual(h.modal.hits, []);
    assert.equal(h.modal.coverage.textContent, "");
    await h.modal.search();
  }
  const hit = h.modal.hits[0];
  assert.deepEqual([hit.start, hit.end, hit.line], [22, 48, 4]);
  const started = performance.now();
  await h.modal.select(hit);
  const navigationMs = performance.now() - started;
  assert.deepEqual(opened, [
    { type: "markdown", state: { file: "g18.md", mode: "source" }, active: true },
  ]);
  assert.deepEqual(selected, [{ from: { line: 3, ch: 0 }, to: { line: 3, ch: 19 } }]);
  assert.equal(h.modal.closed, true);
  await sessions[0].exited;
  await new Promise((resolve) => setImmediate(resolve));
  h.root = "/other-vault";
  run();
  assert.equal(sessions.length, 1);
  h.root = f.sources;
  run();
  assert.equal(sessions.length, 2);
  dispose();
  await sessions[1].exited;
  run();
  assert.equal(sessions.length, 2);
  assert.deepEqual(
    f.catalog.map((entry) => readFileSync(join(f.sources, entry.id + ".md"))),
    sourceBefore,
  );
  t.diagnostic("PILOT_PREPARATION " + JSON.stringify({ pinned: supportedRuntime(), navigationMs }));
});

test("pilot rejects wrong editor identity/content and changes during asynchronous navigation", async (t) => {
  const f = preparePilot();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const h = hostHarness(f);
  const sessions = [];
  const dispose = registerObservedPilot(h.CaptureModal, h.plugin, f.sources, () => {
    const c = session(t, f.root);
    sessions.push(c);
    return c;
  });
  const run = h.commands[0].callback;
  run();
  h.modal.input.value = "UTF8-ANCHOR";
  const path = join(f.sources, "g18.md");
  const raw = readFileSync(path);
  const scenarios = [
    () => {
      h.leaf.view.file = { path: "g01.md" };
    },
    () => {
      h.editorText = "different editor text";
    },
    () => {
      writeFileSync(path, "changed\n");
    },
    () => {
      h.handlers.get("modify")();
    },
  ];
  for (const change of scenarios) {
    await h.modal.search();
    assert.equal(h.modal.hits.length, 1);
    h.afterOpen = async () => change();
    await h.modal.select(h.modal.hits[0]);
    assert.deepEqual(h.selected, []);
    assert.deepEqual(h.modal.hits, []);
    assert.equal(h.modal.coverage.textContent, "");
    writeFileSync(path, raw);
  }
  await h.modal.search();
  h.afterOpen = async () => dispose();
  await h.modal.select(h.modal.hits[0]);
  assert.deepEqual(h.selected, []);
  assert.equal(h.modal.closed, true);
  await sessions[0].exited;
  run();
  assert.equal(sessions.length, 1);
});

test("pilot rejects wrong scope/root and startup failure without allowing overlapping owners", async (t) => {
  const f = preparePilot();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const h = hostHarness(f);
  let count = 0;
  let c;
  const dispose = registerObservedPilot(h.CaptureModal, h.plugin, f.sources, () => {
    count++;
    if (count === 1) throw Error("private diagnostic");
    c = session(t, f.root, "restricted");
    return c;
  });
  const run = h.commands[0].callback;
  assert.throws(run, /^Error: PILOT_UNAVAILABLE$/u);
  assert.throws(run, /^Error: PILOT_UNAVAILABLE$/u);
  run();
  assert.equal(count, 2);
  await c.exited;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.modal, undefined);
  assert.throws(run, /^Error: PILOT_UNAVAILABLE$/u);
  await c.exited;
  dispose();
});

test("portable pilot CLI stages only a new disabled profile on its qualified pair", (t) => {
  const args = ["tools/pilot-stage.mjs"];
  if (!supportedRuntime()) {
    assert.throws(
      () => execFileSync(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] }),
      /Pilot preparation failed/u,
    );
    return;
  }
  assert.throws(
    () =>
      execFileSync(process.execPath, [...args, "unexpected"], {
        stdio: ["ignore", "pipe", "pipe"],
      }),
    /Pilot preparation failed/u,
  );
  const f = JSON.parse(execFileSync(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] }));
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  assert.match(f.root, /^\/tmp\/okp-child-fixture-[A-Za-z0-9]+$/u);
  assert.deepEqual(
    f.catalog.map((entry) => entry.id),
    ["g01", "g02", "g18", "g99"],
  );
  assert.deepEqual(
    JSON.parse(readFileSync(join(f.sources, ".obsidian", "community-plugins.json"), "utf8")),
    [],
  );
  assert.equal(
    cli(f, "public", { term: "UTF8-ANCHOR", predicate: null, limit: 5 }).hits[0].sourceId,
    "g18",
  );
});

test("index-only revocation during editor opening suppresses selection even with unchanged original", async (t) => {
  const f = preparePilot();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const h = hostHarness(f);
  const c = session(t, f.root);
  registerObservedPilot(h.CaptureModal, h.plugin, f.sources, () => c);
  h.commands[0].callback();
  h.modal.input.value = "UTF8-ANCHOR";
  await h.modal.search();
  const hit = h.modal.hits[0];
  const raw = readFileSync(join(f.sources, "g18.md"));
  h.afterOpen = async () => {
    const writer = persistentFixtureView(f.db, "public");
    try {
      const stage = writer.stage("g18", hit.revision);
      assert.equal(writer.remove("g18", stage.generation), true);
    } finally {
      writer.close();
    }
  };
  await h.modal.select(hit);
  assert.deepEqual(h.selected, []);
  assert.deepEqual(h.modal.hits, []);
  assert.equal(h.modal.status.textContent, "Result unavailable. Search again.");
  assert.deepEqual(readFileSync(join(f.sources, "g18.md")), raw);
  h.modal.close();
  await c.exited;
});

// Owned, in-memory framed streams with asynchronous delivery. No child
// executable, runtime qualification or Obsidian registration is implied.
function markdownFramedPeer(t, f, mode, workerMode) {
  const child = new EventEmitter();
  let beforeReply = () => {};
  const stream = (before) =>
    new Transform({
      highWaterMark: MAX_RESPONSE_BYTES + 8,
      transform(chunk, _encoding, callback) {
        setImmediate(() => {
          try {
            before();
            callback(null, chunk);
          } catch (error) {
            callback(error);
          }
        });
      },
    });
  child.stdin = stream(() => {});
  child.stdout = stream(() => beforeReply());
  const worker = fixturePipe(child.stdin, child.stdout, MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    worker.disconnect();
    child.stdin.destroy();
    child.stdout.destroy();
    child.emit("close");
  };
  child.kill = close;
  worker.on("disconnect", () => setImmediate(close));
  t.after(close);
  const session = bindMarkdownObservedChild(
    child,
    bindMarkdownPilotAuthority(f.root),
    {
      expectedRuntime: actualRuntime(),
    },
    mode,
  );
  bindMarkdownReadChannel(worker, f.root, workerMode);
  return {
    session,
    onReply(fn) {
      beforeReply = fn;
    },
  };
}
function markdownModal(t, mode = "strict", workerMode = mode) {
  const f = prepareMarkdownPilot();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const h = hostHarness(f);
  const path = join(f.sources, "Архитектура/Решение 17.md");
  writeFileSync(path, "---\r\nkind: adr\r\n---\r\n\r\nПривет 😀 KEY\r\n");
  refreshMarkdownPilot(f.root);
  const peer = markdownFramedPeer(t, f, mode, workerMode);
  const { session } = peer;
  const modal = createObservedSearchModal(
    h.CaptureModal,
    h.plugin.app,
    session,
    (hit, current, recheck) => navigateOriginal(h.plugin.app, session, hit, current, recheck),
    () => {},
  );
  modal.open();
  modal.input.value = "KEY";
  return { f, h, modal, session, path, peer };
}

test("ordinary Markdown modal reuses canonical search and selects the exact normalized editor range", async (t) => {
  const { f, h, modal, session } = markdownModal(t);
  modal.filter.key.value = "kind";
  modal.filter.type.value = "string";
  modal.filter.value.value = "other";
  await modal.search();
  assert.deepEqual(modal.hits, []);
  modal.filter.value.value = "adr";
  await modal.search();
  const expected = searchMarkdownPilot(f.root, {
    term: "KEY",
    predicate: { key: "kind", type: "string", value: "adr" },
    limit: 5,
  });
  assert.deepEqual(modal.hits, expected.hits);
  assert.equal(
    modal.results.children[0].children[0].textContent,
    "Архитектура/Решение 17.md:5 — Привет 😀 KEY",
  );
  await modal.select(modal.hits[0]);
  assert.deepEqual(h.opened, [
    {
      type: "markdown",
      state: { file: "Архитектура/Решение 17.md", mode: "source" },
      active: true,
    },
  ]);
  assert.deepEqual(h.selected, [{ from: { line: 4, ch: 0 }, to: { line: 4, ch: 13 } }]);
  assert.equal(modal.closed, true);
  await session.exited;
});

test("async original revocation and changed original during editor open never select stale evidence", async (t) => {
  const { h, modal, session, path } = markdownModal(t);
  await modal.search();
  const hit = modal.hits[0];
  const original = session.original;
  const started = Promise.withResolvers(),
    delayed = Promise.withResolvers();
  session.original = async (value) => {
    const result = await original(value);
    started.resolve();
    await delayed.promise;
    return result;
  };
  const selecting = modal.select(hit);
  await started.promise;
  modal.invalidate();
  delayed.resolve();
  await selecting;
  assert.deepEqual(h.opened, []);
  assert.deepEqual(h.selected, []);
  session.original = original;
  await modal.search();
  h.afterOpen = async () => writeFileSync(path, "changed KEY\n");
  await modal.select(modal.hits[0]);
  assert.equal(h.opened.length, 1);
  assert.deepEqual(h.selected, []);
  assert.deepEqual(modal.hits, []);
  assert.equal(modal.status.textContent, "Result unavailable. Search again.");
  modal.close();
  await session.exited;
});

test("Markdown framed session denies forged and stale hits and revokes before delivering changed authority", async (t) => {
  const { f, modal, session, path, peer } = markdownModal(t);
  await session.ready;
  const q = { term: "KEY", predicate: null, limit: 5 };
  const expected = searchMarkdownPilot(f.root, q).hits[0];
  assert.throws(() => session.original(expected), /MISMATCH/u);
  const result = await session.search(q);
  assert.deepEqual(result.hits, [expected]);
  assert.throws(() => session.original({ ...expected, excerpt: "forged" }), /MISMATCH/u);
  result.hits[0].sourcePath = "forged.md";
  assert.throws(() => session.original(result.hits[0]), /MISMATCH/u);
  assert.equal(session.original(expected).path, expected.sourcePath);
  writeFileSync(path, "updated KEY\n");
  assert.throws(() => session.original(expected), /evidence-unavailable/u);
  assert.deepEqual((await session.search(q)).hits, []);
  assert.equal(refreshMarkdownPilot(f.root).changes.processed, 1);
  const updated = (await session.search(q)).hits[0];
  assert.equal(updated.sourceId, expected.sourceId);
  assert.notEqual(updated.revision, expected.revision);
  assert.throws(() => session.original(expected), /MISMATCH/u);
  peer.onReply(() => {
    peer.onReply(() => {});
    // Exact bytes, replaced authority inode, after worker verification and
    // before delivery to the consumer.
    saveCatalog(f.catalog, loadCatalog(f.catalog));
  });
  await assert.rejects(session.search(q), /REVOKED/u);
  await session.exited;
  assert.throws(() => session.original(updated), /REVOKED/u);
  await assert.rejects(session.search(q), /REVOKED/u);
  modal.close();
});

test("verified Markdown modal labels incomplete results and uses selected refresh and guarded navigation", async (t) => {
  const { f, h, modal, session, path } = markdownModal(t, "verified");
  assert.match(modal.title, /verified-candidate/u);
  assert.match(modal.contentEl.children[0].textContent, /completeness unverified/u);
  modal.filter.key.value = "kind";
  modal.filter.type.value = "string";
  modal.filter.value.value = "other";
  await modal.search();
  assert.deepEqual(modal.hits, []);
  assert.equal(
    modal.status.textContent,
    "No verified candidates. Corpus not exhaustively searched.",
  );
  assert.match(modal.coverage.textContent, /Withheld: 0/u);
  modal.filter.value.value = "adr";
  await modal.search();
  const q = { term: "KEY", predicate: { key: "kind", type: "string", value: "adr" }, limit: 5 };
  assert.deepEqual(modal.hits, searchVerifiedMarkdownCandidates(f.root, q).hits);
  assert.equal(
    modal.results.children[0].children[0].textContent,
    "Архитектура/Решение 17.md:5 — Привет 😀 KEY",
  );
  const original = modal.hits[0];
  writeFileSync(path, "---\r\nkind: adr\r\n---\r\n\r\nНовый 😀 KEY\r\n");
  modal.invalidate();
  await modal.search();
  assert.deepEqual(modal.hits, []);
  assert.match(modal.coverage.textContent, /Withheld: 1/u);
  assert.throws(() => session.original(original), /MISMATCH/u);
  assert.deepEqual(refreshChangedMarkdown(f.root, { paths: [original.sourcePath] }).changes, {
    processed: 1,
    unchanged: 0,
  });
  writeFileSync(join(f.sources, "Unregistered.md"), "---\nkind: adr\n---\nKEY\n");
  await modal.search();
  assert.equal(modal.hits.length, 1);
  const current = modal.hits[0];
  assert.equal(current.sourceId, original.sourceId);
  assert.notEqual(current.revision, original.revision);
  assert.deepEqual(modal.hits, searchVerifiedMarkdownCandidates(f.root, q).hits);
  assert.match(modal.coverage.textContent, /corpus freshness and completeness unverified/u);
  await modal.select(current);
  assert.deepEqual(h.selected, [{ from: { line: 4, ch: 0 }, to: { line: 4, ch: 12 } }]);
  assert(modal.closed);
  await session.exited;
});

for (const [mode, workerMode] of [
  ["verified", "strict"],
  ["strict", "verified"],
]) {
  test(`Markdown modal rejects ${workerMode} replies in ${mode} session`, async (t) => {
    const { modal, session } = markdownModal(t, mode, workerMode);
    await modal.search();
    assert.deepEqual(modal.hits, []);
    assert.equal(modal.status.textContent, "Search unavailable.");
    assert.equal(modal.coverage.textContent, "");
    await session.exited;
    modal.close();
  });
}

test("verified Markdown delivery is retired on catalogue replacement", async (t) => {
  const { f, modal, session, peer } = markdownModal(t, "verified");
  await session.ready;
  peer.onReply(() => {
    peer.onReply(() => {});
    saveCatalog(f.catalog, loadCatalog(f.catalog));
  });
  await modal.search();
  assert.deepEqual(modal.hits, []);
  assert.equal(modal.status.textContent, "Search unavailable.");
  await session.exited;
  modal.close();
});
