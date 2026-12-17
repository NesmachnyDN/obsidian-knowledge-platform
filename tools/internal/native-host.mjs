// Synthetic-only trusted host coordinates. The outer launcher verifies the
// frozen runtime, package, public authority and exclusive cgroup ownership.
import { lstatSync, readFileSync, readdirSync, statfsSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";

const CONTROL = ["/writer.procs", "/writer.kill", "/writer.events"];
const READ_ONLY = ["/native-rootfs", "/native-input", "/native-authority.json", "/native-scope"];

function invalid() {
  throw Error("NATIVE_HOST_NOT_ADMITTED");
}

function mount(lines, point, readOnly) {
  const matches = lines.filter((line) => line[4] === point);
  if (matches.length !== 1) invalid();
  const entry = matches[0];
  const options = entry[5].split(",");
  if (!options.includes(readOnly ? "ro" : "rw")) invalid();
  return entry;
}

export function verifyNativeMounts(text) {
  const lines = text
    .trim()
    .split("\n")
    .map((line) => line.split(" "));
  const scope = mount(lines, "/native-scope", true);
  const cgroups = CONTROL.map((path, i) => mount(lines, path, i === 2));
  if ([scope, ...cgroups].some((line) => line[line.indexOf("-") + 1] !== "cgroup2")) invalid();
  const group = dirname(cgroups[0][3]);
  if (basename(group) !== "okp-native-writer" || dirname(group) !== scope[3]) invalid();
  for (let i = 0; i < CONTROL.length; i++) {
    if (cgroups[i][3] !== group + "/cgroup." + CONTROL[i].slice(8)) invalid();
  }
  for (const point of READ_ONLY.slice(0, -1)) mount(lines, point, true);
}

function populated(text) {
  const matches = text.match(/^populated [01]$/gmu);
  if (matches?.length !== 1) invalid();
  return matches[0] === "populated 1";
}

export function admitNativeHost() {
  verifyNativeMounts(readFileSync("/proc/self/mountinfo", "utf8"));
  for (const path of CONTROL) if (statfsSync(path).type !== 0x63677270) invalid();
  for (const [file, value] of [
    ["memory.max", "2147483648"],
    ["memory.swap.max", "0"],
    ["memory.swap.current", "0"],
    ["cpu.max", "200000 100000"],
    ["pids.max", "128"],
  ]) {
    if (readFileSync("/native-scope/" + file, "utf8").trim() !== value) invalid();
  }
  const tmp = statfsSync("/tmp");
  if (tmp.type !== 0x01021994 || tmp.blocks * tmp.bsize < 1 || tmp.blocks * tmp.bsize > 268435456)
    invalid();
  if (readdirSync("/native-input").length !== 0) invalid();
  const authority = lstatSync("/native-authority.json");
  if (!authority.isFile() || authority.size < 1 || authority.size > 1048576) invalid();
  if (!memberOf("/native-scope/cgroup.procs") && !memberOf("/writer.procs")) invalid();
  return {
    empty: () => !populated(readFileSync("/writer.events", "utf8")),
    kill: () => writeFileSync("/writer.kill", "1\n"),
  };
}

function memberOf(path) {
  return readFileSync(path, "utf8").trim().split("\n").includes(String(process.pid));
}

export function requireNativeEnrollment() {
  admitNativeHost();
  if (!memberOf("/writer.procs")) invalid();
}
