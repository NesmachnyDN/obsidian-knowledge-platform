// Shared fixed worker transport. The standalone wrapper retains its own runtime.
import { spawn } from "node:child_process";

export function spawnOwnedReader(worker, root, args) {
  return spawnOwnedWorker(process.execPath, worker, root, args);
}

export function spawnOwnedWorker(executable, worker, root, args, env = { LANG: "C.UTF-8" }) {
  return spawn(executable, [worker, root, ...args], {
    env,
    cwd: root,
    stdio: ["pipe", "pipe", "ignore"],
    shell: false,
  });
}
