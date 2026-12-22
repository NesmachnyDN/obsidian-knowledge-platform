// Source-only diagnostic on a newly owned fixture. No native launch.
import assert from "node:assert/strict";
import { rmSync, statSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  PERF_STORAGE_ENVELOPE as envelope,
  PRACTICAL_COORDINATES as coordinates,
} from "../core/source-coordinates.mjs";
import { preparePilotFixture } from "../tools/internal/prepare-pilot-fixture.mjs";
import {
  openPracticalNamedReader,
  refreshPracticalNamedMixed,
} from "../tools/internal/candidate-named-mixed.mjs";
import { executePracticalMixedMaintenance } from "../tools/internal/markdown-maintenance-operation.mjs";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { cgroup, groupCounters, dbBytes } from "./support/p1-resource-measure.mjs";

function footprint(path) {
  const logical = dbBytes(path);
  return Object.fromEntries(
    Object.entries(logical).map(([name, bytes]) => {
      const stat = statSync(path + (name === "db" ? "" : name), { throwIfNoEntry: false });
      return [name, { bytes, allocatedBytes: (stat?.blocks ?? 0) * 512 }];
    }),
  );
}

function attribution(path) {
  const beforeOpen = footprint(path);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    db.exec("CREATE VIRTUAL TABLE temp.postings USING fts5vocab(main, lexical, row)");
    const byProfile = db
      .prepare(
        `WITH units AS (
      SELECT source, count(*) AS units, sum(octet_length(body)) AS bodyBytes,
      sum(octet_length(locator)) AS locatorJsonBytes FROM evidence GROUP BY source)
      SELECT profile, count(*) AS sources, sum(bytes) AS originalBytes, sum(octet_length(detail)) AS detailBytes,
        sum(coalesce(units,0)) AS units, sum(coalesce(bodyBytes,0)) AS bodyBytes,
        sum(coalesce(locatorJsonBytes,0)) AS locatorJsonBytes FROM source LEFT JOIN units ON units.source=source.id GROUP BY profile`,
      )
      .all();
    const sharedFtsPages = db
      .prepare("SELECT sqlite_compileoption_used('ENABLE_DBSTAT_VTAB') AS enabled")
      .get().enabled
      ? db
          .prepare(
            "SELECT name,sum(pgsize) AS bytes FROM dbstat WHERE name GLOB 'lexical_*' GROUP BY name",
          )
          .all()
      : null;
    return {
      beforeOpen,
      byProfile,
      sharedFtsPages,
      sharedFtsOccurrences: db.prepare("SELECT coalesce(sum(cnt),0) AS n FROM postings").get().n,
      integrity: "ok",
    };
  } finally {
    db.close();
  }
}

function counters() {
  try {
    return groupCounters(cgroup());
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "EACCES") throw error;
    return { unavailable: error.code };
  }
}
async function smoke() {
  assert(supportedRuntime());
  const phases = {};
  async function measure(name, task) {
    const start = performance.now(),
      cpu = process.cpuUsage(),
      before = counters();
    const result = await task();
    phases[name] = {
      wallMs: performance.now() - start,
      processCpuUs: process.cpuUsage(cpu),
      peakRssKiB: process.resourceUsage().maxRSS,
      before,
      after: counters(),
    };
    return result;
  }
  const f = await measure("build", () =>
    preparePilotFixture(
      (root) => refreshPracticalNamedMixed(root, undefined, undefined, undefined, envelope),
      coordinates,
      envelope,
    ),
  );
  let token = f.token;
  const maintain = async (op, paths, signal) => {
    const receipt = await executePracticalMixedMaintenance(
      f.root,
      { op, token, ...(paths ? { paths } : {}) },
      undefined,
      signal,
      envelope,
    );
    token = receipt.token;
    return receipt.result;
  };
  const path = "Архитектура/Решение 17.md";
  try {
    const revised = "Recovery witness восстановление\n";
    writeFileSync(join(f.sources, path), revised);
    assert.equal(
      (await measure("update", () => maintain("selected", [path]))).changes.processed,
      1,
    );
    const reader = await measure("reopen", () => openPracticalNamedReader(f.root, token, envelope));
    try {
      const query = { term: "witness", predicate: null, limit: 5 };
      const strict = await measure("strict", () => reader.search(query, "strict"));
      assert.equal(strict.hits.length, 1);
      const verified = await measure("verified", () => reader.search(query, "verified"));
      assert.deepEqual(verified.hits, strict.hits);
    } finally {
      reader.close();
    }
    const storage = attribution(f.db);
    unlinkSync(join(f.sources, path));
    await measure("delete", () => maintain("reconcile"));
    await assert.rejects(maintain("reconcile", undefined, AbortSignal.abort()), {
      name: "AbortError",
    });
    await measure("retryAfterPreAbort", () => maintain("reconcile"));
    const deleted = attribution(f.db);
    assert.deepEqual(deleted.byProfile, []);
    const rebuilt = await measure("freshRebuild", () =>
      preparePilotFixture(
        (root) => {
          writeFileSync(join(root, "sources", path), revised);
          return refreshPracticalNamedMixed(root, undefined, undefined, undefined, envelope);
        },
        coordinates,
        envelope,
      ),
    );
    try {
      const replay = attribution(rebuilt.db);
      assert.deepEqual(replay.byProfile, storage.byProfile);
      assert.equal(replay.sharedFtsOccurrences, storage.sharedFtsOccurrences);
    } finally {
      rmSync(rebuilt.root, { recursive: true });
    }
    console.log(
      JSON.stringify({ fixture: "one synthetic Markdown source", phases, storage, deleted }),
    );
  } finally {
    rmSync(f.root, { recursive: true });
  }
}
await smoke();
