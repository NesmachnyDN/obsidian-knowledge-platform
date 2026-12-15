import { lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { checkedFixtureRoot, checkedMixedResult, exact } from "../fixture-child-protocol.mjs";
import { scopedCatalog, withFixturePlan } from "../fixture-inventory.mjs";
import { readFixtureFile } from "../fixture-search.mjs";
import { bindOriginalResolver } from "../../core/original-resolver.mjs";
import { lexicalReader, sourceDigest } from "../../core/lexical.mjs";
import { bindCurrentCoverage } from "../../core/current-coverage.mjs";
import { bindStorage, openLexicalStorage } from "../../core/storage/lexical-storage.mjs";
import { bindFixtureWriter } from "../../core/storage/shared-fixture-binding.mjs";

const MAX_CATALOG_BYTES = 16 * 1024;
const MAX_CATALOG = 100;

function identity(path, directory = false, immutable = false) {
  const stat = lstatSync(path, { bigint: true });
  if (
    realpathSync(path) !== path ||
    (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1n)
  )
    throw Error("BAD_REQUEST");
  return [stat.dev, stat.ino, ...(immutable ? [stat.size, stat.mtimeNs, stat.ctimeNs] : [])].join(
    ":",
  );
}

export function currentFixtureBinding(root, scope, expected, mixed = false) {
  checkedFixtureRoot(root);
  const sources = join(root, "sources"),
    db = join(root, "index.sqlite"),
    manifest = join(root, "catalog.json");
  const coordinates = () => [
    identity(root, true),
    identity(sources, true),
    identity(db),
    identity(manifest, false, true),
  ];
  const before = coordinates();
  const raw = readFixtureFile(manifest, MAX_CATALOG_BYTES);
  const digest = sourceDigest(raw);
  const token = sourceDigest(JSON.stringify([scope, before, digest, ...(mixed ? ["mixed"] : [])]));
  const input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  if (
    !exact(input, ["catalog"]) ||
    !Array.isArray(input.catalog) ||
    input.catalog.length > MAX_CATALOG
  )
    throw Error("BAD_REQUEST");
  const admitted = scopedCatalog(input.catalog, scope, mixed);
  function verify() {
    if (
      JSON.stringify(coordinates()) !== JSON.stringify(before) ||
      sourceDigest(readFixtureFile(manifest, MAX_CATALOG_BYTES)) !== digest ||
      JSON.stringify(coordinates()) !== JSON.stringify(before)
    )
      throw Error("REVOKED");
  }
  verify();
  if (expected !== undefined && token !== expected) throw Error("REVOKED");
  return { sources, db, catalog: input.catalog, admitted, scope, token, verify, mixed };
}

export function openObservedFixture(binding) {
  binding.verify();
  const db = openLexicalStorage(binding.db, false, { readOnly: true });
  try {
    bindFixtureWriter(db, binding.scope, false, undefined);
    if (db.prepare("PRAGMA journal_mode").get().journal_mode !== "wal") throw Error("BAD_REQUEST");
    const storage = bindStorage(db);
    const current = bindCurrentCoverage(db, storage, binding.scope, false);
    const resolve = binding.mixed
      ? bindOriginalResolver(
          db,
          storage,
          lexicalReader(storage, (entry) => entry.scope === binding.scope),
          false,
        )
      : undefined;
    binding.verify();
    return {
      ...(binding.mixed ? { resolve } : {}),
      search(term, predicate, limit) {
        binding.verify();
        const result = withFixturePlan(
          binding.sources,
          binding.scope,
          binding.catalog,
          (plan) => current(plan, { term, predicate, limit }),
          binding.mixed,
        );
        binding.verify();
        return binding.mixed ? checkedMixedResult(result) : result;
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
