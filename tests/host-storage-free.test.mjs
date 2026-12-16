import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, renameSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { bindNamedPilotAuthority } from "../tools/internal/named-pilot-authority.mjs";
import { loadCatalog, saveCatalog } from "../tools/internal/markdown-catalog.mjs";
import {
  bindMarkdownPilotAuthority,
  bindNamedMixedPilotAuthority,
} from "../tools/markdown-pilot.mjs";
import { MARKDOWN_COORDINATES, MIXED_COORDINATES } from "../core/source-coordinates.mjs";
import { fixture } from "./support/markdown-pilot.mjs";
import { setup } from "./support/named-mixed-pilot.mjs";

const cwd = fileURLToPath(new URL("../", import.meta.url));
function withoutSqlite(script, ...args) {
  return execFileSync(
    process.execPath,
    [
      "--no-experimental-sqlite",
      "--input-type=module",
      "-e",
      `import assert from "node:assert/strict";
      await assert.rejects(import("node:sqlite"), {code:"ERR_UNKNOWN_BUILTIN_MODULE"});
      ${script}`,
      ...args,
    ],
    { cwd, env: { LANG: "C.UTF-8" }, timeout: 5000, encoding: "utf8" },
  );
}

test("fresh host-facing module loads do not require SQLite", () => {
  for (const path of [
    "./plugin/synthetic/observed-pilot.cjs",
    "./tools/fixture-current-client.mjs",
    "./tools/internal/markdown-maintenance.mjs",
    "./tools/internal/markdown-observed-session.mjs",
    "./tools/internal/markdown-catalog.mjs",
    "./tools/internal/named-pilot-reader.mjs",
    "./tools/internal/portable-markdown-pilot.mjs",
  ]) {
    withoutSqlite("await import(process.argv[1]);", path);
  }
  // The disabled built-in and the storage-dependent historical path are
  // deliberate negative controls, not merely an unexercised import graph.
  for (const path of [
    "./core/storage/lexical-storage.mjs",
    "./tools/internal/legacy-observed-client.mjs",
  ]) {
    withoutSqlite(
      'await assert.rejects(import(process.argv[1]), {code:"ERR_UNKNOWN_BUILTIN_MODULE"});',
      path,
    );
  }
});

test("moved exports remain the canonical objects and functions", async () => {
  for (const [previous, canonical] of [
    ["../core/lexical.mjs", "../core/source-primitives.mjs"],
    ["../core/markdown.mjs", "../core/source-primitives.mjs"],
    ["../core/current-coverage.mjs", "../core/coverage-contract.mjs"],
    ["../core/original-resolver.mjs", "../core/original-reference.mjs"],
    ["../tools/fixture-search.mjs", "../tools/internal/fixture-file.mjs"],
    ["../tools/fixture-current-client.mjs", "../tools/internal/named-pilot-reader.mjs"],
  ]) {
    const old = await import(previous);
    const shared = await import(canonical);
    const common = Object.keys(old).filter((key) => Object.hasOwn(shared, key));
    assert(common.length > 0);
    for (const key of common) assert.equal(old[key], shared[key], key);
  }
});

test("managed adapter registration and retirement work without SQLite", () => {
  withoutSqlite(`const {registerManagedMarkdownPilot}=await import("./plugin/synthetic/observed-pilot.cjs");
    const {hostHarness}=await import("./tests/support/pilot-host-harness.mjs");
    const root="/tmp/okp-markdown-pilot-Registration";
    const h=hostHarness({root,sources:root+"/sources"});
    let closes=0;
    const unavailable=()=>assert.fail("unexpected worker work");
    const registration=registerManagedMarkdownPilot(h.CaptureModal,h.plugin,root,unavailable,{
      sourceRoot:root+"/sources",scope:"public",verify:unavailable,selected:unavailable,
      reconcile:unavailable,close(){closes++;}
    });
    assert.equal(h.commands.length,1);
    assert.equal(h.handlers.size,4);
    await registration.dispose();
    await h.commands[0].callback();
    assert.equal(closes,1);
    assert.equal(h.modal,undefined);`);
});

for (const mixed of [false, true]) {
  const name = mixed ? "mixed" : "Markdown";
  test(name + " parent authority agrees with worker and rejects substitution", (t) => {
    const f = mixed ? setup(t) : fixture(t);
    if (mixed) f.refresh();
    const coordinates = mixed ? MIXED_COORDINATES : MARKDOWN_COORDINATES;
    const worker = mixed
      ? bindNamedMixedPilotAuthority(f.root)
      : bindMarkdownPilotAuthority(f.root);
    const parent = bindNamedPilotAuthority(f.root, worker.token, mixed);
    t.after(() => {
      parent.close();
      worker.close();
    });
    assert.deepEqual(parent.sources, worker.sources);
    assert.equal(parent.token, worker.token);
    assert.equal(parent.scope, worker.scope);
    assert.equal(parent.sourceRoot, worker.sourceRoot);

    withoutSqlite(
      `const {bindNamedPilotAuthority}=await import("./tools/internal/named-pilot-authority.mjs");
      const [root, token, mode, sources] = process.argv.slice(1);
      const mixed = mode === "mixed";
      const authority = bindNamedPilotAuthority(root, token, mixed);
      assert.equal(authority.token, token);
      assert.equal(authority.scope, "public");
      assert.deepEqual(authority.sources, JSON.parse(sources));
      assert(Object.isFrozen(authority.sources));
      assert(authority.sources.every(Object.isFrozen));
      assert.equal(authority.search, undefined);
      assert.equal(authority.original, undefined);
      authority.verifyCoordinates();
      authority.verify();
      assert.throws(() => bindNamedPilotAuthority(root, "0".repeat(64), mixed), /REVOKED/u);
      authority.close();
      assert.throws(authority.verify, /REVOKED/u);
      assert.throws(authority.verifyCoordinates, /REVOKED/u);`,
      f.root,
      worker.token,
      mixed ? "mixed" : "markdown",
      JSON.stringify(worker.sources),
    );

    const rows = loadCatalog(f.catalog, coordinates);
    saveCatalog(f.catalog, rows, coordinates);
    assert.throws(parent.verify, /REVOKED/u);
    assert.throws(worker.verify, /REVOKED/u);
    assert.throws(() => bindNamedPilotAuthority(f.root, parent.token, mixed), /REVOKED/u);

    const next = bindNamedPilotAuthority(f.root, undefined, mixed);
    t.after(next.close);
    assert.notEqual(next.token, parent.token);
    // Replace the index inode with a byte-identical copy. No database or
    // worker operation occurs while the parent verifies these coordinates.
    const previousDb = f.db + ".previous";
    renameSync(f.db, previousDb);
    copyFileSync(previousDb, f.db);
    assert.throws(next.verifyCoordinates, /REVOKED/u);
    assert.throws(next.verify, /REVOKED/u);
    assert.throws(() => bindNamedPilotAuthority(f.root, next.token, mixed), /REVOKED/u);
  });
}
