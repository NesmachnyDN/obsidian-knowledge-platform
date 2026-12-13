// Public synthetic hosted characterization only; no host or real-Vault budget verdict.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { checkedRead, isFixtureId, sourceDigest } from "../core/lexical.mjs";
import { MD_PROFILE } from "../core/extraction-profile.mjs";
import { withFixturePlan } from "../tools/fixture-inventory.mjs";
import { fixtureReader } from "../tools/fixture-search.mjs";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { gold, query } from "./support/p1a-oracle.mjs";
import {
  cleanupIndex,
  expectedHits,
  startResourceTrial,
  checkGold,
  warmQueries,
  coldCli,
  updateAndDelete,
} from "./support/p1-resource-measure.mjs";

function checkManifest(read, sources, size) {
  assert.equal(sources.length, size);
  assert.equal(new Set(sources.map((source) => source.id)).size, size);
  const digest = createHash("sha256");
  let bytes = 0;
  const revisions = new Map();
  for (const { id, scope } of sources) {
    assert(isFixtureId(id) && ["public", "restricted"].includes(scope));
    const raw = checkedRead(read, id);
    const revision = sourceDigest(raw);
    revisions.set(id, revision);
    digest.update(id + ".md\0" + scope + "\0" + revision + "\n");
    bytes += raw.length;
  }
  assert.deepEqual({ sha256: digest.digest("hex"), bytes }, gold("manifest")[size]);
  return revisions;
}

function build(db, scope, entries, read) {
  const view = persistentFixtureView(db, scope, { create: true });
  try {
    for (const { id } of entries) {
      const raw = checkedRead(read, id);
      const stage = view.stage(id, sourceDigest(raw));
      assert.equal(
        view.replace(id, stage.generation, () => raw),
        true,
      );
    }
    return view;
  } catch (error) {
    view.close();
    throw error;
  }
}

function checkDiscovery(view, root, catalog, scope, expected, cases, timing) {
  const plan = timing("discoverCoverage", () =>
    withFixturePlan(root, scope, catalog, (observed) => {
      assert.deepEqual(observed, expected);
      const report = view.current(observed);
      assert.equal(report.summary.planned, expected.sources.length);
      assert.equal(report.summary.excluded, expected.excluded);
      assert.equal(report.summary.freshness.current, expected.sources.length);
      assert.equal(report.summary.unplanned, 0);
      return observed;
    }),
  );
  const item = cases[0];
  const q = query(item);
  timing("discoverCurrent", () =>
    withFixturePlan(root, scope, catalog, (observed) => {
      assert.deepEqual(observed, plan);
      const result = view.current(observed, {
        term: q.term,
        predicate: q.predicate ?? null,
        limit: 20,
      });
      assert.deepEqual(result.hits, expectedHits(view, item));
      assert.equal(result.summary.freshness.current, expected.sources.length);
    }),
  );
}

function trial(root, sources, scope, size, number) {
  const read = fixtureReader(root);
  const revisions = checkManifest(read, sources, size);
  const cases = gold("oracle").cases.filter((row) => row[1] === scope);
  const entries = sources.filter((row) => row.scope === scope);
  const scratch = mkdtempSync(join(tmpdir(), "okp-resource-"));
  const db = join(scratch, "fixture.sqlite");
  const { timing, finish } = startResourceTrial(db);
  let view;
  try {
    view = timing("build", () => build(db, scope, entries, read));
    timing("gold", () => checkGold(view, cases));
    const catalog = sources.map(({ id, scope }) => ({ id, pathKey: id, scope, extension: ".md" }));
    const expected = {
      sources: entries.map(({ id }) => ({
        id,
        pathKey: id,
        revision: revisions.get(id),
        profile: MD_PROFILE,
      })),
      excluded: size - entries.length,
    };
    checkDiscovery(view, root, catalog, scope, expected, cases, timing);
    const warm = timing("warm", () => warmQueries(view, cases));
    view.close();
    view = undefined;
    timing("coldCliFirstQuery", () => coldCli(db, scope, cases[0]));
    view = timing("open", () => persistentFixtureView(db, scope));
    timing("firstQuery", () => expectedHits(view, cases[0]));
    updateAndDelete(view, root, scope, read, timing);
    timing("integrity", () => assert.equal(view.integrity(), true));
    view.close();
    view = undefined;
    timing("retireBeforeRebuild", () => cleanupIndex(db));
    view = timing("rebuild", () => build(db, scope, entries, read));
    timing("rebuiltGold", () => checkGold(view, cases));
    timing("rebuiltIntegrity", () => assert.equal(view.integrity(), true));
    view.close();
    view = undefined;
    const receipt = finish(() => checkManifest(read, sources, size));
    console.log(
      "RESOURCE_TRIAL",
      JSON.stringify({
        size,
        scope,
        number,
        admitted: entries.length,
        judgments: cases.length,
        ...receipt,
        warm,
      }),
    );
  } finally {
    view?.close();
    rmSync(scratch, { recursive: true, force: true });
  }
}

const [root, plan, sizeText, scope, numberText] = process.argv.slice(2);
assert(supportedRuntime());
const size = Number(sizeText),
  number = Number(numberText);
assert([100, 1000, 10000].includes(size));
assert(["public", "restricted"].includes(scope));
assert([1, 2, 3].includes(number));
trial(root, JSON.parse(readFileSync(plan)), scope, size, number);
