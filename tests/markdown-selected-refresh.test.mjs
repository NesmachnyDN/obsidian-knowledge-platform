import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { persistentMarkdownView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { MD_PROFILE } from "../core/extraction-profile.mjs";
import { loadCatalog, saveCatalog } from "../tools/internal/markdown-catalog.mjs";
import {
  refreshMarkdownPilot,
  refreshChangedMarkdown,
  searchVerifiedMarkdownCandidates,
} from "../tools/markdown-pilot.mjs";
import {
  initial,
  q,
  fixture,
  discardDerived,
  identities,
  search,
  metadata,
  rowId,
} from "./support/markdown-pilot.mjs";

const incompleteRefresh = { corpusFreshness: "unverified", completeWithinPlan: false };
const reconciliationRequired = { status: "reconciliation-required", ...incompleteRefresh };

test("known-path refresh updates only selected revisions and avoids writes for unchanged sources", (t) => {
  const f = fixture(t);
  const other = "Other.md",
    third = "Third.md";
  writeFileSync(join(f.sources, other), "OTHER-17\n");
  writeFileSync(join(f.sources, third), "THIRD-17\n");
  refreshMarkdownPilot(f.root);
  const id = identities(f).get(initial);
  const thirdId = identities(f).get(third);
  const before = metadata(f);
  const thirdRow = rowId(f, thirdId);
  const catalogue = readFileSync(f.catalog);
  const exec = DatabaseSync.prototype.exec;
  let writes = 0;
  const probe = t.mock.method(DatabaseSync.prototype, "exec", function (sql) {
    if (sql === "BEGIN IMMEDIATE") writes++;
    return exec.call(this, sql);
  });
  const refresh = (paths) => refreshChangedMarkdown(f.root, { paths });
  try {
    assert.deepEqual(refresh([initial, other]), {
      status: "updated",
      ...incompleteRefresh,
      changes: { processed: 0, unchanged: 2 },
    });
    assert.equal(writes, 0);
    writeFileSync(join(f.sources, initial), "---\nkind: adr\n---\nEDIT-17\n");
    writeFileSync(join(f.sources, other), "EDIT-17\n");
    writeFileSync(join(f.sources, third), "UNOBSERVED-17\n");
    writeFileSync(join(f.sources, "New.md"), "NEW-17\n");
    assert.deepEqual(refresh([initial, other]), {
      status: "updated",
      ...incompleteRefresh,
      changes: { processed: 2, unchanged: 0 },
    });
    assert.equal(writes, 3);
    assert.deepEqual(readFileSync(f.catalog), catalogue);
    assert.deepEqual(
      metadata(f).find((row) => row.id === thirdId),
      before.find((row) => row.id === thirdId),
    );
    assert.equal(rowId(f, thirdId), thirdRow);
    const prop = { key: "kind", type: "string", value: "adr" };
    const hits = searchVerifiedMarkdownCandidates(f.root, q("EDIT-17", prop)).hits;
    assert.equal(hits[0].sourceId, id);
    assert.deepEqual(hits, search(f, "EDIT-17", prop).hits);
    assert.equal(searchVerifiedMarkdownCandidates(f.root, q("THIRD-17")).withheld, 1);
    assert.equal(searchVerifiedMarkdownCandidates(f.root, q("NEW-17")).completeWithinPlan, false);
    assert.equal(search(f, "NEW-17").hits.length, 0);
    assert.equal(refreshMarkdownPilot(f.root).changes.processed, 2);
    assert.equal(search(f, "NEW-17").hits.length, 1);
    assert.equal(search(f, "UNOBSERVED-17").hits[0].sourceId, thirdId);
  } finally {
    probe.mock.restore();
  }
});

test("known-path hints require reconciliation without writes for structural or uncertain state", (t) => {
  const f = fixture(t);
  const other = "Other.md";
  writeFileSync(join(f.sources, other), "OTHER-17\n");
  refreshMarkdownPilot(f.root);
  const before = metadata(f);
  const catalogue = readFileSync(f.catalog);
  const refresh = (paths) => refreshChangedMarkdown(f.root, { paths });
  const exec = DatabaseSync.prototype.exec;
  let writes = 0;
  const probe = t.mock.method(DatabaseSync.prototype, "exec", function (sql) {
    if (sql === "BEGIN IMMEDIATE") writes++;
    return exec.call(this, sql);
  });
  try {
    for (const bad of [[], [initial, initial], ["../bad.md"], Array(17).fill(initial), Array(1)])
      assert.throws(() => refresh(bad), /invalid-refresh-hints/u);
    assert.throws(
      () => refreshChangedMarkdown(f.root, { paths: [initial], force: true }),
      /invalid-refresh-hints/u,
    );
    writeFileSync(join(f.sources, initial), "CHANGED-17\n");
    assert.deepEqual(refresh([initial, "Unknown.md"]), reconciliationRequired);
    rmSync(join(f.sources, other));
    assert.deepEqual(refresh([initial, other]), reconciliationRequired);
    assert.equal(writes, 0);
    assert.deepEqual(metadata(f), before);
    assert.deepEqual(readFileSync(f.catalog), catalogue);
    writeFileSync(join(f.sources, other), "OTHER-17\n");
    const view = persistentMarkdownView(f.db, "public");
    try {
      const otherId = identities(f).get(other);
      const pending = view.stage(
        otherId,
        sourceDigest(Buffer.from("OTHER-PENDING\n")),
        MD_PROFILE,
        other,
      );
      writeFileSync(join(f.sources, other), "OTHER-PENDING\n");
      writes = 0;
      assert.deepEqual(refresh([initial]), reconciliationRequired);
      assert.equal(writes, 0);
      assert.deepEqual(refresh([other]).changes, { processed: 1, unchanged: 0 });
      assert.equal(metadata(f).find((row) => row.id === otherId).generation, pending.generation);
      assert(view.remove(otherId, pending.generation));
      writes = 0;
      assert.deepEqual(refresh([initial]), reconciliationRequired);
      assert.equal(writes, 0);
    } finally {
      view.close();
    }
    discardDerived(f);
    assert.deepEqual(refresh([initial]), reconciliationRequired);
    assert(!existsSync(f.db));
    assert.deepEqual(readFileSync(f.catalog), catalogue);
    assert.equal(refreshMarkdownPilot(f.root).changes.processed, 2);
  } finally {
    probe.mock.restore();
  }
});

test("known-path refresh rejects unsafe coordinates before staging and preserves active claims", (t) => {
  const f = fixture(t);
  const path = join(f.sources, initial);
  const before = metadata(f);
  const refresh = () => refreshChangedMarkdown(f.root, { paths: [initial] });
  rmSync(path);
  symlinkSync(join(f.sources, "missing.md"), path);
  assert.throws(refresh, /invalid-markdown-entry/u);
  assert.deepEqual(metadata(f), before);
  rmSync(path);
  const raw = Buffer.from("EDIT-17\n");
  writeFileSync(path, raw);
  const prepare = DatabaseSync.prototype.prepare;
  const probe = t.mock.method(DatabaseSync.prototype, "prepare", function (sql) {
    if (sql === "SELECT count(*) AS total FROM source")
      saveCatalog(f.catalog, loadCatalog(f.catalog));
    return prepare.call(this, sql);
  });
  try {
    assert.throws(refresh, /REVOKED/u);
  } finally {
    probe.mock.restore();
  }
  assert.deepEqual(metadata(f), before);
  const view = persistentMarkdownView(f.db, "public");
  try {
    const id = identities(f).get(initial);
    const pending = view.stage(id, sourceDigest(raw), MD_PROFILE, initial);
    assert(
      view.replace(id, pending.generation, () => {
        assert.throws(refresh, /refresh-not-ready/u);
        assert.deepEqual(searchVerifiedMarkdownCandidates(f.root, q("EDIT-17")).hits, []);
        return raw;
      }),
    );
    assert.deepEqual(refresh().changes, { processed: 0, unchanged: 1 });
    assert.equal(search(f, "EDIT-17").hits[0].sourceId, id);
  } finally {
    view.close();
  }
});
