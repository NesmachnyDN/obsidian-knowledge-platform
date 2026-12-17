import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { EventEmitter, once } from "node:events";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { verifyNativeMounts } from "../tools/internal/native-host.mjs";
import { nativeMixedFactory } from "../tools/internal/native-mixed-launcher.mjs";
import { withNativeRetirement } from "../tools/internal/native-writer-retirement.mjs";
import { nativeAuthority, extractNative } from "../tools/internal/native-converter.mjs";

const scope = "/user.slice/synthetic.scope";
const groupPath = scope + "/okp-native-writer";
const mount = (root, point, mode, fs = "cgroup2") =>
  `11 1 0:20 ${root} ${point} ${mode},nosuid - ${fs} none rw`;
const mounts = [
  mount(scope, "/native-scope", "ro"),
  ...["procs", "kill", "events"].map((name) =>
    mount(groupPath + "/cgroup." + name, "/writer." + name, name === "events" ? "ro" : "rw"),
  ),
  ...["/native-rootfs", "/native-input", "/native-authority.json"].map((path) =>
    mount("/frozen" + path, path, "ro", "ext4"),
  ),
].join("\n");

test("native host requires the exact private cgroup controls and read-only mounts", () => {
  verifyNativeMounts(mounts);
  for (const bad of [
    "",
    mounts.replace("/writer.kill rw", "/writer.kill ro"),
    mounts.replace("/writer.events ro", "/writer.events rw"),
    mounts.replace(groupPath + "/cgroup.kill", scope + "/cgroup.kill"),
    mounts.replaceAll("okp-native-writer", "another-writer"),
    mounts.replaceAll("cgroup2", "ext4"),
    mounts.replace("/native-rootfs ro", "/native-rootfs rw"),
    mounts + "\n" + mount(groupPath + "/cgroup.events", "/writer.events", "ro"),
  ])
    assert.throws(() => verifyNativeMounts(bad), /NATIVE_HOST_NOT_ADMITTED/u);
  assert.throws(() => nativeMixedFactory("/tmp/not-a-pilot"), /BAD_REQUEST/u);
  assert.throws(
    () => nativeMixedFactory("/tmp/okp-markdown-pilot-Test"),
    /NATIVE_HOST_NOT_ADMITTED/u,
  );
});

function fakeChild() {
  const child = new EventEmitter();
  Object.assign(child, {
    pid: 13,
    stdin: {},
    stdout: {},
    kill: (signal) => {
      child.signal = signal;
      return true;
    },
  });
  return child;
}

test("actual exit plus empty group is required before acknowledging close", async () => {
  const child = fakeChild();
  let empty = false,
    kills = 0;
  const proxy = withNativeRetirement(child, {
    empty: () => empty,
    kill: () => {
      kills++;
    },
  });
  assert.equal(proxy.stdin, child.stdin);
  assert.equal(proxy.stdout, child.stdout);
  assert.equal(proxy.kill("SIGKILL"), true);
  assert.equal(child.signal, "SIGKILL");
  assert.equal(kills, 0);
  let closed = false;
  const settled = once(proxy, "close").then((value) => {
    closed = true;
    return value;
  });
  child.emit("exit", null, "SIGKILL");
  child.emit("close", null, "SIGKILL");
  await turn();
  assert.equal(closed, false);
  assert.ok(kills > 0);
  empty = true;
  assert.deepEqual(await settled, [1, "SIGKILL"]);
});

test("normal exit and pre-enrollment spawn failure do not kill other processes", async () => {
  for (const code of [0, -2]) {
    const child = fakeChild();
    const proxy = withNativeRetirement(child, { empty: () => true, kill: () => assert.fail() });
    const close = once(proxy, "close");
    if (code === 0) child.emit("exit", code, null);
    child.emit("close", code, null);
    assert.deepEqual(await close, [code, null]);
  }
});

test("unconfirmed retirement never acknowledges close", async () => {
  const child = fakeChild();
  const proxy = withNativeRetirement(
    child,
    { empty: () => false, kill: () => {} },
    { timeoutMs: 1 },
  );
  proxy.on("close", () => assert.fail("unconfirmed close"));
  const error = once(proxy, "error");
  child.emit("exit", 0, null);
  child.emit("close", 0, null);
  assert.match((await error)[0].message, /NATIVE_RETIREMENT_UNCONFIRMED/u);
});

test("retirement I/O error is not silently treated as a successful child", async () => {
  const child = fakeChild();
  let fail = true;
  const proxy = withNativeRetirement(child, {
    empty: () => {
      if (fail) throw Error("unreadable");
      return true;
    },
    kill: () => assert.fail(),
  });
  const close = once(proxy, "close");
  child.emit("exit", 0, null);
  fail = false;
  child.emit("close", 0, null);
  assert.deepEqual(await close, [1, null]);
});

const raw = Buffer.from("public synthetic bytes");
const sha256 = createHash("sha256").update(raw).digest("hex");
const authority = nativeAuthority(
  JSON.stringify({
    "Public.pdf": { bytes: raw.length, sha256 },
    "Public.docx": { bytes: raw.length, sha256 },
  }),
);

test("public authority admits exact format-specific byte identities only", () => {
  for (const bad of [
    null,
    [],
    {},
    { "x.exe": { bytes: raw.length, sha256 } },
    { "../x.pdf": { bytes: raw.length, sha256 } },
    { "x.pdf": { bytes: 65537, sha256 } },
    { "x.pdf": { bytes: 3, sha256: "wrong" } },
    { "x.pdf": { bytes: 1, sha256, extra: true } },
  ]) {
    assert.throws(() => nativeAuthority(JSON.stringify(bad)), /NATIVE_AUTHORITY_INVALID/u);
  }
  for (const [kind, input] of [
    ["pdf", Buffer.from("other")],
    ["docx", Buffer.alloc(65537)],
    ["exe", raw],
    ["pdf", "not a buffer"],
  ]) {
    assert.throws(
      () => extractNative(kind, input, authority, () => assert.fail()),
      /NATIVE_INPUT_NOT_ADMITTED/u,
    );
  }
});

test("native converter uses fixed stdin-only isolation and rejects bad replies", () => {
  for (const kind of ["pdf", "docx"]) {
    const reply = extractNative(kind, raw, authority, (exe, args, options) => {
      assert.equal(exe, "/usr/bin/bwrap");
      assert.equal(args.at(-1), kind);
      assert.ok(
        args.includes("--unshare-user") &&
          args.includes("--unshare-net") &&
          args.includes("--unshare-pid"),
      );
      assert.ok(args.includes("worker.native_peer") && args.includes("/src/worker"));
      assert.ok(!args.includes("/writer.procs") && !args.includes("/native-authority.json"));
      assert.equal(options.input, raw);
      assert.equal(options.timeout, kind === "pdf" ? 20000 : 5000);
      assert.equal(options.maxBuffer, 1048576);
      return {
        status: 0,
        signal: null,
        stderr: Buffer.alloc(0),
        stdout: Buffer.from(JSON.stringify({ revision: sha256 })),
      };
    });
    assert.equal(reply.revision, sha256);
  }
  const normal = {
    status: 0,
    signal: null,
    stderr: Buffer.alloc(0),
    stdout: Buffer.from(JSON.stringify({ revision: sha256 })),
  };
  for (const bad of [
    { status: 1 },
    { error: Error("launch") },
    { signal: "SIGKILL" },
    { stderr: Buffer.from("warning") },
    { stdout: Buffer.alloc(1048577) },
    { stdout: Buffer.from("{}") },
  ]) {
    assert.throws(
      () => extractNative("pdf", raw, authority, () => ({ ...normal, ...bad })),
      /NATIVE_EXTRACTION_FAILED/u,
    );
  }
});

test("sealed payload declares the fixed launcher, peer and both existing adapters", () => {
  const members = new Set(
    readFileSync(new URL("../tools/pilot-payload.files", import.meta.url), "utf8")
      .trim()
      .split("\n"),
  );
  for (const name of [
    "tools/internal/native-host.mjs",
    "tools/internal/native-converter.mjs",
    "tools/internal/native-mixed-launcher.mjs",
    "tools/internal/native-writer-retirement.mjs",
    "tools/native-mixed-worker-entry.sh",
    "tools/native-mixed-maintenance-worker.mjs",
    "worker/native_runtime.py",
    "worker/native_peer.py",
    "worker/pdf_native.py",
    "worker/docx_native.py",
    "worker/docx_package.py",
  ]) {
    assert.ok(members.has(name), name);
    assert.ok(readFileSync(new URL("../" + name, import.meta.url)).length > 0);
  }
  assert.ok([...members].every((name) => !name.startsWith("tests/")));
});
