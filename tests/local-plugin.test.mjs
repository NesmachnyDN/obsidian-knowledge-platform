import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import entry from "../plugin/desktop/entry.cjs";
import {
  sealArtifact,
  verifyArtifact,
  buildPlugin,
  installDisabledPlugin,
  removeDisabledPlugin,
} from "../tools/local-plugin.mjs";

const { createDesktopPlugin, loadPayload, developmentHostAllowed, checkedConfigDir, PLUGIN_ID } =
  entry;
class Plugin {}
class Modal {}
class FileSystemAdapter {
  constructor(root) {
    this.root = root;
  }
  getBasePath() {
    return this.root;
  }
}
const api = { Plugin, Modal, FileSystemAdapter };

function temporary(t, prefix = "/tmp/okp-local-test-") {
  const root = mkdtempSync(prefix);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function pluginFixture(t, policy, load, configDir = ".custom-obsidian", hostApi = api) {
  const root = temporary(t, "/tmp/okp-markdown-pilot-");
  const source = join(root, "sources");
  const dir = `${configDir}/plugins/${PLUGIN_ID}`;
  mkdirSync(join(source, dir), { recursive: true, mode: 0o700 });
  const C = createDesktopPlugin(hostApi, policy, load);
  const plugin = new C();
  plugin.app = { vault: { adapter: new FileSystemAdapter(source), configDir } };
  plugin.manifest = { id: PLUGIN_ID, dir };
  return { plugin, root, source, directory: join(source, dir) };
}

test("installed loader selects native mixed only on explicit synthetic host request", async (t) => {
  const directory = temporary(t);
  const payload = join(directory, "payload");
  const tools = join(payload, "tools/internal");
  const plugin = join(payload, "plugin/desktop");
  for (const path of [tools, plugin]) mkdirSync(path, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(tools, "portable-markdown-pilot.mjs"),
    'export const bindPortableMarkdownPilot = () => "markdown";',
  );
  writeFileSync(
    join(tools, "native-mixed-launcher.mjs"),
    'export async function bindPortableNativeMixedPilot(){ throw Error("NATIVE_HOST_NOT_ADMITTED"); } export const bindPortableNativeCandidateMixedPilot = () => "candidate"; export const bindPortableNativePracticalMixedPilot = () => "practical"; export const bindPortableNativeMeasurementPilot = (...args) => args;',
  );
  writeFileSync(
    join(plugin, "index-status.cjs"),
    "exports.registerDesktopStatusPilot = (view, ...args) => [view, ...args.slice(-2)];",
  );
  class ItemView {}
  const normal = loadPayload(directory, ItemView, {});
  assert.equal(normal.bind(), "markdown");
  assert.deepEqual(normal.register(), [ItemView, false, undefined]);
  class Notice {}
  const mixed = loadPayload(directory, ItemView, { OKP_SYNTHETIC_NATIVE_MIXED: "1" }, Notice);
  assert.deepEqual(mixed.register(), [ItemView, true, Notice]);
  await assert.rejects(mixed.bind(), /NATIVE_HOST_NOT_ADMITTED/u);
  const candidate = loadPayload(directory, ItemView, { OKP_SYNTHETIC_NATIVE_MIXED: "2" }, Notice);
  assert.equal(candidate.bind(), "candidate");
  assert.equal(
    loadPayload(directory, ItemView, { OKP_SYNTHETIC_NATIVE_MIXED: "3" }).bind(),
    "practical",
  );
  const root = "/tmp/okp-markdown-pilot-Prepared";
  const token = "a".repeat(64);
  const env = {
    OKP_SYNTHETIC_NATIVE_MIXED: "perf-storage-01",
    OKP_SYNTHETIC_MEASUREMENT_ROOT: root,
    OKP_SYNTHETIC_MEASUREMENT_TOKEN: token,
  };
  assert.deepEqual(loadPayload(directory, ItemView, env).bind(root), [root, token]);
  assert.throws(
    () => loadPayload(directory, ItemView, env).bind("/tmp/okp-markdown-pilot-Other"),
    /REVOKED/u,
  );
  const located = pluginFixture(
    t,
    () => true,
    () => loadPayload(directory, ItemView, env),
  );
  assert.notEqual(located.root, root);
  await assert.rejects(located.plugin.onload(), /REVOKED/u);
  located.plugin.onunload();
  await located.plugin.retirement;
  for (const change of [
    { OKP_SYNTHETIC_MEASUREMENT_ROOT: undefined },
    { OKP_SYNTHETIC_MEASUREMENT_ROOT: "/tmp" },
    { OKP_SYNTHETIC_MEASUREMENT_TOKEN: undefined },
    { OKP_SYNTHETIC_MEASUREMENT_TOKEN: "malformed" },
  ])
    assert.throws(() => loadPayload(directory, ItemView, { ...env, ...change }).bind(root));
  assert.equal(
    loadPayload(directory, ItemView, { ...env, OKP_SYNTHETIC_NATIVE_MIXED: "3" }).bind(root),
    "practical",
  );
  assert.deepEqual(candidate.register(), [ItemView, true, Notice]);
  for (const flag of ["0", "", "true", "4"])
    assert.throws(
      () => loadPayload(directory, ItemView, { OKP_SYNTHETIC_NATIVE_MIXED: flag }),
      /INVALID_SYNTHETIC_MODE/u,
    );
});

test("shipping host policy refuses before reading Vault or loading payload", async () => {
  const C = createDesktopPlugin(api);
  const plugin = new C();
  Object.defineProperty(plugin, "app", {
    get() {
      throw Error("must not touch Vault");
    },
  });
  await assert.rejects(plugin.onload(), /HOST_NOT_ADMITTED/u);
  assert.equal(plugin.onunload(), undefined);
  await plugin.retirement;
  await assert.rejects(plugin.onload(), /REVOKED/u);
});

test("development opt-in requires exact renderer and loopback-only network", () => {
  const runtime = {
    env: { OKP_SYNTHETIC_HOST: "1" },
    type: "renderer",
    platform: "linux",
    arch: "x64",
    versions: { electron: "43.8.9", node: "24.22.1" },
  };
  const loopback = () => ({ lo: [] });
  assert.equal(developmentHostAllowed("1.15.1", runtime, loopback), true);
  for (const change of [
    { env: {} },
    { type: "browser" },
    { platform: "win32" },
    { arch: "arm64" },
    { versions: { ...runtime.versions, node: "24.24.0" } },
    { versions: { ...runtime.versions, electron: "43.10.0" } },
  ])
    assert.equal(developmentHostAllowed("1.15.1", { ...runtime, ...change }, loopback), false);
  assert.equal(developmentHostAllowed("1.16.0", runtime, loopback), false);
  assert.equal(
    developmentHostAllowed("1.15.1", runtime, () => ({ lo: [], eth0: [] })),
    false,
  );
  assert.equal(
    developmentHostAllowed("1.15.1", runtime, () => ({})),
    false,
  );
});

test("even admitted development host refuses a non-pilot source root", async (t) => {
  const root = temporary(t);
  const C = createDesktopPlugin(
    api,
    () => true,
    () => {
      throw Error("must not load");
    },
  );
  const plugin = new C();
  plugin.app = {
    vault: { adapter: new FileSystemAdapter(join(root, "sources")), configDir: ".obsidian" },
  };
  plugin.manifest = { id: PLUGIN_ID, dir: ".obsidian/plugins/" + PLUGIN_ID };
  await assert.rejects(plugin.onload(), /INVALID_PILOT_ROOT/u);
});

test("custom hidden config and manifest path resolve exactly; unsafe coordinates refuse", async (t) => {
  let loaded = 0;
  const { plugin, directory } = pluginFixture(
    t,
    () => true,
    (path) => {
      assert.equal(path, directory);
      loaded++;
      throw Error("expected stop");
    },
  );
  for (const invalid of ["", "..", "visible", ".a/b", "/tmp", ".a\\b"]) {
    assert.throws(() => checkedConfigDir(invalid), /INVALID_CONFIG_DIR/u);
  }
  const manifest = plugin.manifest;
  for (const dir of [
    undefined,
    directory,
    "wrong",
    ".obsidian/plugins/" + PLUGIN_ID,
    `./${manifest.dir}`,
    `${manifest.dir}/`,
    `.custom-obsidian/plugins/../plugins/${PLUGIN_ID}`,
  ]) {
    plugin.manifest = { ...manifest, dir };
    await assert.rejects(plugin.onload(), /INVALID_PLUGIN_DIRECTORY/u);
  }
  plugin.manifest = manifest;
  const adapter = plugin.app.vault.adapter;
  plugin.app.vault.adapter = {};
  await assert.rejects(plugin.onload(), /INCOMPATIBLE/u);
  plugin.app.vault.adapter = adapter;
  assert.equal(loaded, 0);
  await assert.rejects(plugin.onload(), /expected stop/u);
  assert.equal(loaded, 1);
});

test("unload during pending binding prevents registration and awaits owner retirement", async (t) => {
  const pending = Promise.withResolvers();
  const retired = Promise.withResolvers();
  let closed = 0,
    registered = 0;
  const { plugin } = pluginFixture(
    t,
    () => true,
    () => ({
      bind: () => pending.promise,
      register: () => {
        registered++;
      },
    }),
  );
  const loading = plugin.onload();
  assert.equal(plugin.onunload(), undefined);
  const receipt = plugin.retirement;
  pending.resolve({
    operations: {
      close() {
        closed++;
        return retired.promise;
      },
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closed, 1);
  assert.equal(registered, 0);
  let done = false;
  void receipt.then(() => {
    done = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(done, false);
  retired.resolve();
  await Promise.all([loading, receipt]);
  plugin.onunload();
  assert.equal(plugin.retirement, receipt);
});

test("registered owner synchronously revokes and keeps async receipt", async (t) => {
  const retired = Promise.withResolvers();
  let disposed = 0;
  const pilot = {
    start() {},
    operations: {
      close() {
        throw Error("double close");
      },
    },
  };
  const { plugin, root } = pluginFixture(
    t,
    () => true,
    () => ({
      bind: async (actual) => {
        assert.equal(actual, root);
        return pilot;
      },
      register: (modal, owner, actual, start, operations) => {
        assert.deepEqual(
          [modal, owner, actual, start, operations],
          [Modal, plugin, root, pilot.start, pilot.operations],
        );
        return {
          dispose() {
            disposed++;
            return retired.promise;
          },
        };
      },
    }),
  );
  await plugin.onload();
  assert.equal(plugin.onunload(), undefined);
  assert.equal(disposed, 1);
  plugin.onunload();
  assert.equal(disposed, 1);
  retired.resolve();
  await plugin.retirement;
});

test("registration failures release either transferred or untransferred owner", async (t) => {
  for (const transferred of [false, true]) {
    let closed = 0;
    const error = Error("registration failure");
    if (transferred) error.retirement = Promise.resolve();
    const { plugin } = pluginFixture(
      t,
      () => true,
      () => ({
        bind: async () => ({
          operations: {
            close: async () => {
              closed++;
            },
          },
        }),
        register: () => {
          throw error;
        },
      }),
    );
    await assert.rejects(plugin.onload(), /registration failure/u);
    assert.equal(closed, transferred ? 0 : 1);
  }
});

test("reentrant unload during loader prevents binding and retires without an owner", async (t) => {
  let binds = 0,
    repeated,
    receipt;
  const { plugin } = pluginFixture(
    t,
    () => true,
    () => {
      repeated = assert.rejects(plugin.onload(), /REVOKED/u);
      plugin.onunload();
      receipt = plugin.retirement;
      return {
        bind() {
          binds++;
        },
        register() {
          assert.fail("registration after unload");
        },
      };
    },
  );
  await plugin.onload();
  await repeated;
  assert.ok(receipt instanceof Promise);
  await receipt;
  assert.equal(plugin.retirement, receipt);
  assert.equal(binds, 0);
});

test("reentrant unload during bind awaits transferred owner close", async (t) => {
  const pending = Promise.withResolvers(),
    close = Promise.withResolvers();
  let closes = 0,
    receipt,
    settled = false;
  const { plugin } = pluginFixture(
    t,
    () => true,
    () => ({
      bind() {
        plugin.onunload();
        receipt = plugin.retirement;
        return pending.promise;
      },
      register() {
        assert.fail("registration after unload");
      },
    }),
  );
  const loading = plugin.onload();
  assert.ok(receipt instanceof Promise);
  void receipt.then(() => {
    settled = true;
  });
  try {
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settled, false);
    pending.resolve({
      operations: {
        close() {
          closes++;
          return close.promise;
        },
      },
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(closes, 1);
    assert.equal(settled, false);
    plugin.onunload();
    assert.equal(plugin.retirement, receipt);
  } finally {
    pending.resolve({ operations: { close: () => close.promise } });
    close.resolve();
    await Promise.all([loading, receipt]);
  }
  assert.equal(closes, 1);
  assert.equal(settled, true);
});

test("reentrant unload during registration retires exactly once", async (t) => {
  const close = Promise.withResolvers();
  let disposals = 0,
    receipt,
    settled = false;
  const { plugin } = pluginFixture(
    t,
    () => true,
    () => ({
      bind: async () => ({
        operations: {
          close() {
            assert.fail("transferred close");
          },
        },
      }),
      register() {
        plugin.onunload();
        receipt = plugin.retirement;
        return {
          dispose() {
            disposals++;
            plugin.onunload();
            assert.equal(plugin.retirement, receipt);
            return close.promise;
          },
        };
      },
    }),
  );
  const loading = plugin.onload();
  try {
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(receipt instanceof Promise);
    void receipt.then(() => {
      settled = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settled, false);
    assert.equal(disposals, 1);
  } finally {
    close.resolve();
    await Promise.all([loading, plugin.retirement]);
  }
  assert.equal(disposals, 1);
  assert.equal(settled, true);
});

test("failed admission without ownership is not failed retirement", async (t) => {
  const pending = Promise.withResolvers();
  const { plugin } = pluginFixture(
    t,
    () => true,
    () => ({
      bind() {
        plugin.onunload();
        return pending.promise;
      },
      register() {
        assert.fail("registration after failed admission");
      },
    }),
  );
  const loading = assert.rejects(plugin.onload(), /BUSY/u);
  const receipt = plugin.retirement;
  pending.reject(Error("BUSY"));
  await loading;
  await receipt;
  assert.equal(plugin.retirement, receipt);
});

for (const rejects of [false, true]) {
  test("partial registration retirement outcome is preserved: " + rejects, async (t) => {
    const retired = Promise.withResolvers();
    const failure = Object.assign(Error("registration failure"), { retirement: retired.promise });
    const { plugin } = pluginFixture(
      t,
      () => true,
      () => ({
        bind: async () => ({
          operations: {
            close() {
              assert.fail("transferred close");
            },
          },
        }),
        register() {
          plugin.onunload();
          throw failure;
        },
      }),
    );
    const loading = assert.rejects(
      plugin.onload(),
      rejects ? /UNRETIRED/u : /registration failure/u,
    );
    await new Promise((resolve) => setImmediate(resolve));
    const receipt = plugin.retirement;
    assert.ok(receipt instanceof Promise);
    const settled = rejects ? assert.rejects(receipt, /UNRETIRED/u) : receipt;
    if (rejects) retired.reject(Error("UNRETIRED"));
    else retired.resolve();
    await Promise.all([loading, settled]);
    plugin.onunload();
    assert.equal(plugin.retirement, receipt);
  });
}

test("inventory refuses missing payload, changed bytes, unexpected entries and links", async (t) => {
  const root = temporary(t);
  const file = join(root, "manifest.json");
  writeFileSync(file, JSON.stringify({ id: PLUGIN_ID }), { mode: 0o600 });
  const result = await sealArtifact(root);
  await assert.rejects(verifyArtifact(root, result.digest), /ARTIFACT_INCOMPLETE/u);
  await assert.rejects(verifyArtifact(root, "0".repeat(64)), /ARTIFACT_DIGEST_MISMATCH/u);
  await assert.rejects(
    installDisabledPlugin(root, result.digest, "/tmp", ".obsidian"),
    /ARTIFACT_INCOMPLETE/u,
  );
  await assert.rejects(
    removeDisabledPlugin(result.digest, "/tmp", ".obsidian"),
    /invalid-pilot-root/u,
  );
  writeFileSync(file, "modified");
  await assert.rejects(verifyArtifact(root, result.digest), /ARTIFACT_CONTENT_MISMATCH/u);
  writeFileSync(file, JSON.stringify({ id: PLUGIN_ID }));
  const unexpected = join(root, "unexpected");
  mkdirSync(unexpected, { mode: 0o700 });
  await assert.rejects(verifyArtifact(root, result.digest), /ARTIFACT_CONTENT_MISMATCH/u);
  rmSync(unexpected, { recursive: true });
  symlinkSync(file, unexpected);
  await assert.rejects(verifyArtifact(root, result.digest), /INVALID_ARTIFACT_FILE/u);
  rmSync(unexpected);
  chmodSync(file, 0o666);
  await assert.rejects(verifyArtifact(root, result.digest), /INVALID_ARTIFACT_FILE/u);
});

test("sealed root, receipt and directory modes are exact", async (t) => {
  const root = temporary(t);
  const nested = join(root, "nested");
  mkdirSync(nested, { mode: 0o700 });
  const result = await sealArtifact(root);
  for (const [path, original, changed] of [
    [root, 0o700, 0o755],
    [join(root, "integrity.json"), 0o600, 0o640],
    [nested, 0o700, 0o750],
    [nested, 0o700, 0o1700],
  ]) {
    chmodSync(path, changed);
    await assert.rejects(verifyArtifact(root, result.digest), /ARTIFACT_MODE_MISMATCH/u);
    chmodSync(path, original);
  }
  await assert.rejects(verifyArtifact(root, result.digest), /ARTIFACT_INCOMPLETE/u);
});

test("builder rejects dirty checkout or unqualified runtime archive", async (t) => {
  const root = temporary(t);
  const archive = join(root, "fake.tar.xz");
  writeFileSync(archive, "not a runtime", { mode: 0o600 });
  await assert.rejects(
    buildPlugin(archive),
    /CLEAN_LINUX_CHECKOUT_REQUIRED|RUNTIME_ARCHIVE_MISMATCH/u,
  );
});

for (const unloadEarly of [false, true]) {
  test(
    "ordinary startup waits for layout without blocking onload; early unload=" + unloadEarly,
    async (t) => {
      const previous = process.type;
      process.type = "renderer";
      t.after(() => {
        if (previous === undefined) delete process.type;
        else process.type = previous;
      });
      let binds = 0,
        registrations = 0,
        closes = 0,
        ready;
      const registered = Promise.withResolvers();
      const { plugin } = pluginFixture(
        t,
        () => true,
        () => ({
          async bind() {
            binds++;
            return {
              start() {},
              operations: {
                close() {
                  closes++;
                },
              },
            };
          },
          register() {
            registrations++;
            registered.resolve();
            return {
              dispose() {
                closes++;
              },
            };
          },
        }),
        ".obsidian",
        { ...api, apiVersion: "1.16.2" },
      );
      plugin.app.workspace = {
        layoutReady: false,
        onLayoutReady(callback) {
          ready = callback;
        },
      };
      await plugin.onload();
      assert.equal(binds, 0);
      assert.equal(registrations, 0);
      if (unloadEarly) {
        plugin.onunload();
        await plugin.retirement;
        ready();
        ready();
        assert.equal(binds, 0);
        assert.equal(closes, 0);
      } else {
        plugin.app.workspace.layoutReady = true;
        ready();
        ready();
        await registered.promise;
        assert.equal(binds, 1);
        assert.equal(registrations, 1);
        plugin.onunload();
        await plugin.retirement;
        assert.equal(closes, 1);
      }
    },
  );
}
