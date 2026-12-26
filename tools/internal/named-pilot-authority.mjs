// Bind one immutable catalogue and the same owned physical coordinates.
// Host and worker share this authority; it never opens or queries SQLite.
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { sourceDigest } from "../../core/source-primitives.mjs";
import {
  MARKDOWN_COORDINATES,
  MIXED_COORDINATES,
  PRACTICAL_COORDINATES,
  CANDIDATE_MIXED_COORDINATES,
} from "../../core/source-coordinates.mjs";
import { unchanged } from "../fixture-inventory.mjs";
import { pilotLocation, pilotPaths } from "./named-pilot-paths.mjs";
import { ordinaryRoot } from "./ordinary-grant.mjs";
import {
  observeCatalog,
  observeCatalogAsync,
  catalogFingerprint,
  catalogFingerprintAsync,
} from "./markdown-catalog.mjs";

function coordinates(root, allowOrdinary) {
  const paths = pilotPaths(root, allowOrdinary);
  if (!paths.exists) throw Error("invalid-pilot-coordinate");
  return {
    identities: [paths.root, paths.sources, paths.db]
      .map(pathIdentity)
      .concat(paths.grant?.stamp ?? []),
    indexBytes: paths.indexBytes,
  };
}

function identity({ dev, ino }) {
  return `${dev}:${ino}`;
}

function pathIdentity(path) {
  return identity(lstatSync(path, { bigint: true }));
}

// The only missing coordinate at bootstrap is the exclusive creator's index.
export function prepareNamedBootstrap(root, mixed, envelope) {
  const paths = pilotLocation(root);
  const parents = [paths.root, paths.sources].map(pathIdentity);
  const initial = observeCatalog(paths.catalog, mixed, envelope);
  if (pilotPaths(root).exists) throw Error("REVOKED");
  function verify() {
    if (pathIdentity(root) !== parents[0] || pathIdentity(paths.sources) !== parents[1])
      throw Error("REVOKED");
    unchanged(initial.stat, lstatSync(paths.catalog, { bigint: true }));
  }
  return {
    verify,
    sources: initial.sources,
    bindCreated(stat) {
      if (stat.size !== 0n || stat.nlink !== 1n) throw Error("REVOKED");
      const before = [...parents, identity(stat)];
      const authority = bindObservedAuthority(root, undefined, mixed, before, initial, envelope);
      authority.verify();
      return authority;
    },
  };
}

function catalogProfile(mixed) {
  return mixed === PRACTICAL_COORDINATES || mixed === CANDIDATE_MIXED_COORDINATES
    ? mixed
    : mixed
      ? MIXED_COORDINATES
      : MARKDOWN_COORDINATES;
}

// Borrow an admitted owner or bind and retire a local authority for this operation.
export function withOrdinaryWriter(root, admitted, work) {
  if (
    admitted &&
    (!ordinaryRoot(root) || admitted.scope !== "restricted" || admitted.root !== root)
  )
    throw Error("REVOKED");
  const owned = ordinaryRoot(root) && !admitted ? bindNamedPilotAuthority(root) : undefined;
  try {
    return work(admitted ?? owned);
  } finally {
    owned?.close();
  }
}

export function bindNamedPilotAuthority(root, expected, mixed, envelope, published) {
  const { identities: before } = coordinates(root, !mixed && envelope === undefined);
  const initial = observeCatalog(join(root, "identity.json"), catalogProfile(mixed), envelope);
  if (published) {
    unchanged(published.stat, initial.stat);
    if (published.digest !== initial.digest) throw Error("REVOKED");
  }
  const authority = bindObservedAuthority(root, expected, mixed, before, initial, envelope);
  authority.verify();
  return authority;
}

export async function bindNamedPilotAuthorityAsync(root, expected, mixed, envelope) {
  const { identities: before } = coordinates(root, !mixed && envelope === undefined);
  const initial = await observeCatalogAsync(
    join(root, "identity.json"),
    catalogProfile(mixed),
    envelope,
  );
  const authority = bindObservedAuthority(root, expected, mixed, before, initial, envelope);
  await authority.verifyAsync();
  return authority;
}

function bindObservedAuthority(root, expected, mixed, before, initial, envelope) {
  const { catalog, scope, sources, grant } = pilotPaths(root, !mixed && envelope === undefined);
  const stamp = ["dev", "ino", "size", "mtimeNs", "ctimeNs"].map((key) =>
    String(initial.stat[key]),
  );
  const token = sourceDigest(
    JSON.stringify([
      root,
      scope,
      before,
      stamp,
      initial.digest,
      ...(envelope === undefined ? [] : [envelope]),
      ...(mixed === PRACTICAL_COORDINATES
        ? ["named-mixed-v8"]
        : mixed === CANDIDATE_MIXED_COORDINATES
          ? ["named-mixed-v6"]
          : mixed
            ? ["named-mixed"]
            : []),
    ]),
  );
  if (expected !== undefined && token !== expected) throw Error("REVOKED");
  let retired = false,
    checking = false,
    indexBytes = null;
  function retire() {
    retired = true;
    indexBytes = null;
  }
  function verifyCoordinates() {
    if (retired) throw Error("REVOKED");
    try {
      const current = coordinates(root, Boolean(grant));
      if (before.every((value, i) => value === current.identities[i])) return current.indexBytes;
    } catch {
      failed();
    }
    failed();
  }
  function checkCoordinates() {
    const bytes = verifyCoordinates();
    unchanged(initial.stat, lstatSync(catalog, { bigint: true }));
    return bytes;
  }
  function checkFingerprint(actual) {
    unchanged(initial.stat, actual.stat);
    if (initial.digest !== actual.digest) throw Error("REVOKED");
    return checkCoordinates();
  }
  function failed() {
    retire();
    throw Error("REVOKED");
  }
  function verify() {
    if (retired) throw Error("REVOKED");
    if (checking) throw Error("BUSY");
    try {
      checkCoordinates();
      indexBytes = checkFingerprint(catalogFingerprint(catalog));
    } catch {
      failed();
    }
  }
  async function verifyAsync() {
    if (retired) throw Error("REVOKED");
    if (checking) throw Error("BUSY");
    checking = true;
    try {
      checkCoordinates();
      indexBytes = checkFingerprint(await catalogFingerprintAsync(catalog));
    } catch {
      failed();
    } finally {
      checking = false;
    }
  }
  return {
    sourceRoot: sources,
    scope,
    ...(grant
      ? {
          root,
          vault: grant.vault,
          subtree: grant.subtree,
          checkedIndexBytes() {
            if (retired || checking) throw Error("REVOKED");
            return indexBytes;
          },
        }
      : {}),
    token,
    envelope,
    verifyCoordinates,
    checkCoordinates,
    sources: Object.freeze(initial.sources.map((row) => Object.freeze(row))),
    verify,
    verifyAsync,
    close: retire,
  };
}
