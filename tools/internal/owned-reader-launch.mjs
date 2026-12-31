// Shared fixed worker transport. The standalone wrapper retains its own runtime.
import { phaseLaunch } from "./copied-phases.mjs";
import { spawn } from "node:child_process";

export function spawnOwnedReader(worker, root, args) {
  return spawnOwnedWorker(process.execPath, worker, root, args);
}

export function spawnOwnedWorker(executable, worker, root, args, env = { LANG: "C.UTF-8" }, trial) {
  return spawn(
    executable,
    [worker, root, ...args],
    phaseLaunch(
      {
        env,
        cwd: root,
        stdio: ["pipe", "pipe", "ignore"],
        shell: false,
      },
      trial,
      "reader",
    ),
  );
}

// A launch/bind failure is not proof that the owned child has stopped.
// No writer may be admitted until the exact process has positively exited.
export function retireUnboundReader(child, timeout = 2000) {
  return new Promise((resolve, reject) => {
    if (child.exitCode != null || child.signalCode != null) {
      resolve();
      return;
    }
    const finish = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      child.removeListener("close", finish);
      reject(Error("READER_RETIREMENT_UNVERIFIED"));
    }, timeout);
    child.once("close", finish);
    child.on("error", () => {});
    try {
      child.kill("SIGKILL");
    } catch {
      // A failed signal is not proof of exit; wait for confirmation.
    }
  });
}
