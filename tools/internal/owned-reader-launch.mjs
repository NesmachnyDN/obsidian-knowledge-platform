// Existing standalone spawn options; portable host admission is a separate concern.
import { spawn } from "node:child_process";

export function spawnOwnedReader(worker, root, args) {
  return spawn(process.execPath, [worker, root, ...args], {
    env: { LANG: "C.UTF-8" },
    cwd: root,
    stdio: ["pipe", "pipe", "ignore"],
    shell: false,
  });
}
