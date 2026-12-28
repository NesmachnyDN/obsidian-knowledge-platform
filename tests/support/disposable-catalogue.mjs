import assert from "node:assert/strict";
import { lstatSync, realpathSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { cacheRoot, readGrant } from "../../tools/internal/ordinary-grant.mjs";
import { COPIED_CORPUS_PROFILE } from "../../core/source-coordinates.mjs";
import { sourceDigest } from "../../core/source-primitives.mjs";
const source = "/pilot/Copy/Notes";

// This destructive regression has a separate, deliberately provisioned
// disposable cache. A receipt is not authorization to write to its path.
export function mutationTarget(receipt) {
  const { root } = JSON.parse(receipt);
  assert.equal(root, join("/pilot/cache/okp-basic-search", sourceDigest("/pilot/Copy")));
  assert.equal(process.env.OKP_COPIED_CATALOGUE_MUTATION_SMOKE, "1");
  assert.equal(process.env.XDG_CACHE_HOME, "/pilot/cache");
  assert.equal(root, cacheRoot("/pilot/Copy"));
  assert.equal(realpathSync(root), root);
  const identity = lstatSync(root, { bigint: true });
  assert.ok(identity.isDirectory());
  assert.equal(identity.uid, BigInt(process.getuid()));
  assert.equal(identity.mode & 0o777n, 0o700n);
  const marker = "/pilot/control/disposable-catalogue.json";
  const mark = lstatSync(marker, { bigint: true });
  assert.ok(mark.isFile() && mark.nlink === 1n);
  assert.equal(realpathSync(marker), marker);
  assert.equal(mark.uid, BigInt(process.getuid()));
  assert.equal(mark.mode & 0o777n, 0o600n);
  assert.deepEqual(JSON.parse(readFileSync(marker)), {
    scope: "synthetic-catalogue-mutation-only",
    root,
    identity: String(identity.dev) + ":" + String(identity.ino),
  });
  const grant = readGrant(root, COPIED_CORPUS_PROFILE);
  assert.equal(grant.vault, "/pilot/Copy");
  assert.equal(grant.sources, source);
  const catalogue = join(root, "identity.json");
  const file = lstatSync(catalogue, { bigint: true });
  assert.ok(file.isFile() && file.nlink === 1n && file.dev === identity.dev);
  assert.equal(realpathSync(catalogue), catalogue);
  assert.equal(file.uid, BigInt(process.getuid()));
  return { root, catalogue, file };
}

export function replaceDisposableCatalogue(receipt, original) {
  const { root, catalogue, file } = mutationTarget(receipt);
  const replacement = join(root, "identity.json.replacement");
  writeFileSync(replacement, original, { flag: "wx", mode: 0o600 });
  const verified = mutationTarget(receipt);
  assert.equal(verified.file.ino, file.ino);
  assert.equal(verified.file.dev, file.dev);
  renameSync(replacement, catalogue);
}
