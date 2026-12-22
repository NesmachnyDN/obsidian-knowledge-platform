// The trusted synthetic caller binds the path. Close the verified descriptor
// before launching; the private snapshot is the only byte array sent to stdin.
import { lstat, realpath } from "node:fs/promises";
import { exactRevision } from "../../core/docx-scale-evidence.mjs";
import { unchanged } from "../fixture-inventory.mjs";
import { digestFixtureFileAsync } from "./fixture-file.mjs";
import { MAX_DOCX_SCALE_SOURCE } from "./native-converter.mjs";

function denied() {
  throw Error("NATIVE_INPUT_NOT_ADMITTED");
}

export async function readDocxScaleSource(path, revision, allowed, signal) {
  signal?.throwIfAborted();
  if (!exactRevision(revision)) denied();
  const bytes = allowed.get(revision);
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX_DOCX_SCALE_SOURCE) denied();
  const stat = await lstat(path, { bigint: true });
  if (
    !stat.isFile() ||
    stat.nlink !== 1n ||
    stat.size !== BigInt(bytes) ||
    (await realpath(path)) !== path
  )
    denied();
  const observed = await digestFixtureFileAsync(
    path,
    bytes,
    (actual) => unchanged(stat, actual),
    true,
  );
  unchanged(stat, await lstat(path, { bigint: true }));
  if (observed.length !== bytes || observed.digest !== revision || (await realpath(path)) !== path)
    denied();
  signal?.throwIfAborted();
  return observed.bytes;
}
