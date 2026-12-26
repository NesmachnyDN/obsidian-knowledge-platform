import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  opendirSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, isAbsolute } from "node:path";
import {
  MAX_CORPUS_BYTES,
  MAX_NAMED_ENTRIES,
  MAX_SOURCES,
  MAX_SOURCE_BYTES,
  sourceDigest,
} from "../../core/source-primitives.mjs";
import { MARKDOWN_COORDINATES } from "../../core/source-coordinates.mjs";
import {
  MD_PROFILE,
  MD_SCALE_PROFILE,
  MD_SCALE_DESCRIPTOR,
} from "../../core/extraction-profile.mjs";
import { exact } from "../../core/evidence-shape.mjs";
import { digestInventoryFile, readInventoryFile, unchanged } from "../fixture-inventory.mjs";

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

function profileLimit(profile) {
  if (profile === MD_PROFILE) return MAX_SOURCE_BYTES;
  if (profile === MD_SCALE_PROFILE) return MD_SCALE_DESCRIPTOR.maxBytes;
  throw Error("INVALID_GRANT_PROFILE");
}

export function readGrant(root, profile = MD_PROFILE) {
  profileLimit(profile);
  return readBoundGrant(root, profile);
}

// Host selects only the explicit profile in the already identity-bound grant.
// Unlike a legacy read this never interprets a practical grant as v1.
export function readDeclaredGrantProfile(root) {
  return readBoundGrant(root).profile;
}

function readBoundGrant(root, profile) {
  if (!ordinaryRoot(root)) throw Error("INVALID_CACHE");
  directory(dirname(root), true);
  directory(root, true);
  const path = join(root, "grant.json");
  const device = lstatSync(root, { bigint: true }).dev;
  const { bytes, stat } = readInventoryFile(path, device, 8192);
  if (stat.uid !== BigInt(process.getuid()) || (stat.mode & 0o777n) !== 0o600n)
    throw Error("INVALID_GRANT");
  const grant = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  profile ??= Object.hasOwn(grant, "profile") ? grant.profile : MD_PROFILE;
  profileLimit(profile);
  const expected = selection(root, grant.vault, grant.subtree);
  if (profile === MD_SCALE_PROFILE) expected.profile = profile;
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
    sourceId: grant.sourceId,
    profile,
    stamp: sourceDigest(
      JSON.stringify([identity(stat), String(stat.ctimeNs), sourceDigest(bytes)]),
    ),
  };
}

// Linux resolves each child relative to its still-open parent. O_NOFOLLOW
// applies to the single untrusted component, including on directory opens.
function withDirectory(path, visit) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd, { bigint: true });
    return visit(`/proc/self/fd/${fd}`, stat);
  } finally {
    closeSync(fd);
  }
}

function withSelection(grant, visit) {
  return withDirectory(grant.sources, (directory, stat) => {
    if (identity(stat) !== grant.sourceId) throw Error("REVOKED");
    return visit(directory, stat);
  });
}

function rememberDirectory(directories, key, stat, device) {
  if (stat.dev !== device) throw Error("invalid-markdown-directory");
  if (directories.has(key)) unchanged(directories.get(key), stat);
  else directories.set(key, stat);
}

// Reopen only the requested chain. Keep at most one descriptor per level,
// even when the catalogue contains thousands of distinct directories.
function withOriginal(grant, directories, key, visit) {
  if (!MARKDOWN_COORDINATES.path(key)) throw Error("invalid-markdown-entry");
  const parts = key.split("/");
  const name = parts.pop();
  if (parts.length > 32) throw Error("directory-depth-limit");
  return withSelection(grant, (root, rootStat) => {
    function descend(directory, stat, relative, depth) {
      rememberDirectory(directories, relative, stat, rootStat.dev);
      if (depth === parts.length) return visit(join(directory, name), rootStat.dev);
      const part = parts[depth];
      return withDirectory(join(directory, part), (child, childStat) =>
        descend(child, childStat, join(relative, part), depth + 1),
      );
    }
    return descend(root, rootStat, "", 0);
  });
}

function observeEntries(directory, relative, depth, state) {
  if (depth > 32) throw Error("directory-depth-limit");
  const dir = opendirSync(directory, { bufferSize: 256 });
  try {
    for (;;) {
      const entry = dir.readSync();
      if (!entry) break;
      if (++state.count > MAX_NAMED_ENTRIES) throw Error("entry-count-limit");
      const key = join(relative, entry.name);
      const path = join(directory, entry.name);
      if (entry.name.startsWith(".")) state.excluded++;
      else if (entry.name.includes("\ufffd") || entry.isSymbolicLink())
        throw Error("invalid-markdown-entry");
      else if (entry.isDirectory()) {
        if (!MARKDOWN_COORDINATES.path(key + "/x.md")) throw Error("invalid-markdown-directory");
        withDirectory(path, (child, stat) => {
          rememberDirectory(state.directories, key, stat, state.device);
          observeEntries(child, key, depth + 1, state);
        });
      } else if (MARKDOWN_COORDINATES.profile(key) !== null) {
        if (!entry.isFile() || !MARKDOWN_COORDINATES.path(key))
          throw Error("invalid-markdown-entry");
        observeMarkdownEntry(path, key, state);
      } else state.excluded++;
    }
  } finally {
    dir.closeSync();
  }
}

function observeMarkdownEntry(path, key, state) {
  if (state.files.size + state.oversized.size >= MAX_SOURCES) throw Error("source-count-limit");
  const limit = Math.min(state.maxSourceBytes, MAX_CORPUS_BYTES - state.bytes);
  const { digest, stat, oversized } = digestInventoryFile(
    path,
    state.device,
    limit,
    state.maxSourceBytes,
  );
  if (oversized) {
    state.oversized.set(key, stat);
    state.excluded++;
  } else {
    state.bytes += Number(stat.size);
    state.files.set(key, { stat, revision: digest });
  }
}

// The ordinary owner uses the shared bounded descriptor reads and inventory
// stamps for discovery, extraction, selected refresh, search and navigation.
export function ordinaryInventory(grant, discover = false) {
  const directories = new Map();
  const files = new Map();
  const oversized = new Map();
  const maxSourceBytes = profileLimit(grant.profile ?? MD_PROFILE);
  const state = { directories, files, oversized, maxSourceBytes, count: 0, excluded: 0, bytes: 0 };
  withSelection(grant, (directory, stat) => {
    state.device = stat.dev;
    directories.set("", stat);
    if (discover) observeEntries(directory, "", 0, state);
  });
  function original(key, max) {
    const file = files.get(key);
    if (!file || file.stat.size > BigInt(max)) throw Error("unadmitted-original");
    withOriginal(grant, directories, key, (path) =>
      unchanged(file.stat, lstatSync(path, { bigint: true })),
    );
    return {
      path: join(grant.sources, key),
      revision: file.revision,
      bytes: Number(file.stat.size),
    };
  }
  function read(key, max) {
    const expected = files.get(key);
    if (discover && !expected) throw Error("unadmitted-markdown-path");
    return withOriginal(grant, directories, key, (path, device) => {
      const result = readInventoryFile(
        path,
        device,
        Math.min(max, maxSourceBytes),
        discover ? undefined : maxSourceBytes,
      );
      const { stat } = result;
      if (expected) unchanged(expected.stat, stat);
      if (oversized.has(key)) unchanged(oversized.get(key), stat);
      if (result.oversized) {
        oversized.set(key, stat);
        throw Error("evidence-unavailable");
      }
      if (!expected) files.set(key, { stat });
      return result.bytes;
    });
  }
  function verify() {
    for (const [key, stat] of directories) {
      const path = join(grant.sources, key);
      if (realpathSync(path) !== path) throw Error("fixture-inventory-changed");
      unchanged(stat, lstatSync(path, { bigint: true }));
    }
    for (const key of files.keys()) original(key, maxSourceBytes);
    for (const [key, stat] of oversized)
      withOriginal(grant, directories, key, (path) =>
        unchanged(stat, lstatSync(path, { bigint: true })),
      );
  }
  read.digest = (key) => {
    if (!files.get(key)?.revision) {
      if (discover) throw Error("unadmitted-markdown-path");
      const bytes = read(key, maxSourceBytes);
      files.get(key).revision = sourceDigest(bytes);
    }
    return original(key, maxSourceBytes).revision;
  };
  verify();
  return { ...state, read, original, verify, corpusBytes: MAX_CORPUS_BYTES };
}

// The trusted local setup command creates an empty restricted index before
// publishing the grant. Existing cache state is never adopted or overwritten.
export async function enableOrdinary(vault, subtree, profile = MD_PROFILE) {
  profileLimit(profile);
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
  const { persistentMarkdownView, persistentPracticalView } =
    await import("../../core/fixture-lifecycle.mjs");
  const { saveCatalog } = await import("./markdown-catalog.mjs");
  const db = join(root, "index.sqlite");
  // The practical profile is explicit and incompatible with the legacy grant.
  const view = profile === MD_SCALE_PROFILE ? persistentPracticalView : persistentMarkdownView;
  view(db, "restricted", { create: true }).close();
  if (profile === MD_SCALE_PROFILE) grant.profile = profile;
  saveCatalog(join(root, "identity.json"), []);
  grant.dbId = identity(lstatSync(db, { bigint: true }));
  writeFileSync(join(root, "grant.json"), JSON.stringify(grant), { flag: "wx", mode: 0o600 });
  return root;
}
