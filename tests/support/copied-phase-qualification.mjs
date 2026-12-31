// Trusted local host only. The caller supplies the live OKP instance and the
// host's own obsidian exports. No plugin manager or host loader overrides.
import { createRequire } from "node:module";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { networkInterfaces } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import entry from "../../plugin/desktop/entry.cjs";
import { verifyArtifact } from "../../tools/local-plugin.mjs";
import { cacheRoot } from "../../tools/internal/ordinary-grant.mjs";
import {
  admitCopiedMaintenanceHost,
  COPIED_MAINTENANCE_VAULT,
} from "../../tools/internal/native-host.mjs";
import { phaseLimit } from "../../tools/internal/copied-maintenance-reply.mjs";

const require = createRequire(import.meta.url);
const directory = "/pilot/Architecture-Knowledge-Pilot/.obsidian/plugins/okp-basic-search";
const desktop = directory + "/payload/plugin/desktop";
const main = directory + "/main.js";
const attempted = new WeakSet();

function check(condition) {
  if (!condition) throw Error("QUALIFICATION_HOLD");
}

function checkRenderer(plugin, api) {
  check(entry.ordinaryHostAllowed(api.apiVersion));
  check(process.env.OKP_COPIED_OPERATIONAL === "1" && process.env.OKP_WRITER_PHASES === undefined);
  check(plugin instanceof api.Plugin && plugin.app.workspace.layoutReady === true);
  check(typeof api.Modal === "function" && typeof api.Notice === "function");
  const { vault } = plugin.app;
  check(vault.adapter instanceof api.FileSystemAdapter && vault.configDir === ".obsidian");
  check(vault.adapter.getBasePath() === "/pilot/Architecture-Knowledge-Pilot");
  check(
    plugin.manifest.id === entry.PLUGIN_ID &&
      plugin.manifest.dir === ".obsidian/plugins/okp-basic-search",
  );
  const root = vault.adapter.getBasePath();
  for (const path of [root, root + "/.obsidian", root + "/.obsidian/plugins", directory])
    entry.ownedDirectory(path);
}

function admit() {
  return admitCopiedMaintenanceHost(cacheRoot(COPIED_MAINTENANCE_VAULT));
}

function checkEmpty(admitHost) {
  const group = admitHost();
  check(group.empty() === true);
}

function checkSupport() {
  const root = "/okp-qualification";
  const file = root + "/tests/support/copied-phase-qualification.mjs";
  check(fileURLToPath(import.meta.url) === file && realpathSync(file) === file);
  const mounts = readFileSync("/proc/self/mountinfo", "utf8")
    .split("\n")
    .map((line) => line.split(" "))
    .filter((fields) => fields[4] === root || fields[4]?.startsWith(root + "/"));
  check(mounts.length === 1 && mounts[0][4] === root && mounts[0][5].split(",").includes("ro"));
}

function installedModule(loaded, name) {
  const path = desktop + "/" + name + ".cjs";
  check(realpathSync(path) === path && require.resolve(path) === path);
  const children = loaded.children.filter((child) => child.filename === path);
  check(children.length === 1 && children[0].loaded && require.cache[path] === children[0]);
  check(children[0].exports === require(path));
  return children[0].exports;
}

// Require the live class itself. A fresh evaluation of main.js, even from
// identical bytes, cannot prove which loader admitted the ordinary owner.
function installedBinding(plugin, api) {
  const source = readFileSync(new URL("../../plugin/desktop/entry.cjs", import.meta.url), "utf8");
  check(
    readFileSync(main, "utf8") ===
      source + '\nmodule.exports = module.exports.createDesktopPlugin(require("obsidian"));\n',
  );
  check(require.resolve(main) === main && realpathSync(main) === main);
  // Read existing loader evidence only. Never load a replacement main or
  // populate, evict or override cache entries.
  const loaded = require.cache[main];
  check(loaded?.loaded && loaded.filename === main);
  const Installed = loaded.exports;
  check(Object.getPrototypeOf(plugin) === Installed.prototype);
  check(plugin.onunload === Installed.prototype.onunload && !Object.hasOwn(plugin, "retirement"));
  check(loaded.require("obsidian") === api);
  const { createCopiedOperationalOwner, visiblePath } = installedModule(
    loaded,
    "copied-operational-owner",
  );
  const { bindOperationalEvents } = installedModule(loaded, "copied-index-controls");
  const { checkHost } = require(desktop + "/copied-read.cjs");
  checkHost(process.env, networkInterfaces());
  check(
    [
      createCopiedOperationalOwner,
      visiblePath,
      bindOperationalEvents,
      plugin.registerEvent,
      plugin.app.vault.on,
      plugin.app.vault.offref,
    ].every((fn) => typeof fn === "function"),
  );
  return { createCopiedOperationalOwner, visiblePath, bindOperationalEvents, checkHost };
}

async function prepare(plugin, api, digest) {
  try {
    check(entry.ordinaryHostAllowed(api.apiVersion));
  } catch {
    throw Error("QUALIFICATION_RENDERER");
  }
  try {
    check(typeof digest === "string" && /^[a-f0-9]{64}$/u.test(digest));
    checkSupport();
    await verifyArtifact(directory, digest);
    checkRenderer(plugin, api);
    check(!attempted.has(plugin) && plugin.retirement === undefined);
    const binding = installedBinding(plugin, api);
    checkEmpty(admit);
    return binding;
  } catch {
    throw Error("QUALIFICATION_PREFLIGHT");
  }
}

export async function preflight(plugin, api, digest) {
  await prepare(plugin, api, digest);
  return true;
}

// Keep the receipt from this transition. A prior unload or a rejected
// drain can never authorize another bind.
export async function withRetiredOwner(plugin, admitHost, bind, exercise) {
  try {
    check(!attempted.has(plugin) && plugin.retirement === undefined);
    attempted.add(plugin);
    checkEmpty(admitHost);
    check(plugin.onunload() === undefined);
    const receipt = plugin.retirement;
    check(receipt instanceof Promise);
    check((await receipt) === undefined);
    check(plugin.retirement === receipt);
    checkEmpty(admitHost);
    const owner = await bind();
    let result;
    try {
      result = await exercise(owner);
    } finally {
      const disposal = owner.dispose();
      check(disposal instanceof Promise);
      check((await disposal) === undefined);
    }
    check(plugin.retirement === receipt);
    checkEmpty(admitHost);
    return result;
  } catch {
    throw Error("QUALIFICATION_HOLD");
  }
}

function reconciled(owner, status) {
  check(status.phase === "reconciled" && owner.checkAdmission());
}

async function exercise(owner, Modal, afterStartup) {
  reconciled(owner, await owner.resume());
  await owner.searchIn(Modal);
  // Give the local operator time to submit the fixed query, then inspect
  // the immediate counted result. These waits are outside the measured plan.
  if (afterStartup) {
    await wait(15000);
    reconciled(owner, owner.snapshot());
    const plan = owner.start();
    try {
      check(owner.snapshot().phase === "discovering" && owner.checkAdmission());
    } finally {
      reconciled(owner, await plan);
    }
  }
  await wait(15000);
  reconciled(owner, owner.snapshot());
}

export async function qualify(plugin, api, digest, afterStartup) {
  check(typeof afterStartup === "boolean");
  const { createCopiedOperationalOwner, visiblePath, bindOperationalEvents, checkHost } =
    await prepare(plugin, api, digest);
  try {
    let sample,
      deliveries = 0;
    function sink(vector) {
      deliveries++;
      if (
        Array.isArray(vector) &&
        vector.length === 17 &&
        vector.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= phaseLimit)
      )
        sample = vector.slice();
    }
    return await withRetiredOwner(
      plugin,
      admit,
      () => {
        checkRenderer(plugin, api);
        checkHost(process.env, networkInterfaces());
        return bindOperationalEvents(
          plugin,
          () => createCopiedOperationalOwner(api.Modal, plugin, api.Notice, sink, afterStartup),
          visiblePath,
        );
      },
      async (owner) => {
        await exercise(owner, api.Modal, afterStartup);
        check(deliveries === 1 && sample?.[0] > 0);
        return sample;
      },
    );
  } catch {
    throw Error("QUALIFICATION_HOLD");
  }
}
