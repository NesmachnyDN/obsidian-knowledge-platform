const fs = require("node:fs");
const { realpathSync } = fs;
const { opendir } = require("node:fs/promises");
const { networkInterfaces } = require("node:os");
const { join } = require("node:path");
const { checkCopiedGrant } = require("../../tools/internal/named-pilot-authority.mjs");
const {
  readInventoryFile,
  unchanged,
  inventoryStamp,
} = require("../../tools/fixture-inventory.mjs");
const {
  COPIED_CORPUS_PROFILE,
  PRACTICAL_COORDINATES,
} = require("../../core/source-coordinates.mjs");
const { cacheRoot, readGrant, withOriginal } = require("../../tools/internal/ordinary-grant.mjs");
const {
  pilotIndexStamp,
  verifyIndexOpen,
  verifyIndexStamp,
} = require("../../tools/internal/named-pilot-paths.mjs");
const { privateRestrictedMetadataFile } = require("../../tools/internal/restricted-lease.mjs");
const { validToken } = require("../../tools/internal/markdown-maintenance-protocol.mjs");
const { bindRestrictedAuthorityAsync } = require("../../tools/internal/named-pilot-authority.mjs");
const {
  admitPortableWorker,
  checkPortableWorker,
} = require("../../tools/internal/portable-worker.mjs");
const { startPortableCopiedCorpusReader } = require("../../tools/internal/named-pilot-reader.mjs");

const VISIBLE = "/pilot/Architecture-Knowledge-Pilot";
const SOURCE = "/pilot/Copy/Notes";
const RECEIPT = "/pilot/control/token.json";
const stat = (path) => fs.lstatSync(path, { bigint: true });

function requireAccess(condition) {
  if (!condition) throw Error("REVOKED");
}

function checkHost(env, interfaces) {
  requireAccess(
    env.OKP_COPIED_READ_ONLY === "1" &&
      env.XDG_CACHE_HOME === "/pilot/cache" &&
      !Object.keys(env).some((key) => key.startsWith("OKP_SYNTHETIC_")) &&
      Object.keys(interfaces).join(",") === "lo" &&
      interfaces.lo.length > 0 &&
      interfaces.lo.every(
        ({ internal, address }) =>
          internal === true && (address === "::1" || address.startsWith("127.")),
      ),
  );
}

function receipt() {
  const before = stat(RECEIPT);
  requireAccess(before.isFile() && realpathSync(RECEIPT) === RECEIPT);
  const { bytes, stat: observed } = readInventoryFile(RECEIPT, before.dev, 8192);
  unchanged(before, observed);
  requireAccess(
    observed.uid === BigInt(process.getuid()) &&
      observed.nlink === 1n &&
      (observed.mode & 0o077n) === 0n &&
      bytes.length <= 8192,
  );
  const { root, token } = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  requireAccess(
    typeof root === "string" &&
      validToken(token) &&
      bytes.equals(Buffer.from(JSON.stringify({ root, token }))),
  );
  return { root, token, observed };
}

function sameEntry(a, b) {
  requireAccess(
    a.dev === b.dev &&
      a.ino === b.ino &&
      (a.isDirectory() || (a.isFile() && a.nlink === 1n)) &&
      (b.isDirectory() || (b.isFile() && b.nlink === 1n)),
  );
}

// Stream both directories once. Each source name must resolve to the same
// physical entry in the presentation. Equal counts exclude extra visible names.
async function mapping(source, visible) {
  const roots = [source, visible].map((path) => {
    const directory = stat(path);
    requireAccess(directory.isDirectory() && realpathSync(path) === path);
    return directory;
  });
  function check() {
    unchanged(roots[0], stat(source));
    unchanged(roots[1], stat(visible));
  }
  let count = 0;
  for (const [path, compare] of [
    [source, true],
    [visible, false],
  ]) {
    const directory = await opendir(path, { bufferSize: 64 });
    for await (const { name } of directory) {
      if (name.startsWith(".")) continue;
      requireAccess(!name.includes("\ufffd"));
      if (compare) {
        const a = await fs.promises.lstat(join(source, name), { bigint: true });
        const b = await fs.promises.lstat(join(visible, name), { bigint: true }).catch(() => {
          throw Error("REVOKED");
        });
        sameEntry(a, b);
        count++;
      } else count--;
    }
    check();
  }
  requireAccess(count === 0);
  return check;
}

function snapshot() {
  checkHost(process.env, networkInterfaces());
  const proof = receipt();
  requireAccess(proof.root === cacheRoot("/pilot/Copy"));
  checkCopiedGrant(proof.root);
  const grant = readGrant(proof.root, COPIED_CORPUS_PROFILE);
  requireAccess(
    grant.vault === "/pilot/Copy" &&
      grant.subtree === "Notes" &&
      grant.sources === SOURCE &&
      cacheRoot(grant.vault) === proof.root,
  );
  return { proof, grant };
}

// Only the desktop loader supplies the visible vault. The receipt and canonical
// coordinates have no caller-controlled alternatives.
async function bindCopiedRead(visible, trial) {
  let retired = false;
  let initial, ticket, checkMapping, authority, generation, lease;
  function close() {
    if (retired) return;
    retired = true;
    authority?.close();
  }
  function leaseStamp() {
    return privateRestrictedMetadataFile(
      join(initial.proof.root, "restricted-lease.sqlite"),
      generation[0].dev,
    );
  }
  // The physical pin remains checkable after disposal closes the reader.
  function verifyPin() {
    const current = snapshot();
    unchanged(initial.proof.observed, current.proof.observed);
    requireAccess(
      current.proof.root === initial.proof.root &&
        current.proof.token === initial.proof.token &&
        current.grant.stamp === initial.grant.stamp,
    );
    checkMapping();
    if (ticket) checkPortableWorker(ticket, initial.proof.root);
    if (generation) {
      const stamp = pilotIndexStamp(current.proof.root, COPIED_CORPUS_PROFILE);
      if (stamp[2]) verifyIndexOpen(generation, stamp);
      else verifyIndexStamp(generation, stamp);
      requireAccess(!stamp[1] || stamp[1].size === 0n);
      unchanged(lease, leaseStamp());
    }
  }
  function check() {
    try {
      requireAccess(!retired);
      verifyPin();
      authority?.checkCoordinates();
    } catch {
      close();
      throw Error("REVOKED");
    }
  }
  try {
    requireAccess(visible === VISIBLE);
    trial?.begin("bindSnapshot");
    initial = snapshot();
    trial?.end("bindSnapshot");
    trial?.begin("mapping");
    checkMapping = await mapping(SOURCE, VISIBLE);
    trial?.end("mapping");
    check();
    const { root, token } = initial.proof;
    trial?.begin("readerPortable");
    ticket = await admitPortableWorker(root, initial.grant.vault, "copied-desktop");
    check();
    trial?.end("readerPortable");
    trial?.begin("authority");
    authority = await bindRestrictedAuthorityAsync(root, token, COPIED_CORPUS_PROFILE);
    check();
    trial?.end("authority");
  } catch {
    close();
    throw Error("REVOKED");
  }

  const pinFile = bindFilePin(initial.grant, VISIBLE, check, close);

  return {
    async start(current) {
      check();
      try {
        return await startPortableCopiedCorpusReader(
          initial.proof.root,
          ticket,
          initial.proof.token,
          current,
          trial,
        );
      } catch (error) {
        close();
        const revoked = Error("REVOKED");
        if (error?.retirement) revoked.retirement = error.retirement;
        throw revoked;
      }
    },
    operations: {
      scope: "restricted",
      profile: COPIED_CORPUS_PROFILE,
      vault: VISIBLE,
      sourceRoot: SOURCE,
      check,
      pinFile,
      pinGeneration() {
        check();
        generation ??= pilotIndexStamp(initial.proof.root, COPIED_CORPUS_PROFILE);
        lease ??= leaseStamp();
        check();
        return verifyPin;
      },
      close,
    },
  };
}

function bindFilePin(grant, visible, check, retire) {
  return (path, expectedStamp) => {
    const directories = new Map();
    function inspect() {
      check();
      requireAccess(PRACTICAL_COORDINATES.path(path));
      return withOriginal(grant, directories, path, (source, device) => {
        const visibleFile = join(visible, path);
        requireAccess(realpathSync(visibleFile) === visibleFile);
        const file = stat(source);
        sameEntry(file, stat(visibleFile));
        requireAccess(file.isFile() && file.dev === device);
        return file;
      });
    }
    function verify(original) {
      try {
        const file = inspect();
        if (original) unchanged(original, file);
        else if (expectedStamp !== undefined) requireAccess(inventoryStamp(file) === expectedStamp);
        return file;
      } catch {
        retire();
        throw Error("REVOKED");
      }
    }
    const original = verify();
    return () => verify(original);
  };
}

// Share the fixed admission checks with the trusted operational owner.
// Neither export accepts caller-selected coordinates or a replacement token.
module.exports = {
  bindCopiedRead,
  checkHost,
  mapping,
  bindFilePin,
  copiedSnapshot: snapshot,
  checkCopiedMapping: () => mapping(SOURCE, VISIBLE),
};
