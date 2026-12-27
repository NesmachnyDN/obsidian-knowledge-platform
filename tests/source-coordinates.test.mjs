import assert from "node:assert/strict";
import fs, {
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  executeMarkdownMaintenance,
  executeRestrictedPracticalMaintenance,
} from "../tools/internal/markdown-maintenance-operation.mjs";
import { validMaintenanceReply } from "../tools/internal/markdown-maintenance-protocol.mjs";
import { evidenceReference } from "../core/original-reference.mjs";
import {
  refreshRestrictedPracticalMarkdown,
  refreshSelectedRestrictedPracticalMarkdown,
  openRestrictedPracticalMarkdownReader,
  openPracticalNamedReader,
} from "../tools/internal/candidate-named-mixed.mjs";
import {
  MD_PROFILE,
  PDF_PROFILE,
  MD_SCALE_PROFILE,
  MD_SCALE_DESCRIPTOR,
} from "../core/extraction-profile.mjs";
import {
  persistentFixtureView,
  persistentMarkdownView,
  persistentPracticalView,
} from "../core/fixture-lifecycle.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import {
  MARKDOWN_COORDINATES,
  MIXED_COORDINATES,
  PRACTICAL_COORDINATES,
} from "../core/source-coordinates.mjs";
import { MAX_SOURCE_BYTES, MAX_CORPUS_BYTES } from "../core/source-primitives.mjs";
import { enableOrdinary, ordinaryInventory, readGrant } from "../tools/internal/ordinary-grant.mjs";
import {
  bindNamedPilotAuthority,
  bindNamedPilotAuthorityAsync,
  withOrdinaryWriter,
} from "../tools/internal/named-pilot-authority.mjs";

const A = "8fa3b79d-87d1-4d49-89ae-42ddf058e11a";
const B = "fb7af17f-7e55-4c26-bd25-9a9d92ad758c";
const firstPath = "Архитектура/План решения.md";
const otherPath = "План решения.md";
const movedPath = "Archive/Решение 17.md";
const raw = Buffer.from("Привет TOKEN\n");
const revision = sourceDigest(raw);
const query = { term: "TOKEN", predicate: null, limit: 5 };
const reference = { sourceId: A, revision, id: "h1", start: 0, end: 18 };
const hit = { ...reference, sourcePath: firstPath, line: 1, excerpt: "Привет TOKEN" };

function context(t) {
  const root = mkdtempSync("/tmp/okp-coordinates-");
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return { root, db: join(root, "index.sqlite") };
}
function plan(path = firstPath, rev = revision) {
  return { sources: [{ id: A, pathKey: path, revision: rev, profile: MD_PROFILE }], excluded: 0 };
}
function deny() {
  assert.fail("ineligible source must not read");
}
function withView(view, use) {
  try {
    return use(view);
  } finally {
    view.close();
  }
}
function rowId(db, id) {
  const read = new DatabaseSync(db, { readOnly: true });
  try {
    return read.prepare("SELECT rowid FROM evidence WHERE source=?").get(id).rowid;
  } finally {
    read.close();
  }
}

test("trusted Markdown coordinates preserve distinct identity, exact Unicode path and evidence across rename and rebuild", (t) => {
  const { root, db } = context(t);
  mkdirSync(join(root, "Архитектура"));
  mkdirSync(join(root, "Archive"));
  for (const path of [firstPath, otherPath]) writeFileSync(join(root, path), raw);
  // In this test the owner holds the explicit path allowlist, not the derived DB.
  const allowed = new Set([firstPath, otherPath]);
  const read = (path, max) => {
    assert(allowed.has(path));
    const bytes = readFileSync(join(root, path));
    assert(bytes.length <= max);
    return bytes;
  };
  withView(persistentMarkdownView(db, "public", { create: true }), (view) => {
    const a = view.stage(A, revision, MD_PROFILE, firstPath);
    const b = view.stage(B, revision, MD_PROFILE, otherPath);
    assert(view.replace(A, a.generation, read));
    assert(view.replace(B, b.generation, read));
    assert.deepEqual(view.search(query.term), [
      hit,
      { ...hit, sourceId: B, sourcePath: otherPath },
    ]);
    assert.deepEqual(view.resolve(reference, read), hit);
    const row = rowId(db, A);
    renameSync(join(root, firstPath), join(root, movedPath));
    allowed.delete(firstPath);
    allowed.add(movedPath);
    const moved = view.rename(A, a.generation, movedPath, read);
    assert(moved);
    assert.notEqual(moved.generation, a.generation);
    assert.equal(rowId(db, A), row);
    assert.equal(view.replace(A, a.generation, deny), false);
    assert.equal(view.replace(A, moved.generation, deny), false);
    assert.equal(view.remove(A, a.generation), false);
    assert.deepEqual(view.resolve(reference, read), { ...hit, sourcePath: movedPath });
    assert.deepEqual(view.current(plan(), query).hits, []);
    const current = view.current(plan(movedPath), query);
    assert.equal(current.summary.basis, "trusted-markdown-plan");
    assert.deepEqual(current.hits, [{ ...hit, sourcePath: movedPath }]);
    assert.equal(view.integrity(), true);
  });
  withView(persistentMarkdownView(db, "public"), (view) => {
    assert.deepEqual(view.resolve(reference, read), { ...hit, sourcePath: movedPath });
  });
  // The explicitly owned ID/path mapping remains outside the derived index.
  for (const suffix of ["", "-wal", "-shm"]) rmSync(db + suffix, { force: true });
  withView(persistentMarkdownView(db, "public", { create: true }), (view) => {
    for (const [id, path] of [
      [A, movedPath],
      [B, otherPath],
    ]) {
      const entry = view.stage(id, revision, MD_PROFILE, path);
      assert(view.replace(id, entry.generation, read));
    }
    assert.deepEqual(view.search(query.term), [
      { ...hit, sourcePath: movedPath },
      { ...hit, sourceId: B, sourcePath: otherPath },
    ]);
    const changed = Buffer.from("EDITED TOKEN\n");
    writeFileSync(join(root, movedPath), changed);
    assert.throws(() => view.resolve(reference, read), /evidence-unavailable/u);
    const edit = view.stage(A, sourceDigest(changed));
    assert.deepEqual(view.current(plan(movedPath, sourceDigest(changed)), query).hits, []);
    assert(view.replace(A, edit.generation, read));
    assert.throws(() => view.resolve(reference, deny), /evidence-unavailable/u);
    assert(view.remove(A, edit.generation));
    assert.equal(view.describe(A), null);
    assert.deepEqual(
      view.search(query.term).map((x) => x.sourceId),
      [B],
    );
    assert.equal(view.integrity(), true);
  });
});

test("coordinate policy rejects invalid IDs and paths before reading and retains fixture restrictions", (t) => {
  const { root, db } = context(t);
  const malformed = ["", "g01", A.toUpperCase(), A.replace("4d49", "7d49"), A + "\n", null];
  const paths = [
    "",
    "/a.md",
    "../a.md",
    "a/../b.md",
    "a//b.md",
    "a/./b.md",
    ".obsidian/a.md",
    "a\\b.md",
    "C:/a.md",
    "a\0b.md",
    "a\nb.md",
    "\ud800.md",
    "a.pdf",
    "a".repeat(253) + ".md",
    "a/".repeat(512) + "b.md",
  ];
  withView(persistentMarkdownView(db, "public", { create: true }), (view) => {
    for (const id of malformed)
      assert.throws(() => view.stage(id, revision, MD_PROFILE, firstPath), /invalid-source-id/u);
    assert.throws(() => view.stage(A, revision), /invalid-source-id/u);
    for (const path of paths)
      assert.throws(() => view.stage(A, revision, MD_PROFILE, path), /invalid-source-id/u);
    assert.throws(
      () => view.stage(A, revision, PDF_PROFILE, firstPath),
      /unavailable-extraction-profile/u,
    );
    const { generation } = view.stage(A, revision, MD_PROFILE, firstPath);
    assert(view.replace(A, generation, () => raw));
    for (const path of paths)
      assert.throws(() => view.rename(A, generation, path, deny), /invalid-source-id/u);
    assert.throws(() => view.stage(B, revision, MD_PROFILE, firstPath), /fixture-path-occupied/u);
    assert.throws(() => view.stage(A, revision, MD_PROFILE, otherPath), /fixture-path-mismatch/u);
    assert.throws(() => view.current(plan("../a.md")), /invalid-current-source/u);
    assert.throws(
      () => view.resolve({ ...reference, sourceId: "g01" }, deny),
      /invalid-evidence-reference/u,
    );
    assert.deepEqual(view.search(query.term), [hit]);
  });
  withView(persistentMarkdownView(db, "restricted"), (view) => {
    assert.deepEqual(view.search(query.term), []);
    assert.equal(view.describe(A), null);
    assert.throws(() => view.resolve(reference, deny), /evidence-unavailable/u);
    assert.throws(() => view.stage(A, revision, MD_PROFILE, firstPath), /invalid-markdown-index/u);
  });
  withView(
    persistentFixtureView(join(root, "fixture.sqlite"), "public", { create: true }),
    (view) => {
      assert.throws(() => view.stage(A, revision, MD_PROFILE, "g01"), /invalid-source-id/u);
      assert.throws(() => view.stage("g01", revision, MD_PROFILE, firstPath), /invalid-source-id/u);
      assert.throws(() => view.current(plan()), /invalid-current-source/u);
      assert.throws(() => view.resolve(reference, deny), /invalid-evidence-reference/u);
      const { generation } = view.stage("g01", revision);
      assert(view.replace("g01", generation, () => raw));
      assert.throws(() => view.rename("g01", generation, movedPath, deny), /invalid-source-id/u);
      assert.equal(view.search(query.term)[0].sourceId, "g01");
    },
  );
});

test("flat and nested path validation preserves UTF-8 byte and component boundaries", () => {
  const maxFlat = "é".repeat(126) + ".md";
  const tooWide = "é".repeat(127) + ".md";
  const maxNested = [
    "a".repeat(255),
    "b".repeat(255),
    "c".repeat(255),
    "d".repeat(251),
    "e.md",
  ].join("/");
  assert.equal(Buffer.byteLength(maxFlat), 255);
  assert.equal(Buffer.byteLength(maxNested), 1024);
  for (const coordinates of [MARKDOWN_COORDINATES, MIXED_COORDINATES]) {
    for (const path of [
      maxFlat,
      maxNested,
      "Folder/" + maxFlat,
      "Решение.md",
      "Nested/emoji-😀.md",
    ])
      assert(coordinates.path(path), path);
    for (const path of [
      tooWide,
      "Folder/" + tooWide,
      "a/" + maxNested,
      ".hidden.md",
      "Folder/.hidden.md",
      "/valid.md",
      "Folder//valid.md",
      "Folder/../valid.md",
      "bad\u0085.md",
      "bad\ud800.md",
    ])
      assert.equal(coordinates.path(path), false, path);
  }
  assert(MIXED_COORDINATES.path("Решение.pdf"));
  assert(MIXED_COORDINATES.path("Folder/Решение.docx"));
  assert.equal(MARKDOWN_COORDINATES.path("Решение.pdf"), false);
  assert.equal(MARKDOWN_COORDINATES.path("Folder/Решение.docx"), false);
});

function restrictedContext(t) {
  const { root: cache } = context(t);
  const vault = join(cache, "Vault"),
    source = join(vault, "Work/Ideas");
  mkdirSync(source, { recursive: true, mode: 0o700 });
  const previous = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = cache;
  t.after(() => {
    if (previous === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = previous;
  });
  return { vault, source };
}

function practicalToken(root) {
  const authority = bindNamedPilotAuthority(
    root,
    undefined,
    PRACTICAL_COORDINATES,
    undefined,
    undefined,
    MD_SCALE_PROFILE,
  );
  authority.close();
  return authority.token;
}

function checkWarmReads(t, reader, source, expected) {
  const identities = new Map(
    ["dense.md", "other.md"].map((name) => {
      const { dev, ino } = lstatSync(join(source, name), { bigint: true });
      return [`${dev}:${ino}`, name];
    }),
  );
  const read = fs.readSync;
  const bytes = new Map();
  t.mock.method(fs, "readSync", (fd, ...args) => {
    const { dev, ino } = fstatSync(fd, { bigint: true });
    const name = identities.get(`${dev}:${ino}`);
    const count = read(fd, ...args);
    if (name) bytes.set(name, (bytes.get(name) ?? 0) + count);
    return count;
  });
  syncBuiltinESMExports();
  try {
    for (let i = 0; i < 3; i++) {
      bytes.clear();
      assert.deepEqual(reader.search(query).hits, expected);
      assert.deepEqual([...bytes], [["dense.md", MAX_SOURCE_BYTES + 1]]);
    }
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
}

test("restricted practical dense boundary verifies only the matching original per warm query", async (t) => {
  const { vault, source } = restrictedContext(t);
  const tail = "Привет 😀 TOKEN\nTOKEN";
  const prefix = "x\n".repeat(16382);
  const padding = MAX_SOURCE_BYTES + 1 - Buffer.byteLength(prefix + tail);
  const body = prefix + "x".repeat(padding) + tail;
  assert.equal(Buffer.byteLength(body), 65537);
  writeFileSync(join(source, "dense.md"), body);
  writeFileSync(join(source, "other.md"), "Unrelated admitted material");
  const root = await enableOrdinary(vault, "Work/Ideas", MD_SCALE_PROFILE);
  const receipt = await refreshRestrictedPracticalMarkdown(root, practicalToken(root));
  assert.equal(receipt.summary.outcomes.complete, 2);
  const reader = openRestrictedPracticalMarkdownReader(root, receipt.token);
  try {
    const { hits } = reader.search(query);
    assert.equal(hits.length, 2);
    const last = hits.find((hit) => hit.id === "h16384");
    assert.equal(last.line, 16384);
    assert.equal(last.start, 65532);
    assert.equal(last.end, 65537);
    assert.equal(last.excerpt, "TOKEN");
    const { original } = reader.resolve(evidenceReference(last));
    assert.deepEqual(original.from, { line: 16383, ch: 0 });
    assert.deepEqual(original.to, { line: 16383, ch: 5 });
    checkWarmReads(t, reader, source, hits);
  } finally {
    reader.close();
  }
});

test("explicit practical grant binds only the scale Markdown inventory and rejects the legacy route", async (t) => {
  const { vault, source } = restrictedContext(t);
  await assert.rejects(enableOrdinary(vault, "Work/Ideas", "unknown"), /INVALID_GRANT_PROFILE/);
  const limit = MD_SCALE_DESCRIPTOR.maxBytes;
  const medium = Buffer.alloc(MAX_SOURCE_BYTES + 1, 120);
  const boundary = Buffer.alloc(limit, 120);
  writeFileSync(join(source, "medium.md"), medium);
  writeFileSync(join(source, "boundary.md"), boundary);
  writeFileSync(join(source, "oversize.md"), Buffer.alloc(limit + 1, 120));
  writeFileSync(join(source, "ignored.pdf"), "not admitted");
  const root = await enableOrdinary(vault, "Work/Ideas", MD_SCALE_PROFILE);
  assert.throws(() => readGrant(root), /REVOKED/);
  assert.throws(() => bindNamedPilotAuthority(root));
  const grant = readGrant(root, MD_SCALE_PROFILE);
  assert.equal(grant.profile, MD_SCALE_PROFILE);
  const inventory = ordinaryInventory(grant, true);
  assert.deepEqual([...inventory.files.keys()].sort(), ["boundary.md", "medium.md"]);
  assert.deepEqual([...inventory.oversized.keys()], ["oversize.md"]);
  assert.equal(inventory.excluded, 2);
  assert.equal(inventory.bytes, medium.length + boundary.length);
  assert.equal(inventory.corpusBytes, MAX_CORPUS_BYTES);
  assert.deepEqual(inventory.read("boundary.md", limit), boundary);
  assert.throws(() => inventory.read("ignored.pdf", limit));
  const selected = ordinaryInventory(grant);
  assert.deepEqual(selected.read("medium.md", limit), medium);
  assert.throws(() => selected.read("oversize.md", limit), /evidence-unavailable/);
  assert.throws(() => selected.read("ignored.pdf", limit));
  const bind = (expected) =>
    bindNamedPilotAuthority(
      root,
      expected,
      PRACTICAL_COORDINATES,
      undefined,
      undefined,
      MD_SCALE_PROFILE,
    );
  assert.throws(() => bindNamedPilotAuthority(root, undefined, PRACTICAL_COORDINATES));
  assert.throws(
    () => bindNamedPilotAuthority(root, undefined, true, undefined, undefined, MD_SCALE_PROFILE),
    /INVALID_GRANT_PROFILE/,
  );
  assert.throws(
    () =>
      bindNamedPilotAuthority(
        root,
        undefined,
        PRACTICAL_COORDINATES,
        "perf-storage-01",
        undefined,
        MD_SCALE_PROFILE,
      ),
    /INVALID_GRANT_PROFILE/,
  );
  const authority = bind();
  try {
    assert.equal(authority.scope, "restricted");
    assert.equal(authority.profile, MD_SCALE_PROFILE);
    assert(authority.checkedIndexBytes() > 0);
    assert.throws(() => bind("0".repeat(64)), /REVOKED/);
    assert.throws(
      () => withOrdinaryWriter(root, authority, () => assert.fail("wrong profile")),
      /REVOKED/,
    );
    const asyncAuthority = await bindNamedPilotAuthorityAsync(
      root,
      authority.token,
      PRACTICAL_COORDINATES,
      undefined,
      MD_SCALE_PROFILE,
    );
    try {
      assert.equal(asyncAuthority.token, authority.token);
      await asyncAuthority.verifyAsync();
    } finally {
      asyncAuthority.close();
    }
    writeFileSync(
      join(root, "identity.json"),
      JSON.stringify({ version: 1, sources: [{ id: A, pathKey: "ignored.pdf" }] }),
    );
    assert.throws(() => authority.verify(), /REVOKED/);
    assert.throws(() => bind(), /invalid-markdown-catalog/);
  } finally {
    authority.close();
  }
});

test("restricted practical refuses an identity-bound legacy database before catalogue or evidence changes", async (t) => {
  const { vault, source } = restrictedContext(t);
  const root = await enableOrdinary(vault, "Work/Ideas", MD_SCALE_PROFILE);
  const db = join(root, "index.sqlite");
  const catalog = join(root, "identity.json");
  const legacy = join(vault, "legacy.sqlite");
  withView(persistentMarkdownView(legacy, "restricted", { create: true }), (view) => {
    const { generation } = view.stage(A, revision, MD_PROFILE, otherPath);
    assert(view.replace(A, generation, () => raw));
  });
  // Replace the bytes in place so the original grant still identifies this inode.
  const bytes = readFileSync(legacy);
  writeFileSync(db, bytes);
  const before = readFileSync(catalog);
  writeFileSync(join(source, "new.md"), "TOKEN");
  assert.equal(readGrant(root, MD_SCALE_PROFILE).profile, MD_SCALE_PROFILE);
  const token = practicalToken(root);
  assert.throws(() => openRestrictedPracticalMarkdownReader(root, token), /unrecognized-index/u);
  await assert.rejects(refreshRestrictedPracticalMarkdown(root, token), /unrecognized-index/u);
  assert.deepEqual(readFileSync(catalog), before);
  assert.deepEqual(readFileSync(db), bytes);
  assert.equal(practicalToken(root), token);
});

test("restricted practical selected reads refuse a substituted parent without reading outside", async (t) => {
  const { vault, source } = restrictedContext(t);
  const nested = join(source, "Nested");
  const outside = join(vault, "Outside");
  const key = "Nested/A.md";
  mkdirSync(nested);
  mkdirSync(outside);
  writeFileSync(join(source, key), raw);
  const sentinel = join(outside, "A.md");
  // Identical bytes would pass the revision check if the link were followed.
  writeFileSync(sentinel, raw);
  const root = await enableOrdinary(vault, "Work/Ideas", MD_SCALE_PROFILE);
  const { token } = await refreshRestrictedPracticalMarkdown(root, practicalToken(root));
  const reader = openRestrictedPracticalMarkdownReader(root, token);
  const target = lstatSync(sentinel, { bigint: true });
  const read = fs.readSync;
  let outsideReads = 0;
  try {
    const { hits } = reader.search(query);
    assert.equal(hits.length, 1);
    const ref = evidenceReference(hits[0]);
    renameSync(nested, nested + "-old");
    symlinkSync(outside, nested);
    t.mock.method(fs, "readSync", (fd, ...args) => {
      const stat = fstatSync(fd, { bigint: true });
      if (stat.dev === target.dev && stat.ino === target.ino) outsideReads++;
      return read(fd, ...args);
    });
    syncBuiltinESMExports();
    const unsafe = { code: /^(ENOTDIR|ELOOP)$/u };
    assert.throws(() => reader.resolve(ref), unsafe);
    assert.throws(() => openRestrictedPracticalMarkdownReader(root, token).search(query), unsafe);
    await assert.rejects(refreshSelectedRestrictedPracticalMarkdown(root, [key], token), unsafe);
    assert.equal(outsideReads, 0);
    assert.equal(practicalToken(root), token);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    reader.close();
  }
});

for (const selected of [false, true]) {
  for (const revoked of [false, true]) {
    const change = revoked ? "grant removal" : "original replacement";
    test(`restricted practical ${selected ? "selected" : "full"} publication rolls back on ${change}`, (t) =>
      checkPracticalPublication(t, selected, revoked));
  }
}

async function checkPracticalPublication(t, selected, revoked) {
  const { vault, source } = restrictedContext(t);
  const path = join(source, "Race.md");
  const root = await enableOrdinary(vault, "Work/Ideas", MD_SCALE_PROFILE);
  let token = practicalToken(root);
  if (selected) {
    writeFileSync(path, "PREVIOUS-17");
    token = (await refreshRestrictedPracticalMarkdown(root, token)).token;
  }
  const prepared = "OBSOLETE-17 " + "x".repeat(MAX_SOURCE_BYTES);
  writeFileSync(path, prepared);
  const peer = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
  try {
    const state = peer.prepare("SELECT outcome, detail, generation FROM source");
    const evidence = peer.prepare("SELECT body FROM evidence");
    const statements = Object.getPrototypeOf(state);
    const run = statements.run;
    let claim;
    // Interleave after the real evidence insert while the peer still sees the durable claim.
    t.mock.method(statements, "run", function (...args) {
      const result = run.apply(this, args);
      if (!claim && /\bINSERT\s+INTO\s+evidence\b/iu.test(this.sourceSQL)) {
        claim = state.get();
        assert.match(claim.detail, /fixtureAdmission/u);
        assert.deepEqual(evidence.all(), []);
        if (revoked) rmSync(join(root, "grant.json"));
        else {
          renameSync(path, path + ".old");
          writeFileSync(path, "CURRENT-17");
        }
      }
      return result;
    });
    try {
      const writing = selected
        ? refreshSelectedRestrictedPracticalMarkdown(root, ["Race.md"], token)
        : refreshRestrictedPracticalMarkdown(root, token);
      await assert.rejects(writing, (error) => {
        if (!revoked) return error.message === "fixture-inventory-changed";
        assert.equal(error.code, "FIXTURE_ADMISSION_RECOVERY_REQUIRED");
        assert.equal(error.cause.message, "REVOKED");
        assert.equal(error.generation, claim.generation);
        return true;
      });
    } finally {
      t.mock.restoreAll();
    }
    assert(claim);
    assert.deepEqual(evidence.all(), []);
    assert.equal(state.get().outcome, "pending");
    if (revoked) {
      // The revoked owner cannot clear even its own claim.
      assert.deepEqual(state.get(), claim);
      assert.throws(() => practicalToken(root), { code: "ENOENT" });
      assert.throws(() => openRestrictedPracticalMarkdownReader(root, token), { code: "ENOENT" });
      return;
    }
    assert.equal(state.get().detail, "{}");
    const current = practicalToken(root);
    if (selected) assert.equal(current, token);
    else assert.notEqual(current, token);
    const retry = selected
      ? await refreshSelectedRestrictedPracticalMarkdown(root, ["Race.md"], current)
      : await refreshRestrictedPracticalMarkdown(root, current);
    assert.equal(retry.changes.processed, 1);
    assert.equal(state.get().outcome, "complete");
    assert.deepEqual(
      evidence.all().map((row) => row.body),
      ["CURRENT-17"],
    );
    const reader = openRestrictedPracticalMarkdownReader(root, selected ? current : retry.token);
    try {
      assert.deepEqual(reader.search({ ...query, term: "OBSOLETE-17" }).hits, []);
      assert.equal(reader.search({ ...query, term: "CURRENT-17" }).hits.length, 1);
    } finally {
      reader.close();
    }
  } finally {
    peer.close();
  }
}

test("restricted practical full reconciliation retains one owner and rotates the catalogue before publication", async (t) => {
  const { vault, source } = restrictedContext(t);
  const name = "large.md";
  const raw = Buffer.from(("x".repeat(511) + "\n").repeat(150) + "LATE-17\n");
  writeFileSync(join(source, name), raw);
  writeFileSync(join(source, "too-big.md"), Buffer.alloc(MD_SCALE_DESCRIPTOR.maxBytes + 1, 120));
  writeFileSync(join(source, "not-admitted.pdf"), "not admitted");
  const root = await enableOrdinary(vault, "Work/Ideas", MD_SCALE_PROFILE);
  const bind = (expected) =>
    bindNamedPilotAuthority(
      root,
      expected,
      PRACTICAL_COORDINATES,
      undefined,
      undefined,
      MD_SCALE_PROFILE,
    );
  const initial = bind();
  const token = initial.token;
  initial.close();
  await assert.rejects(async () => refreshRestrictedPracticalMarkdown(root, undefined), /REVOKED/);
  const request = { op: "reconcile", token };
  assert.throws(() => executeMarkdownMaintenance(root, request), /REVOKED/);
  await assert.rejects(
    executeRestrictedPracticalMaintenance(root, { ...request, profile: MD_SCALE_PROFILE }),
    /BAD_REQUEST/,
  );
  await assert.rejects(
    executeRestrictedPracticalMaintenance(root, { op: "selected", token, paths: ["ignored.pdf"] }),
    /BAD_REQUEST/,
  );
  const running = refreshRestrictedPracticalMarkdown(root, token);
  await assert.rejects(refreshRestrictedPracticalMarkdown(root, token), /candidate-writer-busy/);
  const first = await running;
  assert.equal(first.changes.processed, 1);
  assert.equal(first.oversized, 1);
  assert.notEqual(first.token, token);
  assert.throws(() => bind(token), /REVOKED/);
  assert.throws(() => openPracticalNamedReader(root, first.token));
  assert.throws(() => openRestrictedPracticalMarkdownReader(root, token), /REVOKED/);
  const reader = openRestrictedPracticalMarkdownReader(root, first.token);
  const lateQuery = { term: "LATE-17", predicate: null, limit: 5 };
  try {
    assert.throws(() => reader.search(lateQuery, "strict"), /invalid-query/);
    const result = reader.search(lateQuery);
    assert.equal(result.hits.length, 1);
    assert.equal(result.completeWithinPlan, false);
    const hit = result.hits[0];
    assert.equal(hit.start, 512 * 150);
    const ref = evidenceReference(hit);
    const original = reader.resolve(ref).original;
    assert.equal(original.path, name);
    assert.equal(original.profile, MD_SCALE_PROFILE);
    assert.deepEqual(original.from, { line: 150, ch: 0 });
    // External unrelated changes do not force a full-source observation.
    writeFileSync(join(source, "unindexed.md"), "LATE-17");
    assert.equal(reader.search(lateQuery).hits.length, 1);
    rmSync(join(source, "unindexed.md"));
    writeFileSync(join(source, name), Buffer.from("changed original"));
    assert.equal(reader.search(lateQuery).hits.length, 0);
    assert.throws(() => reader.resolve(ref), /evidence-unavailable|revision-mismatch/);
    writeFileSync(join(source, name), raw);
  } finally {
    reader.close();
  }
  const peer = new DatabaseSync(join(root, "index.sqlite"), { readOnly: true });
  try {
    assert.deepEqual(
      { ...peer.prepare("SELECT path_key, scope, profile, outcome, bytes FROM source").get() },
      {
        path_key: name,
        scope: "restricted",
        profile: MD_SCALE_PROFILE,
        outcome: "complete",
        bytes: raw.length,
      },
    );
    assert.equal(
      peer.prepare("SELECT count(*) AS total FROM evidence WHERE body='LATE-17'").get().total,
      1,
    );
    const edited = Buffer.concat([raw, Buffer.from("SELECTED-18\n")]);
    writeFileSync(join(source, name), edited);
    const selectedRequest = { op: "selected", token: first.token, paths: [name] };
    const selected = await executeRestrictedPracticalMaintenance(root, selectedRequest);
    assert(validMaintenanceReply(selected, selectedRequest, true));
    assert.equal(selected.result.status, "updated");
    assert.equal(selected.result.changes.processed, 1);
    assert.equal(
      peer.prepare("SELECT count(*) AS total FROM evidence WHERE body='SELECTED-18'").get().total,
      1,
    );
    assert.equal(
      (await refreshSelectedRestrictedPracticalMarkdown(root, ["new.md"], first.token)).status,
      "reconciliation-required",
    );
    await assert.rejects(
      refreshSelectedRestrictedPracticalMarkdown(root, ["not-admitted.pdf"], first.token),
      /invalid-refresh-hints/,
    );
    writeFileSync(join(source, name), Buffer.alloc(MD_SCALE_DESCRIPTOR.maxBytes + 1, 120));
    assert.equal(
      (await refreshSelectedRestrictedPracticalMarkdown(root, [name], first.token)).status,
      "reconciliation-required",
    );
    const next = await refreshRestrictedPracticalMarkdown(root, first.token);
    assert.equal(next.oversized, 2);
    assert.equal(next.changes.removed, 1);
    assert.equal(peer.prepare("SELECT count(*) AS total FROM source").get().total, 0);
    assert.equal(peer.prepare("SELECT count(*) AS total FROM evidence").get().total, 0);
    writeFileSync(join(source, name), raw);
    const reconcile = { op: "reconcile", token: next.token };
    const restored = await executeRestrictedPracticalMaintenance(root, reconcile);
    assert(validMaintenanceReply(restored, reconcile, true));
    assert.notEqual(restored.token, next.token);
    assert.equal(restored.result.outcomes.complete, 1);
    assert.equal(restored.result.oversized, 1);
    assert.equal(
      peer.prepare("SELECT count(*) AS total FROM evidence WHERE body='LATE-17'").get().total,
      1,
    );
  } finally {
    peer.close();
  }
});

test("restricted practical full and selected staging batch preserve individual publication", async (t) => {
  const { vault, source } = restrictedContext(t);
  const keys = Array.from({ length: 16 }, (_, i) => `Note${i}.md`);
  let writes = 0;
  const exec = DatabaseSync.prototype.exec;
  t.mock.method(DatabaseSync.prototype, "exec", function (sql) {
    if (sql === "BEGIN IMMEDIATE" && this.location("main")?.endsWith("/index.sqlite")) writes++;
    return exec.call(this, sql);
  });
  const put = (prefix) => {
    keys.forEach((key, i) => {
      const tail = `\n${prefix}MARKER${i}\n`;
      writeFileSync(join(source, key), "x".repeat(49152 - tail.length) + tail);
    });
  };
  put("OLD");
  const root = await enableOrdinary(vault, "Work/Ideas", MD_SCALE_PROFILE);
  const initialToken = practicalToken(root);
  writes = 0;
  const { token } = await refreshRestrictedPracticalMarkdown(root, initialToken);
  assert.equal(writes, 33); // one stage group + 16 claims + 16 publications
  put("NEW");
  writes = 0;
  const selected = await refreshSelectedRestrictedPracticalMarkdown(root, keys, token);
  assert.equal(selected.status, "updated");
  assert.equal(selected.changes.processed, 16);
  assert.equal(writes, 33);
  const reader = openRestrictedPracticalMarkdownReader(root, token);
  try {
    for (let i = 0; i < keys.length; i++) {
      assert.equal(reader.search({ ...query, term: "OLDMARKER" + i }).hits.length, 0);
      assert.equal(reader.search({ ...query, term: "NEWMARKER" + i }).hits.length, 1);
    }
  } finally {
    reader.close();
  }
});

test("restricted practical staging group rejects foreign profile and rolls back on late revoke", (t) => {
  const { db } = context(t);
  let revoked = false;
  const peer = new DatabaseSync(":memory:");
  const statements = Object.getPrototypeOf(peer.prepare("SELECT 1"));
  peer.close();
  const run = statements.run;
  let inserted = 0;
  t.mock.method(statements, "run", function (...args) {
    const result = run.apply(this, args);
    if (/\bINSERT\s+INTO\s+source\b/iu.test(this.sourceSQL) && ++inserted === 2) revoked = true;
    return result;
  });
  const verifyWrite = () => {
    if (revoked) throw Error("REVOKED");
  };
  const entry = { id: A, revision, pathKey: firstPath, profile: MD_SCALE_PROFILE };
  const second = { ...entry, id: B, pathKey: otherPath };
  withView(persistentPracticalView(db, "restricted", { create: true, verifyWrite }), (view) => {
    assert.throws(
      () => view.stageMixedMany([entry, { ...second, profile: PDF_PROFILE }]),
      /unavailable-extraction-profile/u,
    );
    assert.equal(inserted, 0);
    assert.throws(() => view.stageMixedMany([entry, second]), /REVOKED/u);
    assert.equal(inserted, 2);
    revoked = false;
    assert.deepEqual(view.indexedSources(), []);
  });
  withView(persistentPracticalView(context(t).db, "public", { create: true }), (view) => {
    assert.equal(view.stageMixedMany, undefined);
  });
});
