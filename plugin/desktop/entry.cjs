// Assembled as main.js by the local artifact builder; the factory is not
// exported by the installed main.js. Development-only synthetic host admission.
const { lstatSync, realpathSync } = require("node:fs");
const { dirname, basename, join, isAbsolute, resolve } = require("node:path");
const { networkInterfaces } = require("node:os");

const PLUGIN_ID = "okp-basic-search";

// The launcher, not this opt-in, provides filesystem/PID/profile isolation.
// An ordinary desktop session and an unqualified runtime remain denied.
function developmentHostAllowed(apiVersion, runtime = process, interfaces = networkInterfaces) {
  return (
    runtime.env.OKP_SYNTHETIC_HOST === "1" &&
    runtime.type === "renderer" &&
    runtime.platform === "linux" &&
    runtime.arch === "x64" &&
    runtime.versions.electron === "43.8.9" &&
    runtime.versions.node === "24.22.1" &&
    apiVersion === "1.15.1" &&
    typeof Promise.withResolvers === "function" &&
    Object.keys(interfaces()).join(",") === "lo"
  );
}

function checkedConfigDir(configDir) {
  // The existing source inventory excludes hidden subtrees, not arbitrary
  // visible configuration folders. Refuse those rather than index them.
  if (typeof configDir !== "string" || !/^\.[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/u.test(configDir))
    throw Error("INVALID_CONFIG_DIR");
  return configDir;
}

function ownedDirectory(path) {
  const stat = lstatSync(path);
  if (
    !stat.isDirectory() ||
    stat.uid !== process.getuid() ||
    (stat.mode & 0o022) !== 0 ||
    realpathSync(path) !== path
  )
    throw Error("INVALID_PLUGIN_DIRECTORY");
  return path;
}

function locate(plugin, FileSystemAdapter) {
  const { vault } = plugin.app;
  if (!(vault.adapter instanceof FileSystemAdapter)) throw Error("INCOMPATIBLE");
  const source = vault.adapter.getBasePath();
  if (!isAbsolute(source) || resolve(source) !== source || basename(source) !== "sources")
    throw Error("INVALID_PILOT_ROOT");
  const root = dirname(source);
  if (dirname(root) !== "/tmp" || !/^okp-markdown-pilot-[A-Za-z0-9]+$/u.test(basename(root)))
    throw Error("INVALID_PILOT_ROOT");
  const config = checkedConfigDir(vault.configDir);
  const relative = `${config}/plugins/${PLUGIN_ID}`;
  if (plugin.manifest.id !== PLUGIN_ID || plugin.manifest.dir !== relative)
    throw Error("INVALID_PLUGIN_DIRECTORY");
  for (const path of [source, join(source, config), join(source, config, "plugins")])
    ownedDirectory(path);
  return { root, directory: ownedDirectory(join(source, relative)) };
}

const nativeBinders = new Map([
  ["1", "bindPortableNativeMixedPilot"],
  ["2", "bindPortableNativeCandidateMixedPilot"],
  ["3", "bindPortableNativePracticalMixedPilot"],
  ["perf-storage-01", "bindPortableNativeMeasurementPilot"],
]);

function loadPayload(directory, ItemView, env = process.env, Notice) {
  const flag = env.OKP_SYNTHETIC_NATIVE_MIXED;
  const binder = nativeBinders.get(flag);
  if (flag !== undefined && !binder) throw Error("INVALID_SYNTHETIC_MODE");
  // The fixed mixed factory independently checks mounts and writer ownership.
  // Never fall back to Markdown if the explicitly selected bind fails.
  const mixed = flag !== undefined;
  const payload = ownedDirectory(join(directory, "payload"));
  const bind = mixed
    ? require(join(payload, "tools/internal/native-mixed-launcher.mjs"))[binder]
    : require(join(payload, "tools/internal/portable-markdown-pilot.mjs"))
        .bindPortableMarkdownPilot;
  const expectedRoot = env.OKP_SYNTHETIC_MEASUREMENT_ROOT;
  const expectedToken = env.OKP_SYNTHETIC_MEASUREMENT_TOKEN;
  function bindMeasurement(root) {
    if (typeof expectedRoot !== "string" || root !== expectedRoot) throw Error("REVOKED");
    if (typeof expectedToken !== "string" || !/^[a-f0-9]{64}$/u.test(expectedToken))
      throw Error("BAD_REQUEST");
    return bind(root, expectedToken);
  }
  const { registerDesktopStatusPilot } = require(join(payload, "plugin/desktop/index-status.cjs"));
  return {
    bind: flag === "perf-storage-01" ? bindMeasurement : bind,
    register: (Modal, plugin, root, start, operations) =>
      registerDesktopStatusPilot(ItemView, Modal, plugin, root, start, operations, mixed, Notice),
  };
}

// The installed entry calls this factory without overrides. The explicit
// development opt-in is not operational admission or a sandbox. Only tests
// supply a different policy or loader.
function createDesktopPlugin(
  { Plugin, Modal, FileSystemAdapter, ItemView, Notice, apiVersion },
  admitHost = () => developmentHostAllowed(apiVersion),
  load = loadPayload,
) {
  return class OkpBasicSearch extends Plugin {
    #retired = false;
    #owner;
    #closing = false;
    #dispose;
    #retirement;

    async onload() {
      if (this.#retired || this.#owner) throw Error("REVOKED");
      if (admitHost() !== true) throw Error("HOST_NOT_ADMITTED");
      if (this.#retired) throw Error("REVOKED");
      const location = locate(this, FileSystemAdapter);
      if (this.#retired || this.#owner) throw Error("REVOKED");
      // Install the settlement receipt before invoking any loader or bind.
      // Activation failure and verified owner retirement are distinct outcomes.
      this.#owner = Promise.withResolvers();
      void this.#owner.promise.catch(() => {});
      await this.#activate(location);
    }

    async #activate({ root, directory }) {
      let pilot, register;
      try {
        const payload = load(directory, ItemView, undefined, Notice);
        if (this.#retired) {
          this.#owner.resolve();
          return;
        }
        register = payload.register;
        pilot = await payload.bind(root);
      } catch (error) {
        // A failed portable bind has released its reserved owner slot.
        this.#owner.resolve();
        throw error;
      }
      if (this.#retired) {
        await this.#retireOwner(() => pilot.operations.close());
        return;
      }
      try {
        this.#dispose = register(Modal, this, root, pilot.start, pilot.operations).dispose;
      } catch (error) {
        await this.#retireOwner(() => error.retirement ?? pilot.operations.close());
        throw error;
      }
      if (this.#retired) await this.#retireOwner(this.#dispose);
    }

    #retireOwner(close) {
      if (!this.#closing) {
        this.#closing = true;
        try {
          void Promise.resolve(close()).then(this.#owner.resolve, this.#owner.reject);
        } catch (error) {
          this.#owner.reject(error);
        }
      }
      return this.#owner.promise;
    }

    onunload() {
      if (this.#retired) return;
      // Obsidian need not await onunload. Revoke callbacks synchronously and
      // retain the same receipt through pending or reentrant activation.
      this.#retired = true;
      this.#retirement = this.#owner?.promise ?? Promise.resolve();
      if (this.#dispose) this.#retireOwner(this.#dispose);
      void this.#retirement.catch(() => console.error("OKP retirement failed"));
    }

    get retirement() {
      return this.#retirement;
    }
  };
}

module.exports = {
  createDesktopPlugin,
  loadPayload,
  developmentHostAllowed,
  checkedConfigDir,
  ownedDirectory,
  PLUGIN_ID,
};
