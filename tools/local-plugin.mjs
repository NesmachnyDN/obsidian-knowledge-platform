// Local, disabled synthetic artifact only. No host execution or real Vault.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  cpSync,
  createReadStream,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import desktop from "../plugin/desktop/entry.cjs";
import { PORTABLE_NODE_SHA256 } from "./internal/portable-worker.mjs";
import { pilotPaths } from "./internal/named-pilot-paths.mjs";

const { PLUGIN_ID, checkedConfigDir, ownedDirectory } = desktop;
const SOURCE = fileURLToPath(new URL("../", import.meta.url));
const ARCHIVE_DIGEST = "d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2";
const ARCHIVE_ROOT = "node-v22.24.0-linux-x64";
const INTEGRITY = "integrity.json";
const MAX_BYTES = 256 * 1024 * 1024;
const MAX_ENTRIES = 4096;

async function digestFile(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function regularFile(path, max) {
  const stat = lstatSync(path);
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    stat.uid !== process.getuid() ||
    (stat.mode & 0o7022) !== 0 ||
    stat.size > max ||
    realpathSync(path) !== path
  )
    throw Error("INVALID_ARTIFACT_FILE");
  return stat;
}

function artifactDirectory(path) {
  ownedDirectory(path);
  if ((lstatSync(path).mode & 0o7777) !== 0o700) throw Error("ARTIFACT_MODE_MISMATCH");
}

async function inventory(root) {
  artifactDirectory(root);
  const entries = [];
  let bytes = 0;
  async function visit(directory) {
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name);
      if (path === join(root, INTEGRITY)) continue;
      if (entries.length >= MAX_ENTRIES) throw Error("ARTIFACT_LIMIT");
      const key = relative(root, path);
      if (lstatSync(path).isDirectory()) {
        artifactDirectory(path);
        entries.push({ path: key, directory: true, mode: lstatSync(path).mode & 0o7777 });
        await visit(path);
      } else {
        const stat = regularFile(path, MAX_BYTES - bytes);
        bytes += stat.size;
        entries.push({
          path: key,
          bytes: stat.size,
          mode: stat.mode & 0o777,
          sha256: await digestFile(path),
        });
      }
    }
  }
  await visit(root);
  return { entries, bytes };
}

function receipt(entries) {
  return JSON.stringify(entries) + "\n";
}

export async function sealArtifact(root) {
  const { entries, bytes } = await inventory(root);
  const file = join(root, INTEGRITY);
  writeFileSync(file, receipt(entries), { flag: "wx", mode: 0o600 });
  chmodSync(file, 0o600);
  return { digest: await digestFile(file), entries: entries.length, bytes };
}

export async function verifyArtifact(root, expected) {
  artifactDirectory(root);
  const file = join(root, INTEGRITY);
  if ((regularFile(file, 1024 * 1024).mode & 0o7777) !== 0o600)
    throw Error("ARTIFACT_MODE_MISMATCH");
  if (!/^[a-f0-9]{64}$/u.test(expected) || (await digestFile(file)) !== expected)
    throw Error("ARTIFACT_DIGEST_MISMATCH");
  const { entries } = await inventory(root);
  if (readFileSync(file, "utf8") !== receipt(entries)) throw Error("ARTIFACT_CONTENT_MISMATCH");
  verifyMembers(root, entries);
}

function verifyMembers(root, entries) {
  const files = new Map(
    entries.filter((entry) => !entry.directory).map((entry) => [entry.path, entry]),
  );
  const required = [
    "manifest.json",
    "main.js",
    "build.json",
    "payload.files",
    "payload/runtime/node",
    "payload/runtime/LICENSE",
    "payload/node_modules/yaml/package.json",
    "payload/package-lock.json",
  ];
  if (required.some((key) => !files.has(key))) throw Error("ARTIFACT_INCOMPLETE");
  const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  const build = JSON.parse(readFileSync(join(root, "build.json"), "utf8"));
  const members = readFileSync(join(root, "payload.files"), "utf8").trim().split("\n");
  if (
    manifest.id !== PLUGIN_ID ||
    manifest.isDesktopOnly !== true ||
    !/^[a-f0-9]{40}$/u.test(build.commit) ||
    build.runtimeArchive !== ARCHIVE_DIGEST
  )
    throw Error("INVALID_PLUGIN_MANIFEST");
  if (members.length === 0 || members.some((key) => !files.has("payload/" + key)))
    throw Error("ARTIFACT_INCOMPLETE");
  if (
    files.get("payload/runtime/node").sha256 !== PORTABLE_NODE_SHA256 ||
    files.get("payload/runtime/node").mode !== 0o500
  )
    throw Error("RUNTIME_ARCHIVE_MISMATCH");
  const yaml = JSON.parse(
    readFileSync(join(root, "payload/node_modules/yaml/package.json"), "utf8"),
  );
  const lock = JSON.parse(readFileSync(join(root, "payload/package-lock.json"), "utf8"));
  if (yaml.version !== lock.packages["node_modules/yaml"].version || yaml.license !== "ISC")
    throw Error("DEPENDENCY_MISMATCH");
}

function missing(path) {
  try {
    lstatSync(path);
    return false;
  } catch (error) {
    if (error.code === "ENOENT") return true;
    throw error;
  }
}

function disabledProfile(root, configDir) {
  const paths = pilotPaths(root);
  if (!paths.exists) throw Error("PILOT_NOT_PREPARED");
  const config = join(paths.sources, checkedConfigDir(configDir));
  ownedDirectory(config);
  const enabled = join(config, "community-plugins.json");
  regularFile(enabled, 4096);
  const list = JSON.parse(readFileSync(enabled, "utf8"));
  if (!Array.isArray(list) || list.length !== 0) throw Error("PROFILE_NOT_DISABLED");
  const plugins = join(config, "plugins");
  return join(ownedDirectory(plugins), PLUGIN_ID);
}

export async function installDisabledPlugin(artifact, expected, root, configDir) {
  await verifyArtifact(artifact, expected);
  const target = disabledProfile(root, configDir);
  if (!missing(target)) throw Error("PLUGIN_ALREADY_PRESENT");
  const scratch = mkdtempSync(join(dirname(target), ".okp-install-"));
  try {
    cpSync(artifact, scratch, { recursive: true, force: false, errorOnExist: true });
    // cpSync creates directories under the process umask. The private
    // staging tree must match the sealed package modes before publication.
    normalizeModes(scratch);
    await verifyArtifact(scratch, expected);
    if (disabledProfile(root, configDir) !== target || !missing(target))
      throw Error("INSTALL_COORDINATE_CHANGED");
    renameSync(scratch, target);
    return target;
  } finally {
    // Only the fresh staging directory, never an existing installation.
    if (!missing(scratch)) rmSync(scratch, { recursive: true });
  }
}

export async function removeDisabledPlugin(expected, root, configDir) {
  const target = disabledProfile(root, configDir);
  await verifyArtifact(target, expected);
  if (disabledProfile(root, configDir) !== target) throw Error("INSTALL_COORDINATE_CHANGED");
  // Refuse unknown or modified members; the operator guarantees quiescence.
  rmSync(target, { recursive: true });
}

// Normalize the new disposable artifact, not the source or dependency cache.
function normalizeModes(directory) {
  chmodSync(directory, 0o700);
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    if (lstatSync(path).isDirectory()) normalizeModes(path);
    else {
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid())
        throw Error("INVALID_ARTIFACT_FILE");
      chmodSync(path, path.endsWith("/runtime/node") ? 0o500 : 0o600);
    }
  }
}

function git(args) {
  return execFileSync("git", args, { cwd: SOURCE, maxBuffer: 8 * 1024 * 1024 });
}

function extractMember(archive, member, output) {
  const fd = openSync(output, "wx", 0o600);
  try {
    execFileSync("tar", ["-xJOf", archive, `${ARCHIVE_ROOT}/${member}`], {
      stdio: ["ignore", fd, "inherit"],
    });
  } finally {
    closeSync(fd);
  }
}

export async function buildPlugin(runtimeArchive) {
  if (
    process.platform !== "linux" ||
    process.arch !== "x64" ||
    git(["status", "--porcelain"]).length
  )
    throw Error("CLEAN_LINUX_CHECKOUT_REQUIRED");
  const archive = realpathSync(runtimeArchive);
  regularFile(archive, 128 * 1024 * 1024);
  if ((await digestFile(archive)) !== ARCHIVE_DIGEST) throw Error("RUNTIME_ARCHIVE_MISMATCH");
  const commit = git(["rev-parse", "HEAD"]).toString().trim();
  const members = git(["show", `${commit}:tools/pilot-payload.files`])
    .toString()
    .trim()
    .split("\n");
  const stage = mkdtempSync("/tmp/okp-local-plugin-");
  try {
    const artifact = join(stage, PLUGIN_ID),
      payload = join(artifact, "payload");
    mkdirSync(payload, { recursive: true, mode: 0o700 });
    execFileSync("tar", ["-xf", "-", "-C", payload], {
      input: git(["archive", "--format=tar", commit, "--", ...members]),
    });
    execFileSync(
      "npm",
      [
        "ci",
        "--offline",
        "--omit=dev",
        "--ignore-scripts",
        "--no-bin-links",
        "--no-audit",
        "--no-fund",
      ],
      { cwd: payload, stdio: ["ignore", "ignore", "inherit"] },
    );
    const runtime = join(payload, "runtime");
    mkdirSync(runtime, { mode: 0o700 });
    extractMember(archive, "bin/node", join(runtime, "node"));
    chmodSync(join(runtime, "node"), 0o500);
    extractMember(archive, "LICENSE", join(runtime, "LICENSE"));
    const { admitPortableWorker } = await import(
      pathToFileURL(join(payload, "tools/internal/portable-worker.mjs")).href
    );
    await admitPortableWorker("/tmp/okp-markdown-pilot-Package");
    writeFileSync(
      join(artifact, "manifest.json"),
      git(["show", `${commit}:plugin/desktop/manifest.json`]),
    );
    writeFileSync(
      join(artifact, "main.js"),
      Buffer.concat([
        git(["show", `${commit}:plugin/desktop/entry.cjs`]),
        Buffer.from(
          '\nmodule.exports = module.exports.createDesktopPlugin(require("obsidian"));\n',
        ),
      ]),
    );
    writeFileSync(
      join(artifact, "build.json"),
      JSON.stringify({ commit, runtimeArchive: ARCHIVE_DIGEST }) + "\n",
    );
    writeFileSync(join(artifact, "payload.files"), members.join("\n") + "\n");
    normalizeModes(artifact);
    const result = await sealArtifact(artifact);
    await verifyArtifact(artifact, result.digest);
    return { artifact, commit, ...result };
  } catch (error) {
    rmSync(stage, { recursive: true });
    throw error;
  }
}

async function run(args) {
  const [action, ...rest] = args;
  if (action === "build" && rest.length === 1) return buildPlugin(rest[0]);
  if (action === "verify" && rest.length === 2) {
    await verifyArtifact(...rest);
    return { verified: true };
  }
  if (action === "install" && rest.length === 4)
    return { installed: await installDisabledPlugin(...rest) };
  if (action === "remove" && rest.length === 3) {
    await removeDisabledPlugin(...rest);
    return { removed: true };
  }
  throw Error("INVALID_ARGUMENTS");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.stdout.write(JSON.stringify(await run(process.argv.slice(2))) + "\n");
  } catch (error) {
    process.stderr.write(`Local plugin operation failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}
