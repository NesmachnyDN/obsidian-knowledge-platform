import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setImmediate as turn } from "node:timers/promises";
import { COPIED_CORPUS_PROFILE } from "../core/source-coordinates.mjs";
import { MD_SCALE_PROFILE } from "../core/extraction-profile.mjs";
import { sourceDigest } from "../core/source-primitives.mjs";
import copied from "../plugin/desktop/copied-read.cjs";
import entry from "../plugin/desktop/entry.cjs";
import observed from "../plugin/synthetic/observed-pilot.cjs";
import { hostHarness } from "./support/pilot-host-harness.mjs";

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

function fixture(t) {
  const directory = mkdtempSync("/tmp/okp-copied-desktop-");
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const text = "Exact copied note";
  writeFileSync(join(directory, "Note.md"), text);
  const host = hostHarness({ sources: directory });
  host.root = visible;
  host.plugin.app.vault.configDir = ".obsidian";
  let retired = false,
    starts = 0,
    revoked = 0;
  const exit = Promise.withResolvers();
  const hit = {
    profile: MD_SCALE_PROFILE,
    sourcePath: "Note.md",
    line: 1,
    excerpt: text,
    preview: { kind: "fts-match", offset: 0, length: text.length, digest: sourceDigest(text) },
  };
  const session = {
    scope: "restricted",
    profile: COPIED_CORPUS_PROFILE,
    searchMode: COPIED_CORPUS_PROFILE,
    sourceRoot: source,
    ready: Promise.resolve(),
    exited: exit.promise,
    revoke() {
      revoked++;
      exit.resolve();
    },
    async search() {
      return {
        hits: [hit],
        basis: "verified-index-candidates",
        withheld: 1,
        corpusFreshness: "unverified",
        completeWithinPlan: false,
      };
    },
    async original() {
      return {
        path: hit.sourcePath,
        profile: hit.profile,
        editorDigest: sourceDigest(text),
        from: { line: 0, ch: 0 },
        to: { line: 0, ch: text.length },
      };
    },
  };
  const operations = {
    scope: "restricted",
    profile: COPIED_CORPUS_PROFILE,
    vault: visible,
    sourceRoot: source,
    check() {
      if (retired) throw Error("REVOKED");
    },
    pinFile(path) {
      assert.equal(path, hit.sourcePath);
      return operations.check;
    },
    close() {
      retired = true;
    },
  };
  function register(
    start = async () => {
      starts++;
      return session;
    },
  ) {
    const registration = observed.registerCopiedReadPilot(
      host.CaptureModal,
      host.plugin,
      visible,
      start,
      operations,
      host.Notice,
    );
    t.after(registration.dispose);
    return registration;
  }
  return { host, session, operations, register, starts: () => starts, revoked: () => revoked };
}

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
  assert.match(host.modal.coverage.textContent, /unverified.*Withheld: 1/u);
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
