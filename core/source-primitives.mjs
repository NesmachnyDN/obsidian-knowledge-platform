// Shared source limits and byte identity; no storage or parser dependency.
import { createHash } from "node:crypto";
import { MD_SCALE_DESCRIPTOR } from "./extraction-profile.mjs";

export const MAX_SOURCE_BYTES = 64 * 1024;
export const MAX_SOURCES = 10_000;
// Named trees also contain directories and non-indexable entries.
export const MAX_NAMED_ENTRIES = 2 * MAX_SOURCES;
export const MAX_CORPUS_BYTES = 32 * 1024 * 1024;

export function sourceDigest(raw) {
  return createHash("sha256").update(raw).digest("hex");
}

export function checkedRead(read, id) {
  return readWithin(read, id, MAX_SOURCE_BYTES);
}

export function checkedScaleRead(read, id) {
  return readWithin(read, id, MD_SCALE_DESCRIPTOR.maxBytes);
}

function readWithin(read, id, maxBytes) {
  const raw = read(id, maxBytes);
  if (!(raw instanceof Uint8Array) || raw.length > maxBytes) throw Error("source-limit");
  return raw;
}
