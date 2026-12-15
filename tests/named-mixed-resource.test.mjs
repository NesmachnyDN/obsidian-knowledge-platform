import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { persistentNamedMixedView } from "../core/fixture-lifecycle.mjs";
import { refreshNamedMixedPilot, searchNamedMixedPilot } from "../tools/markdown-pilot.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import {
  marker,
  resourcePath,
  resourceId,
  resourceInput,
  resourceFixture,
  verifyResourceInputs,
  pdfResource,
  docxResource,
} from "./support/named-mixed-resource.mjs";

test("resource fixture is frozen and synthetic adapters reject unapproved bytes", (t) => {
  assert.throws(() => resourceFixture(101));
  assert.throws(() => resourceInput(-1));
  assert.throws(() => pdfResource(resourceInput(2)));
  assert.throws(() => docxResource(Buffer.from("invalid")));
  const f = resourceFixture(100);
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const path = join(f.sources, resourcePath(1));
  const before = readFileSync(path);
  const changed = Buffer.from(before);
  changed[100] = 65;
  assert.throws(() => pdfResource(changed));
  writeFileSync(path, changed);
  assert.throws(() => verifyResourceInputs(f));
  writeFileSync(path, before);
  assert.equal(verifyResourceInputs(f), f.manifest);
  const view = persistentNamedMixedView(f.db, "public", { create: true });
  view.close();
  const result = refreshNamedMixedPilot(f.root, {
    pdfExtractor: pdfResource,
    docxExtractor: docxResource,
  });
  assert.equal(result.changes.processed, 100);
  assert.equal(result.summary.freshness.current, 100);
  for (const i of [0, 1, 2, 99]) {
    const { hits } = searchNamedMixedPilot(f.root, { term: marker(i), predicate: null, limit: 5 });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].sourceId, resourceId(i));
    assert.equal(hits[0].revision, sourceDigest(resourceInput(i)));
  }
});
