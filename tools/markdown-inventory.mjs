// Bounded observation of one owner-controlled, quiescent synthetic source tree.
// No link traversal, hidden subtree traversal, or arbitrary path admission.
import { lstatSync, opendirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { MARKDOWN_COORDINATES } from "../core/source-coordinates.mjs";
import { MAX_CORPUS_BYTES, MAX_SOURCES, sourceDigest } from "../core/lexical.mjs";
import { MAX_SOURCE_BYTES } from "../core/markdown.mjs";
import { readInventoryFile, unchanged } from "./fixture-inventory.mjs";

function directoryStat(path, device) {
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isDirectory() || stat.dev !== device || realpathSync(path) !== path)
    throw Error("invalid-markdown-directory");
  return stat;
}

function observeDirectory(root, relative, depth, state) {
  if (depth > 32) throw Error("directory-depth-limit");
  const path = join(root, relative);
  state.directories.set(path, directoryStat(path, state.device));
  const dir = opendirSync(path);
  try {
    for (;;) {
      const entry = dir.readSync();
      if (!entry) break;
      if (++state.count > MAX_SOURCES) throw Error("source-count-limit");
      const key = relative ? relative + "/" + entry.name : entry.name;
      if (entry.name.startsWith(".")) {
        state.excluded++;
      } else if (entry.name.includes("\ufffd") || entry.isSymbolicLink()) {
        throw Error("invalid-markdown-entry");
      } else if (entry.isDirectory()) {
        if (!MARKDOWN_COORDINATES.path(key + "/x.md")) throw Error("invalid-markdown-directory");
        observeDirectory(root, key, depth + 1, state);
      } else if (key.endsWith(".md")) {
        if (!entry.isFile() || !MARKDOWN_COORDINATES.path(key))
          throw Error("invalid-markdown-entry");
        const { bytes, stat } = readInventoryFile(
          join(root, key),
          state.device,
          Math.min(MAX_SOURCE_BYTES, MAX_CORPUS_BYTES - state.bytes),
        );
        state.bytes += bytes.length;
        state.files.set(key, { stat, revision: sourceDigest(bytes) });
      } else {
        state.excluded++;
      }
    }
  } finally {
    dir.closeSync();
  }
}

export function observeMarkdown(root) {
  const state = {
    device: lstatSync(root, { bigint: true }).dev,
    files: new Map(),
    directories: new Map(),
    count: 0,
    excluded: 0,
    bytes: 0,
  };
  observeDirectory(root, "", 0, state);
  function verify() {
    for (const [path, stat] of state.directories)
      unchanged(stat, directoryStat(path, state.device));
    for (const [key, { stat }] of state.files)
      unchanged(stat, lstatSync(join(root, key), { bigint: true }));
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
  verify();
  return { files: state.files, excluded: state.excluded, read, verify };
}
