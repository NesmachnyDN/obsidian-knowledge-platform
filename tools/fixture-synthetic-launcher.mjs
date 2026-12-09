import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { bindFramedFixtureChild } from "./internal/fixture-stdio-session.mjs";

const NODE = "/work/node-bin";
const DIGEST = "3517c2df0b2f8cd7f422b4b8450ef81c6889f08eb03e281d6de9079b15e6a327";
const WORKER = "/work/tools/fixture-stdio-worker.mjs";
const ROOT = "/tmp/okp-child-fixture-HostProof";

async function checkMountedExecutable() {
  try {
    const file = await lstat(NODE);
    if (!file.isFile() || (await realpath(NODE)) !== NODE || file.size > 128 * 1024 * 1024)
      throw Error();
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(NODE, {
      highWaterMark: 65_536,
      signal: AbortSignal.timeout(2500),
    }))
      hash.update(chunk);
    if (hash.digest("hex") !== DIGEST) throw Error();
  } catch {
    throw Error("INCOMPATIBLE");
  }
}

// Only the optional, approved disposable fixture manifest uses these fixed private mount paths.
export async function startSyntheticPluginWorker(scope) {
  if (scope !== "public" && scope !== "restricted") throw Error("BAD_REQUEST");
  await checkMountedExecutable();
  try {
    return bindFramedFixtureChild(
      spawn(NODE, [WORKER, ROOT, scope], {
        cwd: ROOT,
        env: { LANG: "C.UTF-8" },
        stdio: ["pipe", "pipe", "ignore"],
        shell: false,
      }),
      scope,
    );
  } catch {
    throw Error("CHILD_EXIT");
  }
}
