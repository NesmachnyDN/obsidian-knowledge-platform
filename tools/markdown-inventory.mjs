// Bounded observation of one owner-controlled, quiescent synthetic source tree.
// No link traversal, hidden subtree traversal, or arbitrary path admission.
import { lstatSync, opendirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import {
  MARKDOWN_COORDINATES,
  MIXED_COORDINATES,
  CANDIDATE_MIXED_COORDINATES,
  corpusByteLimit,
  checkedPracticalEnvelope,
} from "../core/source-coordinates.mjs";
import { MAX_NAMED_ENTRIES, MAX_SOURCES, MAX_SOURCE_BYTES } from "../core/source-primitives.mjs";
import { digestInventoryFile, readInventoryFile, unchanged } from "./fixture-inventory.mjs";

function directoryStat(path, device) {
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isDirectory() || stat.dev !== device || realpathSync(path) !== path)
    throw Error("invalid-markdown-directory");
  return stat;
}

function observeFile(entry, key, state) {
  if (!entry.isFile() || !state.coordinates.path(key)) throw Error("invalid-markdown-entry");
  if (state.files.size >= MAX_SOURCES) throw Error("source-count-limit");
  const { digest, stat } = digestInventoryFile(
    state.prefix + key,
    state.device,
    Math.min(
      state.coordinates.maxBytes?.(key) ?? MAX_SOURCE_BYTES,
      state.corpusBytes - state.bytes,
    ),
  );
  state.bytes += Number(stat.size);
  state.files.set(key, { stat, revision: digest });
}

function observeDirectory(root, relative, depth, state) {
  if (depth > 32) throw Error("directory-depth-limit");
  const path = join(root, relative);
  state.directories.set(path, directoryStat(path, state.device));
  const dir = opendirSync(path, { bufferSize: 256 });
  try {
    for (;;) {
      const entry = dir.readSync();
      if (!entry) break;
      if (++state.count > MAX_NAMED_ENTRIES) throw Error("entry-count-limit");
      const key = relative ? relative + "/" + entry.name : entry.name;
      if (entry.name.startsWith(".")) {
        state.excluded++;
      } else if (entry.name.includes("\ufffd") || entry.isSymbolicLink()) {
        throw Error("invalid-markdown-entry");
      } else if (entry.isDirectory()) {
        if (!state.coordinates.path(key + "/x.md")) throw Error("invalid-markdown-directory");
        observeDirectory(root, key, depth + 1, state);
      } else if (state.coordinates.profile(key) !== null) {
        observeFile(entry, key, state);
      } else {
        state.excluded++;
      }
    }
  } finally {
    dir.closeSync();
  }
}

export function observeMarkdown(root) {
  return observeNamed(root, MARKDOWN_COORDINATES);
}

export function observeNamedMixed(root) {
  return observeNamed(root, MIXED_COORDINATES);
}

export function observeCandidateMixed(root) {
  return observeNamed(root, CANDIDATE_MIXED_COORDINATES);
}

// Reuse the digest from the descriptor-bound observation while its path,
// file stamp and admitted ancestors still match. Only this path may reach an adapter.
function bindOriginalPath(root, coordinates, directories, device, lookup) {
  return (key, max) => {
    if (!coordinates.path(key)) throw Error("unadmitted-original");
    const file = lookup(key);
    if (!file?.stat || file.stat.size > BigInt(max)) throw Error("unadmitted-original");
    const parts = key.split("/");
    let parent = root;
    unchanged(directories.get(root), directoryStat(root, device));
    for (const part of parts.slice(0, -1)) {
      parent = join(parent, part);
      unchanged(directories.get(parent), directoryStat(parent, device));
    }
    const path = join(parent, parts.at(-1));
    unchanged(file.stat, lstatSync(path, { bigint: true }));
    return { path, revision: file.revision, bytes: Number(file.stat.size) };
  };
}

export function observeNamed(root, coordinates, grant) {
  const envelope = checkedPracticalEnvelope(root, "public", grant);
  const corpusBytes = corpusByteLimit(coordinates, "public", envelope);
  const state = {
    device: lstatSync(root, { bigint: true }).dev,
    coordinates,
    prefix: join(root, "/"),
    files: new Map(),
    directories: new Map(),
    count: 0,
    excluded: 0,
    bytes: 0,
    corpusBytes,
  };
  observeDirectory(root, "", 0, state);
  function verify() {
    for (const [path, stat] of state.directories)
      unchanged(stat, directoryStat(path, state.device));
    for (const [key, { stat }] of state.files)
      unchanged(stat, lstatSync(state.prefix + key, { bigint: true }));
  }
  function read(key, max) {
    const expected = state.files.get(key);
    if (!expected) throw Error("unadmitted-markdown-path");
    const path = join(root, key);
    if (realpathSync(path) !== path) throw Error("invalid-markdown-entry");
    const { bytes, stat } = readInventoryFile(path, state.device, max);
    unchanged(expected.stat, stat);
    return bytes;
  }
  read.digest = (key) => {
    verify();
    const expected = state.files.get(key);
    if (!expected) throw Error("unadmitted-markdown-path");
    return expected.revision;
  };
  verify();
  const original = bindOriginalPath(root, coordinates, state.directories, state.device, (key) =>
    state.files.get(key),
  );
  return {
    original,
    files: state.files,
    excluded: state.excluded,
    bytes: state.bytes,
    corpusBytes: state.corpusBytes,
    read,
    verify,
  };
}

// Bind only selected, catalogue-admitted originals, not the complete tree.
// A missing original is not evidence; other unsafe coordinates refuse the
// operation. Parent directories and successful reads are rechecked together.
export function bindSelectedNamedReads(root, coordinates = MARKDOWN_COORDINATES) {
  const device = lstatSync(root, { bigint: true }).dev;
  const directories = new Map([[root, directoryStat(root, device)]]);
  const files = new Map();
  const digests = new Map();
  function access(key, max, consume) {
    if (!coordinates.path(key)) throw Error("invalid-markdown-entry");
    let parent = root;
    const parents = key.split("/").slice(0, -1);
    if (parents.length > 32) throw Error("directory-depth-limit");
    for (const part of parents) {
      parent = join(parent, part);
      const stat = directoryStat(parent, device);
      if (directories.has(parent)) unchanged(directories.get(parent), stat);
      else directories.set(parent, stat);
    }
    const path = join(root, key);
    if (!lstatSync(path).isFile() || realpathSync(path) !== path)
      throw Error("invalid-markdown-entry");
    const { stat, ...result } = consume(path, device, max);
    if (files.has(path)) unchanged(files.get(path), stat);
    else files.set(path, stat);
    return result;
  }
  function read(key, max) {
    return access(key, max, readInventoryFile).bytes;
  }
  read.digest = (key) => {
    if (digests.has(key)) {
      unchanged(files.get(join(root, key)), lstatSync(join(root, key), { bigint: true }));
      return digests.get(key);
    }
    const digest = access(
      key,
      coordinates.maxBytes?.(key) ?? MAX_SOURCE_BYTES,
      digestInventoryFile,
    ).digest;
    digests.set(key, digest);
    return digest;
  };
  function verify() {
    for (const [path, stat] of directories) unchanged(stat, directoryStat(path, device));
    for (const [path, stat] of files) unchanged(stat, lstatSync(path, { bigint: true }));
  }
  const original = bindOriginalPath(root, coordinates, directories, device, (key) => ({
    stat: files.get(join(root, key)),
    revision: digests.get(key),
  }));
  return { original, read, verify, stat: (key) => files.get(join(root, key)) };
}
