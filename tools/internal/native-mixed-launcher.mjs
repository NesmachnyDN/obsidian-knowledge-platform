import { PERF_STORAGE_ENVELOPE } from "../../core/source-coordinates.mjs";
import { mixedWriterMode } from "./mixed-pilot-mode.mjs";
// Fixed packaged synthetic mixed route, selected only by admitted synthetic desktop or trusted callers, never IPC.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validMarkdownPilotRoot } from "../fixture-child-protocol.mjs";
import { bindPortableNamedMixedPilot } from "./portable-markdown-pilot.mjs";
import { admitNativeHost } from "./native-host.mjs";
import { withNativeRetirement } from "./native-writer-retirement.mjs";

const NODE = fileURLToPath(new URL("../../runtime/node", import.meta.url));
const ENTRY = fileURLToPath(new URL("../native-mixed-worker-entry.sh", import.meta.url));
// Exclusive trusted host subgroup, even across different root reservations.
let active = false;

export function nativeMixedFactory(root, candidate = false) {
  const mode = mixedWriterMode(candidate);
  if (!validMarkdownPilotRoot(root)) throw Error("BAD_REQUEST");
  if (active || !admitNativeHost().empty()) throw Error("NATIVE_WRITER_BUSY");
  return (executable, ownedRoot) => {
    if (executable !== NODE || ownedRoot !== root) throw Error("INCOMPATIBLE");
    const group = admitNativeHost();
    if (active || !group.empty()) throw Error("NATIVE_WRITER_BUSY");
    active = true;
    let child;
    try {
      child = spawn("/usr/bin/bash", [ENTRY, root, ...(mode ? [mode] : [])], {
        cwd: root,
        env: { LANG: "C.UTF-8" },
        stdio: ["pipe", "pipe", "inherit"],
        shell: false,
      });
    } catch (error) {
      // A synchronous spawn failure has no child; release only on confirmed emptiness.
      if (group.empty()) active = false;
      throw error;
    }
    const proxy = withNativeRetirement(child, group);
    proxy.once("close", () => {
      active = false;
    });
    return proxy;
  };
}

export function bindPortableNativeMixedPilot(root) {
  return bindPortableNamedMixedPilot(root, nativeMixedFactory(root));
}

export function bindPortableNativeCandidateMixedPilot(root) {
  return bindPortableNamedMixedPilot(root, nativeMixedFactory(root, true), true);
}

export function bindPortableNativePracticalMixedPilot(root) {
  return bindPortableNamedMixedPilot(
    root,
    nativeMixedFactory(root, "candidate-v8"),
    "candidate-v8",
  );
}

export function bindPortableNativeMeasurementPilot(root, expected) {
  return bindPortableNamedMixedPilot(
    root,
    nativeMixedFactory(root, PERF_STORAGE_ENVELOPE),
    PERF_STORAGE_ENVELOPE,
    expected,
  );
}
