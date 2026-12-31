// Assembled as main.js by the local artifact builder; the factory is not
// exported by the installed main.js. Separate synthetic and opt-in desktop routes.
const { lstatSync, realpathSync } = require("node:fs");
const { dirname, basename, join, isAbsolute, resolve } = require("node:path");
const { networkInterfaces } = require("node:os");

const PLUGIN_ID = "okp-basic-search";

// The launcher, not this opt-in, provides filesystem/PID/profile isolation.
// Synthetic admission retains the exact isolated host checks.
function developmentHostAllowed(apiVersion, runtime = process, interfaces = networkInterfaces) {
  return (
    runtime.env.OKP_COPIED_READ_ONLY === undefined &&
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

function ordinaryHostAllowed(apiVersion, runtime = process) {
  return (
    runtime.env.OKP_SYNTHETIC_HOST === undefined &&
    runtime.env.OKP_SYNTHETIC_NATIVE_MIXED === undefined &&
    runtime.type === "renderer" &&
    runtime.platform === "linux" &&
    runtime.arch === "x64" &&
    apiVersion === "1.16.2" &&
    typeof Promise.withResolvers === "function"
  );
}

function locate(plugin, FileSystemAdapter, ordinary) {
  const { vault } = plugin.app;
  if (!(vault.adapter instanceof FileSystemAdapter)) throw Error("INCOMPATIBLE");
  const source = vault.adapter.getBasePath();
  if (
    !isAbsolute(source) ||
    resolve(source) !== source ||
    (!ordinary && basename(source) !== "sources")
  )
    throw Error("INVALID_PILOT_ROOT");
  const root = ordinary ? source : dirname(source);
  if (
    !ordinary &&
    (dirname(root) !== "/tmp" || !/^okp-markdown-pilot-[A-Za-z0-9]+$/u.test(basename(root)))
  )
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

function phaseNotice(payload, Notice, selector) {
  if (selector !== "startup" && selector !== "warm") return;
  const { phaseLimit, validPhases } = require(
    join(payload, "tools/internal/copied-maintenance-reply.mjs"),
  );
  const duration = 60000;
  let notice,
    timer,
    consumed = false,
    closed = false;
  function clear() {
    closed = true;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const current = notice;
    notice = undefined;
    try {
      current?.hide();
    } catch {
      // UI cleanup must not interrupt owner retirement.
    }
  }
  function deliver(vector) {
    if (closed || consumed || !Array.isArray(vector) || vector.length !== 17) return;
    const values = Array.from(vector);
    if (
      !values.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= phaseLimit) ||
      !values[0] ||
      !validPhases(values.slice(1, 9), values[9]) ||
      values[9] + values[10] + values[15] > values[16] ||
      values[12] + values[14] > values[16]
    )
      return;
    consumed = true;
    try {
      notice = new Notice("OKP_PHASES_V1 " + JSON.stringify(values), duration);
      // Unload can run inside the constructor, before the handle is available.
      if (closed) clear();
      else timer = setTimeout(clear, duration);
    } catch {
      clear();
    }
  }
  return { deliver, clear, afterStartup: selector === "warm" };
}

function loadOperationalPayload(payload, ItemView, env, Notice, ordinary, selector) {
  if (!ordinary || env.OKP_COPIED_OPERATIONAL !== "1" || env.OKP_COPIED_READ_ONLY !== "1")
    throw Error("HOST_NOT_ADMITTED");
  const { createCopiedOperationalOwner, visiblePath } = require(
    join(payload, "plugin/desktop/copied-operational-owner.cjs"),
  );
  const { registerCopiedDesktopSearch } = require(
    join(payload, "plugin/desktop/copied-search-view.cjs"),
  );
  const { bindOperationalEvents } = require(
    join(payload, "plugin/desktop/copied-index-controls.cjs"),
  );
  const trial = selector === env.OKP_COPIED_PHASE_TRIAL && phaseNotice(payload, Notice, selector);
  return {
    clearDiagnostic: trial?.clear,
    bindOperational: (Modal, plugin) =>
      bindOperationalEvents(
        plugin,
        () =>
          createCopiedOperationalOwner(Modal, plugin, Notice, trial?.deliver, trial?.afterStartup),
        visiblePath,
      ),
    registerOperational: (plugin, owner) =>
      registerCopiedDesktopSearch(ItemView, plugin, () => owner, true, false),
  };
}

function checkCopiedMode(vault, ordinary, env = process.env) {
  const operational = env.OKP_COPIED_OPERATIONAL;
  if (
    operational !== undefined &&
    (operational !== "1" || !ordinary || env.OKP_COPIED_READ_ONLY !== "1")
  )
    throw Error("HOST_NOT_ADMITTED");
  if (env.OKP_COPIED_READ_ONLY !== undefined) {
    if (!ordinary || env.OKP_COPIED_READ_ONLY !== "1") throw Error("HOST_NOT_ADMITTED");
    if (vault.configDir !== ".obsidian") throw Error("INVALID_CONFIG_DIR");
    if (vault.adapter.getBasePath() !== "/pilot/Architecture-Knowledge-Pilot")
      throw Error("REVOKED");
  }
  return {
    operational,
    copied: env.OKP_COPIED_READ_ONLY,
    selector: env.OKP_COPIED_PHASE_TRIAL ?? null,
  };
}

async function bindSelectedPayload(payload, operational, root, Modal, plugin, apiVersion) {
  if (operational === "1") {
    if (root !== "/pilot/Architecture-Knowledge-Pilot" || !ordinaryHostAllowed(apiVersion))
      throw Error("HOST_NOT_ADMITTED");
    return { pilot: await payload.bindOperational(Modal, plugin) };
  } else {
    return { register: payload.register, pilot: await payload.bind(root) };
  }
}

function loadPayload(
  directory,
  ItemView,
  env = process.env,
  Notice,
  ordinary = false,
  selector = env.OKP_COPIED_PHASE_TRIAL,
) {
  const flag = env.OKP_SYNTHETIC_NATIVE_MIXED;
  if (ordinary && flag !== undefined) throw Error("INVALID_SYNTHETIC_MODE");
  const binder = nativeBinders.get(flag);
  if (flag !== undefined && !binder) throw Error("INVALID_SYNTHETIC_MODE");
  // The fixed mixed factory independently checks mounts and writer ownership.
  // Never fall back to Markdown if the explicitly selected bind fails.
  const mixed = flag !== undefined;
  const payload = ownedDirectory(join(directory, "payload"));
  if (env.OKP_COPIED_OPERATIONAL !== undefined)
    return loadOperationalPayload(payload, ItemView, env, Notice, ordinary, selector);
  if (env.OKP_COPIED_READ_ONLY !== undefined) {
    if (!ordinary || env.OKP_COPIED_READ_ONLY !== "1") throw Error("HOST_NOT_ADMITTED");
    const { bindCopiedRead } = require(join(payload, "plugin/desktop/copied-read.cjs"));
    const { registerCopiedReadPilot } = require(
      join(payload, "plugin/synthetic/observed-pilot.cjs"),
    );
    const { registerCopiedDesktopSearch } = require(
      join(payload, "plugin/desktop/copied-search-view.cjs"),
    );
    return {
      bind: bindCopiedRead,
      register: (Modal, plugin, root, start, operations) =>
        registerCopiedDesktopSearch(ItemView, plugin, () =>
          registerCopiedReadPilot(Modal, plugin, root, start, operations, Notice),
        ),
    };
  }
  const bind = mixed
    ? require(join(payload, "tools/internal/native-mixed-launcher.mjs"))[binder]
    : require(join(payload, "tools/internal/portable-markdown-pilot.mjs"))[
        ordinary ? "bindOrdinaryMarkdownPilot" : "bindPortableMarkdownPilot"
      ];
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
  { Plugin, Modal, FileSystemAdapter, ItemView, Notice, apiVersion, getLanguage },
  admitHost = () => developmentHostAllowed(apiVersion) || ordinaryHostAllowed(apiVersion),
  load = loadPayload,
) {
  return class OkpBasicSearch extends Plugin {
    #retired = false;
    #owner;
    #closing = false;
    #dispose;
    #clearDiagnostic;
    #retirement;
    #waitingForLayout = false;

    get okpLocale() {
      try {
        return typeof getLanguage === "function" ? getLanguage() : "en";
      } catch {
        return "en";
      }
    }

    async onload() {
      if (this.#retired || this.#owner) throw Error("REVOKED");
      if (admitHost() !== true) throw Error("HOST_NOT_ADMITTED");
      if (this.#retired) throw Error("REVOKED");
      const ordinary = ordinaryHostAllowed(apiVersion);
      const mode = checkCopiedMode(this.app.vault, ordinary);
      const location = locate(this, FileSystemAdapter, ordinary);
      if (this.#retired || this.#owner) throw Error("REVOKED");
      // Install the settlement receipt before invoking any loader or bind.
      // Activation failure and verified owner retirement are distinct outcomes.
      this.#owner = Promise.withResolvers();
      void this.#owner.promise.catch(() => {});
      const context = {
        ...location,
        ordinary,
        ...mode,
      };
      if (ordinary && this.app.workspace?.layoutReady === false) {
        this.#awaitLayout(context);
        return;
      }
      await this.#activate(context);
    }

    #awaitLayout(context) {
      // Startup file discovery can emit vault events. Bind and register the
      // owner only after Obsidian has restored its layout. Do not await
      // layout readiness in onload: the host may need onload to return first.
      this.#waitingForLayout = true;
      try {
        this.app.workspace.onLayoutReady(() => {
          if (!this.#waitingForLayout) return;
          this.#waitingForLayout = false;
          void this.#activateAfterLayout(context).catch(() =>
            console.error("OKP startup unavailable"),
          );
        });
      } catch {
        if (this.#waitingForLayout) {
          this.#waitingForLayout = false;
          this.#owner.resolve();
        }
        throw Error("LOCAL_PILOT_UNAVAILABLE");
      }
    }

    async #activateAfterLayout(context) {
      try {
        const actual = locate(this, FileSystemAdapter, true);
        if (actual.root !== context.root || actual.directory !== context.directory)
          throw Error("REVOKED");
      } catch {
        this.#owner.resolve();
        throw Error("LOCAL_PILOT_UNAVAILABLE");
      }
      if (this.#retired) {
        this.#owner.resolve();
        return;
      }
      await this.#activate(context);
    }

    async #activate({ root, directory, ordinary, operational, copied, selector }) {
      let pilot, register, payload;
      try {
        if (
          process.env.OKP_COPIED_OPERATIONAL !== operational ||
          process.env.OKP_COPIED_READ_ONLY !== copied
        )
          throw Error("HOST_NOT_ADMITTED");
        payload = load(directory, ItemView, undefined, Notice, ordinary, selector);
        if (this.#retired) {
          this.#owner.resolve();
          return;
        }
        this.#clearDiagnostic = payload.clearDiagnostic;
        ({ pilot, register } = await bindSelectedPayload(
          payload,
          operational,
          root,
          Modal,
          this,
          apiVersion,
        ));
      } catch (error) {
        if (operational === "1" && error.message === "INDEX_RETIREMENT_UNVERIFIED")
          this.#owner.reject(Error("INDEX_RETIREMENT_UNVERIFIED"));
        else this.#owner.resolve();
        if (ordinary) throw Error("LOCAL_PILOT_UNAVAILABLE");
        throw error;
      }
      const close = operational === "1" ? () => pilot.dispose() : () => pilot.operations.close();
      if (this.#retired) {
        await this.#retireOwner(close);
        return;
      }
      try {
        this.#dispose =
          operational === "1"
            ? payload.registerOperational(this, pilot).dispose
            : register(Modal, this, root, pilot.start, pilot.operations).dispose;
      } catch (error) {
        await this.#retireOwner(() => error.retirement ?? close());
        if (ordinary) throw Error("LOCAL_PILOT_UNAVAILABLE");
        throw error;
      }
      if (this.#retired) await this.#retireOwner(this.#dispose);
    }

    #retireOwner(close) {
      if (!this.#closing) {
        this.#closing = true;
        if (!this.#retired) this.#clearDiagnostic?.();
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
      this.#clearDiagnostic?.();
      this.#clearDiagnostic = undefined;
      this.#retirement = this.#owner?.promise ?? Promise.resolve();
      if (this.#waitingForLayout) {
        // The layout callback is one-shot and may arrive after unload. Fence
        // it synchronously, settling the receipt because no bind began.
        this.#waitingForLayout = false;
        this.#owner.resolve();
      }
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
  ordinaryHostAllowed,
  checkedConfigDir,
  ownedDirectory,
  PLUGIN_ID,
};
