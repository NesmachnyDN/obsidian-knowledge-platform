import { createHash } from "node:crypto";
import { constants, createReadStream, lstatSync, realpathSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

// Exact member of the signed Node 22.24.0 Linux x64 archive qualified by the
// public runtime smoke. The future host harness owns the immutable mount.
const DIGEST = "72e21d4997cdf1d1b4046a02d2d8556a5efae6d1d734d077674bc6b1e83a117e";

function identity(path) {
  if (typeof path !== "string" || !isAbsolute(path) || resolve(path) !== path)
    throw Error("INCOMPATIBLE");
  const file = lstatSync(path, { bigint: true });
  if (
    realpathSync(path) !== path ||
    !file.isFile() ||
    file.nlink !== 1n ||
    file.size < 1n ||
    file.size > 128n * 1024n * 1024n ||
    (file.mode & 0o111n) === 0n
  )
    throw Error("INCOMPATIBLE");
  return [file.dev, file.ino, file.size, file.mode, file.mtimeNs, file.ctimeNs].join(":");
}

export async function admitPinnedPortableNode(executable) {
  try {
    const before = identity(executable);
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(executable, {
      flags: constants.O_RDONLY | constants.O_NOFOLLOW,
      highWaterMark: 65_536,
      signal: AbortSignal.timeout(2500),
    }))
      hash.update(chunk);
    if (hash.digest("hex") !== DIGEST) throw Error("INCOMPATIBLE");
    function verify() {
      try {
        if (identity(executable) !== before) throw Error("INCOMPATIBLE");
      } catch {
        throw Error("INCOMPATIBLE");
      }
    }
    verify();
    return { executable, verify };
  } catch {
    throw Error("INCOMPATIBLE");
  }
}
