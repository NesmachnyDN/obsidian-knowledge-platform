const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const { unchanged } = require("../../tools/fixture-inventory.mjs");
const { COPIED_CORPUS_PROFILE } = require("../../core/source-coordinates.mjs");
const { validToken } = require("../../tools/internal/markdown-maintenance-protocol.mjs");
const {
  bindRestrictedAuthorityAsync,
  bindCopiedRotationAsync,
  readCopiedRotation,
} = require("../../tools/internal/named-pilot-authority.mjs");
const { admitCopiedMaintenanceHost } = require("../../tools/internal/native-host.mjs");
const { copiedSnapshot, checkCopiedMapping } = require("./copied-read.cjs");

const CONTROL = "/pilot/control";
const stat = (path) => fs.lstatSync(path, { bigint: true });
const descriptor = (fd) => fs.fstatSync(fd, { bigint: true });
const sync = (fd) =>
  new Promise((resolve, reject) => fs.fsync(fd, (error) => (error ? reject(error) : resolve())));

function requireAccess(condition) {
  if (!condition) throw Error("REVOKED");
}

function sameIdentity(a, b) {
  return a.dev === b.dev && a.ino === b.ino;
}

function privateEntry(entry, directory) {
  requireAccess(
    entry.uid === BigInt(process.getuid()) &&
      (entry.mode & 0o7777n) === (directory ? 0o700n : 0o600n) &&
      (directory ? entry.isDirectory() : entry.isFile() && entry.nlink === 1n),
  );
}

function checkDirectory(fd, expected) {
  const current = stat(CONTROL);
  privateEntry(current, true);
  requireAccess(
    fs.realpathSync(CONTROL) === CONTROL &&
      sameIdentity(current, descriptor(fd)) &&
      sameIdentity(current, expected),
  );
}

function checkReceipt(fd, expected) {
  checkDirectory(fd, expected.directory);
  const { proof, grant } = copiedSnapshot();
  privateEntry(proof.observed, false);
  requireAccess(
    proof.observed.dev === expected.directory.dev &&
      proof.root === expected.root &&
      proof.token === expected.token &&
      grant.stamp === expected.grantStamp,
  );
  unchanged(expected.file, proof.observed);
  unchanged(proof.observed, stat(`/proc/self/fd/${fd}/token.json`));
  checkDirectory(fd, expected.directory);
}

function checkRetired(root) {
  requireAccess(admitCopiedMaintenanceHost(root).empty());
}

// The owner serializes all writers and controls the private directory. Keep
// both names relative to the open directory even if its pathname is replaced.
async function replaceReceipt(fd, previous, next, verify) {
  const directory = `/proc/self/fd/${fd}`;
  const temporary = `${directory}/.token-${randomUUID()}`;
  const target = `${directory}/token.json`;
  const bytes = Buffer.from(JSON.stringify({ root: previous.root, token: next }));
  requireAccess(bytes.length <= 8192);
  const file = fs.openSync(
    temporary,
    fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW,
    0o600,
  );
  let renamed = false;
  try {
    privateEntry(descriptor(file), false);
    fs.writeFileSync(file, bytes);
    await sync(file);
    const staged = descriptor(file);
    privateEntry(staged, false);
    requireAccess(staged.size === BigInt(bytes.length));
    verify();
    unchanged(staged, stat(temporary));
    privateEntry(stat(temporary), false);
    fs.renameSync(temporary, target);
    renamed = true;
    await sync(fd);
    const published = descriptor(file);
    privateEntry(published, false);
    requireAccess(sameIdentity(staged, published));
    return published;
  } finally {
    try {
      if (!renamed) {
        const owned = descriptor(file);
        const named = stat(temporary);
        if (owned.nlink === 1n && named.isFile() && sameIdentity(owned, named)) {
          fs.unlinkSync(temporary);
          await sync(fd);
        }
      }
    } finally {
      fs.closeSync(file);
    }
  }
}

async function syncEntry(path, expected, directory = false) {
  const flags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW;
  const file = fs.openSync(path, directory ? flags | fs.constants.O_DIRECTORY : flags);
  try {
    const actual = descriptor(file);
    privateEntry(actual, directory);
    if (directory) requireAccess(sameIdentity(actual, expected));
    else unchanged(expected, actual);
    await sync(file);
  } finally {
    fs.closeSync(file);
  }
}

async function completeReceipt({
  fd,
  previous,
  rotation,
  authority,
  checkMapping,
  publishing,
  next,
}) {
  const token = authority.token;
  requireAccess(validToken(token) && (!publishing || token === next));
  function verify(receipt) {
    rotation?.check();
    checkReceipt(fd, receipt);
    checkMapping();
    authority.checkCoordinates();
    checkRetired(receipt.root);
    checkReceipt(fd, receipt);
  }
  verify(previous);
  if (rotation) {
    // The worker may have died between rename and catalogue directory sync.
    await syncEntry(previous.root, stat(previous.root), true);
    verify(previous);
  }
  let receipt = previous;
  if (token !== previous.token) {
    const file = await replaceReceipt(fd, previous, token, () => verify(previous));
    receipt = { ...previous, file, token };
  } else if (publishing || rotation) {
    await syncEntry(`/proc/self/fd/${fd}/token.json`, previous.file);
    await sync(fd);
  }
  verify(receipt);
  if (rotation) {
    rotation.retire();
    await sync(fd);
    checkReceipt(fd, receipt);
    checkMapping();
    authority.checkCoordinates();
    checkRetired(receipt.root);
  }
  return receipt;
}

// One fixed owner per coordinator. A failed operation revokes this instance,
// including failures after rename where durability may be indeterminate.
function createCopiedOperationalReceipt() {
  let current;
  let busy = false;
  let revoked = false;

  async function operate(publishing, expected, next, full = true) {
    requireAccess(!busy && !revoked);
    busy = true;
    try {
      if (publishing) {
        requireAccess(
          current && validToken(expected) && validToken(next) && current.token === expected,
        );
      }
      const fd = fs.openSync(
        CONTROL,
        fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW,
      );
      try {
        const directory = descriptor(fd);
        checkDirectory(fd, directory);
        const { proof, grant } = copiedSnapshot();
        const previous = current ?? {
          directory,
          root: proof.root,
          token: proof.token,
          file: proof.observed,
          grantStamp: grant.stamp,
        };
        checkReceipt(fd, previous);
        checkRetired(previous.root);
        // The lightweight pin is paired only with bindCopiedRead, which owns
        // the complete async mapping/catalogue proof. Before a writer, and
        // during receipt publication, always execute the full validation.
        const rotation = readCopiedRotation(fd, previous);
        if (!full) {
          requireAccess(!rotation);
          current = previous;
          return proof.token;
        }
        const checkMapping = await checkCopiedMapping();
        checkReceipt(fd, previous);
        checkRetired(previous.root);
        // Only a fresh owner may repair a stale receipt. A live publisher must
        // also match the worker reply and the original receipt CAS operand.
        requireAccess(!rotation || publishing || !current);
        requireAccess(rotation || !publishing || next === expected);
        const authority = rotation
          ? await bindCopiedRotationAsync(previous.root, previous.token, rotation)
          : await bindRestrictedAuthorityAsync(
              previous.root,
              previous.token,
              COPIED_CORPUS_PROFILE,
            );
        try {
          current = await completeReceipt({
            fd,
            previous,
            rotation,
            authority,
            checkMapping,
            publishing,
            next,
          });
          return current.token;
        } finally {
          authority.close();
        }
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      revoked = true;
      current = undefined;
      throw Error("REVOKED");
    } finally {
      busy = false;
    }
  }

  return Object.freeze({
    pinReceipt: () => operate(false, undefined, undefined, false),
    readReceipt: () => operate(false),
    async publishReceipt(expected, next) {
      await operate(true, expected, next);
    },
  });
}

module.exports = { createCopiedOperationalReceipt };
