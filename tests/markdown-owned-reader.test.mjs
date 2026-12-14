import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { startObservedMarkdownFixture } from "../tools/fixture-current-client.mjs";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { loadCatalog, saveCatalog } from "../tools/internal/markdown-catalog.mjs";
import { bindMarkdownObservedChild } from "../tools/internal/markdown-observed-session.mjs";
import {
  bindMarkdownPilotAuthority,
  refreshChangedMarkdown,
  refreshMarkdownPilot,
  searchVerifiedMarkdownCandidates,
} from "../tools/markdown-pilot.mjs";
import { fixture, initial, q } from "./support/markdown-pilot.mjs";

function cli(root, mode, query) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ["tools/markdown-pilot.mjs", mode === "strict" ? "--search" : "--search-verified", root],
      { input: JSON.stringify(query), timeout: 5000, stdio: ["pipe", "pipe", "pipe"] },
    ),
  );
}

function rawChild(root, binding, mode, token) {
  const child = spawn(process.execPath, ["tools/markdown-read-worker.mjs", root, mode, token], {
    stdio: ["pipe", "pipe", "ignore"],
    env: { LANG: "C.UTF-8" },
  });
  return bindMarkdownObservedChild(child, binding);
}

test("Markdown authority token binds the physical catalogue, not just its bytes", (t) => {
  const f = fixture(t);
  const a = bindMarkdownPilotAuthority(f.root);
  const b = bindMarkdownPilotAuthority(f.root, a.token);
  assert.match(a.token, /^[a-f0-9]{64}$/u);
  assert.equal(a.token, b.token);
  assert.throws(() => bindMarkdownPilotAuthority(f.root, "0".repeat(64)), /REVOKED/u);
  b.close();
  saveCatalog(f.catalog, loadCatalog(f.catalog));
  assert.throws(a.verify, /REVOKED/u);
  assert.throws(() => bindMarkdownPilotAuthority(f.root, a.token), /REVOKED/u);
  const next = bindMarkdownPilotAuthority(f.root);
  assert.notEqual(next.token, a.token);
  next.close();
});

test("bound verified admission reuses coordinates but never revisions or catalogue changes", (t) => {
  const f = fixture(t);
  const a = bindMarkdownPilotAuthority(f.root);
  t.after(a.close);
  const search = (term) => a.searchVerified(term, null, 5);
  const first = search("REQ-17").hits[0];
  assert(Object.isFrozen(a.sources) && Object.isFrozen(a.sources[0]));
  assert.throws(() => a.searchVerified("", null, 5), /invalid-query/u);
  writeFileSync(join(f.sources, initial), "NEXT-17\n");
  assert.equal(search("REQ-17").withheld, 1);
  assert.deepEqual(search("NEXT-17").hits, []);
  writeFileSync(join(f.sources, "Unregistered.md"), "NEW-17\n", { mode: 0o600 });
  assert.deepEqual(search("NEW-17").hits, []);
  assert.equal(refreshChangedMarkdown(f.root, { paths: [initial] }).status, "updated");
  const fresh = search("NEXT-17");
  assert.deepEqual(fresh, searchVerifiedMarkdownCandidates(f.root, q("NEXT-17")));
  assert.equal(fresh.hits[0].sourceId, first.sourceId);
  assert.notEqual(fresh.hits[0].revision, first.revision);
  refreshMarkdownPilot(f.root);
  assert.throws(() => search("NEW-17"), /REVOKED/u);
  assert.throws(() => search("NEXT-17"), /REVOKED/u);
  assert.equal(searchVerifiedMarkdownCandidates(f.root, q("NEW-17")).hits.length, 1);
});

test("standalone Markdown reader refuses unsupported runtime and malformed admission", async (t) => {
  const f = fixture(t);
  const binding = bindMarkdownPilotAuthority(f.root);
  t.after(binding.close);
  if (!supportedRuntime()) {
    assert.throws(() => startObservedMarkdownFixture(f.root), /INCOMPATIBLE/u);
    const child = rawChild(f.root, binding, "strict", binding.token);
    await assert.rejects(child.ready, /INCOMPATIBLE/u);
    await child.exited;
    return;
  }
  assert.throws(() => startObservedMarkdownFixture(f.root + "-missing"), /BAD_REQUEST/u);
  assert.throws(() => startObservedMarkdownFixture(f.root, "unknown"), /BAD_REQUEST/u);
  for (const [mode, token] of [
    ["strict", "0".repeat(64)],
    ["strict", "not-a-token"],
    ["unknown", binding.token],
  ]) {
    const child = rawChild(f.root, binding, mode, token);
    await assert.rejects(child.ready, /BAD_REQUEST/u);
    await child.exited;
  }
  saveCatalog(f.catalog, loadCatalog(f.catalog));
  const child = rawChild(f.root, binding, "strict", binding.token);
  await assert.rejects(child.ready, /BAD_REQUEST/u);
  await child.exited;
});

test("pinned standalone reader matches separate CLI, refresh and exact original in both modes", async (t) => {
  if (!supportedRuntime()) {
    t.skip("Actual reader requires pinned standalone runtime; refusal covered separately");
    return;
  }
  for (const mode of ["strict", "verified"]) {
    const f = fixture(t);
    const session = startObservedMarkdownFixture(f.root, mode);
    try {
      await session.ready;
      assert.equal(session.searchMode, mode);
      const query = q("REQ-17", { key: "kind", type: "string", value: "adr" });
      const first = await session.search(query);
      assert.deepEqual(first, cli(f.root, mode, query));
      const hit = first.hits[0];
      assert.equal(hit.sourcePath, initial);
      const original = await session.original(hit);
      assert.equal(original.path, initial);
      const unrelated = join(f.sources, "Unrelated.md");
      if (mode === "verified") {
        symlinkSync(join(f.sources, "Missing.md"), unrelated);
        assert.deepEqual(await session.original(hit), original);
        await assert.rejects(session.original({ ...hit, sourcePath: "Unrelated.md" }), /MISMATCH/u);
      }
      writeFileSync(join(f.sources, initial), "UPDATED-17\n");
      if (mode === "verified") {
        await assert.rejects(session.original(hit), /BAD_REQUEST/u);
        rmSync(unrelated);
      }
      const stale = await session.search(query);
      assert.deepEqual(stale, cli(f.root, mode, query));
      assert.equal(stale.hits.length, 0);
      await assert.rejects(session.original(hit), /MISMATCH/u);
      assert.equal(refreshChangedMarkdown(f.root, { paths: [initial] }).status, "updated");
      const fresh = await session.search(q("UPDATED-17"));
      assert.deepEqual(fresh, cli(f.root, mode, q("UPDATED-17")));
      assert.equal(fresh.hits[0].sourceId, hit.sourceId);
      assert.notEqual(fresh.hits[0].revision, hit.revision);
      assert.equal((await session.original(fresh.hits[0])).text, "UPDATED-17\n");
      if (mode === "strict") {
        await session.close();
        await session.exited;
        await assert.rejects(session.search(query), /REVOKED/u);
      } else {
        saveCatalog(f.catalog, loadCatalog(f.catalog));
        await assert.rejects(session.original(fresh.hits[0]), /REVOKED/u);
        await session.exited;
        await assert.rejects(session.search(query), /REVOKED/u);
      }
    } finally {
      session.revoke();
      await session.exited;
    }
  }
});

test("pinned owned original transfers a full-size note and a hit larger than the request cap", async (t) => {
  if (!supportedRuntime()) {
    t.skip("Actual reader requires pinned standalone runtime; refusal covered separately");
    return;
  }
  const f = fixture(t);
  const lead = "REQ-17 " + 'Ж\\"'.repeat(1600) + "\r\n";
  const text = lead + "x".repeat(65536 - Buffer.byteLength(lead));
  writeFileSync(join(f.sources, initial), text);
  refreshMarkdownPilot(f.root);
  for (const mode of ["strict", "verified"]) {
    const session = startObservedMarkdownFixture(f.root, mode);
    try {
      await session.ready;
      const result = await session.search(q("REQ-17"));
      assert.deepEqual(result, cli(f.root, mode, q("REQ-17")));
      assert(Buffer.byteLength(JSON.stringify(result.hits[0])) > 4096);
      const original = await session.original(result.hits[0]);
      assert.equal(original.text, text.replaceAll("\r\n", "\n"));
      assert.equal(original.path, initial);
      await session.close();
    } finally {
      session.revoke();
      await session.exited;
    }
  }
});

test("pinned terminal close cancels an outstanding original and reaps its actual reader", async (t) => {
  if (!supportedRuntime()) {
    t.skip("Actual reader requires pinned standalone runtime; refusal covered separately");
    return;
  }
  const f = fixture(t);
  const session = startObservedMarkdownFixture(f.root, "verified");
  let deadline;
  try {
    await session.ready;
    const selected = (await session.search(q("REQ-17"))).hits[0];
    const pending = session.original(selected);
    const rejected = assert.rejects(pending, /CANCELLED|REVOKED/u);
    const closing = session.close();
    const bounded = new Promise((_, reject) => {
      deadline = setTimeout(() => reject(Error("reader did not retire")), 3000);
    });
    await Promise.race([Promise.all([rejected, closing, session.exited]), bounded]);
    await assert.rejects(session.original(selected), /REVOKED/u);
  } finally {
    clearTimeout(deadline);
    session.revoke();
    await session.exited;
  }
});
