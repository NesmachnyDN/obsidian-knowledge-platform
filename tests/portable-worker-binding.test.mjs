import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { admitExecutable } from "../tools/internal/portable-executable.mjs";
import * as portableWorker from "../tools/internal/portable-worker.mjs";
const { admitPortableWorker, checkPortableWorker } = portableWorker;
import {
  bindPortableMarkdownPilot,
  bindPortableNamedMixedPilot,
} from "../tools/internal/portable-markdown-pilot.mjs";
import {
  startPortableMarkdownFixture,
  startPortableNamedMixedFixture,
} from "../tools/internal/named-pilot-reader.mjs";
import { bindPortableMarkdownMaintenance } from "../tools/internal/markdown-maintenance.mjs";

const bytes = Buffer.from("synthetic executable identity, never executed");
const digest = createHash("sha256").update(bytes).digest("hex");
const root = "/tmp/okp-markdown-pilot-Portable";

function fixture(t) {
  const directory = mkdtempSync("/tmp/okp-executable-");
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "node");
  writeFileSync(path, bytes, { mode: 0o500 });
  return { directory, path };
}

test("bounded executable admission checks exact bytes and rejects unsafe coordinates", async (t) => {
  const { directory, path } = fixture(t);
  const verify = await admitExecutable(path, digest);
  verify();
  await assert.rejects(admitExecutable(path, "0".repeat(64)), /INCOMPATIBLE/u);
  await assert.rejects(admitExecutable(join(directory, "missing"), digest), /INCOMPATIBLE/u);
  const symlink = join(directory, "symlink");
  symlinkSync(path, symlink);
  await assert.rejects(admitExecutable(symlink, digest), /INCOMPATIBLE/u);
  const hardlink = join(directory, "hardlink");
  linkSync(path, hardlink);
  await assert.rejects(admitExecutable(path, digest), /INCOMPATIBLE/u);
  rmSync(hardlink);
  const folder = join(directory, "folder");
  mkdirSync(folder);
  await assert.rejects(admitExecutable(folder, digest), /INCOMPATIBLE/u);
});

test("permissions, empty and oversized files fail closed", async (t) => {
  const { path } = fixture(t);
  for (const mode of [0o700, 0o400, 0o4500]) {
    chmodSync(path, mode);
    await assert.rejects(admitExecutable(path, digest), /INCOMPATIBLE/u);
  }
  chmodSync(path, 0o600);
  truncateSync(path, 0);
  chmodSync(path, 0o500);
  await assert.rejects(admitExecutable(path, digest), /INCOMPATIBLE/u);
  chmodSync(path, 0o600);
  truncateSync(path, 128 * 1024 * 1024 + 1);
  chmodSync(path, 0o500);
  await assert.rejects(admitExecutable(path, digest), /INCOMPATIBLE/u);
});

test(
  "nonroot owner cannot execute using another permission class",
  { skip: process.getuid() === 0 },
  async (t) => {
    const { path } = fixture(t);
    chmodSync(path, 0o454);
    await assert.rejects(admitExecutable(path, digest), /INCOMPATIBLE/u);
    chmodSync(path, 0o500);
    const verify = await admitExecutable(path, digest);
    verify();
    chmodSync(path, 0o454);
    assert.throws(verify, /INCOMPATIBLE/u);
    chmodSync(path, 0o500);
    assert.throws(verify, /INCOMPATIBLE/u);
  },
);

test("portable runtime exposes no unmanaged maintenance launcher", () => {
  assert.deepEqual(Object.keys(portableWorker).sort(), [
    "PORTABLE_NODE_SHA256",
    "admitPortableWorker",
    "checkPortableWorker",
    "spawnPortableNamedMixedReader",
    "spawnPortableReader",
    "spawnPortableRestrictedPracticalReader",
  ]);
});

test("admitted identity retires permanently after replacement", async (t) => {
  const { directory, path } = fixture(t);
  const verify = await admitExecutable(path, digest);
  const original = join(directory, "old");
  renameSync(path, original);
  copyFileSync(original, path);
  assert.throws(verify, /INCOMPATIBLE/u);
  rmSync(path);
  renameSync(original, path);
  assert.throws(verify, /INCOMPATIBLE/u);
});

test("invalid roots and forged portable capabilities do not launch anything", async () => {
  await assert.rejects(admitPortableWorker("/tmp"), /BAD_REQUEST/u);
  await assert.rejects(bindPortableMarkdownPilot("/tmp"), /BAD_REQUEST/u);
  await assert.rejects(
    bindPortableNamedMixedPilot("/tmp", () => {}),
    /BAD_REQUEST/u,
  );
  await assert.rejects(bindPortableNamedMixedPilot(root, null), /BAD_REQUEST/u);
  for (const mode of [false, true, "candidate-v8"])
    await assert.rejects(
      bindPortableNamedMixedPilot(root, () => {}, mode, "a".repeat(64)),
      /BAD_REQUEST/u,
    );
  for (const ticket of [undefined, {}, Object.freeze({})]) {
    assert.throws(() => checkPortableWorker(ticket, root), /INCOMPATIBLE/u);
    assert.throws(
      () => portableWorker.spawnPortableRestrictedPracticalReader(ticket, root, "a".repeat(64)),
      /BAD_REQUEST/u,
    );
    assert.throws(
      () =>
        portableWorker.spawnPortableRestrictedPracticalReader(
          ticket,
          "/tmp/okp-basic-search/" + "a".repeat(64),
          "a".repeat(64),
        ),
      /INCOMPATIBLE/u,
    );
    await assert.rejects(startPortableMarkdownFixture(root, ticket), /INCOMPATIBLE/u);
    await assert.rejects(startPortableNamedMixedFixture(root, ticket), /INCOMPATIBLE/u);
    await assert.rejects(
      startPortableMarkdownFixture(root, ticket, "a".repeat(64), "named-mixed"),
      /BAD_REQUEST/u,
    );
    await assert.rejects(bindPortableMarkdownMaintenance(root, ticket), /INCOMPATIBLE/u);
  }
});
