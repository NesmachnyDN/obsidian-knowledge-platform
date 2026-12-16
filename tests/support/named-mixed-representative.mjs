// The actual Markdown portion of the frozen P1b mixed corpus, without native binaries.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { persistentNamedMixedView } from "../../core/fixture-lifecycle.mjs";
import { isFixtureId, MIXED_COORDINATES } from "../../core/source-coordinates.mjs";
import { evidenceReference } from "../../core/original-resolver.mjs";
import { MAX_RESULTS } from "../../tools/fixture-child-protocol.mjs";
import { saveCatalog } from "../../tools/internal/markdown-catalog.mjs";
import {
  refreshNamedMixedPilot,
  resolveNamedMixedPilot,
  searchNamedMixedPilot,
} from "../../tools/markdown-pilot.mjs";
import { gold, query } from "./p1a-oracle.mjs";
import { resourceId } from "./named-mixed-resource.mjs";

const digest = (raw) => createHash("sha256").update(raw).digest("hex");

function authority() {
  const raw = readFileSync(new URL("../fixtures/p1b-mixed/authority.json", import.meta.url));
  assert.equal(digest(raw), "8ffa82bff13b77a2d5ba8bd93790148109225bb19297e96f8abebf7cffb50079");
  const frozen = JSON.parse(raw);
  assert.equal(
    digest(readFileSync(new URL("../fixtures/p1a/oracle.json", import.meta.url))),
    frozen.md_oracle_sha256,
  );
  return frozen;
}

function materialize(sources, size) {
  const code = [
    "import json, os, sys",
    "from pathlib import Path",
    "from tests.p1b_mixed_fixtures import materialize_markdown",
    "os.umask(0o077)",
    "print(json.dumps(materialize_markdown(Path(sys.argv[1]), int(sys.argv[2]))))",
  ].join("\n");
  return JSON.parse(
    execFileSync(
      "uv",
      ["run", "--locked", "--no-sync", "python", "-c", code, sources, String(size)],
      {
        timeout: 30000,
        maxBuffer: 256 * 1024,
      },
    ),
  );
}

// Check actual Markdown bytes against the original mixed manifest formula.
// The seven binary entries are historical metadata, not files verified here.
function verifyMarkdown(sources, ids, frozen, size) {
  assert.equal(ids.length, frozen.corpora[size].markdown);
  assert.equal(new Set(ids).size, ids.length);
  assert(ids.every(isFixtureId));
  assert.deepEqual(readdirSync(sources).sort(), ids.map((id) => id + ".md").sort());
  assert(!ids.includes("g03") && !ids.includes("b000043"));
  const md = createHash("sha256");
  let bytes = 0;
  for (const id of ids) {
    const raw = readFileSync(join(sources, id + ".md"));
    md.update(id + ".md\0public\0" + digest(raw) + "\n");
    bytes += raw.length;
  }
  const markdown = { sha256: md.copy().digest("hex"), bytes, sources: ids.length };
  for (const entry of frozen.binary) {
    md.update(entry.id + "." + entry.name.split(".").at(-1) + "\0public\0" + entry.sha256 + "\n");
    bytes += entry.bytes;
  }
  assert.deepEqual({ sha256: md.digest("hex"), bytes, markdown: ids.length }, frozen.corpora[size]);
  return markdown;
}

function originalUnits(raw, units) {
  return units.map((unit) => {
    assert.equal(raw.subarray(unit.start, unit.end).toString("utf8"), unit.excerpt);
    return {
      ...unit,
      line: raw
        .subarray(0, unit.start)
        .toString("utf8")
        .split(/\r\n|\r|\n/u).length,
    };
  });
}

export function collectExpected(sources, mapping, db) {
  const targets = new Map();
  const view = persistentNamedMixedView(db, "public");
  try {
    assert(view.integrity());
    for (const seed of gold("seed")) {
      if (seed.scope !== "public") {
        assert(!mapping.has(seed.source_id));
        continue;
      }
      const sourceId = mapping.get(seed.source_id);
      const raw = readFileSync(join(sources, seed.path));
      assert.equal(digest(raw), seed.sha256);
      const units = originalUnits(raw, seed.units);
      const { reason, ...description } = view.describe(sourceId);
      assert.deepEqual(description, {
        sourcePath: seed.path,
        revision: seed.sha256,
        outcome: seed.outcome,
        properties: seed.properties,
        units,
      });
      // Some frozen partial seeds specify the outcome but not a reason code.
      if (seed.partial_reason) assert.equal(reason, seed.partial_reason);
      else if (seed.outcome === "partial") assert.match(reason, /^[a-z][a-z0-9-]{0,63}$/u);
      else assert.equal(reason, undefined);
      for (const unit of units)
        targets.set(seed.source_id + ":" + unit.id, {
          sourceId,
          sourcePath: seed.path,
          revision: seed.sha256,
          ...unit,
        });
    }
  } finally {
    view.close();
  }
  for (const row of gold("background-gold")) {
    if (row.scope !== "public") continue;
    const sourcePath = row.source_id + ".md";
    const raw = readFileSync(join(sources, sourcePath));
    assert.equal(digest(raw), row.sha256);
    const [unit] = originalUnits(raw, [row.unit]);
    targets.set(row.source_id + ":" + unit.id, {
      sourceId: mapping.get(row.source_id),
      sourcePath,
      revision: row.sha256,
      ...unit,
    });
  }
  return targets;
}

export function checkQueries(root, targets, summary) {
  const cases = gold("oracle").cases.filter((row) => row[1] === "public");
  assert.equal(cases.length, 63);
  const seen = new Map();
  let positive = 0;
  for (const item of cases) {
    const { term, predicate } = query(item);
    const expected = item[3].map((key) => {
      const hit = targets.get(key);
      assert(hit, key);
      seen.set(key, hit);
      return hit;
    });
    assert(expected.length < MAX_RESULTS);
    if (expected.length) positive++;
    assert.deepEqual(
      searchNamedMixedPilot(root, { term, predicate: predicate ?? null, limit: MAX_RESULTS }),
      { summary, hits: expected },
      JSON.stringify(item),
    );
  }
  assert.equal(positive, 50);
  for (const hit of seen.values()) {
    const result = resolveNamedMixedPilot(root, evidenceReference(hit));
    assert.deepEqual(result.hit, hit);
    const raw = readFileSync(join(root, "sources", hit.sourcePath));
    const text = raw.toString("utf8").replace(/\r\n|\r/gu, "\n");
    const prefix = raw
      .subarray(0, hit.start)
      .toString("utf8")
      .split(/\r\n|\r|\n/u);
    const from = { line: hit.line - 1, ch: prefix.at(-1).length };
    const to = { line: from.line, ch: from.ch + hit.excerpt.length };
    assert.deepEqual(result.original, { path: hit.sourcePath, text, from, to });
  }
  return { queries: cases.length, positive, distinctOriginals: seen.size };
}

export function checkNamedRepresentative(size) {
  assert([100, 1000, 10000].includes(size));
  const frozen = authority();
  const root = mkdtempSync("/tmp/okp-markdown-pilot-");
  try {
    const sources = join(root, "sources"),
      catalog = join(root, "identity.json"),
      db = join(root, "index.sqlite");
    const ids = materialize(sources, size);
    const before = verifyMarkdown(sources, ids, frozen, size);
    // Keep the original fixed-ID lexicographic tie-break when comparing the oracle.
    const mapping = new Map([...ids].sort().map((id, i) => [id, resourceId(i)]));
    saveCatalog(
      catalog,
      [...mapping].map(([id, uuid]) => ({
        id: uuid,
        pathKey: id + ".md",
      })),
      MIXED_COORDINATES,
    );
    const catalogue = digest(readFileSync(catalog));
    const summary = {
      basis: "trusted-named-mixed-plan",
      planned: ids.length,
      excluded: 0,
      unplanned: 0,
      outcomes: {
        pending: 0,
        complete: ids.length - 5,
        partial: 4,
        empty: 1,
        failed: 0,
        unsupported: 0,
      },
      freshness: { current: ids.length, stale: 0, unverified: 0 },
      completeWithinPlan: false,
    };
    assert.deepEqual(refreshNamedMixedPilot(root, {}), {
      changes: { processed: ids.length, unchanged: 0, removed: 0, moved: 0 },
      summary,
    });
    const targets = collectExpected(sources, mapping, db);
    const index = digest(readFileSync(db));
    const evidence = checkQueries(root, targets, summary);
    assert.deepEqual(verifyMarkdown(sources, ids, frozen, size), before);
    assert.equal(digest(readFileSync(catalog)), catalogue);
    assert.equal(digest(readFileSync(db)), index);
    return { nominalMixedSize: size, markdown: before, ...evidence, catalogue, index };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
