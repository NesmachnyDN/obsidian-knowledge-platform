import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { sourceDigest } from "../../core/source-primitives.mjs";
import { COPIED_CORPUS_PROFILE } from "../../core/source-coordinates.mjs";
import { readInventoryFile, unchanged } from "../fixture-inventory.mjs";
import { pilotPaths } from "./named-pilot-paths.mjs";
import { validToken } from "./markdown-maintenance-protocol.mjs";
import { requireCopiedNativeEnrollment } from "./native-host.mjs";

function identity({ dev, ino }) {
  return `${dev}:${ino}`;
}

const CONTROL = "/pilot/control";
const ROTATION = "rotation.json";
const fields = ["dev", "ino", "size", "mtimeNs"];
let armed;

function requireRotation(condition) {
  if (!condition) throw Error("REVOKED");
}

function privateRotationFile(stat, device) {
  requireRotation(
    stat.isFile() &&
      stat.dev === device &&
      stat.nlink === 1n &&
      stat.uid === BigInt(process.getuid()) &&
      (stat.mode & 0o7777n) === 0o600n &&
      stat.size > 0n &&
      stat.size <= 8192n,
  );
}

function rotationBytes(previous, original, staged, digest, coordinates) {
  const body = {
    version: 1,
    root: previous.root,
    grant: previous.grantStamp,
    control: identity(previous.directory),
    original,
    coordinates,
    staged,
    digest,
  };
  return Buffer.from(JSON.stringify({ ...body, checksum: sourceDigest(JSON.stringify(body)) }));
}

function rotationPath(fd) {
  return `/proc/self/fd/${fd}/${ROTATION}`;
}

function absent(path) {
  try {
    lstatSync(path);
    return false;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return true;
  }
}

export function readCopiedRotation(fd, previous) {
  const path = rotationPath(fd);
  if (absent(path)) return null;
  const before = lstatSync(path, { bigint: true });
  privateRotationFile(before, previous.directory.dev);
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let bytes;
  try {
    unchanged(before, fstatSync(file, { bigint: true }));
    bytes = Buffer.alloc(Number(before.size));
    requireRotation(readSync(file, bytes) === bytes.length);
    unchanged(before, fstatSync(file, { bigint: true }));
  } finally {
    closeSync(file);
  }
  const { original, staged, digest, coordinates } = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  );
  requireRotation(
    validToken(original) &&
      validToken(digest) &&
      Array.isArray(coordinates) &&
      coordinates.length === 4 &&
      coordinates
        .slice(0, 3)
        .every((value) => typeof value === "string" && /^[0-9]+:[0-9]+$/u.test(value)) &&
      coordinates[3] === previous.grantStamp &&
      Array.isArray(staged) &&
      staged.length === fields.length &&
      staged.every((value) => typeof value === "string" && /^(0|[1-9][0-9]{0,19})$/u.test(value)) &&
      bytes.equals(rotationBytes(previous, original, staged, digest, coordinates)),
  );
  function check() {
    unchanged(before, lstatSync(path, { bigint: true }));
  }
  check();
  return Object.freeze({
    original,
    coordinates: Object.freeze(coordinates),
    matches: ({ stat, digest: actual }) =>
      actual === digest && fields.every((key, index) => String(stat[key]) === staged[index]),
    check,
    retire() {
      check();
      unlinkSync(path);
    },
  });
}

// Only the fixed worker arms this process after receiving an admitted frame.
// Direct local owners retain their existing token-returning contract.
export function armCopiedRotation(root, token) {
  requireRotation(!armed && validToken(token));
  const directory = lstatSync(CONTROL, { bigint: true });
  requireRotation(
    directory.isDirectory() &&
      directory.uid === BigInt(process.getuid()) &&
      (directory.mode & 0o7777n) === 0o700n &&
      realpathSync(CONTROL) === CONTROL,
  );
  const path = join(CONTROL, "token.json");
  const { bytes, stat } = readInventoryFile(path, directory.dev, 8192);
  privateRotationFile(stat, directory.dev);
  requireRotation(bytes.equals(Buffer.from(JSON.stringify({ root, token }))));
  requireRotation(absent(join(CONTROL, ROTATION)));
  armed = { root, token, directory, stat };
}

function writeRotation(fd, bytes, verify) {
  const target = rotationPath(fd);
  const temporary = `${target}.${randomUUID()}`;
  const file = openSync(temporary, "wx", 0o600);
  let published = false;
  try {
    writeFileSync(file, bytes);
    fsyncSync(file);
    const staged = fstatSync(file, { bigint: true });
    privateRotationFile(staged, fstatSync(fd, { bigint: true }).dev);
    requireRotation(staged.size === BigInt(bytes.length));
    verify();
    unchanged(staged, lstatSync(temporary, { bigint: true }));
    requireRotation(absent(target));
    renameSync(temporary, target);
    published = true;
    fsyncSync(fd);
    unchanged(fstatSync(file, { bigint: true }), lstatSync(target, { bigint: true }));
    verify();
  } finally {
    try {
      if (!published) {
        const owned = fstatSync(file, { bigint: true });
        const named = lstatSync(temporary, { bigint: true });
        if (owned.nlink === 1n && named.isFile() && identity(owned) === identity(named)) {
          unlinkSync(temporary);
          fsyncSync(fd);
        }
      }
    } finally {
      closeSync(file);
    }
  }
}

export function recordCopiedRotation(prior, staged, checkpoint) {
  if (!armed) return;
  const { root, token, directory, stat } = armed;
  requireRotation(
    prior.root === root && prior.token === token && prior.profile === COPIED_CORPUS_PROFILE,
  );
  const paths = pilotPaths(root, COPIED_CORPUS_PROFILE);
  const grantStamp = paths.grant.stamp;
  const coordinates = [paths.root, paths.sources, paths.db]
    .map((path) => identity(lstatSync(path, { bigint: true })))
    .concat(grantStamp);
  const fd = openSync(CONTROL, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    function verify() {
      checkpoint();
      requireCopiedNativeEnrollment("/pilot/Copy/Notes");
      requireRotation(identity(directory) === identity(fstatSync(fd, { bigint: true })));
      const current = lstatSync(CONTROL, { bigint: true });
      requireRotation(
        identity(current) === identity(directory) &&
          current.uid === directory.uid &&
          current.mode === directory.mode &&
          realpathSync(CONTROL) === CONTROL,
      );
      unchanged(stat, lstatSync(`/proc/self/fd/${fd}/token.json`, { bigint: true }));
      prior.checkCoordinates();
      requireRotation(
        [paths.root, paths.sources, paths.db]
          .map((path) => identity(lstatSync(path, { bigint: true })))
          .every((value, i) => value === coordinates[i]),
      );
    }
    const stamp = fields.map((key) => String(staged.stat[key]));
    writeRotation(
      fd,
      rotationBytes({ root, directory, grantStamp }, token, stamp, staged.digest, coordinates),
      verify,
    );
  } finally {
    closeSync(fd);
  }
}
