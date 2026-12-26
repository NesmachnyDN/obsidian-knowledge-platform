import { lstatSync, realpathSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, isAbsolute } from "node:path";
import { sourceDigest } from "../../core/source-primitives.mjs";
import { MARKDOWN_COORDINATES } from "../../core/source-coordinates.mjs";
import { exact } from "../../core/evidence-shape.mjs";
import { readInventoryFile } from "../fixture-inventory.mjs";

export function ordinaryRoot(root) {
  return (
    typeof root === "string" &&
    isAbsolute(root) &&
    resolve(root) === root &&
    /\/okp-basic-search\/[a-f0-9]{64}$/u.test(root)
  );
}

export function cacheRoot(vault) {
  const base = process.env.XDG_CACHE_HOME || join(process.env.HOME, ".cache");
  const root = join(base, "okp-basic-search", sourceDigest(vault));
  if (resolve(base) !== base || !isAbsolute(base)) throw Error("INVALID_CACHE");
  checkCache(root, vault);
  return root;
}

function checkCache(root, vault) {
  if (
    !ordinaryRoot(root) ||
    !isAbsolute(vault) ||
    resolve(vault) !== vault ||
    root !== join(dirname(root), sourceDigest(vault)) ||
    root.startsWith(vault + "/") ||
    vault.startsWith(dirname(root) + "/") ||
    vault === "/" ||
    vault === dirname(root)
  )
    throw Error("INVALID_CACHE");
}

function identity(stat) {
  return String(stat.dev) + ":" + String(stat.ino);
}

function directory(path, privateCache = false) {
  const stat = lstatSync(path, { bigint: true });
  if (
    !stat.isDirectory() ||
    realpathSync(path) !== path ||
    (privateCache && (stat.uid !== BigInt(process.getuid()) || (stat.mode & 0o777n) !== 0o700n))
  )
    throw Error("INVALID_DIRECTORY");
  return identity(stat);
}

function selectedDirectory(vault, subtree) {
  if (
    typeof subtree !== "string" ||
    !MARKDOWN_COORDINATES.path(subtree + "/x.md") ||
    subtree.split("/").length > 32
  )
    throw Error("INVALID_SELECTION");
  return directory(join(vault, subtree));
}

function selection(root, vault, subtree) {
  checkCache(root, vault);
  return {
    vault,
    subtree,
    vaultId: directory(vault),
    sourceId: selectedDirectory(vault, subtree),
    parentId: directory(dirname(root), true),
    cacheId: directory(root, true),
  };
}

export function readGrant(root) {
  if (!ordinaryRoot(root)) throw Error("INVALID_CACHE");
  directory(dirname(root), true);
  directory(root, true);
  const path = join(root, "grant.json");
  const device = lstatSync(root, { bigint: true }).dev;
  const { bytes, stat } = readInventoryFile(path, device, 8192);
  if (stat.uid !== BigInt(process.getuid()) || (stat.mode & 0o777n) !== 0o600n)
    throw Error("INVALID_GRANT");
  const grant = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  const expected = selection(root, grant.vault, grant.subtree);
  if (
    !exact(grant, [...Object.keys(expected), "dbId"]) ||
    Object.keys(expected).some((key) => expected[key] !== grant[key]) ||
    grant.dbId !== identity(lstatSync(join(root, "index.sqlite"), { bigint: true }))
  )
    throw Error("REVOKED");
  return {
    vault: grant.vault,
    subtree: grant.subtree,
    sources: join(grant.vault, grant.subtree),
    stamp: sourceDigest(
      JSON.stringify([identity(stat), String(stat.ctimeNs), sourceDigest(bytes)]),
    ),
  };
}

// The trusted local setup command creates an empty restricted index before
// publishing the grant. Existing cache state is never adopted or overwritten.
export async function enableOrdinary(vault, subtree) {
  const root = cacheRoot(vault);
  directory(vault);
  selectedDirectory(vault, subtree);
  directory(dirname(dirname(root)));
  const parent = dirname(root);
  try {
    mkdirSync(parent, { mode: 0o700 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  directory(parent, true);
  mkdirSync(root, { mode: 0o700 });
  const grant = selection(root, vault, subtree);
  const { persistentMarkdownView } = await import("../../core/fixture-lifecycle.mjs");
  const { saveCatalog } = await import("./markdown-catalog.mjs");
  const db = join(root, "index.sqlite");
  persistentMarkdownView(db, "restricted", { create: true }).close();
  saveCatalog(join(root, "identity.json"), []);
  grant.dbId = identity(lstatSync(db, { bigint: true }));
  writeFileSync(join(root, "grant.json"), JSON.stringify(grant), { flag: "wx", mode: 0o600 });
  return root;
}
