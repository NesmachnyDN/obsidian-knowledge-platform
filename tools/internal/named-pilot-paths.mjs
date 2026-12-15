// Owned synthetic root and sidecar admission; shared by all named pilot operations.
import { lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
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

export function pilotPaths(root) {
  if (!validMarkdownPilotRoot(root)) throw Error("invalid-pilot-root");
  const device = lstatSync(root).dev;
  ownedStat(root, device, true);
  const sources = join(root, "sources"),
    catalog = join(root, "identity.json"),
    db = join(root, "index.sqlite");
  ownedStat(sources, device, true);
  ownedStat(catalog, device, false);
  const exists = Boolean(ownedStat(db, device, false, true));
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    if (ownedStat(db + suffix, device, false, true) && !exists) throw Error("orphan-index-sidecar");
  }
  return { root, sources, catalog, db, exists };
}
