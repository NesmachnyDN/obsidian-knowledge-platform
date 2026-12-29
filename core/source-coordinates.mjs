// Coordinate shape only; the owning application supplies admission and exact paths.
import {
  BATCHED_PDF_PROFILE,
  PDF_PROFILE,
  MD_SCALE_DESCRIPTOR,
  MD_SCALE_PROFILE,
  sourceProfile,
} from "./extraction-profile.mjs";
import { BATCHED_PDF_DESCRIPTOR } from "./evidence-locator.mjs";
import { MAX_CORPUS_BYTES, MAX_SOURCE_BYTES } from "./source-primitives.mjs";
import { descriptorForPath } from "./practical-profiles.mjs";
const FIXTURE_ID = /^(?:g\d{2}|b\d{6})$/u;
const SOURCE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export function isFixtureId(id) {
  return typeof id === "string" && FIXTURE_ID.test(id);
}

export function isNamedSourceId(id) {
  return typeof id === "string" && SOURCE_ID.test(id);
}

function validSearchOffset(offset) {
  return Number.isSafeInteger(offset) && offset >= 0 && offset <= 100_000;
}

// A source selection is a bounded query projection, never a path or authority.
export function validSearchSelection(selection, id = isNamedSourceId) {
  if (
    !selection ||
    Object.getPrototypeOf(selection) !== Object.prototype ||
    !["sources", "source", "fragments"].includes(selection.kind)
  )
    return false;
  const keys = Object.keys(selection);
  const fields = selection.kind === "source" ? ["kind", "sourceId", "offset"] : ["kind", "offset"];
  if (Object.hasOwn(selection, "count")) {
    if (selection.count !== true) return false;
    fields.push("count");
  }
  if (selection.kind === "sources" && keys.length === 1 && keys[0] === "kind") return true;
  return (
    keys.length === fields.length &&
    fields.every((key) => Object.hasOwn(selection, key)) &&
    (selection.kind !== "source" || id(selection.sourceId)) &&
    validSearchOffset(selection.offset)
  );
}

// Markdown originals are opened by exact local file identity, not a native
// binary link. Linux permits a colon followed by space in such a leaf; do not broaden
// directory, drive-like, binary or non-Linux coordinates.
function supportedPunctuation(path) {
  if (!path.includes(":")) return true;
  const leaf = path.slice(path.lastIndexOf("/") + 1);
  return (
    process.platform === "linux" &&
    leaf.endsWith(".md") &&
    !/:(?! )/u.test(leaf) &&
    !leaf.startsWith(":") &&
    !leaf.endsWith(":.md") &&
    !path.slice(0, path.lastIndexOf("/") + 1).includes(":") &&
    !/^[A-Za-z]:/u.test(leaf)
  );
}

function isNamedPath(path, profile) {
  if (
    typeof path !== "string" ||
    path.length > 1024 ||
    !path.isWellFormed() ||
    !profile ||
    /[\\\p{Cc}]/u.test(path) ||
    !supportedPunctuation(path)
  )
    return false;
  const bytes = Buffer.byteLength(path);
  if (bytes > 1024) return false;
  if (!path.includes("/")) return bytes <= 255 && !path.startsWith(".");
  return path
    .split("/")
    .every((part) => part && !part.startsWith(".") && Buffer.byteLength(part) <= 255);
}

export const BATCHED_PDF_SOURCE_BYTES = BATCHED_PDF_DESCRIPTOR.maxBytes;
export const CANDIDATE_CORPUS_BYTES = 256 * 1024 ** 2;
export const MAX_MARKDOWN_BATCH = 16;

export const FIXTURE_COORDINATES = Object.freeze({
  id: isFixtureId,
  path: isFixtureId,
  basis: "trusted-synthetic-plan",
});
export const MARKDOWN_COORDINATES = Object.freeze({
  id: isNamedSourceId,
  path: (path) => isNamedPath(path, sourceProfile(path)),
  profile: (path) => sourceProfile(path),
  basis: "trusted-markdown-plan",
});

// Named mixed coordinates are opt-in, not an arbitrary Vault admission.
export const MIXED_COORDINATES = Object.freeze({
  id: isNamedSourceId,
  path: (path) => isNamedPath(path, sourceProfile(path, true)),
  profile: (path) => sourceProfile(path, true),
  basis: "trusted-named-mixed-plan",
});

// Explicitly selected by the trusted candidate owner; no default mapping changes.
export const CANDIDATE_MIXED_COORDINATES = Object.freeze({
  ...MIXED_COORDINATES,
  profile(path) {
    const profile = sourceProfile(path, true);
    return profile === PDF_PROFILE ? BATCHED_PDF_PROFILE : profile;
  },
  maxBytes: (path) => (path.endsWith(".pdf") ? BATCHED_PDF_SOURCE_BYTES : MAX_SOURCE_BYTES),
  basis: "trusted-named-mixed-plan",
});

// v7 is selected only by the explicit core owner; no mixed or default mapping.
export const SCALE_MARKDOWN_COORDINATES = Object.freeze({
  ...MARKDOWN_COORDINATES,
  profile: (path) =>
    typeof path === "string" && path.endsWith(MD_SCALE_DESCRIPTOR.suffix)
      ? MD_SCALE_DESCRIPTOR.profile
      : null,
  basis: "trusted-scale-markdown-plan",
});

export const PRACTICAL_COORDINATES = Object.freeze({
  ...MIXED_COORDINATES,
  profile: (path) => descriptorForPath(path)?.profile ?? null,
  maxBytes: (path) => descriptorForPath(path)?.maxBytes,
  path: (path) => isNamedPath(path, descriptorForPath(path)),
  basis: "trusted-practical-mixed-plan",
});
export const COPIED_CORPUS_PROFILE = "restricted-copied-mixed-v8";
export const PERF_STORAGE_ENVELOPE = "perf-storage-01";
export function corpusByteLimit(coordinates, scope, envelope) {
  if (envelope !== undefined) {
    if (
      envelope !== PERF_STORAGE_ENVELOPE ||
      coordinates !== PRACTICAL_COORDINATES ||
      scope !== "public"
    )
      throw Error("invalid-corpus-envelope");
    return 2304 * 1024 ** 2;
  }
  if (coordinates === PRACTICAL_COORDINATES && scope === "restricted") return MAX_CORPUS_BYTES;
  return coordinates === PRACTICAL_COORDINATES || coordinates === CANDIDATE_MIXED_COORDINATES
    ? CANDIDATE_CORPUS_BYTES
    : MAX_CORPUS_BYTES;
}

// Only trusted owners issue grants after admitting their synthetic fixture.
// The entry points check the opaque grant against their exact owned coordinate.
const practicalGrants = new WeakMap();
export function bindPracticalEnvelope(path, scope, envelope) {
  corpusByteLimit(PRACTICAL_COORDINATES, scope, envelope);
  if (envelope === undefined) return undefined;
  const grant = Object.freeze({});
  practicalGrants.set(grant, { path, scope, envelope });
  return grant;
}
export function checkedPracticalEnvelope(path, scope, grant) {
  if (grant === undefined) return undefined;
  const binding = practicalGrants.get(grant);
  if (!binding || binding.path !== path || binding.scope !== scope)
    throw Error("invalid-corpus-envelope");
  return binding.envelope;
}

export function guardedCoordinates(coordinates) {
  return coordinates === PRACTICAL_COORDINATES || coordinates === SCALE_MARKDOWN_COORDINATES;
}

// Issued only inside the trusted owner after physical grant and catalogue
// admission. The connection hook is private to the owner, never an IPC option.
const restrictedOwners = new WeakMap();
const attachedOwners = new WeakMap();

export function checkOwnerConnection(db, owner) {
  if (owner !== undefined && attachedOwners.get(owner) !== db)
    throw Error("invalid-restricted-owner");
}

export function bindRestrictedOwner(path, authority, attach, lease, signal, initialProof, scan) {
  if (
    authority.scope !== "restricted" ||
    ![MD_SCALE_PROFILE, COPIED_CORPUS_PROFILE].includes(authority.profile) ||
    path !== authority.root + "/index.sqlite" ||
    typeof attach !== "function"
  )
    throw Error("invalid-restricted-owner");
  authority.verify(scan);
  const grant = Object.freeze({});
  const owner = {
    path,
    authority,
    scan,
    mixed: authority.profile === COPIED_CORPUS_PROFILE,
    lease,
    signal,
    initialProof: lease && authority.profile === COPIED_CORPUS_PROFILE ? initialProof : undefined,
    attach(db) {
      if (attachedOwners.has(owner)) throw Error("invalid-restricted-owner");
      owner.admission = attach(db);
      attachedOwners.set(owner, db);
    },
  };
  restrictedOwners.set(grant, owner);
  return grant;
}

export function checkedRestrictedOwner(path, scope, coordinates, grant) {
  if (grant === undefined) return undefined;
  const owner = restrictedOwners.get(grant);
  if (
    !owner ||
    owner.path !== path ||
    scope !== "restricted" ||
    coordinates !== PRACTICAL_COORDINATES
  )
    throw Error("invalid-restricted-owner");
  restrictedOwners.delete(grant);
  owner.authority.verify(owner.scan);
  return owner;
}
