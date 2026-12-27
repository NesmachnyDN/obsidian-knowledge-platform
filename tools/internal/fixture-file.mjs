// Canonical bounded descriptor reads and streaming digest, independent of search.
import { createHash, hash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { open } from "node:fs/promises";

export const READ_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const CHUNK_BYTES = 64 * 1024;
// One idle full-chunk buffer for digest-only reads. Taking it removes it
// from circulation until the read finishes; overlapping reads allocate their own.
let digestScratch;

function takeDigestScratch(max) {
  const size = Math.min(max + 1, CHUNK_BYTES);
  if (size !== CHUNK_BYTES || !digestScratch) return Buffer.allocUnsafe(size);
  const buffer = digestScratch;
  digestScratch = undefined;
  return buffer;
}

export function collect(fd, maxBytes) {
  const buffer = Buffer.allocUnsafe(maxBytes + 1);
  let length = 0;
  while (length < buffer.length) {
    const count = readSync(fd, buffer, length, buffer.length - length);
    if (!count) break;
    length += count;
  }
  if (length > maxBytes) throw Error("input-byte-limit");
  return buffer.subarray(0, length);
}

// The caller binds the trusted path; optional descriptor verification is used
// by the inventory observer. All fixture reads share the same bounded I/O.
function withFixtureFile(path, maxBytes, verify, consume) {
  const fd = openSync(path, READ_FLAGS);
  try {
    const file = fstatSync(fd, { bigint: true });
    if (!file.isFile() || file.size > maxBytes) throw Error("invalid-fixture-file");
    verify?.(file);
    const result = consume(fd, maxBytes);
    if (verify) verify(fstatSync(fd, { bigint: true }));
    return result;
  } finally {
    closeSync(fd);
  }
}

export function readFixtureFile(path, maxBytes, verify) {
  return withFixtureFile(path, maxBytes, verify, collect);
}

// Rehash all exact bytes without allocating a catalogue-sized buffer.
export function digestFixtureFile(path, maxBytes, verify, visit) {
  return withFixtureFile(path, maxBytes, verify, (fd, max) => {
    // Small sources already fit in one bounded buffer, including the growth
    // sentinel. Retain the streaming path for larger admitted catalogues.
    if (max < CHUNK_BYTES) {
      const bytes = collect(fd, max);
      const digest = hash("sha256", bytes, "hex");
      visit?.(bytes);
      return { digest, length: bytes.length };
    }
    const digest = createHash("sha256");
    const buffer = Buffer.allocUnsafe(Math.min(max + 1, CHUNK_BYTES));
    let length = 0;
    for (;;) {
      const count = readSync(fd, buffer, 0, Math.min(buffer.length, max + 1 - length));
      if (!count) break;
      length += count;
      if (length > max) throw Error("input-byte-limit");
      const chunk = buffer.subarray(0, count);
      digest.update(chunk);
      visit?.(chunk);
    }
    return { digest: digest.digest("hex"), length };
  });
}

// Host-only alternative: descriptor reads yield to the event loop, with the
// same bounded growth sentinel and identity checks as the synchronous path.
export async function digestFixtureFileAsync(path, max, verify, collectBytes = false, visit) {
  const fd = await open(path, READ_FLAGS);
  let buffer;
  try {
    const stat = await fd.stat({ bigint: true });
    if (!stat.isFile() || stat.size > max) throw Error("invalid-fixture-file");
    verify(stat);
    const digest = createHash("sha256");
    buffer = collectBytes ? Buffer.allocUnsafe(max + 1) : takeDigestScratch(max);
    let length = 0;
    for (;;) {
      const offset = collectBytes ? length : 0;
      const { bytesRead } = await fd.read(
        buffer,
        offset,
        Math.min(CHUNK_BYTES, max + 1 - length),
        null,
      );
      if (!bytesRead) break;
      length += bytesRead;
      if (length > max) throw Error("input-byte-limit");
      const chunk = buffer.subarray(offset, offset + bytesRead);
      digest.update(chunk);
      visit?.(chunk);
    }
    verify(await fd.stat({ bigint: true }));
    return {
      digest: digest.digest("hex"),
      length,
      ...(collectBytes ? { bytes: buffer.subarray(0, length) } : {}),
    };
  } finally {
    if (!collectBytes && buffer?.length === CHUNK_BYTES) digestScratch ??= buffer;
    await fd.close();
  }
}
