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

const { createDesktopPlugin, checkedConfigDir, PLUGIN_ID } = entry;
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
function pluginFixture(t, policy, load, configDir = ".custom-obsidian") {
  const root = temporary(t, "/tmp/okp-markdown-pilot-");
  const source = join(root, "sources");
  const dir = `${configDir}/plugins/${PLUGIN_ID}`;
  mkdirSync(join(source, dir), { recursive: true, mode: 0o700 });
  const C = createDesktopPlugin(api, policy, load);
  const plugin = new C();
  plugin.app = { vault: { adapter: new FileSystemAdapter(source), configDir } };
  plugin.manifest = { id: PLUGIN_ID, dir };
  return { plugin, root, source, directory: join(source, dir) };
}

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
