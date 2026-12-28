// Shared host controls. The outer owner verifies the frozen runtime, package,
// enrollment and exclusive cgroup ownership.
import { lstatSync, readFileSync, readdirSync, statfsSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { COPIED_CORPUS_PROFILE } from "../../core/source-coordinates.mjs";
import { cacheRoot, readGrant } from "./ordinary-grant.mjs";

const CONTROL = ["/writer.procs", "/writer.kill", "/writer.events"];
const PUBLIC = "/native-authority.json";
export const COPIED_ENROLLMENT = "/copied-native-authority.json";
export const COPIED_MAINTENANCE_VAULT = "/pilot/Copy";
const COPIED_MAINTENANCE_SOURCES = "/pilot/Copy/Notes";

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
  verifyMounts(text, PUBLIC);
}

function verifyMounts(text, authority, sources) {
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
  for (const point of ["/native-rootfs", "/native-input", authority]) mount(lines, point, true);
  if (sources) {
    const point = sources.replace(
      /[ \t\n\\]/gu,
      (char) => "\\" + char.charCodeAt(0).toString(8).padStart(3, "0"),
    );
    mount(lines, point, true);
    if (lines.some((line) => line[4]?.startsWith(point + "/"))) invalid();
  }
}

function populated(text) {
  const matches = text.match(/^populated [01]$/gmu);
  if (matches?.length !== 1) invalid();
  return matches[0] === "populated 1";
}

export function admitNativeHost() {
  return admit(PUBLIC);
}

function admit(authorityPath, sources) {
  verifyMounts(readFileSync("/proc/self/mountinfo", "utf8"), authorityPath, sources);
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
  const authority = lstatSync(authorityPath);
  if (!authority.isFile() || authority.size < 1 || authority.size > 1048576) invalid();
  if (!memberOf("/native-scope/cgroup.procs") && !memberOf("/writer.procs")) invalid();
  return {
    empty: () => !populated(readFileSync("/writer.events", "utf8")),
    kill: () => writeFileSync("/writer.kill", "1\n"),
  };
}

function membersOf(path) {
  return readFileSync(path, "utf8").trim().split("\n");
}

function memberOf(path) {
  return membersOf(path).includes(String(process.pid));
}

export function requireNativeEnrollment() {
  admitNativeHost();
  if (!memberOf("/writer.procs")) invalid();
}

export function checkCopiedMaintenanceScope(root) {
  if (root !== cacheRoot(COPIED_MAINTENANCE_VAULT)) invalid();
  const grant = readGrant(root, COPIED_CORPUS_PROFILE);
  if (
    grant.vault !== COPIED_MAINTENANCE_VAULT ||
    grant.subtree !== "Notes" ||
    grant.sources !== COPIED_MAINTENANCE_SOURCES
  )
    invalid();
}

export function admitCopiedMaintenanceHost(root) {
  checkCopiedMaintenanceScope(root);
  const group = admit(COPIED_ENROLLMENT, COPIED_MAINTENANCE_SOURCES);
  if (!memberOf("/native-scope/cgroup.procs") || memberOf("/writer.procs") || !group.empty())
    invalid();
  return {
    ...group,
    enrolled(pid) {
      if (!Number.isSafeInteger(pid) || pid <= 0) invalid();
      const members = readFileSync("/writer.procs", "utf8").trim();
      if (!members) return false;
      if (members !== String(pid) || membersOf("/native-scope/cgroup.procs").includes(String(pid)))
        invalid();
      return !group.empty();
    },
  };
}

export function requireCopiedNativeEnrollment(sources) {
  if (typeof sources !== "string" || !sources.startsWith("/")) invalid();
  const group = admit(COPIED_ENROLLMENT, sources);
  if (!memberOf("/writer.procs") || group.empty()) invalid();
}
