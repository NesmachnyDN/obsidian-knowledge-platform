// Owned root and sidecar admission; shared by all named pilot operations.
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { validMarkdownPilotRoot } from "../fixture-child-protocol.mjs";
import { canonicalCoordinate } from "../fixture-inventory.mjs";
import { ordinaryRoot, readGrant } from "./ordinary-grant.mjs";
import { COPIED_CORPUS_PROFILE } from "../../core/source-coordinates.mjs";
import { MD_SCALE_PROFILE } from "../../core/extraction-profile.mjs";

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
    (device !== undefined && stat.dev !== device) ||
    !canonicalCoordinate(path) ||
    (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)
  )
    throw Error("invalid-pilot-coordinate");
  return stat;
}

export function pilotLocation(root, allowOrdinary = false) {
  const practical = [MD_SCALE_PROFILE, COPIED_CORPUS_PROFILE].includes(allowOrdinary);
  if (
    ![false, true, MD_SCALE_PROFILE, COPIED_CORPUS_PROFILE].includes(allowOrdinary) ||
    (practical && !ordinaryRoot(root)) ||
    (!validMarkdownPilotRoot(root) && !(allowOrdinary && ordinaryRoot(root)))
  )
    throw Error("invalid-pilot-root");
  // The owned root establishes the device for every child and sidecar.
  const { dev: device } = ownedStat(root, undefined, true);
  const grant = ordinaryRoot(root)
    ? readGrant(root, practical ? allowOrdinary : undefined)
    : undefined;
  const sources = grant?.sources ?? join(root, "sources"),
    catalog = join(root, "identity.json"),
    db = join(root, "index.sqlite");
  if (!grant) ownedStat(sources, device, true);
  ownedStat(catalog, device, false);
  return { root, sources, catalog, db, device, grant, scope: grant ? "restricted" : "public" };
}

export function pilotPaths(root, allowOrdinary = false) {
  const location = pilotLocation(root, allowOrdinary);
  const { db, device } = location;
  const main = ownedStat(db, device, false, true);
  let bytes = main?.size ?? 0;
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const sidecar = ownedStat(db + suffix, device, false, true);
    if (sidecar && !main) throw Error("orphan-index-sidecar");
    bytes += sidecar?.size ?? 0;
  }
  const indexBytes =
    location.scope === "restricted" && main && Number.isSafeInteger(bytes) && bytes >= 0
      ? bytes
      : null;
  return { ...location, exists: Boolean(main), indexBytes };
}

// SQLite's data_version cannot detect a file replaced underneath an open
// connection, or raw writes bypassing SQLite. Observe all physical files.
export function pilotIndexStamp(root, allowOrdinary = false) {
  const { db, exists } = pilotPaths(root, allowOrdinary);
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

// SQLite can skip its close-time checkpoint while another connection is open.
// Bind the actual sidecars at admission and prove handoff before releasing the lease.
export function bindCopiedHandoff(db, root, opening, checkpoint, retire) {
  const current = () => pilotIndexStamp(root, COPIED_CORPUS_PROFILE);
  const admitted = current();
  verifyIndexOpen(opening, admitted);
  function prepare(retained) {
    checkpoint();
    const before = current();
    verifyIndexCoordinates(admitted, before);
    if (db.isTransaction) throw Error("evidence-unavailable");
    if (before[1]?.size) {
      if (retained) throw Error("evidence-unavailable");
      db.exec("PRAGMA busy_timeout=0");
      const result = db.prepare("PRAGMA main.wal_checkpoint(TRUNCATE)").get();
      if (result?.busy !== 0 || result.log !== 0 || result.checkpointed !== 0)
        throw Error("evidence-unavailable");
    }
    checkpoint();
    const sealed = current();
    verifyIndexCoordinates(admitted, sealed);
    if (sealed[1]?.size) throw Error("evidence-unavailable");
    return () => {
      // SQLite may remove its own empty sidecars on last close.
      const closed = current();
      verifyIndexStamp(
        sealed.map((file, i) => (i && !closed[i] ? null : file)),
        closed,
      );
    };
  }
  return { prepare, guard: retire && guardDiscovery(db, current, admitted) };
}

// The only writes before this point are TEMP identity rows and private
// checkpoints. Keep the same proved connection through the retirement barrier.
function guardDiscovery(db, current, stamp) {
  db.exec("PRAGMA query_only=ON");
  if (stamp[1]?.size !== 0n) throw Error("evidence-unavailable");
  const check = () => verifyIndexStamp(stamp, current());
  return {
    check,
    enableWrites() {
      check();
      db.exec("PRAGMA query_only=OFF");
    },
  };
}
