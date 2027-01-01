import assert from "node:assert/strict";
import { test } from "node:test";
import { lstatSync, mkdirSync, mkdtempSync, renameSync, writeFileSync, rmSync } from "node:fs";
import { ChildProcess } from "node:child_process";
import fs, { readFileSync } from "node:fs";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { createOrdinaryHost, preparePortablePayload } from "./support/pilot-host-harness.mjs";
import { checkCopiedGrant } from "../tools/internal/named-pilot-authority.mjs";
import { mutationTarget, replaceDisposableCatalogue } from "./support/disposable-catalogue.mjs";
import { join } from "node:path";
import { setImmediate as turn } from "node:timers/promises";
import { COPIED_CORPUS_PROFILE } from "../core/source-coordinates.mjs";
import { MD_SCALE_PROFILE } from "../core/extraction-profile.mjs";
import { inventoryStamp } from "../tools/fixture-inventory.mjs";
import { DOCX_SCALE_PROFILE } from "../core/docx-scale-evidence.mjs";
import copied from "../plugin/desktop/copied-read.cjs";
import entry from "../plugin/desktop/entry.cjs";
import { fixture } from "./support/copied-desktop-fixture.mjs";

const visible = "/pilot/Architecture-Knowledge-Pilot";
const source = "/pilot/Copy/Notes";
const env = { OKP_COPIED_READ_ONLY: "1", XDG_CACHE_HOME: "/pilot/cache" };
const lo = [{ internal: true, address: "127.0.0.1" }];

test("copied opt-in requires offline ordinary host and excludes synthetic switches", async () => {
  copied.checkHost(env, { lo });
  for (const change of [
    { OKP_COPIED_READ_ONLY: "true" },
    { XDG_CACHE_HOME: "/tmp" },
    { OKP_SYNTHETIC_HOST: "1" },
    { OKP_SYNTHETIC_MEASUREMENT_TOKEN: "x" },
    { OKP_SYNTHETIC_NATIVE_MIXED: "3" },
  ])
    assert.throws(() => copied.checkHost({ ...env, ...change }, { lo }), /REVOKED/u);
  for (const interfaces of [{}, { lo: [] }, { lo, eth0: [] }, { lo: [{ internal: false }] }])
    assert.throws(() => copied.checkHost(env, interfaces), /REVOKED/u);
  assert.equal(
    entry.developmentHostAllowed(
      "1.15.1",
      {
        env: { ...env, OKP_SYNTHETIC_HOST: "1" },
        type: "renderer",
        platform: "linux",
        arch: "x64",
        versions: { electron: "43.8.9", node: "24.22.1" },
      },
      () => ({ lo }),
    ),
    false,
  );
  await assert.rejects(copied.bindCopiedRead(source), /REVOKED/u);
});

test("copied loader selects the fixed binder and rejects a different presentation", async (t) => {
  const directory = mkdtempSync("/tmp/okp-copied-loader-");
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  preparePortablePayload(directory);
  const plugin = join(directory, ".obsidian/plugins/okp-basic-search");
  const payload = entry.loadPayload(plugin, undefined, env, undefined, true);
  assert.equal(payload.bind.name, "bindCopiedRead");
  await assert.rejects(payload.bind(directory), /REVOKED/u);
  assert.throws(() => entry.loadPayload(plugin, undefined, env, undefined, false));
});

// Run only in a disposable offline namespace provisioned with the reconciled
// synthetic mixed fixture, private receipt and distinct presentation mounts.
// The presentation must already contain the candidate portable payload.
function observeReaders(t) {
  const readers = [];
  const spawn = ChildProcess.prototype.spawn;
  t.mock.method(ChildProcess.prototype, "spawn", function (options) {
    const result = spawn.call(this, options);
    if (options.args.includes(COPIED_CORPUS_PROFILE)) {
      readers.push(this);
      assert.equal(options.args.at(-1), "desktop-stdin");
    }
    return result;
  });
  return readers;
}

function readerUsage(child) {
  const status = readFileSync(`/proc/${child.pid}/status`, "utf8");
  const fields = readFileSync(`/proc/${child.pid}/stat`, "utf8").split(") ").at(-1).split(" ");
  return {
    cpuTicks: Number(fields[11]) + Number(fields[12]),
    peakRssKiB: Number(status.match(/^VmHWM:\s+(\d+)/mu)[1]),
  };
}

async function measureCopiedCommand(t, host, readers) {
  const started = performance.now();
  await host.commands[0].callback();
  const { modal } = host;
  modal.input.value = "COPYMARK";
  const samples = [];
  for (let i = 0; i < 100; i++) {
    const before = performance.now();
    await modal.search();
    samples.push(performance.now() - before);
    assert.equal(modal.hits.length, 1);
    assert.equal(modal.hits[0].sourcePath, "note.md");
  }
  const firstSearchMs = samples.shift();
  samples.sort((a, b) => a - b);
  t.diagnostic(
    JSON.stringify({
      commandAndSearchMs: performance.now() - started,
      firstSearchMs,
      warmSearchP95Ms: samples[94],
      warmSearchMaxMs: samples.at(-1),
      reader: readerUsage(readers.at(-1)),
    }),
  );
  return modal;
}

async function navigateFixture(host, term, path) {
  await host.commands[0].callback();
  const { modal } = host;
  modal.input.value = term;
  await modal.search();
  assert.equal(modal.hits.length, 1);
  const [hit] = modal.hits;
  assert.equal(hit.sourcePath, path);
  assert.match(
    modal.coverage.textContent,
    /Freshness and completeness unverified. Files or fragments may be missing\./u,
  );
  await modal.select(hit);
  assert.equal(modal.closed, true);
  return hit;
}

test(
  "isolated copied desktop opens mixed originals and retires an idle failed reader",
  {
    skip: process.env.OKP_COPIED_DESKTOP_SMOKE !== "1",
    timeout: 120000,
  },
  async (t) => {
    const a = lstatSync(source, { bigint: true });
    const b = lstatSync(visible, { bigint: true });
    assert.ok(a.dev !== b.dev || a.ino !== b.ino);
    const desktop = createOrdinaryHost(t, visible);
    const { h: host } = desktop;
    const plugin = desktop.instance();
    const links = [];
    const files = new Map([
      ["columns.pdf", { path: "columns.pdf", extension: "pdf" }],
      ["small.docx", { path: "small.docx", extension: "docx" }],
    ]);
    plugin.app.vault.getFileByPath = (path) => files.get(path);
    plugin.app.metadataCache = {
      getFirstLinkpathDest(path, from) {
        assert.equal(from, "");
        return files.get(path);
      },
    };
    plugin.app.workspace.openLinkText = async (link, from, newLeaf) => {
      assert.equal(from, "");
      assert.equal(newLeaf, true);
      links.push(link);
    };
    const readers = observeReaders(t);
    const lag = monitorEventLoopDelay({ resolution: 10 });
    const cpu = process.cpuUsage();
    const started = performance.now();
    lag.enable();
    try {
      await plugin.onload();
      assert.equal(host.commands.length, 2);
      assert.equal(host.commands[0].id, "copied-read-only-search");
      assert.equal(host.commands[1].id, "open-okp-search");
      const startupMs = performance.now() - started;
      const { root } = JSON.parse(readFileSync("/pilot/control/token.json", "utf8"));
      const catalogueBytes = lstatSync(join(root, "identity.json")).size;
      await navigateFixture(host, "COPYMARK", "note.md");
      assert.deepEqual(host.selected, [{ from: { line: 0, ch: 0 }, to: { line: 0, ch: 8 } }]);
      await navigateFixture(host, "PAGE-TWO-42", "columns.pdf");
      const doc = await navigateFixture(host, "INNER-142", "small.docx");
      assert.deepEqual(links, ["columns.pdf#page=2", "small.docx"]);
      assert.ok(host.notices.at(-1).text.includes(doc.excerpt));
      assert.ok(host.notices.at(-1).text.includes(doc.locator.part));
      const modal = await measureCopiedCommand(t, host, readers);
      assert.equal(readers.length, 4);
      const reader = readers.at(-1);
      const usage = readerUsage(reader);
      const beforeExit = performance.now();
      assert.equal(reader.kill("SIGKILL"), true);
      await desktop.getReaderExit();
      await turn();
      assert.equal(modal.closed, true);
      assert.deepEqual(modal.hits, []);
      await host.commands[0].callback();
      assert.equal(readers.length, 4);
      plugin.onunload();
      await plugin.retirement;
      assert.ok(readers.every((child) => child.exitCode !== null || child.signalCode !== null));
      const { user, system } = process.cpuUsage(cpu);
      t.diagnostic(
        JSON.stringify({
          startupMs,
          catalogueBytes,
          elapsedMs: performance.now() - started,
          failureRetirementMs: performance.now() - beforeExit,
          hostCpuMicros: user + system,
          hostPeakRssKiB: process.resourceUsage().maxRSS,
          idleReader: usage,
          eventLoopP95Ms: lag.percentile(95) / 1e6,
          eventLoopMaxMs: lag.max / 1e6,
        }),
      );
    } finally {
      lag.disable();
      plugin.onunload();
      await plugin.retirement;
    }
  },
);

test("a redirected mutation receipt leaves the target untouched", (t) => {
  const root = mkdtempSync("/tmp/okp-catalogue-redirect-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const target = join(root, "identity.json");
  const original = Buffer.from("synthetic-original");
  writeFileSync(target, original, { mode: 0o600 });
  for (const redirected of [root, root + "/../" + root.split("/").at(-1), "relative"]) {
    assert.throws(() => replaceDisposableCatalogue(JSON.stringify({ root: redirected }), original));
    assert.deepEqual(readFileSync(target), original);
    assert.ok(!fs.existsSync(join(root, "identity.json.replacement")));
  }
});

test(
  "idle copied modal denies expansion after same-byte catalogue replacement",
  { skip: process.env.OKP_COPIED_CATALOGUE_MUTATION_SMOKE !== "1", timeout: 120000 },
  async (t) => {
    const desktop = createOrdinaryHost(t, visible);
    const { h: host } = desktop;
    const plugin = desktop.instance();
    const readers = observeReaders(t);
    const receipt = readFileSync("/pilot/control/token.json");
    const { root, catalogue, file: before } = mutationTarget(receipt);
    const grant = readFileSync(join(root, "grant.json"));
    const original = readFileSync(catalogue);
    try {
      await plugin.onload();
      await host.commands[0].callback();
      const { modal } = host;
      modal.input.value = "COPYMARK";
      await modal.search();
      assert.equal(modal.busy, false);
      assert.equal(modal.hits.length, 1);
      // Exercise the real disclosure guard with a clipped synthetic excerpt
      // even when the provisioned COPYMARK line is short.
      const excerpt = "copied ".repeat(50) + "hidden suffix";
      modal.clear();
      modal.render({
        basis: "verified-index-candidates",
        corpusFreshness: "unverified",
        completeWithinPlan: false,
        withheld: 0,
        hits: [{ sourcePath: "note.md", line: 1, excerpt }],
        originalStamps: [inventoryStamp(lstatSync(join(source, "note.md"), { bigint: true }))],
      });
      const [button, toggle] = modal.results.children[0].children;
      assert.equal(toggle.textContent, "Show more");
      const clipped = button.textContent;
      assert.ok(!clipped.includes("hidden suffix"));
      const exited = desktop.getReaderExit();
      assert.equal(readers.length, 1);
      assert.equal(readers[0].exitCode, null);
      assert.equal(readers[0].signalCode, null);
      replaceDisposableCatalogue(receipt, original);
      assert.notEqual(lstatSync(catalogue, { bigint: true }).ino, before.ino);
      assert.deepEqual(readFileSync(catalogue), original);
      assert.deepEqual(readFileSync("/pilot/control/token.json"), receipt);
      assert.deepEqual(readFileSync(join(root, "grant.json")), grant);
      toggle.activate();
      assert.equal(button.textContent, clipped);
      assert.equal(toggle.attr["aria-expanded"], "false");
      assert.equal(modal.closed, true);
      assert.deepEqual(modal.hits, []);
      assert.deepEqual(modal.contentEl.children, []);
      await exited;
      await host.commands[0].callback();
      assert.equal(readers.length, 1);
    } finally {
      plugin.onunload();
      await plugin.retirement;
    }
  },
);

test("copied grant rejects other selections before resolving their paths", (t) => {
  const root = mkdtempSync("/tmp/okp-copied-grant-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const grant = { vault: "/pilot/Copy", subtree: "Notes", profile: COPIED_CORPUS_PROFILE };
  for (const change of [{ vault: root }, { subtree: "../other" }, { profile: MD_SCALE_PROFILE }]) {
    writeFileSync(join(root, "grant.json"), JSON.stringify({ ...grant, ...change }), {
      mode: 0o600,
    });
    assert.throws(() => checkCopiedGrant(root), /REVOKED/u);
  }
});

test("physical mapping rejects equal bytes on different inodes", async (t) => {
  const root = mkdtempSync("/tmp/okp-copied-map-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const original = join(root, "original");
  const presentation = join(root, "presentation");
  mkdirSync(original);
  mkdirSync(presentation);
  const a = join(original, "Note.md");
  const b = join(presentation, "Note.md");
  writeFileSync(a, "same");
  writeFileSync(b, "same");
  assert.deepEqual(readFileSync(a), readFileSync(b));
  assert.notEqual(lstatSync(a, { bigint: true }).ino, lstatSync(b, { bigint: true }).ino);
  await assert.rejects(copied.mapping(original, presentation), /REVOKED/u);
});

test("physical mapping rejects extra and missing presentation names", async (t) => {
  const root = mkdtempSync("/tmp/okp-copied-names-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const empty = join(root, "empty");
  const populated = join(root, "populated");
  mkdirSync(empty);
  mkdirSync(populated);
  writeFileSync(join(populated, "Note.md"), "fixture");
  await assert.rejects(copied.mapping(empty, populated), /REVOKED/u);
  await assert.rejects(copied.mapping(populated, empty), /REVOKED/u);
});

function physicalPins(directory, check, retire) {
  const { dev, ino } = lstatSync(directory, { bigint: true });
  const grant = { sources: directory, sourceId: `${dev}:${ino}`, profile: COPIED_CORPUS_PROFILE };
  return copied.bindFilePin(grant, directory, check, retire);
}

async function openPinnedNote(t) {
  const f = fixture(t);
  const { host, operations, directory } = f;
  const checkMapping = await copied.mapping(directory, directory);
  const check = operations.check;
  operations.check = () => {
    check();
    checkMapping();
  };
  operations.pinFile = physicalPins(directory, operations.check, operations.close);
  const registration = f.register();
  await host.commands[0].callback();
  const { modal } = host;
  modal.input.value = "copied";
  await modal.search();
  assert.equal(modal.hits.length, 1);
  return { f, registration, checkMapping };
}

for (const stage of ["render", "expand", "handoff", "revision"]) {
  test(`copied ${stage} retires the reader on ${stage === "revision" ? "in-place revision change after verification" : "visible child mount change"}`, async (t) => {
    const tail = "hidden suffix";
    const text = "copied ".repeat(50) + tail;
    const name = stage === "handoff" ? "Note.docx" : "Note.md";
    const f = fixture(t, text, name);
    const { directory, host, operations } = f;
    const presentation = join(directory, ".presentation");
    mkdirSync(presentation);
    const original = join(directory, name);
    const child = join(presentation, name);
    writeFileSync(child, text);
    const roots = [directory, presentation];
    const stamps = () => roots.map((path) => lstatSync(path, { bigint: true }));
    const initial = stamps();
    assert.notEqual(initial[0].ino, initial[1].ino);
    assert.notEqual(lstatSync(original).ino, lstatSync(child).ino);

    // Model a bind mount at the stat boundary. Only the visible child's
    // resolution changes. Both real directories and their entries stay put.
    let mounted = true;
    const resolve = (path) => (mounted && path === child ? original : path);
    const asyncStat = fs.promises.lstat;
    t.mock.method(fs.promises, "lstat", (path, options) => asyncStat(resolve(path), options));
    t.mock.method(fs, "lstatSync", (path, options) => lstatSync(resolve(path), options));
    const checkMapping = await copied.mapping(directory, presentation);
    const check = operations.check;
    operations.check = () => {
      check();
      checkMapping();
    };
    const { dev, ino } = initial[0];
    const grant = { sources: directory, sourceId: `${dev}:${ino}`, profile: COPIED_CORPUS_PROFILE };
    operations.pinFile = copied.bindFilePin(
      grant,
      presentation,
      operations.check,
      operations.close,
    );
    const dispatched = Promise.withResolvers();
    const pending = Promise.withResolvers();
    if (stage === "handoff") {
      const locator = {
        kind: "docx-structure",
        part: "word/document.xml",
        path: [0, 1],
        startChar: 0,
        endChar: text.length,
        cellRange: null,
      };
      const target = { path: name, profile: DOCX_SCALE_PROFILE, locator };
      const search = f.session.search;
      f.session.search = async () => ({
        ...(await search()),
        hits: [{ sourcePath: name, profile: target.profile, locator, excerpt: text }],
      });
      f.session.original = async () => target;
      const file = { path: name, extension: "docx" };
      const { app } = host.plugin;
      app.vault.getFileByPath = () => file;
      app.metadataCache = { getFirstLinkpathDest: () => file };
      app.workspace.openLinkText = (link) => {
        assert.equal(link, name);
        dispatched.resolve();
        return pending.promise;
      };
    }
    if (stage === "revision") {
      const search = f.session.search;
      f.session.search = async () => {
        const response = await search();
        const inode = lstatSync(original).ino;
        writeFileSync(original, text + " changed after verification");
        assert.equal(lstatSync(original).ino, inode);
        return response;
      };
    }
    const registration = f.register();
    await registration.search();
    const { modal } = host;
    modal.input.value = "copied";
    let button, toggle, navigation;
    if (stage === "expand") {
      await modal.search();
      [button, toggle] = modal.results.children[0].children;
      assert.equal(toggle.textContent, "Show more");
      assert.ok(!button.textContent.includes(tail));
    }
    if (stage === "handoff") {
      await modal.search();
      navigation = modal.results.children[0].children[0].handlers.click();
      await dispatched.promise;
    }
    // Directory enumeration can update access times. Compare the full stamps
    // across the simulated mount change after all setup reads have finished.
    const before = stamps();
    if (stage !== "revision") mounted = false;
    assert.deepEqual(stamps(), before);
    checkMapping();
    if (stage === "render" || stage === "revision") {
      await modal.search();
      assert.deepEqual(modal.results.children, []);
      if (stage === "revision") {
        assert.deepEqual(stamps(), before);
        checkMapping();
      }
    } else if (stage === "handoff") {
      pending.resolve();
      await navigation;
      assert.ok(host.notices.every((notice) => !notice.text.includes(tail)));
      assert.ok(!modal.status.textContent.includes(tail));
    } else {
      toggle.activate();
      assert.ok(!button.textContent.includes(tail));
      assert.equal(toggle.attr["aria-expanded"], "false");
    }
    assert.equal(modal.closed, true);
    assert.deepEqual(modal.hits, []);
    assert.deepEqual(modal.contentEl.children, []);
    assert.equal(f.revoked(), 1);
    await f.session.exited;
    mounted = true;
    assert.equal(registration.checkAdmission(), false);
    await registration.search();
    assert.equal(f.starts(), 1);
  });
}

test("physical replacement during navigation permanently revokes the copied command", async (t) => {
  const { f, registration } = await openPinnedNote(t);
  const { host, directory } = f;
  const file = join(directory, "Note.md");
  host.afterOpen = () => {
    renameSync(file, join(directory, ".old"));
    writeFileSync(file, "Exact copied note");
  };
  await host.modal.select(host.modal.hits[0]);
  assert.deepEqual(host.selected, []);
  assert.equal(host.modal.closed, true);
  assert.deepEqual(host.modal.hits, []);
  assert.equal(f.revoked(), 1);
  await f.session.exited;
  assert.equal(registration.checkAdmission(), false);
  await registration.dispose();
  assert.equal(f.revoked(), 1);
  await host.commands[0].callback();
  assert.equal(f.starts(), 1);
});

test("a pin-only mismatch retires the copied reader while root mapping remains valid", async (t) => {
  const { f, registration, checkMapping } = await openPinnedNote(t);
  const { host, operations, directory } = f;
  const { modal } = host;
  host.afterOpen = () => {
    // Changing the file size in place leaves the directory entries untouched.
    writeFileSync(join(directory, "Note.md"), "Changed copied note with extra text");
    operations.check();
  };
  await modal.select(modal.hits[0]);
  assert.equal(host.opened.length, 1);
  assert.deepEqual(host.selected, []);
  assert.equal(modal.closed, true);
  assert.deepEqual(modal.hits, []);
  assert.equal(f.revoked(), 1);
  await f.session.exited;
  checkMapping();
  assert.equal(registration.checkAdmission(), false);
  await registration.search();
  assert.equal(f.starts(), 1);
  assert.equal(f.revoked(), 1);
});

test("flat presentation mapping and repeated navigation checks report synthetic costs", async (t) => {
  const directory = mkdtempSync("/tmp/okp-copied-flat-");
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const count = process.env.OKP_COPIED_SCALE === "1" ? 10001 : 128;
  for (let i = 0; i < count; i++) writeFileSync(join(directory, `${i}.md`), "fixture");
  const start = performance.now();
  const check = await copied.mapping(directory, directory);
  const mappingMs = performance.now() - start;
  const pin = physicalPins(directory, check, assert.fail)("0.md");
  const samples = [];
  for (let i = 0; i < 100; i++) {
    const before = performance.now();
    pin();
    samples.push(performance.now() - before);
  }
  samples.sort((a, b) => a - b);
  t.diagnostic(
    JSON.stringify({
      count,
      mappingMs,
      pinP95Ms: samples[94],
      pinMaxMs: samples[99],
      peakRssKiB: process.resourceUsage().maxRSS,
    }),
  );
  writeFileSync(join(directory, "extra.md"), "new");
  assert.throws(check);
});

test("one read-only command searches verified candidates and selects the visible Markdown range", async (t) => {
  const f = fixture(t);
  const { host } = f;
  const registration = f.register();
  assert.equal(host.commands.length, 1);
  assert.equal(host.commands[0].id, "copied-read-only-search");
  assert.match(host.commands[0].name, /read-only/u);
  assert.equal(registration.refresh, undefined);
  await Promise.all([registration.search(), registration.search()]);
  assert.equal(f.starts(), 1);
  host.modal.input.value = "copied";
  await host.modal.search();
  assert.match(
    host.modal.coverage.textContent,
    /Withheld: 1 · Freshness and completeness unverified/u,
  );
  await host.modal.select(host.modal.hits[0]);
  assert.equal(host.opened[0].state.file, "Note.md");
  assert.deepEqual(host.selected, [{ from: { line: 0, ch: 0 }, to: { line: 0, ch: 17 } }]);
  assert.equal(host.modal.closed, true);
  assert.equal(f.revoked(), 1);
});

for (const change of [
  { scope: "public" },
  { sourceRoot: visible },
  { profile: MD_SCALE_PROFILE },
  { searchMode: "practical-mixed-verified" },
  { mixed: true },
]) {
  test("rejects mismatched copied session " + JSON.stringify(change), async (t) => {
    const f = fixture(t);
    Object.assign(f.session, change);
    const registration = f.register();
    await assert.rejects(registration.search(), /PILOT_UNAVAILABLE/u);
    assert.equal(f.host.modal, undefined);
    assert.equal(f.revoked(), 1);
  });
}

for (const signal of ["fail", "exit"]) {
  test(`idle copied reader ${signal} withdraws results and retires the command`, async (t) => {
    const f = fixture(t);
    const registration = f.register();
    await registration.search();
    const { modal } = f.host;
    modal.input.value = "copied";
    await modal.search();
    const [hit] = modal.hits;
    assert.ok(hit);
    f[signal]();
    await turn();
    assert.equal(modal.closed, true);
    assert.deepEqual(modal.hits, []);
    assert.equal(f.revoked(), 1);
    assert.equal(registration.checkAdmission(), false);
    await modal.select(hit);
    assert.deepEqual(f.host.opened, []);
    await registration.search();
    assert.equal(f.starts(), 1);
    await registration.dispose();
  });
}

test("command recheck retires an idle copied reader after host access loss without a Vault event", async (t) => {
  const f = fixture(t);
  const { host } = f;
  const registration = f.register();
  const { callback } = host.commands[0];
  await callback();
  const { modal } = host;
  modal.input.value = "copied";
  await modal.search();
  assert.equal(modal.busy, false);
  assert.equal(modal.hits.length, 1);

  host.root = source;
  await callback();
  assert.equal(modal.closed, true);
  assert.deepEqual(modal.hits, []);
  assert.equal(f.revoked(), 1);
  await f.session.exited;

  host.root = visible;
  await callback();
  assert.equal(f.starts(), 1);
  assert.equal(host.modal, modal);
  assert.equal(registration.checkAdmission(), false);
  assert.equal(f.revoked(), 1);
});

for (const loss of ["root", "receipt"]) {
  test("clipped excerpt cannot disclose after silent " + loss + " loss", async (t) => {
    const tail = " private synthetic suffix";
    const text = "copied ".repeat(50) + tail;
    const f = fixture(t, text);
    const registration = f.register();
    await registration.search();
    const { modal } = f.host;
    modal.input.value = "copied";
    await modal.search();
    const [button, toggle] = modal.results.children[0].children;
    assert.equal(toggle.textContent, "Show more");
    assert.ok(!button.textContent.includes(tail));
    toggle.activate();
    assert.ok(button.textContent.endsWith(tail));
    assert.equal(toggle.attr["aria-expanded"], "true");
    toggle.activate();
    assert.ok(!button.textContent.includes(tail));
    if (loss === "root") f.host.root = source;
    else f.operations.close();
    toggle.activate();
    assert.ok(!button.textContent.includes(tail));
    assert.equal(toggle.attr["aria-expanded"], "false");
    assert.equal(modal.closed, true);
    assert.deepEqual(modal.hits, []);
    assert.deepEqual(modal.contentEl.children, []);
    assert.equal(f.revoked(), 1);
    await f.session.exited;
    await registration.search();
    assert.equal(f.starts(), 1);
  });
}

test("ordinary dismissal and a late terminal callback preserve a successor", async (t) => {
  const f = fixture(t);
  const next = fixture(t);
  let starts = 0;
  const registration = f.register(async () => (++starts === 1 ? f.session : next.session));
  await registration.search();
  const first = f.host.modal;
  first.close();
  await registration.search();
  assert.notEqual(f.host.modal, first);
  f.fail();
  await turn();
  assert.equal(registration.checkAdmission(), true);
  assert.equal(f.host.modal.closed, false);
  assert.equal(f.revoked(), 1);
  assert.equal(next.revoked(), 0);
  await registration.dispose();
  assert.equal(next.revoked(), 1);
});

test("observed rename during startup retires a late reader and prevents reopening", async (t) => {
  const f = fixture(t);
  const pending = Promise.withResolvers();
  const registration = f.register(() => pending.promise);
  const opening = registration.search();
  f.host.handlers.get("rename")({ path: "Other.md" });
  pending.resolve(f.session);
  await opening;
  assert.equal(f.revoked(), 1);
  assert.equal(f.host.modal, undefined);
  await registration.search();
  assert.equal(f.host.modal, undefined);
});

test("change while opening a note prevents selection and clears the modal", async (t) => {
  const f = fixture(t);
  const registration = f.register();
  await registration.search();
  const { host } = f;
  host.modal.input.value = "copied";
  await host.modal.search();
  host.afterOpen = () => host.handlers.get("modify")({ path: "Note.md" });
  await host.modal.select(host.modal.hits[0]);
  await turn();
  assert.deepEqual(host.selected, []);
  assert.deepEqual(host.modal.hits, []);
  assert.equal(f.revoked(), 1);
});

test("persistent surface reuses copied selection and keeps one reader after navigation", async (t) => {
  const f = fixture(t);
  const { host } = f;
  const registration = f.register();
  class Panel extends host.CaptureModal {
    static persistent = true;
    persistent = true;
  }
  await Promise.all([
    registration.searchIn(Panel),
    registration.searchIn(Panel),
    registration.search(),
  ]);
  assert.equal(f.starts(), 1);
  const panel = host.modal;
  const getLeaf = host.plugin.app.workspace.getLeaf;
  host.plugin.app.workspace.getLeaf = (newLeaf) => {
    assert.equal(newLeaf, true);
    return getLeaf(newLeaf);
  };
  panel.input.value = "copied";
  await panel.search();
  await panel.select(panel.hits[0]);
  assert.equal(panel.closed, false);
  assert.equal(panel.hits.length, 1);
  assert.equal(panel.status.textContent, "Markdown opened. Match selected.");
  assert.equal(f.revoked(), 0);
  await registration.searchIn(Panel);
  assert.equal(f.starts(), 1);
  registration.notify("modify", "Note.md");
  assert.equal(panel.closed, true);
  assert.equal(f.revoked(), 1);
});
