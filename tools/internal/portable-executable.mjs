// Admit a read-only executable by bounded asynchronous descriptor hashing.
// This helper does not launch anything or select a product runtime.
import { createHash } from "node:crypto";
import { accessSync, constants, lstatSync, realpathSync } from "node:fs";
import { open } from "node:fs/promises";
import { unchanged } from "../fixture-inventory.mjs";

const MAX_EXECUTABLE_BYTES = 128 * 1024 * 1024;
const ADMISSION_MS = 2500;

function inspect(path) {
  const stat = lstatSync(path, { bigint: true });
  if (
    !stat.isFile() ||
    stat.nlink !== 1n ||
    stat.size < 1n ||
    stat.size > BigInt(MAX_EXECUTABLE_BYTES) ||
    (stat.mode & 0o7222n) !== 0n ||
    (stat.mode & 0o111n) === 0n ||
    (stat.uid !== 0n && stat.uid !== BigInt(process.getuid())) ||
    realpathSync(path) !== path
  )
    throw Error("INCOMPATIBLE");
  // access uses real IDs; reject changed effective credentials rather than
  // admitting an executable under a different permission class.
  if (process.getuid() !== process.geteuid() || process.getgid() !== process.getegid())
    throw Error("INCOMPATIBLE");
  accessSync(path, constants.X_OK);
  return stat;
}

export async function admitExecutable(path, digest) {
  try {
    const before = inspect(path);
    const deadline = performance.now() + ADMISSION_MS;
    const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      unchanged(before, await fd.stat({ bigint: true }));
      const hash = createHash("sha256");
      const buffer = Buffer.allocUnsafe(65_536);
      let length = 0;
      for (;;) {
        const { bytesRead } = await fd.read(buffer, 0, buffer.length, null);
        length += bytesRead;
        if (length > MAX_EXECUTABLE_BYTES || performance.now() >= deadline)
          throw Error("INCOMPATIBLE");
        if (!bytesRead) break;
        hash.update(buffer.subarray(0, bytesRead));
      }
      unchanged(before, await fd.stat({ bigint: true }));
      if (BigInt(length) !== before.size || hash.digest("hex") !== digest)
        throw Error("INCOMPATIBLE");
    } finally {
      await fd.close();
    }
    let retired = false;
    function verify() {
      if (retired) throw Error("INCOMPATIBLE");
      try {
        unchanged(before, inspect(path));
      } catch {
        retired = true;
        throw Error("INCOMPATIBLE");
      }
    }
    verify();
    return verify;
  } catch {
    throw Error("INCOMPATIBLE");
  }
}
