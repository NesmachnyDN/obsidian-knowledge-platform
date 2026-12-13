import { spawn } from "node:child_process";
import { admitPinnedPortableNode } from "./internal/pinned-portable-node.mjs";
import { bindFramedFixtureChild } from "./internal/fixture-stdio-session.mjs";

const NODE = "/work/node-bin";
const WORKER = "/work/tools/fixture-stdio-worker.mjs";
const ROOT = "/tmp/okp-child-fixture-HostProof";

// Only the optional, approved disposable fixture manifest uses these fixed private mount paths.
export async function startSyntheticPluginWorker(scope) {
  if (scope !== "public" && scope !== "restricted") throw Error("BAD_REQUEST");
  const runtime = await admitPinnedPortableNode(NODE);
  runtime.verify();
  try {
    return bindFramedFixtureChild(
      spawn(runtime.executable, [WORKER, ROOT, scope], {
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
