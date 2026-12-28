// Bind one immutable catalogue and the same owned physical coordinates.
// Host and worker share this authority; it never opens or queries SQLite.
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { sourceDigest } from "../../core/source-primitives.mjs";
import {
  COPIED_CORPUS_PROFILE,
  MARKDOWN_COORDINATES,
  MIXED_COORDINATES,
  PRACTICAL_COORDINATES,
  CANDIDATE_MIXED_COORDINATES,
  SCALE_MARKDOWN_COORDINATES,
} from "../../core/source-coordinates.mjs";
import { readInventoryFile, unchanged } from "../fixture-inventory.mjs";
import { pilotLocation, pilotPaths } from "./named-pilot-paths.mjs";
import { ordinaryRoot } from "./ordinary-grant.mjs";
import { RestrictedWorkWindowExpired } from "./markdown-maintenance-protocol.mjs";
export {
  armCopiedRotation,
  readCopiedRotation,
  recordCopiedRotation,
} from "./copied-rotation-proof.mjs";
import { MD_PROFILE, MD_SCALE_PROFILE } from "../../core/extraction-profile.mjs";
import {
  observeCatalog,
  observeCatalogAsync,
  catalogFingerprint,
  catalogFingerprintAsync,
  restrictedCatalogFingerprint,
  restrictedCatalogFingerprintAsync,
  observeRestrictedCatalogEntries,
  observeRestrictedCatalogEntriesAsync,
} from "./markdown-catalog.mjs";

// Check the fixed desktop grant before pilotPaths can resolve its selection.
// The isolated owner must keep the private grant immutable during admission.
export function checkCopiedGrant(root) {
  const directory = lstatSync(root, { bigint: true });
  const { bytes } = readInventoryFile(join(root, "grant.json"), directory.dev, 8192);
  const grant = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (
    grant.vault !== "/pilot/Copy" ||
    grant.subtree !== "Notes" ||
    grant.profile !== COPIED_CORPUS_PROFILE ||
    !bytes.equals(Buffer.from(JSON.stringify(grant)))
  )
    throw Error("REVOKED");
}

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

function ordinaryAdmission(mixed, envelope, profile) {
  if (profile === undefined) return !mixed && envelope === undefined;
  if (profile !== MD_SCALE_PROFILE || mixed !== PRACTICAL_COORDINATES || envelope !== undefined)
    throw Error("INVALID_GRANT_PROFILE");
  return profile;
}

function catalogProfile(mixed, admission) {
  if (admission === MD_SCALE_PROFILE) return SCALE_MARKDOWN_COORDINATES;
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
    (!ordinaryRoot(root) ||
      admitted.scope !== "restricted" ||
      admitted.root !== root ||
      admitted.profile !== MD_PROFILE)
  )
    throw Error("REVOKED");
  const owned = ordinaryRoot(root) && !admitted ? bindNamedPilotAuthority(root) : undefined;
  try {
    return work(admitted ?? owned);
  } finally {
    owned?.close();
  }
}

// Streaming authorities retain only the descriptor fingerprint and count.
// The worker separately proves global uniqueness on its owned connection.
export function bindRestrictedAuthority(
  root,
  expected,
  published,
  profile = MD_SCALE_PROFILE,
  checkpoint,
) {
  if (![MD_SCALE_PROFILE, COPIED_CORPUS_PROFILE].includes(profile))
    throw Error("INVALID_GRANT_PROFILE");
  checkpoint?.();
  const { identities } = coordinates(root, profile);
  const initial = observeRestrictedCatalogEntries(
    join(root, "identity.json"),
    () => {},
    catalogProfile(PRACTICAL_COORDINATES, profile),
    checkpoint,
  );
  checkpoint?.();
  if (published) {
    unchanged(published.stat, initial.stat);
    if (published.digest !== initial.digest) throw Error("REVOKED");
  }
  const authority = bindStreamed(root, expected, identities, initial, profile);
  authority.verify(checkpoint);
  return authority;
}

// A rename has already committed. Derive only a recovery token from the
// writer's exact descriptor receipt, without granting access to the catalogue.
export function publishedRecoveryToken(root, published, prior) {
  prior.verifyCoordinates();
  const { identities } = coordinates(root, COPIED_CORPUS_PROFILE);
  const authority = bindStreamed(root, undefined, identities, published, COPIED_CORPUS_PROFILE);
  try {
    authority.checkCoordinates();
    prior.verifyCoordinates();
    return authority.token;
  } finally {
    authority.close();
  }
}

export async function bindCopiedRotationAsync(root, receipt, rotation) {
  const profile = COPIED_CORPUS_PROFILE;
  const { identities } = coordinates(root, profile);
  const initial = await observeRestrictedCatalogEntriesAsync(
    join(root, "identity.json"),
    () => {},
    PRACTICAL_COORDINATES,
  );
  // Rename changes ctime. Only the exact staged descriptor and complete digest
  // permit deriving a new token with the observed post-rename ctime.
  if (!identities.every((identity, i) => identity === rotation.coordinates[i]))
    throw Error("REVOKED");
  const staged = rotation.matches(initial);
  const authority = bindStreamed(
    root,
    staged ? undefined : rotation.original,
    identities,
    initial,
    profile,
  );
  try {
    if (receipt !== rotation.original && !(staged && receipt === authority.token))
      throw Error("REVOKED");
    await authority.verifyAsync();
    rotation.check();
    return authority;
  } catch (error) {
    authority.close();
    throw error;
  }
}

export async function bindRestrictedAuthorityAsync(root, expected, profile = MD_SCALE_PROFILE) {
  if (![MD_SCALE_PROFILE, COPIED_CORPUS_PROFILE].includes(profile))
    throw Error("INVALID_GRANT_PROFILE");
  const { identities } = coordinates(root, profile);
  const initial = await observeRestrictedCatalogEntriesAsync(
    join(root, "identity.json"),
    () => {},
    catalogProfile(PRACTICAL_COORDINATES, profile),
  );
  const authority = bindStreamed(root, expected, identities, initial, profile);
  await authority.verifyAsync();
  return authority;
}

function bindStreamed(root, expected, identities, initial, profile) {
  return bindObservedAuthority(
    root,
    expected,
    PRACTICAL_COORDINATES,
    identities,
    initial,
    undefined,
    profile,
  );
}

export function bindNamedPilotAuthority(root, expected, mixed, envelope, published, profile) {
  const admission = ordinaryAdmission(mixed, envelope, profile);
  const { identities: before } = coordinates(root, admission);
  const initial = observeCatalog(
    join(root, "identity.json"),
    catalogProfile(mixed, admission),
    envelope,
  );
  if (published) {
    unchanged(published.stat, initial.stat);
    if (published.digest !== initial.digest) throw Error("REVOKED");
  }
  const authority = bindObservedAuthority(
    root,
    expected,
    mixed,
    before,
    initial,
    envelope,
    admission,
  );
  authority.verify();
  return authority;
}

export async function bindNamedPilotAuthorityAsync(root, expected, mixed, envelope, profile) {
  const admission = ordinaryAdmission(mixed, envelope, profile);
  const { identities: before } = coordinates(root, admission);
  const initial = await observeCatalogAsync(
    join(root, "identity.json"),
    catalogProfile(mixed, admission),
    envelope,
  );
  const authority = bindObservedAuthority(
    root,
    expected,
    mixed,
    before,
    initial,
    envelope,
    admission,
  );
  await authority.verifyAsync();
  return authority;
}

function bindObservedAuthority(
  root,
  expected,
  mixed,
  before,
  initial,
  envelope,
  admission = false,
) {
  const { catalog, scope, sources, grant } = pilotPaths(root, admission);
  const streamed = initial.sources === undefined;
  const fingerprint = streamed ? restrictedCatalogFingerprint : catalogFingerprint;
  const fingerprintAsync = streamed ? restrictedCatalogFingerprintAsync : catalogFingerprintAsync;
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
      ...(admission === MD_SCALE_PROFILE ? ["restricted-practical-markdown"] : []),
      ...(admission === COPIED_CORPUS_PROFILE ? [admission] : []),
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
      const current = coordinates(root, grant ? admission : false);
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
  function verify(checkpoint) {
    if (retired) throw Error("REVOKED");
    if (checking) throw Error("BUSY");
    try {
      checkpoint?.();
      checkCoordinates();
      const observed =
        streamed && checkpoint ? fingerprint(catalog, checkpoint) : fingerprint(catalog);
      indexBytes = checkFingerprint(observed);
      checkpoint?.();
    } catch (error) {
      if (error instanceof RestrictedWorkWindowExpired) {
        indexBytes = null;
        throw error;
      }
      failed();
    }
  }
  async function verifyHits(hits) {
    // At most the bounded reply's coordinates are retained. Reject aliases
    // of either coordinate, including a second occurrence later in the file.
    const ids = new Map(),
      paths = new Set();
    for (const { sourceId, sourcePath } of hits) {
      if (ids.has(sourceId) && ids.get(sourceId).path !== sourcePath) throw Error("REVOKED");
      ids.set(sourceId, { path: sourcePath, seen: false });
      paths.add(sourcePath);
    }
    const observed = await observeRestrictedCatalogEntriesAsync(
      catalog,
      ({ id, pathKey }) => {
        const match = ids.get(id);
        if (!match && !paths.has(pathKey)) return;
        if (!match || match.path !== pathKey || match.seen) throw Error("REVOKED");
        match.seen = true;
      },
      catalogProfile(mixed, admission),
    );
    if ([...ids.values()].some((row) => !row.seen)) throw Error("REVOKED");
    return checkFingerprint(observed);
  }
  async function verifyAsync(hits) {
    if (retired) throw Error("REVOKED");
    if (checking) throw Error("BUSY");
    checking = true;
    try {
      checkCoordinates();
      indexBytes = hits
        ? await verifyHits(hits)
        : checkFingerprint(await fingerprintAsync(catalog));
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
          profile: grant.profile,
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
    ...(streamed
      ? { count: initial.count, checkFingerprint, verifyHits: (hits) => verifyAsync(hits) }
      : { sources: Object.freeze(initial.sources.map((row) => Object.freeze(row))) }),
    verify,
    verifyAsync,
    close: retire,
  };
}
