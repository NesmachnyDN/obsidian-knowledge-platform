// Owned synthetic root and sidecar admission; shared by all named pilot operations.
import { lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { validMarkdownPilotRoot } from "../fixture-child-protocol.mjs";

function ownedStat(path, device, directory, optional = false) {
  let stat;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if (optional && error.code === "ENOENT") return null;
    throw error;
  }
  if (
    stat.uid !== process.getuid() ||
    (stat.mode & 0o077) !== 0 ||
    stat.dev !== device ||
    realpathSync(path) !== path ||
    (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)
  )
    throw Error("invalid-pilot-coordinate");
  return stat;
}

export function pilotLocation(root) {
  if (!validMarkdownPilotRoot(root)) throw Error("invalid-pilot-root");
  const device = lstatSync(root).dev;
  ownedStat(root, device, true);
  const sources = join(root, "sources"),
    catalog = join(root, "identity.json"),
    db = join(root, "index.sqlite");
  ownedStat(sources, device, true);
  ownedStat(catalog, device, false);
  return { root, sources, catalog, db, device };
}

export function pilotPaths(root) {
  const { sources, catalog, db, device } = pilotLocation(root);
  const exists = Boolean(ownedStat(db, device, false, true));
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    if (ownedStat(db + suffix, device, false, true) && !exists) throw Error("orphan-index-sidecar");
  }
  return { root, sources, catalog, db, exists };
}

// SQLite's data_version cannot detect a file replaced underneath an open
// connection, or raw writes bypassing SQLite. Observe all physical files.
export function pilotIndexStamp(root) {
  const { db, exists } = pilotPaths(root);
  if (!exists) throw Error("REVOKED");
  return ["", "-wal", "-shm", "-journal"].map((suffix) => {
    const stat = lstatSync(db + suffix, { bigint: true, throwIfNoEntry: false });
    if (!stat) return null;
    const { dev, ino, mode, nlink, uid, size, mtimeNs, ctimeNs } = stat;
    return { dev, ino, mode, nlink, uid, size, mtimeNs, ctimeNs };
  });
}

const sameFile = (a, b) => a?.dev === b?.dev && a?.ino === b?.ino;

export function verifyIndexCoordinates(before, after) {
  if (after.some((file, i) => !sameFile(file, before[i]))) throw Error("REVOKED");
}

export function verifyIndexStamp(before, after) {
  verifyIndexCoordinates(before, after);
  if (!isDeepStrictEqual(before, after)) throw Error("evidence-unavailable");
}

export function verifyIndexOpen(before, after) {
  // Opening WAL read-only may create sidecars or initialize shared memory.
  // Existing database/WAL stamps and existing sidecar identities must agree.
  if (
    !after[2] ||
    !isDeepStrictEqual(before[0], after[0]) ||
    (before[1] ? !isDeepStrictEqual(before[1], after[1]) : after[1]?.size !== 0n) ||
    (before[2] && !sameFile(before[2], after[2])) ||
    before[3] ||
    after[3]
  )
    throw Error("REVOKED");
}
