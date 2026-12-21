// Coordinate shape only; the owning application supplies admission and exact paths.
import {
  BATCHED_PDF_PROFILE,
  PDF_PROFILE,
  MD_SCALE_DESCRIPTOR,
  sourceProfile,
} from "./extraction-profile.mjs";
import { MAX_SOURCE_BYTES } from "./source-primitives.mjs";
const FIXTURE_ID = /^(?:g\d{2}|b\d{6})$/u;
const SOURCE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export function isFixtureId(id) {
  return typeof id === "string" && FIXTURE_ID.test(id);
}

export function isNamedSourceId(id) {
  return typeof id === "string" && SOURCE_ID.test(id);
}

function isNamedPath(path, mixed) {
  if (
    typeof path !== "string" ||
    path.length > 1024 ||
    !path.isWellFormed() ||
    sourceProfile(path, mixed) === null ||
    /[\\:\p{Cc}]/u.test(path)
  )
    return false;
  const bytes = Buffer.byteLength(path);
  if (bytes > 1024) return false;
  if (!path.includes("/")) return bytes <= 255 && !path.startsWith(".");
  return path
    .split("/")
    .every((part) => part && !part.startsWith(".") && Buffer.byteLength(part) <= 255);
}

export const BATCHED_PDF_SOURCE_BYTES = 64 * 1024 ** 2;
export const CANDIDATE_CORPUS_BYTES = 256 * 1024 ** 2;
export const MAX_MARKDOWN_BATCH = 16;

export const FIXTURE_COORDINATES = Object.freeze({
  id: isFixtureId,
  path: isFixtureId,
  basis: "trusted-synthetic-plan",
});
export const MARKDOWN_COORDINATES = Object.freeze({
  id: isNamedSourceId,
  path: (path) => isNamedPath(path, false),
  profile: (path) => sourceProfile(path),
  basis: "trusted-markdown-plan",
});

// Named mixed coordinates are opt-in, not an arbitrary Vault admission.
export const MIXED_COORDINATES = Object.freeze({
  id: isNamedSourceId,
  path: (path) => isNamedPath(path, true),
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
