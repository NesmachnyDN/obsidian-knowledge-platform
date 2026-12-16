// Canonical bounded descriptor reads and streaming digest, independent of search.
import { createHash, hash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";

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
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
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
export function digestFixtureFile(path, maxBytes, verify) {
  return withFixtureFile(path, maxBytes, verify, (fd, max) => {
    // Small sources already fit in one bounded buffer, including the growth
    // sentinel. Retain the streaming path for larger admitted catalogues.
    if (max < 64 * 1024) {
      const bytes = collect(fd, max);
      return { digest: hash("sha256", bytes, "hex"), length: bytes.length };
    }
    const digest = createHash("sha256");
    const buffer = Buffer.allocUnsafe(Math.min(max + 1, 64 * 1024));
    let length = 0;
    for (;;) {
      const count = readSync(fd, buffer, 0, Math.min(buffer.length, max + 1 - length));
      if (!count) break;
      length += count;
      if (length > max) throw Error("input-byte-limit");
      digest.update(buffer.subarray(0, count));
    }
    return { digest: digest.digest("hex"), length };
  });
}
