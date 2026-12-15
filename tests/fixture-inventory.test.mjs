import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { MD_PROFILE } from "../core/extraction-profile.mjs";
import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { MAX_SOURCES, sourceDigest } from "../core/lexical.mjs";
import {
  digestInventoryFile,
  readInventoryFile,
  unchanged,
  withFixturePlan,
} from "../tools/fixture-inventory.mjs";
import { digestFixtureFile, fixtureReader } from "../tools/fixture-search.mjs";

const raw = Buffer.from("TOKEN\n");
const revision = sourceDigest(raw);
const query = { term: "TOKEN", predicate: null, limit: 20 };

function entry(id, overrides = {}) {
  return { id, pathKey: id, scope: "public", extension: ".md", ...overrides };
}
function observe(root, catalog, scope = "public") {
  return withFixturePlan(root, scope, catalog, (plan) => plan);
}
function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), "okp-inventory-"));
  const root = join(temp, "sources"),
    db = join(temp, "index.sqlite");
  mkdirSync(root);
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  return { root, db };
}
function put(root, id, bytes = raw) {
  writeFileSync(join(root, id + ".md"), bytes);
}
function build(view, root, plan) {
  return plan.sources.map(({ id, pathKey, revision, profile }) => {
    const { generation } = view.stage(id, revision, profile, pathKey);
    assert.equal(view.replace(id, generation, fixtureReader(root)), true);
    return generation;
  });
}
function cli(db, root, catalog, q, mode = "--synthetic-current-db") {
  return spawnSync(process.execPath, ["tools/fixture-lifecycle.mjs", mode, db], {
    input: JSON.stringify({ action: "discover-current", scope: "public", root, catalog, query: q }),
    encoding: "utf8",
    timeout: 10000,
  });
}
function current(view, root, catalog, q = null) {
  return withFixturePlan(root, "public", catalog, (plan) => view.current(plan, q));
}

test("streamed inventory digest matches full bytes and preserves physical admission and caps", (t) => {
  const { root } = fixture(t);
  const path = join(root, "catalogue.json");
  const device = lstatSync(root, { bigint: true }).dev;
  const bytes = Buffer.alloc(2 * 65536 + 17);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  writeFileSync(path, bytes);
  // Exercise empty, ordinary note and both sides of the bounded digest path.
  for (const raw of [
    Buffer.alloc(0),
    bytes.subarray(0, 3000),
    bytes.subarray(0, 65535),
    bytes.subarray(0, 65536),
    bytes.subarray(0, 65537),
    bytes,
  ]) {
    writeFileSync(path, raw);
    const full = readInventoryFile(path, device, raw.length);
    const streamed = digestInventoryFile(path, device, raw.length);
    assert.equal(streamed.digest, sourceDigest(full.bytes));
    unchanged(full.stat, streamed.stat);
  }
  writeFileSync(path, bytes);
  assert.throws(() => digestInventoryFile(path, device, bytes.length - 1), /invalid-fixture-file/u);
  assert.throws(
    () => digestInventoryFile(path, device + 1n, bytes.length),
    /invalid-fixture-file/u,
  );
  const link = join(root, "link");
  linkSync(path, link);
  assert.throws(() => digestInventoryFile(path, device, bytes.length), /invalid-fixture-file/u);
  rmSync(link);
  symlinkSync(path, link);
  assert.throws(() => digestInventoryFile(link, device, bytes.length), /invalid-fixture-file/u);
  for (const size of [0, 3000, 65535, 65536, bytes.length]) {
    writeFileSync(path, bytes.subarray(0, size));
    assert.throws(
      () => digestFixtureFile(path, size, () => truncateSync(path, size + 1)),
      /input-byte-limit/u,
    );
  }
});

test("physical recheck rejects each changed identity, type, link, size or timestamp field", (t) => {
  const { root } = fixture(t);
  const path = join(root, "proof.md");
  writeFileSync(path, raw);
  const stat = lstatSync(path, { bigint: true });
  unchanged(stat, lstatSync(path, { bigint: true }));
  for (const key of ["dev", "ino", "mode", "nlink", "size", "mtimeNs", "ctimeNs"]) {
    assert.throws(
      () => unchanged(stat, { ...stat, [key]: stat[key] + 1n }),
      /fixture-inventory-changed/u,
    );
  }
});

test("actual inventory honors catalog scope before reads, counts excluded, and reports missing/unsupported", (t) => {
  const { root, db } = fixture(t);
  put(root, "g01");
  // These must not be opened or stat-admitted as Markdown.
  symlinkSync(join(root, "missing"), join(root, "g02.md"));
  symlinkSync(join(root, "missing"), join(root, "g03.pdf"));
  put(root, "g04");
  mkdirSync(join(root, "unlisted-directory"));
  const catalog = [
    entry("g01"),
    entry("g02", { scope: "restricted" }),
    entry("g03", { extension: ".pdf" }),
    entry("g05"),
    entry("g06", { extension: ".bin" }),
  ];
  const plan = observe(root, catalog);
  assert.deepEqual(plan, {
    sources: [
      { id: "g01", pathKey: "g01", revision, profile: MD_PROFILE },
      { id: "g03", pathKey: "g03", revision: null, profile: null },
      { id: "g05", pathKey: "g05", revision: null, profile: MD_PROFILE },
      { id: "g06", pathKey: "g06", revision: null, profile: null },
    ],
    excluded: 3,
  });
  assert.throws(() => observe(root, catalog, "restricted"), /invalid-fixture-file/u);
  const view = persistentFixtureView(db, "public", { create: true });
  try {
    build(view, root, { sources: [plan.sources[0]] });
    const report = current(view, root, catalog);
    assert.equal(report.summary.completeWithinPlan, false);
    assert.deepEqual(
      report.sources.map(({ id, outcome, freshness }) => [id, outcome, freshness]),
      [
        ["g01", "complete", "current"],
        ["g03", "unsupported", "unverified"],
        ["g05", "pending", "unverified"],
        ["g06", "unsupported", "unverified"],
      ],
    );
    const result = current(view, root, catalog, query);
    assert.equal(result.hits.length, 1);
    assert.equal(result.hits[0].sourceId, "g01");
    for (const [q, expected] of [
      [null, report],
      [query, result],
    ]) {
      const actual = cli(db, root, catalog, q);
      assert.equal(actual.status, 0, actual.stderr);
      assert.deepEqual(JSON.parse(actual.stdout), expected);
      assert(!actual.stdout.includes("g02") && !actual.stdout.includes("g04"));
    }
    const refused = cli(db, root, catalog, query, "--synthetic-db");
    assert.equal(refused.status, 1);
    assert.equal(refused.stdout, "");
  } finally {
    view.close();
  }
});

test("explicit catalog identity survives rename, index recreation, edit and revocation without digest inference", (t) => {
  const { root, db } = fixture(t);
  put(root, "g01");
  put(root, "g02");
  const original = [entry("g01"), entry("g02")];
  const moved = [entry("g01", { pathKey: "g21" }), entry("g02")];
  let view = persistentFixtureView(db, "public", { create: true });
  try {
    const [generation] = build(view, root, observe(root, original));
    assert.deepEqual(
      current(view, root, original, query).hits.map((x) => x.sourceId),
      ["g01", "g02"],
    );
    renameSync(join(root, "g01.md"), join(root, "g21.md"));
    assert.deepEqual(
      current(view, root, original, query).hits.map((x) => x.sourceId),
      ["g02"],
    );
    assert.equal(current(view, root, moved).sources[0].freshness, "stale");
    assert(view.rename("g01", generation, "g21", fixtureReader(root)));
    const hits = current(view, root, moved, query).hits;
    assert.deepEqual(
      hits.map((x) => [x.sourceId, x.sourcePath ?? x.sourceId, x.revision]),
      [
        ["g01", "g21", revision],
        ["g02", "g02", revision],
      ],
    );
    view.close();
    view = undefined;
    for (const suffix of ["", "-wal", "-shm"]) rmSync(db + suffix, { force: true });
    view = persistentFixtureView(db, "public", { create: true });
    build(view, root, observe(root, moved));
    assert.deepEqual(current(view, root, moved, query).hits, hits);
    const { sourceId, id, start, end } = hits[0];
    const ref = { sourceId, id, start, end, revision };
    assert.deepEqual(view.resolve(ref, fixtureReader(root)), hits[0]);
    put(root, "g21", Buffer.from("NEW\n"));
    assert.deepEqual(current(view, root, moved, query).hits, [hits[1]]);
    assert.throws(() => view.resolve(ref, fixtureReader(root)), /evidence-unavailable/u);
    const plan = observe(root, moved);
    const next = plan.sources[0];
    assert.notEqual(next.revision, revision);
    build(view, root, { sources: [next] });
    assert.equal(current(view, root, moved, { ...query, term: "NEW" }).hits[0].sourceId, "g01");
    assert.throws(() => view.resolve(ref, fixtureReader(root)), /evidence-unavailable/u);
    const revoked = current(view, root, [moved[1]], { ...query, term: "NEW" });
    assert.deepEqual(revoked.hits, []);
    assert.equal(revoked.summary.unplanned, 1);
    assert.equal(revoked.summary.excluded, 1);
  } finally {
    view?.close();
  }
});

test("admitted unsafe objects, invalid catalogs and byte/count bounds fail closed", (t) => {
  const { root, db } = fixture(t);
  const valid = entry("g01");
  for (const catalog of [
    null,
    Array(1),
    [valid, valid],
    [valid, entry("g02", { pathKey: "g01" })],
    [{ ...valid, revision }],
    [entry("../g01")],
    [entry("g01", { pathKey: "../g01" })],
    [entry("g01", { extension: "/md" })],
    [entry("g01", { extension: 5 })],
    [entry("g01", { scope: "other" })],
    Array(MAX_SOURCES + 1),
  ])
    assert.throws(() => observe(root, catalog), /invalid-fixture-catalog/u);
  assert.throws(() => observe(root, [valid], "other"), /invalid-fixture-catalog/u);
  const file = join(root, "g01.md"),
    other = join(root, "g02.md");
  put(root, "g02");
  symlinkSync(other, file);
  assert.throws(() => observe(root, [valid]), /invalid-fixture-file/u);
  rmSync(file);
  linkSync(other, file);
  assert.throws(() => observe(root, [valid]), /invalid-fixture-file/u);
  rmSync(file);
  mkdirSync(file);
  assert.throws(() => observe(root, [valid]), /invalid-fixture-file/u);
  rmSync(file, { recursive: true });
  put(root, "g01");
  truncateSync(file, 65537);
  assert.throws(() => observe(root, [valid]), /invalid-fixture-file/u);
  const view = persistentFixtureView(db, "public", { create: true });
  view.close();
  const refused = cli(db, root, [valid], query);
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout, "");
  assert.match(refused.stderr, /Fixture lifecycle failed:/u);
  assert(!refused.stderr.includes(root));
  rmSync(file);
  const huge = Array.from({ length: MAX_SOURCES }, (_, i) =>
    entry("b" + String(i).padStart(6, "0")),
  );
  assert.throws(() => observe(root, huge), /source-count-limit/u);
  const full = [];
  for (let i = 0; i < 513; i++) {
    const id = "b" + String(i).padStart(6, "0");
    put(root, id, Buffer.alloc(0));
    truncateSync(join(root, id + ".md"), 65536);
    full.push(entry(id));
  }
  assert.throws(() => observe(root, full), /invalid-fixture-file/u);
});

test("inventory rechecks file and root after consumer; no result escapes observed mutation", (t) => {
  const { root } = fixture(t);
  const catalog = [entry("g01")];
  put(root, "g01");
  assert.throws(
    () =>
      withFixturePlan(root, "public", catalog, () => {
        put(root, "g01", Buffer.from("changed length\n"));
        return "must not escape";
      }),
    /fixture-inventory-changed/u,
  );
  assert.throws(
    () =>
      withFixturePlan(root, "public", catalog, () => {
        put(root, "g02");
        return "must not escape";
      }),
    /fixture-inventory-changed/u,
  );
  assert.throws(
    () =>
      withFixturePlan(root, "public", [...catalog, entry("g03")], () => {
        renameSync(join(root, "g02.md"), join(root, "g03.md"));
        return "must not escape";
      }),
    /fixture-inventory-changed/u,
  );
  assert.throws(
    () =>
      withFixturePlan(root, "public", [...catalog, entry("g03"), entry("g04")], () => {
        renameSync(join(root, "g03.md"), join(root, "g04.md"));
        return "must not escape";
      }),
    /fixture-inventory-changed/u,
  );
  assert.throws(
    () =>
      withFixturePlan(root, "public", catalog, () => {
        renameSync(root, root + "-old");
        mkdirSync(root);
        return "must not escape";
      }),
    /fixture-inventory-changed/u,
  );
  rmSync(root, { recursive: true });
  renameSync(root + "-old", root);
  const alias = root + "-alias";
  symlinkSync(root, alias);
  assert.throws(() => observe(alias, catalog));
  assert.equal(observe(root, catalog).sources.length, 1);
});
