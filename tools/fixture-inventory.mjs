// Owned flat Linux synthetic fixture inventory; the external catalog is the
// authority for logical identity and scope, never a path/hash inference.
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  opendirSync,
  readlinkSync,
  realpathSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { exact } from "../core/evidence-shape.mjs";
import { sourceProfile } from "../core/extraction-profile.mjs";
import { isFixtureId } from "../core/source-coordinates.mjs";
import {
  MAX_CORPUS_BYTES,
  MAX_SOURCES,
  MAX_SOURCE_BYTES,
  sourceDigest,
} from "../core/source-primitives.mjs";
import {
  digestFixtureFile,
  digestFixtureFileAsync,
  readFixtureFile,
} from "./internal/fixture-file.mjs";

// Resolve afresh at every fence. Compare bytes so invalid UTF-8 in a link
// target cannot alias a literal replacement character in the grant.
export function canonicalCoordinate(path) {
  return (
    path.isWellFormed() &&
    realpathSync.native(path, { encoding: "buffer" }).equals(Buffer.from(path))
  );
}

export function fixtureProfile(extension, mixed = false) {
  if (typeof mixed !== "boolean") throw Error("invalid-fixture-mode");
  // Keep the flat fixture contract exact (not a general filename).
  return [".md", ".pdf", ".docx"].includes(extension) ? sourceProfile(extension, mixed) : null;
}

export function scopedCatalog(catalog, scope, mixed = false) {
  fixtureProfile(".md", mixed);
  if (
    !["public", "restricted"].includes(scope) ||
    !Array.isArray(catalog) ||
    catalog.length > MAX_SOURCES
  )
    throw Error("invalid-fixture-catalog");
  const ids = new Set(),
    paths = new Set(),
    admitted = new Map();
  for (const entry of catalog) {
    if (
      !exact(entry, ["id", "pathKey", "scope", "extension"]) ||
      !isFixtureId(entry.id) ||
      !isFixtureId(entry.pathKey) ||
      !["public", "restricted"].includes(entry.scope) ||
      typeof entry.extension !== "string" ||
      !/^\.[a-z0-9]{1,8}$/u.test(entry.extension) ||
      ids.has(entry.id) ||
      paths.has(entry.pathKey)
    )
      throw Error("invalid-fixture-catalog");
    ids.add(entry.id);
    paths.add(entry.pathKey);
    if (entry.scope === scope) admitted.set(entry.pathKey + entry.extension, { ...entry });
  }
  return admitted;
}

const STAMP_KEYS = ["dev", "ino", "mode", "nlink", "size", "mtimeNs", "ctimeNs"];

function sameStat(a, b) {
  return STAMP_KEYS.every((key) => a[key] === b[key]);
}

// Opaque bounded transport proof of the exact descriptor-bound observation.
export function inventoryStamp(stat) {
  return sourceDigest(JSON.stringify(STAMP_KEYS.map((key) => String(stat[key]))));
}

export function unchanged(expected, actual) {
  if (!sameStat(expected, actual)) throw Error("fixture-inventory-changed");
}

// Only retire the still-owned single-link staging inode. Keep its descriptor
// live until cleanup completes; a replaced/absent name is not ours to unlink.
export function closeTemporaryPublication(file, temporary, published, syncParent = () => {}) {
  try {
    if (published) return;
    const owned = fstatSync(file, { bigint: true });
    let named;
    try {
      named = lstatSync(temporary, { bigint: true });
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    if (
      owned.isFile() &&
      owned.nlink === 1n &&
      named.isFile() &&
      owned.dev === named.dev &&
      owned.ino === named.ino
    ) {
      unlinkSync(temporary);
      syncParent();
    }
  } finally {
    closeSync(file);
  }
}

function entries(root, admitted) {
  const seen = new Set();
  let total = 0,
    excluded = 0;
  const dir = opendirSync(root);
  try {
    for (;;) {
      const entry = dir.readSync();
      if (!entry) break;
      if (++total > MAX_SOURCES) throw Error("source-count-limit");
      if (admitted.has(entry.name)) seen.add(entry.name);
      else excluded++;
    }
  } finally {
    dir.closeSync();
  }
  if (admitted.size + excluded > MAX_SOURCES) throw Error("source-count-limit");
  return { seen, excluded };
}

// Shared bounded original-file read and descriptor identity check. The caller
// binds the trusted directory and admitted filename before invoking this helper.
function inventoryFile(path, device, maxBytes) {
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isFile() || stat.nlink !== 1n || stat.dev !== device)
    throw Error("invalid-fixture-file");
  // The admitted size is also a read ceiling: avoid allocating the full
  // profile limit for every small note, and refuse growth before disclosure.
  const limit = Math.min(maxBytes, Number(stat.size));
  return { stat, limit, verify: (actual) => unchanged(stat, actual) };
}

function finishInventoryFile(path, stat, { length, ...result }) {
  unchanged(stat, lstatSync(path, { bigint: true }));
  if (BigInt(length) !== stat.size) throw Error("fixture-inventory-changed");
  return { ...result, stat };
}

function inventoryReadFailed(error) {
  // Only after initial admission: a missing path is a changed inventory.
  if (error.code === "ENOENT") throw Error("fixture-inventory-changed");
  throw error;
}

function checkedInventoryFile(path, device, maxBytes, read, skipAbove, reuse) {
  const { stat, limit, verify } = inventoryFile(path, device, maxBytes);
  // Ordinary discovery may explicitly omit an observed oversized source.
  // Its owner must recheck this exact stamp before reporting the exclusion.
  if (skipAbove !== undefined && stat.size > BigInt(skipAbove)) return { stat, oversized: true };
  const cached = reuse?.(stat);
  if (cached !== undefined) {
    if (typeof cached !== "string" || !/^[0-9a-f]{64}$/u.test(cached))
      throw Error("invalid-discovery-checkpoint");
    unchanged(stat, lstatSync(path, { bigint: true }));
    return { stat, digest: cached, reused: true };
  }
  try {
    return finishInventoryFile(path, stat, read(path, limit, verify));
  } catch (error) {
    inventoryReadFailed(error);
  }
}

export function readInventoryFile(path, device, maxBytes, skipAbove) {
  return checkedInventoryFile(
    path,
    device,
    maxBytes,
    (file, max, verify) => {
      const bytes = readFixtureFile(file, max, verify);
      return { bytes, length: bytes.length };
    },
    skipAbove,
  );
}

export function digestInventoryFile(path, device, maxBytes, skipAbove, reuse) {
  return checkedInventoryFile(path, device, maxBytes, digestFixtureFile, skipAbove, reuse);
}

// A trusted synchronous observer consumes the same bounded digest chunks.
// Chunks are borrowed only during the callback; no bytes may be retained.
export function visitInventoryFile(path, device, maxBytes, visit) {
  return checkedInventoryFile(path, device, maxBytes, (file, max, verify) =>
    digestFixtureFile(file, max, verify, visit),
  );
}

export async function digestInventoryFileAsync(
  path,
  device,
  maxBytes,
  collectBytes = false,
  visit,
) {
  const { stat, limit, verify } = inventoryFile(path, device, maxBytes);
  try {
    return finishInventoryFile(
      path,
      stat,
      await digestFixtureFileAsync(path, limit, verify, collectBytes, visit),
    );
  } catch (error) {
    inventoryReadFailed(error);
  }
}

function observe(root, rootStat, admitted, mixed) {
  const { seen, excluded } = entries(root, admitted);
  const proofs = new Map();
  let total = 0;
  const sources = [];
  for (const [name, entry] of admitted) {
    const profile = fixtureProfile(entry.extension, mixed);
    let revision = null;
    if (profile !== null && seen.has(name)) {
      const path = join(root, name);
      const { digest, stat } = digestInventoryFile(
        path,
        rootStat.dev,
        Math.min(MAX_SOURCE_BYTES, MAX_CORPUS_BYTES - total),
      );
      total += Number(stat.size);
      revision = digest;
      proofs.set(path, stat);
    }
    sources.push({ id: entry.id, pathKey: entry.pathKey, revision, profile });
  }
  return { plan: { sources, excluded }, proofs, membership: { seen, excluded } };
}

// Synchronous observer and consumer; final recheck before any result is returned.
// This is not an atomic snapshot against a hostile concurrent filesystem writer.
export function withFixturePlan(directory, scope, catalog, consume, mixed = false) {
  const admitted = scopedCatalog(catalog, scope, mixed);
  const canonical = realpathSync(directory);
  const fd = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const root = "/proc/self/fd/" + fd;
    const stat = fstatSync(fd, { bigint: true });
    function verifyRoot() {
      if (readlinkSync(root) !== canonical || realpathSync(directory) !== canonical)
        throw Error("fixture-inventory-changed");
      unchanged(stat, fstatSync(fd, { bigint: true }));
      unchanged(stat, lstatSync(canonical, { bigint: true }));
    }
    verifyRoot();
    const { plan, proofs, membership } = observe(root, stat, admitted, mixed);
    verifyRoot();
    const result = consume(plan);
    // Directory timestamps can have insufficient granularity for rapid changes.
    // Recheck the observable membership and excluded count without rereading content.
    if (!isDeepStrictEqual(entries(root, admitted), membership))
      throw Error("fixture-inventory-changed");
    for (const [path, proof] of proofs) unchanged(proof, lstatSync(path, { bigint: true }));
    verifyRoot();
    return result;
  } finally {
    closeSync(fd);
  }
}
