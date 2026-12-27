import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  opendirSync,
  realpathSync,
  statSync,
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
import { MARKDOWN_COORDINATES, MAX_MARKDOWN_BATCH } from "../../core/source-coordinates.mjs";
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
  const expected = directories.get(key);
  if (expected) unchanged(expected, stat);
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

// A single descriptor-bound walk serves the bounded legacy inventory and
// the incremental practical observer. A visitor never owns a directory fd.
function walkEntries(directory, relative, depth, visitor, signal) {
  if (depth > 32) throw Error("directory-depth-limit");
  const dir = opendirSync(directory, { bufferSize: 256 });
  try {
    for (;;) {
      signal?.throwIfAborted();
      const entry = dir.readSync();
      if (!entry) break;
      visitor.entry?.();
      const key = join(relative, entry.name);
      const path = join(directory, entry.name);
      if (entry.name.startsWith(".")) visitor.excluded(key, "hidden");
      else if (entry.name.includes("\ufffd") || entry.isSymbolicLink())
        throw Error("invalid-markdown-entry");
      else if (entry.isDirectory()) {
        if (!MARKDOWN_COORDINATES.path(key + "/x.md")) throw Error("invalid-markdown-directory");
        withDirectory(path, (child, stat) => {
          visitor.directory(key, stat);
          walkEntries(child, key, depth + 1, visitor, signal);
          unchanged(stat, statSync(child, { bigint: true }));
        });
      } else if (MARKDOWN_COORDINATES.profile(key) !== null) {
        if (!entry.isFile() || !MARKDOWN_COORDINATES.path(key))
          throw Error("invalid-markdown-entry");
        visitor.markdown(path, key);
      } else visitor.excluded(key, "unsupported");
    }
  } finally {
    dir.closeSync();
  }
}

function observeEntries(directory, relative, depth, state) {
  walkEntries(directory, relative, depth, {
    entry() {
      if (++state.count > MAX_NAMED_ENTRIES) throw Error("entry-count-limit");
    },
    excluded() {
      state.excluded++;
    },
    directory: (key, stat) => rememberDirectory(state.directories, key, stat, state.device),
    markdown: (path, key) => observeMarkdownEntry(path, key, state),
  });
}

// Restricted practical observation only. The caller must checkpoint or spool
// these bounded records and independently revalidate the retained stamps and
// grant before any catalogue/coverage publication; a completed walk alone is
// NOT a whole-corpus snapshot or evidence admission. No original bytes escape.
export function visitRestrictedPracticalInventory(root, expected, visit, signal, memo) {
  if (typeof visit !== "function") throw Error("invalid-inventory-visitor");
  function checkGrant() {
    signal?.throwIfAborted();
    const grant = readGrant(root, MD_SCALE_PROFILE);
    if (grant.stamp !== expected) throw Error("REVOKED");
    return grant;
  }
  const grant = checkGrant();
  const maxBytes = MD_SCALE_DESCRIPTOR.maxBytes;
  let sinceCheck = MAX_MARKDOWN_BATCH;
  function emit(record) {
    signal?.throwIfAborted();
    if (visit(Object.freeze(record))?.then) throw Error("invalid-inventory-visitor");
    signal?.throwIfAborted();
  }
  withSelection(grant, (directory, rootStat) => {
    const device = rootStat.dev;
    function observeDirectory(pathKey, stat) {
      if (stat.dev !== device) throw Error("invalid-markdown-directory");
      emit({ kind: "directory", pathKey, stat: Object.freeze(stat) });
    }
    observeDirectory("", rootStat);
    walkEntries(
      directory,
      "",
      0,
      {
        entry() {
          // Bound observation between grant checks even when all entries are excluded.
          if (sinceCheck === MAX_MARKDOWN_BATCH) {
            checkGrant();
            sinceCheck = 0;
          }
          sinceCheck++;
        },
        excluded: (pathKey, reason) => emit({ kind: "excluded", pathKey, reason }),
        directory: observeDirectory,
        markdown(path, pathKey) {
          const { digest, stat, oversized, reused } = digestInventoryFile(
            path,
            device,
            maxBytes,
            maxBytes,
            memo && ((stamp) => memo.lookup(pathKey, stamp)),
          );
          if (!oversized && !reused) memo?.remember(pathKey, stat, digest);
          emit(
            oversized
              ? { kind: "oversized", pathKey, stat: Object.freeze(stat) }
              : { kind: "observed", pathKey, revision: digest, stat: Object.freeze(stat) },
          );
          unchanged(stat, lstatSync(path, { bigint: true }));
        },
      },
      signal,
    );
    unchanged(rootStat, statSync(directory, { bigint: true }));
    if (realpathSync(grant.sources) !== grant.sources) throw Error("fixture-inventory-changed");
    unchanged(rootStat, lstatSync(grant.sources, { bigint: true }));
    checkGrant();
  });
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
export function ordinaryInventory(grant, discover = false, snapshot) {
  const { directories = new Map(), files = new Map(), oversized = new Map() } = snapshot ?? {};
  const maxSourceBytes = profileLimit(grant.profile ?? MD_PROFILE);
  const state = { directories, files, oversized, maxSourceBytes, count: 0, excluded: 0, bytes: 0 };
  withSelection(grant, (directory, stat) => {
    state.device = stat.dev;
    rememberDirectory(directories, "", stat, stat.dev);
    if (discover && !snapshot) observeEntries(directory, "", 0, state);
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
  // Retry hints are confined to already admitted catalogue paths. Reopen
  // every ancestor and check the current file before using a cached digest.
  // A stale, missing or oversized note is left to full reconciliation.
  function captureCached(key, memo) {
    if (discover || snapshot || grant.profile !== MD_SCALE_PROFILE)
      throw Error("unadmitted-markdown-path");
    try {
      return withOriginal(grant, directories, key, (path, device) => {
        const stat = lstatSync(path, { bigint: true });
        if (!stat.isFile() || stat.nlink !== 1n || stat.dev !== device)
          throw Error("invalid-fixture-file");
        if (stat.size > BigInt(maxSourceBytes)) return false;
        const revision = memo.lookup(key, stat);
        if (!revision) return false;
        unchanged(stat, lstatSync(path, { bigint: true }));
        files.set(key, { stat, revision });
        return true;
      });
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    }
  }
  function read(key, max) {
    const expected = files.get(key);
    if ((discover || snapshot) && !expected) throw Error("unadmitted-markdown-path");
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
      snapshot?.check();
      const path = join(grant.sources, key);
      if (realpathSync(path) !== path) throw Error("fixture-inventory-changed");
      unchanged(stat, lstatSync(path, { bigint: true }));
    }
    for (const key of files.keys()) {
      snapshot?.check();
      original(key, maxSourceBytes);
    }
    for (const [key, stat] of oversized) {
      snapshot?.check();
      withOriginal(grant, directories, key, (path) =>
        unchanged(stat, lstatSync(path, { bigint: true })),
      );
    }
  }
  read.digest = (key) => {
    if (!files.get(key)?.revision) {
      if (discover || snapshot) throw Error("unadmitted-markdown-path");
      const bytes = read(key, maxSourceBytes);
      files.get(key).revision = sourceDigest(bytes);
    }
    return original(key, maxSourceBytes).revision;
  };
  if (!snapshot) verify();
  return { ...state, read, original, verify, captureCached, corpusBytes: MAX_CORPUS_BYTES };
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
