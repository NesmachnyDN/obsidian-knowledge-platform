import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

import { checkedFixtureRoot, supportedRuntime } from "./fixture-child-protocol.mjs";
import { bindOwnedFixtureChild } from "./internal/fixture-child-session.mjs";

const WORKER = fileURLToPath(new URL("./fixture-child-worker.mjs", import.meta.url));

export function startFixtureChild(fixtureRoot, scope) {
  if (!supportedRuntime()) throw Error("INCOMPATIBLE");
  if (!["public", "restricted"].includes(scope)) throw Error("BAD_REQUEST");
  const root = checkedFixtureRoot(fixtureRoot);
  try {
    const child = fork(WORKER, [root, scope], {
      execPath: process.execPath,
      execArgv: [],
      env: { LANG: "C.UTF-8" },
      cwd: root,
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    return bindOwnedFixtureChild(child, scope);
  } catch {
    throw Error("CHILD_EXIT");
  }
}
