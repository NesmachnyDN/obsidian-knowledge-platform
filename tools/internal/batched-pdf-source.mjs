// Candidate-only admission through the same bounded, no-follow fixture descriptor.
import { createHash } from "node:crypto";
import { lstat, open, realpath } from "node:fs/promises";
import { unchanged } from "../fixture-inventory.mjs";
import { READ_FLAGS } from "./fixture-file.mjs";
import { MAX_BATCHED_SOURCE } from "./native-converter.mjs";

function denied() {
  throw Error("NATIVE_INPUT_NOT_ADMITTED");
}

async function* checkedChunks(fd, bytes, revision, verify, signal) {
  const digest = createHash("sha256");
  let length = 0;
  for (;;) {
    signal?.throwIfAborted();
    const buffer = Buffer.allocUnsafe(Math.min(65536, bytes + 1 - length));
    const { bytesRead } = await fd.read(buffer, 0, buffer.length, length);
    if (!bytesRead) break;
    length += bytesRead;
    if (length > bytes) denied();
    const chunk = buffer.subarray(0, bytesRead);
    digest.update(chunk);
    yield chunk;
  }
  if (length !== bytes || digest.digest("hex") !== revision) denied();
  await verify();
  signal?.throwIfAborted();
}

export async function withBatchedPdfSource(path, revision, allowed, signal, consume) {
  if (typeof revision !== "string" || revision.length !== 64 || !/^[0-9a-f]{64}$/u.test(revision))
    denied();
  const bytes = allowed.get(revision);
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX_BATCHED_SOURCE) denied();
  signal?.throwIfAborted();
  const fd = await open(path, READ_FLAGS);
  try {
    const stat = await fd.stat({ bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n || stat.size !== BigInt(bytes)) denied();
    async function verify() {
      unchanged(stat, await fd.stat({ bigint: true }));
      unchanged(stat, await lstat(path, { bigint: true }));
      if ((await realpath(path)) !== path) denied();
    }
    await verify();
    const source = () => checkedChunks(fd, bytes, revision, verify, signal);
    for await (const _chunk of source()) {
      /* bounded pre-admission digest */
    }
    return await consume(source(), verify);
  } finally {
    await fd.close();
  }
}
