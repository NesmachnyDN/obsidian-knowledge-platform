// Own the exact child and its dedicated writer subgroup. No second IPC.
import { EventEmitter } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

export function withNativeRetirement(child, group, { timeoutMs = 5000 } = {}) {
  const proxy = Object.assign(new EventEmitter(), {
    pid: child.pid,
    stdin: child.stdin,
    stdout: child.stdout,
    kill: (signal) => child.kill(signal),
  });
  let forced = false,
    fault = false,
    exited = false;
  function retireDescendants() {
    try {
      if (!group.empty()) {
        forced = true;
        group.kill();
      }
    } catch {
      fault = true;
    }
  }
  child.on("error", (error) => proxy.emit("error", error));
  // After actual exit the entry cannot enroll a late writer. Killing before
  // exit alone is insufficient: the child may not yet be in the subgroup.
  child.once("exit", () => {
    exited = true;
    retireDescendants();
    proxy.emit("exit");
  });
  child.once("close", (code, signal) => {
    void (async () => {
      retireDescendants();
      const deadline = performance.now() + timeoutMs;
      while (!group.empty() && performance.now() < deadline) await delay(5);
      if (!group.empty()) throw Error("NATIVE_RETIREMENT_UNCONFIRMED");
      proxy.cleanRetirement = exited && !forced && !fault;
      proxy.emit("close", forced || fault ? 1 : code, signal);
    })().catch(() => {
      // No close acknowledgement: the maintenance owner remains reserved.
      proxy.emit("error", Error("NATIVE_RETIREMENT_UNCONFIRMED"));
    });
  });
  return proxy;
}
