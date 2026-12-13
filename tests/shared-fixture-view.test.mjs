import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { readSharedFixtureView } from "../core/shared-fixture-view.mjs";

const initial = Buffer.from("oldtoken\n");
const updated = Buffer.from("новый newtoken\n");
const old = sourceDigest(initial);
const fresh = sourceDigest(updated);
const binding = {
  scope: "public",
  epoch: "1".repeat(64),
  manifest: "2".repeat(64),
  revisions: Object.fromEntries(
    ["g01", "g02", "g03", "g18", "g99"].map((id) => [
      id,
      { scope: id === "g03" ? "restricted" : "public", allowed: [old, fresh] },
    ]),
  ),
};

function writerFixture(t) {
  const temp = mkdtempSync("/tmp/okp-shared-proof-");
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const path = join(temp, "fixture.sqlite");
  const writer = persistentFixtureView(path, "public", { create: true, boundWriter: binding });
  t.after(() => writer.close());
  return { path, writer };
}

test("shared readonly connection fences exact scope, digest, snapshot and revocation", (t) => {
  const { path, writer } = writerFixture(t);
  const readonly = readSharedFixtureView(path, binding);
  t.after(() => readonly.close());
  assert.throws(() => persistentFixtureView(path, "public"), /invalid-binding/u);
  assert.throws(() => writer.stage("g03", old), /invalid-shared-revision/u);
  assert.throws(() => writer.stage("g01", old, undefined, "g18"), /invalid-shared-revision/u);
  assert.throws(() => writer.stage("g18", "3".repeat(64)), /invalid-shared-revision/u);
  for (const id of ["g01", "g02"])
    assert.equal(
      writer.replace(id, writer.stage(id, old).generation, () => initial),
      true,
    );
  assert.deepEqual(
    readonly.search("oldtoken", null, 5).map((hit) => hit.sourceId),
    ["g01", "g02"],
  );
  assert.throws(
    () =>
      writer.rename("g01", writer.stage("g01", old).generation, "g18", () =>
        assert.fail("bound rename must not read"),
      ),
    /invalid-binding/u,
  );
  assert.throws(
    () =>
      writer.resolve({ sourceId: "g01", revision: old, id: "h1", start: 0, end: 8 }, () =>
        assert.fail("bound resolver must not read"),
      ),
    /invalid-binding/u,
  );
  assert.throws(() => writer.current({ sources: [], excluded: 0 }), /invalid-binding/u);
  assert.equal(readonly.search("oldtoken", null, 5).length, 2);
  const stale = readonly.search("oldtoken", null, 5);
  const active = writer.stage("g01", fresh).generation;
  assert.throws(() => readonly.admit(stale), /REVOKED/u);
  assert.equal(readonly.search("oldtoken", null, 5).length, 1);
  assert.deepEqual(readonly.search("newtoken", null, 5), []);
  assert.throws(() => writer.replace("g01", active, () => initial), /revision-mismatch/u);
  assert.equal(
    writer.replace("g01", active, () => updated),
    true,
  );
  const [hit] = readonly.search("newtoken", null, 5);
  assert.deepEqual([hit.sourceId, hit.revision, hit.start, hit.end], ["g01", fresh, 0, 19]);
  assert.equal(Buffer.from(hit.excerpt).compare(updated.subarray(0, -1)), 0);
  assert.equal(writer.remove("g01", active), true);
  assert.equal(
    writer.replace("g01", active, () => updated),
    false,
  );
  assert.deepEqual(readonly.search("newtoken", null, 5), []);
  assert.equal(writer.integrity(), true);
  const superseded = writer.stage("g01", fresh).generation;
  assert.throws(
    () =>
      writer.replace("g01", superseded, () => {
        writer.revoke();
        return updated;
      }),
    /REVOKED/u,
  );
  assert.throws(() => readonly.search("oldtoken", null, 5), /REVOKED/u);
  assert.throws(() => writer.remove("g01", superseded), /REVOKED/u);
});

test("shared reader denies wrong scope and binding, other DB paths, format and writes", (t) => {
  const { path } = writerFixture(t);
  assert.throws(() => readSharedFixtureView(path, { ...binding, scope: "restricted" }), /REVOKED/u);
  assert.throws(
    () => readSharedFixtureView(path, { ...binding, manifest: "4".repeat(64) }),
    /REVOKED/u,
  );
  const alias = path + ".sqlite";
  symlinkSync(path, alias);
  assert.throws(() => readSharedFixtureView(alias, binding), /invalid-shared-view/u);
  const direct = new DatabaseSync(path, { readOnly: true });
  assert.throws(() => direct.exec("DELETE FROM source"), /readonly/u);
  direct.close();
  const foreign = path + "-other.sqlite";
  const wrong = new DatabaseSync(foreign);
  wrong.close();
  assert.throws(() => readSharedFixtureView(foreign, binding), /unrecognized-index/u);
});

test("fixed binding rejects an altered path key before disclosure or extraction", (t) => {
  const { path, writer } = writerFixture(t);
  const readonly = readSharedFixtureView(path, binding);
  t.after(() => readonly.close());
  const { generation } = writer.stage("g01", old);
  assert.equal(
    writer.replace("g01", generation, () => initial),
    true,
  );
  const hits = readonly.search("oldtoken", null, 5);
  const direct = new DatabaseSync(path);
  try {
    direct.exec("UPDATE source SET path_key='g18' WHERE id='g01'");
    assert.throws(() => readonly.admit(hits), /REVOKED/u);
    assert.throws(() => readonly.search("oldtoken", null, 5), /REVOKED/u);
    assert.throws(() => writer.stage("g01", fresh), /invalid-binding/u);
    assert.equal(
      writer.replace("g01", generation, () => assert.fail("wrong path read")),
      false,
    );
  } finally {
    direct.close();
  }
});
