import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { COPIED_CORPUS_PROFILE } from "../../core/source-coordinates.mjs";
import { MD_SCALE_PROFILE } from "../../core/extraction-profile.mjs";
import { sourceDigest } from "../../core/source-primitives.mjs";
import observed from "../../plugin/synthetic/observed-pilot.cjs";
import { inventoryStamp } from "../../tools/fixture-inventory.mjs";
import { hostHarness } from "./pilot-host-harness.mjs";
const visible = "/pilot/Architecture-Knowledge-Pilot";
const source = "/pilot/Copy/Notes";

export function fixture(
  t,
  text = "Exact copied note",
  name = "Note.md",
  prefix = "/tmp/okp-copied-desktop-",
) {
  const directory = mkdtempSync(prefix);
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, name), text);
  const host = hostHarness({ sources: directory });
  host.root = visible;
  host.plugin.app.vault.configDir = ".obsidian";
  let retired = false,
    starts = 0,
    revoked = 0;
  const exit = Promise.withResolvers();
  let terminal;
  const hit = {
    profile: MD_SCALE_PROFILE,
    sourcePath: name,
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
    onTerminal(callback) {
      terminal = callback;
    },
    revoke() {
      revoked++;
      exit.resolve();
    },
    async search() {
      return {
        hits: [hit],
        originalStamps: [inventoryStamp(lstatSync(join(directory, name), { bigint: true }))],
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
    pinFile(path, stamp) {
      assert.equal(path, hit.sourcePath);
      if (stamp !== undefined)
        assert.equal(stamp, inventoryStamp(lstatSync(join(directory, name), { bigint: true })));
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
    options,
  ) {
    const registration = observed.registerCopiedReadPilot(
      host.CaptureModal,
      host.plugin,
      visible,
      start,
      operations,
      host.Notice,
      options,
    );
    t.after(registration.dispose);
    return registration;
  }
  return {
    directory,
    host,
    session,
    operations,
    register,
    starts: () => starts,
    revoked: () => revoked,
    fail: () => terminal(true),
    exit: () => exit.resolve(),
  };
}
