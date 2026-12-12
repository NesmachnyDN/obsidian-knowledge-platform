// Public synthetic hosted characterization only; no host or real-Vault budget verdict.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { checkedRead, isFixtureId, sourceDigest } from "../core/lexical.mjs";
import { fixtureReader } from "../tools/fixture-search.mjs";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { gold } from "./support/p1a-oracle.mjs";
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
  for (const { id, scope } of sources) {
    assert(isFixtureId(id) && ["public", "restricted"].includes(scope));
    const raw = checkedRead(read, id);
    digest.update(id + ".md\0" + scope + "\0" + sourceDigest(raw) + "\n");
    bytes += raw.length;
  }
  assert.deepEqual({ sha256: digest.digest("hex"), bytes }, gold("manifest")[size]);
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

function trial(root, sources, scope, size, number) {
  const read = fixtureReader(root);
  checkManifest(read, sources, size);
  const cases = gold("oracle").cases.filter((row) => row[1] === scope);
  const entries = sources.filter((row) => row.scope === scope);
  const scratch = mkdtempSync(join(tmpdir(), "okp-resource-"));
  const db = join(scratch, "fixture.sqlite");
  const { timing, finish } = startResourceTrial(db);
  let view;
  try {
    view = timing("build", () => build(db, scope, entries, read));
    timing("gold", () => checkGold(view, cases));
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
