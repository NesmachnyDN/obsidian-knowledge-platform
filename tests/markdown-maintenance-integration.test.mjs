import assert from "node:assert/strict";
import { writeFileSync, readFileSync, renameSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fixture, initial, metadata, search, q } from "./support/markdown-pilot.mjs";
import { testMarkdownMaintenance } from "./support/markdown-maintenance.mjs";
import { bindMarkdownMaintenance } from "../tools/internal/markdown-maintenance.mjs";
import { executeMarkdownMaintenance } from "../tools/internal/markdown-maintenance-operation.mjs";
import { bindMarkdownPilotAuthority } from "../tools/markdown-pilot.mjs";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { bindMarkdownActualization } from "../tools/internal/markdown-actualization.mjs";

test("canonical maintenance selected UUID/revision and full rebind", async (t) => {
  const f = fixture(t),
    ops = testMarkdownMaintenance(f.root);
  t.after(() => ops.close());
  const before = metadata(f)[0],
    catalog = readFileSync(f.catalog);
  const text = "ACTUAL-22\n";
  writeFileSync(join(f.sources, initial), text);
  const result = await ops.selected([initial]);
  assert.deepEqual(result, {
    status: "updated",
    corpusFreshness: "unverified",
    completeWithinPlan: false,
    changes: { processed: 1, unchanged: 0 },
  });
  assert.equal(metadata(f)[0].id, before.id);
  assert.equal(metadata(f)[0].revision, sourceDigest(Buffer.from(text)));
  assert.deepEqual(readFileSync(f.catalog), catalog);
  writeFileSync(join(f.sources, "Added.md"), "ADDED-22\n");
  await ops.reconcile();
  ops.verify();
  assert.equal(search(f, "ADDED-22").hits.length, 1);
  const token = bindMarkdownPilotAuthority(f.root).token;
  assert.throws(
    () => executeMarkdownMaintenance(f.root, { op: "reconcile", token: "0".repeat(64) }),
    /REVOKED/u,
  );
  assert.equal(bindMarkdownPilotAuthority(f.root).token, token);
});
test("physical coordinate verification rejects replacement during reconciliation", (t) => {
  const f = fixture(t),
    binding = bindMarkdownPilotAuthority(f.root);
  t.after(binding.close);
  renameSync(f.sources, join(f.root, "old-sources"));
  mkdirSync(f.sources, { mode: 0o700 });
  assert.throws(binding.verifyCoordinates, /REVOKED/u);
});
test(
  "pinned actual writer offloads, serializes, closes and matches CLI",
  { skip: !supportedRuntime() },
  async (t) => {
    const f = fixture(t),
      ops = bindMarkdownMaintenance(f.root);
    t.after(() => ops.close());
    assert.throws(() => bindMarkdownMaintenance(f.root), /BUSY/u);
    const coordinator = bindMarkdownActualization(ops);
    assert.equal(await coordinator.flush(true), true);
    writeFileSync(join(f.sources, initial), "OFFLOAD-22\n");
    coordinator.hint("modify", initial);
    let turn = false;
    setImmediate(() => {
      turn = true;
    });
    const writing = coordinator.flush(false);
    await assert.rejects(coordinator.flush(false), /REVOKED/u);
    assert.equal(await writing, true);
    assert(turn, "parent event loop runs before actual write completion");
    const cli = spawnSync(process.execPath, ["tools/markdown-pilot.mjs", "--search", f.root], {
      env: {},
      input: JSON.stringify(q("OFFLOAD-22")),
      encoding: "utf8",
    });
    assert.equal(cli.status, 0);
    assert.deepEqual(JSON.parse(cli.stdout), search(f, "OFFLOAD-22"));
    const longPaths = Array.from({ length: 16 }, (_, i) => `${i}/${"x".repeat(250)}.md`);
    assert.equal((await ops.selected(longPaths)).status, "reconciliation-required");
    const pending = ops.reconcile();
    await assert.rejects(ops.selected([initial]), /BUSY/u);
    const rejected = assert.rejects(pending, /MAINTENANCE_FAILED/u);
    await ops.close();
    await rejected;
    const next = bindMarkdownMaintenance(f.root);
    await next.close();
  },
);

test("selected admission refuses revoked catalog without writing", (t) => {
  const f = fixture(t),
    authority = bindMarkdownPilotAuthority(f.root);
  t.after(authority.close);
  const before = metadata(f);
  writeFileSync(join(f.sources, initial), "REFUSED-22\n");
  const catalog = readFileSync(f.catalog);
  renameSync(f.catalog, join(f.root, "old-identity.json"));
  writeFileSync(f.catalog, catalog, { mode: 0o600 });
  assert.throws(
    () =>
      executeMarkdownMaintenance(f.root, {
        op: "selected",
        token: authority.token,
        paths: [initial],
      }),
    /REVOKED/u,
  );
  assert.deepEqual(metadata(f), before);
});
