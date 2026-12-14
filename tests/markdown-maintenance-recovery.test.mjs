import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { persistentMarkdownView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import {
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
  supportedRuntime,
} from "../tools/fixture-child-protocol.mjs";
import { encodeFrame } from "../tools/internal/fixture-stdio-frames.mjs";
import { loadCatalog, saveCatalog } from "../tools/internal/markdown-catalog.mjs";
import { bindMarkdownMaintenance } from "../tools/internal/markdown-maintenance.mjs";
import {
  bindMarkdownPilotAuthority,
  searchVerifiedMarkdownCandidates,
} from "../tools/markdown-pilot.mjs";
import { fixture, identities, initial, metadata, q } from "./support/markdown-pilot.mjs";

const worker = fileURLToPath(new URL("../tools/markdown-maintenance-worker.mjs", import.meta.url));
const frame = (value) => encodeFrame(value, MAX_REQUEST_BYTES);

function tokenOf(root) {
  const authority = bindMarkdownPilotAuthority(root);
  try {
    return authority.token;
  } finally {
    authority.close();
  }
}

function denied(root, input, error) {
  const child = spawnSync(process.execPath, [worker, root], {
    input,
    env: {},
    stdio: ["pipe", "pipe", "ignore"],
    timeout: 5000,
    maxBuffer: MAX_RESPONSE_BYTES + 4,
    killSignal: "SIGKILL",
  });
  assert.ifError(child.error);
  assert.equal(child.signal, null);
  assert.equal(child.status, 0);
  assert.deepEqual(child.stdout, encodeFrame({ error }, MAX_RESPONSE_BYTES));
}

test(
  "pinned fixed writer rejects invalid or extra frames before any canonical write",
  { skip: !supportedRuntime() },
  (t) => {
    const f = fixture(t);
    const stale = tokenOf(f.root);
    saveCatalog(f.catalog, loadCatalog(f.catalog));
    const token = tokenOf(f.root);
    assert.notEqual(stale, token);
    const path = join(f.sources, initial);
    writeFileSync(path, "MUST-NOT-INDEX\n");
    const rows = metadata(f);
    const catalogue = readFileSync(f.catalog);
    const index = readFileSync(f.db);
    const source = readFileSync(path);
    const request = { op: "selected", token, paths: [initial] };
    const valid = frame(request);
    const oversized = Buffer.alloc(4);
    oversized.writeUInt32BE(MAX_REQUEST_BYTES + 1);
    const cases = [
      [f.root, valid.subarray(0, -1), "BAD_REQUEST"],
      [f.root, Buffer.concat([valid, valid]), "BAD_REQUEST"],
      [f.root, Buffer.concat([valid, Buffer.from([0])]), "BAD_REQUEST"],
      [f.root, Buffer.concat([valid, Buffer.from([0, 0, 0, 1, 123])]), "BAD_REQUEST"],
      [f.root, Buffer.concat([valid, Buffer.alloc(MAX_REQUEST_BYTES + 5)]), "BAD_REQUEST"],
      [f.root, oversized, "BAD_REQUEST"],
      [f.root, frame({ ...request, extra: true }), "MAINTENANCE_FAILED"],
      [f.root, frame({ ...request, paths: ["../Note.md"] }), "MAINTENANCE_FAILED"],
      [f.root, frame({ ...request, token: stale }), "MAINTENANCE_FAILED"],
      [f.sources, valid, "BAD_REQUEST"],
    ];
    for (const [root, input, error] of cases) {
      denied(root, input, error);
      assert.deepEqual(readFileSync(f.catalog), catalogue);
      assert.equal(tokenOf(f.root), token);
      assert.deepEqual(readFileSync(f.db), index);
      assert.deepEqual(metadata(f), rows);
      assert.deepEqual(readFileSync(path), source);
      assert.equal(searchVerifiedMarkdownCandidates(f.root, q("MUST-NOT-INDEX")).hits.length, 0);
    }
  },
);

// Observe a committed canonical state, not a timer-based assumption that the
// child has begun work. Read-only SQLite observes durable WAL snapshots.
async function waitForPending(db, settled) {
  const deadline = performance.now() + 10_000;
  const count = db.prepare("SELECT count(*) AS n FROM source WHERE outcome='pending'");
  while (performance.now() < deadline && !settled()) {
    if (count.get().n >= 32) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  assert.fail("writer never exposed committed pending work before retirement");
}

test(
  "pinned interrupted writer retires before reacquisition and recovers pending canonical work",
  { skip: !supportedRuntime() },
  async (t) => {
    const f = fixture(t);
    const old = searchVerifiedMarkdownCandidates(f.root, q("REQ-17")).hits[0];
    const ops = bindMarkdownMaintenance(f.root);
    const updated = "RECOVERY-17\n";
    const additions = 1024;
    writeFileSync(join(f.sources, initial), updated);
    for (let i = 0; i < additions; i++) {
      const term = "RECOVER-" + String(i).padStart(4, "0");
      writeFileSync(join(f.sources, term + ".md"), term + "\n", { mode: 0o600 });
    }
    const observation = new DatabaseSync(f.db, { readOnly: true });
    try {
      let settled = false;
      const writing = ops.reconcile().finally(() => {
        settled = true;
      });
      // Attach rejection handling immediately, even if a setup assertion fails.
      const rejected = assert.rejects(writing, /MAINTENANCE_FAILED/u);
      rejected.catch(() => {});
      await waitForPending(observation, () => settled);
      const closing = ops.close();
      assert.throws(() => bindMarkdownMaintenance(f.root), /BUSY/u);
      await rejected;
      await closing;
    } finally {
      observation.close();
      await ops.close();
    }

    assert.throws(ops.verify, /CLOSED/u);
    assert(metadata(f).some((row) => row.outcome === "pending"));
    const allocated = identities(f);
    assert.equal(allocated.size, additions + 1);
    assert.equal(allocated.get(initial), old.sourceId);
    assert.equal(searchVerifiedMarkdownCandidates(f.root, q("REQ-17")).hits.length, 0);
    const recovered = bindMarkdownMaintenance(f.root);
    try {
      await recovered.reconcile();
      recovered.verify();
      assert.deepEqual(identities(f), allocated);
      const rows = metadata(f);
      assert.equal(rows.length, additions + 1);
      assert(rows.every((row) => row.outcome === "complete"));
      const hit = searchVerifiedMarkdownCandidates(f.root, q("RECOVERY-17")).hits[0];
      assert.equal(hit.sourceId, old.sourceId);
      assert.equal(hit.revision, sourceDigest(Buffer.from(updated)));
      assert.equal(hit.excerpt, updated.trimEnd());
      const added = searchVerifiedMarkdownCandidates(f.root, q("RECOVER-1023")).hits[0];
      assert.equal(added.sourceId, allocated.get("RECOVER-1023.md"));
      assert.equal(searchVerifiedMarkdownCandidates(f.root, q("REQ-17")).hits.length, 0);
      const view = persistentMarkdownView(f.db, "public");
      try {
        assert.equal(view.integrity(), true);
      } finally {
        view.close();
      }
    } finally {
      await recovered.close();
    }
  },
);
