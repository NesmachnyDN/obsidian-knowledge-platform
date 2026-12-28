const { lstatSync, realpathSync, readdirSync } = require("node:fs");
const { networkInterfaces } = require("node:os");
const { join } = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { readInventoryFile, unchanged } = require("../../tools/fixture-inventory.mjs");
const {
  COPIED_CORPUS_PROFILE,
  PRACTICAL_COORDINATES,
} = require("../../core/source-coordinates.mjs");
const { cacheRoot, readGrant, withOriginal } = require("../../tools/internal/ordinary-grant.mjs");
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
const stat = (path) => lstatSync(path, { bigint: true });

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

function visibleNames(directory) {
  const names = readdirSync(directory).filter((name) => !name.startsWith("."));
  requireAccess(names.every((name) => !name.includes("\ufffd")));
  return names.sort();
}

function sameEntry(source, visible) {
  const a = stat(source);
  const b = stat(visible);
  requireAccess(
    a.dev === b.dev &&
      a.ino === b.ino &&
      (a.isDirectory() || (a.isFile() && a.nlink === 1n)) &&
      (b.isDirectory() || (b.isFile() && b.nlink === 1n)),
  );
  return [a.dev, a.ino];
}

function mapping() {
  const vault = stat(VISIBLE);
  requireAccess(vault.isDirectory() && realpathSync(VISIBLE) === VISIBLE);
  const names = visibleNames(SOURCE);
  requireAccess(isDeepStrictEqual(names, visibleNames(VISIBLE)));
  const entries = names.map((name) => [
    name,
    ...sameEntry(join(SOURCE, name), join(VISIBLE, name)),
  ]);
  return { vault: [vault.dev, vault.ino], entries };
}

function snapshot() {
  checkHost(process.env, networkInterfaces());
  const proof = receipt();
  const grant = readGrant(proof.root, COPIED_CORPUS_PROFILE);
  requireAccess(
    grant.vault === "/pilot/Copy" &&
      grant.subtree === "Notes" &&
      grant.sources === SOURCE &&
      cacheRoot(grant.vault) === proof.root,
  );
  return { proof, grant, mapping: mapping() };
}

// Only the desktop loader supplies the visible vault. The receipt and canonical
// coordinates have no caller-controlled alternatives.
async function bindCopiedRead(visible) {
  let retired = false;
  let initial, ticket;
  function check() {
    try {
      requireAccess(!retired);
      const current = snapshot();
      unchanged(initial.proof.observed, current.proof.observed);
      requireAccess(
        current.proof.root === initial.proof.root &&
          current.proof.token === initial.proof.token &&
          current.grant.stamp === initial.grant.stamp &&
          isDeepStrictEqual(current.mapping, initial.mapping),
      );
      if (ticket) checkPortableWorker(ticket, initial.proof.root);
    } catch {
      retired = true;
      throw Error("REVOKED");
    }
  }
  try {
    requireAccess(visible === VISIBLE);
    initial = snapshot();
    const { root, token } = initial.proof;
    ticket = await admitPortableWorker(root, initial.grant.vault);
    check();
    const authority = await bindRestrictedAuthorityAsync(root, token, COPIED_CORPUS_PROFILE);
    try {
      check();
      authority.checkCoordinates();
    } finally {
      authority.close();
    }
  } catch {
    throw Error("REVOKED");
  }

  function pinFile(path) {
    check();
    try {
      requireAccess(PRACTICAL_COORDINATES.path(path));
      const directories = new Map();
      const inspect = () =>
        withOriginal(initial.grant, directories, path, (source, device) => {
          const visibleFile = join(VISIBLE, path);
          requireAccess(realpathSync(visibleFile) === visibleFile);
          sameEntry(source, visibleFile);
          const file = stat(source);
          requireAccess(file.isFile() && file.dev === device && file.nlink === 1n);
          return file;
        });
      const original = inspect();
      return () => {
        check();
        try {
          unchanged(original, inspect());
        } catch {
          retired = true;
          throw Error("REVOKED");
        }
      };
    } catch {
      retired = true;
      throw Error("REVOKED");
    }
  }

  return {
    async start(current) {
      check();
      try {
        return await startPortableCopiedCorpusReader(
          initial.proof.root,
          ticket,
          initial.proof.token,
          current,
        );
      } catch {
        retired = true;
        throw Error("REVOKED");
      }
    },
    operations: {
      scope: "restricted",
      profile: COPIED_CORPUS_PROFILE,
      vault: VISIBLE,
      sourceRoot: SOURCE,
      check,
      pinFile,
      close() {
        retired = true;
      },
    },
  };
}

module.exports = { bindCopiedRead, checkHost };
