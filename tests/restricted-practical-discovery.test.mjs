import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { MAX_CORPUS_BYTES, MAX_NAMED_ENTRIES, MAX_SOURCES } from "../core/source-primitives.mjs";
import { MD_PROFILE, MD_SCALE_DESCRIPTOR, MD_SCALE_PROFILE } from "../core/extraction-profile.mjs";
import {
  enableOrdinary,
  ordinaryInventory,
  readGrant,
  visitRestrictedPracticalInventory,
} from "../tools/internal/ordinary-grant.mjs";

async function context(t, profile = MD_SCALE_PROFILE) {
  const cache = mkdtempSync("/tmp/okp-discovery-");
  t.after(() => rmSync(cache, { force: true, recursive: true }));
  const prior = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = cache;
  t.after(() => {
    if (prior === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = prior;
  });
  const vault = join(cache, "Vault");
  const source = join(vault, "Notes");
  mkdirSync(source, { recursive: true });
  const root = await enableOrdinary(vault, "Notes", profile);
  return { root, source, stamp: readGrant(root, profile).stamp };
}

test("bounded practical observation crosses legacy count, byte and entry ceilings without publishing", async (t) => {
  const { root, source, stamp } = await context(t);
  const bytes = Buffer.alloc(4096, 65);
  const revision = createHash("sha256").update(bytes).digest("hex");
  const md = MAX_SOURCES + 1;
  const other = MAX_NAMED_ENTRIES - md + 1;
  for (let i = 0; i < 32; i++) mkdirSync(join(source, "d" + i));
  for (let i = 0; i < md; i++) writeFileSync(join(source, "d" + (i % 32), i + ".md"), bytes);
  for (let i = 0; i < other; i++) writeFileSync(join(source, "d" + (i % 32), i + ".bin"), "");
  mkdirSync(join(source, ".ignored"));
  writeFileSync(join(source, ".ignored", "concealed.md"), "not discovered");
  writeFileSync(join(source, "oversized.md"), Buffer.alloc(MD_SCALE_DESCRIPTOR.maxBytes + 1));
  const cacheDigest = () =>
    ["index.sqlite", "identity.json"].map((name) =>
      createHash("sha256")
        .update(readFileSync(join(root, name)))
        .digest("hex"),
    );
  const before = cacheDigest();
  let seen = 0,
    total = 0,
    excluded = 0,
    hidden = 0,
    oversized = 0,
    directories = 0;
  visitRestrictedPracticalInventory(root, stamp, (record) => {
    assert(Object.isFrozen(record));
    if (record.kind === "observed") {
      assert.equal(record.revision, revision);
      assert.equal(record.stat.size, BigInt(bytes.length));
      assert(!Object.hasOwn(record, "bytes"));
      seen++;
      total += Number(record.stat.size);
    } else if (record.kind === "oversized") {
      assert.equal(record.pathKey, "oversized.md");
      assert(!Object.hasOwn(record, "revision"));
      oversized++;
    } else if (record.kind === "directory") directories++;
    else if (record.reason === "hidden") hidden++;
    else {
      assert.equal(record.reason, "unsupported");
      excluded++;
    }
  });
  assert.equal(seen, md);
  assert.equal(total, md * bytes.length);
  assert(total > MAX_CORPUS_BYTES);
  assert.equal(excluded, other);
  assert.equal(hidden, 1);
  assert.equal(oversized, 1);
  assert.equal(directories, 33);
  assert.deepEqual(cacheDigest(), before);
  assert.throws(
    () => ordinaryInventory(readGrant(root, MD_SCALE_PROFILE), true),
    /invalid-fixture-file|input-byte-limit|entry-count-limit|source-count-limit/u,
  );
  assert.deepEqual(cacheDigest(), before);
});

test("cancel, revoked grant and source mutation fail before a successful scan", async (t) => {
  const { root, source, stamp } = await context(t);
  for (let i = 0; i < 40; i++) writeFileSync(join(source, i + ".md"), "synthetic");
  const controller = new AbortController();
  const fds = readdirSync("/proc/self/fd").length;
  let records = 0;
  assert.throws(
    () =>
      visitRestrictedPracticalInventory(
        root,
        stamp,
        () => {
          if (++records === 3) controller.abort(Error("stop-request"));
        },
        controller.signal,
      ),
    /stop-request/u,
  );
  assert.equal(records, 3);
  assert.equal(readdirSync("/proc/self/fd").length, fds);
  assert.throws(
    () =>
      visitRestrictedPracticalInventory(root, stamp, (record) => {
        if (record.kind === "observed") writeFileSync(join(source, record.pathKey), "modified");
      }),
    /fixture-inventory-changed/u,
  );
  assert.throws(
    () => visitRestrictedPracticalInventory(root, "a".repeat(64), () => {}),
    /REVOKED/u,
  );
  let emitted = 0;
  assert.throws(() =>
    visitRestrictedPracticalInventory(root, stamp, (record) => {
      if (record.kind === "observed" && ++emitted === 1) rmSync(join(root, "grant.json"));
    }),
  );
  assert(emitted <= 16);
  assert.equal(readdirSync("/proc/self/fd").length, fds);
});

test("visitor preserves no-follow, hardlink, path, depth and original profile fences", async (t) => {
  const { root, source, stamp } = await context(t);
  writeFileSync(join(source, "good.md"), "text");
  const inspect = () => visitRestrictedPracticalInventory(root, stamp, () => {});
  for (const [file, put] of [
    ["sym.md", (path) => symlinkSync(join(source, "good.md"), path)],
    ["hard.md", (path) => linkSync(join(source, "good.md"), path)],
    ["denied:name.md", (path) => writeFileSync(path, "text")],
  ]) {
    const path = join(source, file);
    put(path);
    assert.throws(inspect);
    rmSync(path);
  }
  const deep = join(source, ...Array.from({ length: 33 }, () => "d"));
  mkdirSync(deep, { recursive: true });
  writeFileSync(join(deep, "deep.md"), "text");
  assert.throws(inspect, /directory-depth-limit/u);
  rmSync(join(source, "d"), { recursive: true });
  assert.doesNotThrow(inspect);
  assert.throws(
    () => visitRestrictedPracticalInventory(root, stamp, () => Promise.resolve()),
    /invalid-inventory-visitor/u,
  );
});

test("legacy ordinary profile cannot use uncapped practical observation", async (t) => {
  const { root, stamp } = await context(t, MD_PROFILE);
  assert.throws(() => visitRestrictedPracticalInventory(root, stamp, () => {}), /REVOKED/u);
});
