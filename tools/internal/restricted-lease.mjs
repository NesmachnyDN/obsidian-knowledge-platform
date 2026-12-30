import { randomUUID } from "node:crypto";
import { closeSync, lstatSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MD_SCALE_PROFILE } from "../../core/extraction-profile.mjs";
import { sourceDigest } from "../../core/source-primitives.mjs";
import { pilotPaths } from "./named-pilot-paths.mjs";
import { canonicalCoordinate } from "../fixture-inventory.mjs";
import { bindRestrictedAuthority } from "./named-pilot-authority.mjs";

const MAX_LEASE_BYTES = 64 * 1024;
const NAME = "restricted-lease.sqlite";
const APPLICATION_ID = 0x4f4b4c31;

export function privateRestrictedMetadataFile(
  path,
  device,
  optional = false,
  maxBytes = MAX_LEASE_BYTES,
  invalid = "invalid-restricted-lease",
) {
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: !optional });
  if (!stat && optional) return;
  if (
    !stat.isFile() ||
    stat.nlink !== 1n ||
    stat.uid !== BigInt(process.getuid()) ||
    (stat.mode & 0o777n) !== 0o600n ||
    stat.dev !== device ||
    (maxBytes !== null && stat.size > BigInt(maxBytes)) ||
    !canonicalCoordinate(path)
  )
    throw Error(invalid);
  return stat;
}

function acquire(db) {
  // A SQLite write lock is released by the OS on process death; no wall-clock
  // expiry or PID reuse can authorize another extraction.
  db.exec("PRAGMA busy_timeout=0");
  if (db.prepare("PRAGMA journal_mode").get().journal_mode !== "delete")
    throw Error("invalid-restricted-lease");
  try {
    db.exec("BEGIN IMMEDIATE");
  } catch (error) {
    if (error.errcode === 5 || error.errcode === 6) throw Error("restricted-writer-busy");
    throw error;
  }
}

export function metadataFormat(db, limit) {
  return {
    id: db.prepare("PRAGMA application_id").get().application_id,
    version: db.prepare("PRAGMA user_version").get().user_version,
    rows: db.prepare("SELECT name,type FROM sqlite_schema ORDER BY name LIMIT ?").all(limit),
  };
}

function identity(db, grant) {
  const prior = metadataFormat(db, 2);
  if (!prior.rows.length && prior.id === 0 && prior.version === 0) {
    db.exec("CREATE TABLE lease (id TEXT NOT NULL, grant_stamp TEXT NOT NULL) STRICT");
    db.prepare("INSERT INTO lease VALUES (?,?)").run(randomUUID(), grant);
    db.exec("PRAGMA application_id=" + APPLICATION_ID + "; PRAGMA user_version=1");
    db.exec("COMMIT");
    acquire(db);
  }
  const { id, version, rows: schema } = metadataFormat(db, 2);
  if (
    id !== APPLICATION_ID ||
    version !== 1 ||
    schema.length !== 1 ||
    schema[0].name !== "lease" ||
    schema[0].type !== "table"
  )
    throw Error("invalid-restricted-lease");
  const rows = db.prepare("SELECT id,grant_stamp FROM lease LIMIT 2").all();
  if (
    rows.length !== 1 ||
    typeof rows[0].id !== "string" ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u.test(rows[0].id) ||
    rows[0].grant_stamp !== grant
  )
    throw Error("invalid-restricted-lease");
  return rows[0].id;
}

// Fixed private metadata file, no source/evidence bytes. Keep it across
// worker lifetimes: deleting/replacing it cannot prove an old holder retired.
export function openRestrictedLease(root, profile = MD_SCALE_PROFILE) {
  const { grant } = pilotPaths(root, profile);
  const { dev: device } = lstatSync(root, { bigint: true });
  const path = join(root, NAME);
  try {
    closeSync(openSync(path, "wx", 0o600));
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const initial = privateRestrictedMetadataFile(path, device);
  for (const suffix of ["-wal", "-shm"]) {
    if (privateRestrictedMetadataFile(path + suffix, device, true))
      throw Error("invalid-restricted-lease");
  }
  privateRestrictedMetadataFile(path + "-journal", device, true);
  const db = new DatabaseSync(path);
  let live = true,
    stable;
  function verify() {
    if (!live) throw Error("invalid-restricted-lease");
    const stat = privateRestrictedMetadataFile(path, device);
    if (
      stat.ino !== initial.ino ||
      stat.dev !== initial.dev ||
      (stable &&
        (stat.size !== stable.size ||
          stat.mtimeNs !== stable.mtimeNs ||
          stat.ctimeNs !== stable.ctimeNs))
    )
      throw Error("invalid-restricted-lease");
  }
  function close() {
    if (!live) return;
    live = false;
    db.close();
  }
  try {
    verify();
    acquire(db);
    const id = sourceDigest(
      JSON.stringify([
        grant.stamp,
        String(initial.dev),
        String(initial.ino),
        identity(db, grant.stamp),
      ]),
    );
    stable = privateRestrictedMetadataFile(path, device);
    verify();
    return { id, holder: randomUUID(), verify, close };
  } catch (error) {
    close();
    throw error;
  }
}

// The bounded compatibility routes share the same interprocess lock while
// retaining their existing corpus limits and untagged-claim refusal. The
// fixed worker binds its writer lease directly in the owner.
export function leasedRestrictedOperation(operation, token) {
  return async (coordinates, root, ...args) => {
    const authority = bindRestrictedAuthority(root, token);
    let lease;
    try {
      lease = openRestrictedLease(root);
      authority.verifyCoordinates();
      return await operation(coordinates, root, ...args, lease.verify);
    } finally {
      try {
        authority.close();
      } finally {
        lease?.close();
      }
    }
  };
}
