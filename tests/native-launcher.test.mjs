import assert from "node:assert/strict";
import childProcess, { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs, { readFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { EventEmitter, once } from "node:events";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import {
  admitNativeHost,
  requireCopiedNativeEnrollment,
  requireNativeEnrollment,
  verifyNativeMounts,
} from "../tools/internal/native-host.mjs";
import { nativeMixedFactory } from "../tools/internal/native-mixed-launcher.mjs";
import { withNativeRetirement } from "../tools/internal/native-writer-retirement.mjs";
import {
  createNativeAdapters,
  createDocxScaleExtractor,
  createPracticalNativeAdapters,
  nativeAuthority,
  extractNative,
} from "../tools/internal/native-converter.mjs";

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
      const root = args.indexOf("/native-rootfs");
      assert.deepEqual(args.slice(root - 1, root + 12), [
        "--ro-bind",
        "/native-rootfs",
        "/",
        "--size",
        "1048576",
        "--tmpfs",
        "/src",
        "--ro-bind",
        args[root + 7],
        "/src/worker",
        "--remount-ro",
        "/src",
        "--ro-bind",
      ]);
      assert.match(args[root + 7], /\/worker$/u);
      const scratch = args.indexOf("/scratch");
      assert.deepEqual(args.slice(scratch - 3, scratch + 1), [
        "--size",
        "737148928",
        "--tmpfs",
        "/scratch",
      ]);
      assert.equal(1048576 + 737148928 + 67108864 + 268435456, 1024 ** 3);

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

test("sealed payload declares the fixed launcher, peer and explicit v6 candidate resources", (t) => {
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
    "worker/docx_scale.py",
    "worker/docx_scale_package.py",
    "worker/docx_scale_peer.py",
    "core/docx-scale-evidence.mjs",
    "tools/internal/docx-scale-source.mjs",
    "tools/internal/docx-scale-supervisor.mjs",
  ]) {
    assert.ok(members.has(name), name);
    assert.ok(readFileSync(new URL("../" + name, import.meta.url)).length > 0);
  }
  assert.ok([...members].every((name) => !name.startsWith("tests/")));
  const payload = fs.mkdtempSync(join(tmpdir(), "okp-sealed-native-"));
  t.after(() => fs.rmSync(payload, { recursive: true, force: true }));
  for (const name of members) {
    const target = join(payload, name);
    fs.mkdirSync(dirname(target), { recursive: true });
    fs.copyFileSync(new URL("../" + name, import.meta.url), target);
  }
  for (const name of [
    "tools/internal/batched-pdf-source.mjs",
    "tools/internal/batched-pdf-supervisor.mjs",
    "tools/internal/pdf-batched-wire.mjs",
    "tools/internal/candidate-named-mixed.mjs",
    "tools/internal/batched-pdf-index.mjs",
    "core/storage/schema/0006-index.sql",
    "core/storage/schema/0007-index.sql",
    "worker/pdf_batched.py",
    "worker/pdf_batched_wire.py",
  ])
    assert.equal(fs.existsSync(join(payload, name)), true, name);
  const imported = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      'import { extractNative } from "./tools/internal/native-converter.mjs"; if (typeof extractNative !== "function") process.exit(1);',
    ],
    { cwd: payload, env: {}, encoding: "utf8" },
  );
  assert.ifError(imported.error);
  assert.equal(imported.status, 0, imported.stderr);
});

function mockHost(t) {
  const limits = {
    "memory.max": "2147483648",
    "memory.swap.max": "0",
    "memory.swap.current": "0",
    "cpu.max": "200000 100000",
    "pids.max": "128",
    "cgroup.procs": String(process.pid),
  };
  const host = {
    limits,
    members: String(process.pid),
    entries: [],
    events: "populated 0",
    controlType: 0x63677270,
    tmp: { type: 0x01021994, blocks: 65536, bsize: 4096 },
    authority: { isFile: () => true, size: 100 },
    kills: [],
  };
  t.mock.method(fs, "readFileSync", (path) => {
    if (path === "/proc/self/mountinfo") return mounts;
    if (path === "/writer.procs") return host.members;
    if (path === "/writer.events") return host.events;
    if (path.startsWith("/native-scope/")) return limits[path.split("/").at(-1)];
    if (path === "/usr/bin/bwrap") return Buffer.from("wrong runtime");
    assert.fail("unexpected read " + path);
  });
  t.mock.method(fs, "statfsSync", (path) =>
    path === "/tmp" ? host.tmp : { type: host.controlType },
  );
  t.mock.method(fs, "readdirSync", (path) => {
    assert.equal(path, "/native-input");
    return host.entries;
  });
  t.mock.method(fs, "lstatSync", (path) => {
    assert.equal(path, "/native-authority.json");
    return host.authority;
  });
  t.mock.method(fs, "writeFileSync", (path, value) => host.kills.push([path, value]));
  syncBuiltinESMExports();
  return host;
}

test("actual host admission checks limits, mounts, scratch, membership and events", (t) => {
  const h = mockHost(t);
  try {
    const group = admitNativeHost();
    assert(group.empty());
    h.events = "populated 1";
    assert(!group.empty());
    group.kill();
    assert.deepEqual(h.kills, [["/writer.kill", "1\n"]]);
    h.events = "populated 0\npopulated 1";
    assert.throws(group.empty, /NATIVE_HOST_NOT_ADMITTED/u);
    requireNativeEnrollment();
    h.members = "";
    assert.throws(requireNativeEnrollment, /NATIVE_HOST_NOT_ADMITTED/u);
    assert.throws(createDocxScaleExtractor, /NATIVE_HOST_NOT_ADMITTED/u);
    h.limits["cgroup.procs"] = "";
    assert.throws(admitNativeHost, /NATIVE_HOST_NOT_ADMITTED/u);
    h.members = String(process.pid);
    for (const key of [
      "memory.max",
      "memory.swap.max",
      "memory.swap.current",
      "cpu.max",
      "pids.max",
    ]) {
      const value = h.limits[key];
      h.limits[key] = "invalid";
      assert.throws(admitNativeHost, /NATIVE_HOST_NOT_ADMITTED/u, key);
      h.limits[key] = value;
    }
    const invalid = [
      ["controlType", 0],
      ["tmp", { type: 0, blocks: 1, bsize: 1 }],
      ["tmp", { type: 0x01021994, blocks: 0, bsize: 4096 }],
      ["tmp", { type: 0x01021994, blocks: 65537, bsize: 4096 }],
      ["entries", ["unexpected"]],
      ["authority", { isFile: () => false, size: 1 }],
      ["authority", { isFile: () => true, size: 0 }],
      ["authority", { isFile: () => true, size: 1048577 }],
    ];
    for (const [key, value] of invalid) {
      const previous = h[key];
      h[key] = value;
      assert.throws(admitNativeHost, /NATIVE_HOST_NOT_ADMITTED/u, key);
      h[key] = previous;
    }
    h.events = "populated 1";
    assert.throws(() => nativeMixedFactory("/tmp/okp-markdown-pilot-Test"), /NATIVE_WRITER_BUSY/u);
    h.events = "populated 0";
    const factory = nativeMixedFactory("/tmp/okp-markdown-pilot-Test");
    assert.throws(() => factory("/usr/bin/node", "/tmp/okp-markdown-pilot-Test"), /INCOMPATIBLE/u);
    assert.throws(createNativeAdapters, /NATIVE_RUNTIME_MISMATCH/u);
    assert.throws(createPracticalNativeAdapters, /NATIVE_RUNTIME_MISMATCH/u);
    assert.throws(createDocxScaleExtractor, /NATIVE_RUNTIME_MISMATCH/u);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test("copied enrollment requires its own mount and an exact read-only subtree", (t) => {
  const host = mockHost(t);
  const sources = "/synthetic/Copy Notes";
  const point = "/synthetic/Copy\\040Notes";
  const check = () => requireCopiedNativeEnrollment(sources);
  const read = fs.readFileSync;
  const copied = mounts.replaceAll("native-authority.json", "copied-native-authority.json");
  const valid = copied + "\n" + mount("/copy", point, "ro", "ext4");
  let table = mounts;
  fs.readFileSync = (path, ...args) =>
    path === "/proc/self/mountinfo" ? table : read(path, ...args);
  fs.lstatSync = () => host.authority;
  syncBuiltinESMExports();
  try {
    for (table of [
      mounts + "\n" + mount("/copy", point, "ro", "ext4"),
      copied,
      valid.replace(point + " ro", point + " rw"),
      valid.replace("/copied-native-authority.json ro", "/copied-native-authority.json rw"),
      valid + "\n" + mount("/other", point + "/nested", "ro", "ext4"),
    ])
      assert.throws(check, /NATIVE_HOST_NOT_ADMITTED/u);
    table = valid;
    host.events = "populated 1";
    check();
    assert.throws(requireNativeEnrollment, /NATIVE_HOST_NOT_ADMITTED/u);
    host.members = "";
    assert.throws(check, /NATIVE_HOST_NOT_ADMITTED/u);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test("native receipt records every admitted attempt before dispatch and only verified completion", () => {
  const events = [];
  const receipt = (...entry) => events.push(entry);
  const launch = () => {
    assert.deepEqual(events.at(-1), ["attempt", "pdf", sha256]);
    return {
      status: 0,
      signal: null,
      stderr: Buffer.alloc(0),
      stdout: Buffer.from(JSON.stringify({ revision: sha256 })),
    };
  };
  extractNative("pdf", raw, authority, launch, receipt);
  assert.deepEqual(events, [
    ["attempt", "pdf", sha256],
    ["complete", "pdf", sha256],
  ]);
  assert.throws(
    () => extractNative("pdf", raw, authority, () => ({ status: 1 }), receipt),
    /NATIVE_EXTRACTION_FAILED/u,
  );
  assert.deepEqual(events.at(-1), ["attempt", "pdf", sha256]);
  const unknown = Buffer.from("denied");
  assert.throws(
    () => extractNative("docx", unknown, authority, () => assert.fail(), receipt),
    /NATIVE_INPUT_NOT_ADMITTED/u,
  );
  assert.deepEqual(events.at(-1), [
    "denied",
    "docx",
    createHash("sha256").update(unknown).digest("hex"),
  ]);
  assert.throws(
    () =>
      extractNative(
        "pdf",
        raw,
        authority,
        () => assert.fail(),
        () => {
          throw Error("receipt unavailable");
        },
      ),
    /receipt unavailable/u,
  );
});

test("fixed stderr receipts account for short-lived launches without polling", () => {
  const script = `
    import {spawnSync} from "node:child_process";
    import {extractNative, nativeAuthority} from "./tools/internal/native-converter.mjs";
    import {createHash} from "node:crypto";
    const raw=Buffer.from("short-lived public surrogate");
    const sha256=createHash("sha256").update(raw).digest("hex");
    const authority=nativeAuthority(JSON.stringify({"public.pdf":{bytes:raw.length,sha256}}));
    const launch=()=>spawnSync(process.execPath,["-e","process.stdout.write("+JSON.stringify(JSON.stringify({revision:sha256}))+")"],{env:{},timeout:5000});
    for(let i=0;i<3;i++) extractNative("pdf",raw,authority,launch);
    try { extractNative("pdf",Buffer.from("denied"),authority,()=>{throw Error("unexpected dispatch")}); }
    catch(error) { if(error.message!=="NATIVE_INPUT_NOT_ADMITTED")throw error; }
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    timeout: 10000,
    env: {},
  });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  const receipts = run.stderr
    .trim()
    .split("\n")
    .map((line) => {
      assert(line.startsWith("OKP_NATIVE_RECEIPT "));
      return JSON.parse(line.slice("OKP_NATIVE_RECEIPT ".length));
    });
  assert.deepEqual(
    receipts.map((r) => r.event),
    ["attempt", "complete", "attempt", "complete", "attempt", "complete", "denied"],
  );
  assert.equal(new Set(receipts.map((r) => r.pid)).size, 1);
  assert.equal(new Set(receipts.slice(0, 6).map((r) => r.revision)).size, 1);
  assert.notEqual(receipts[6].revision, receipts[0].revision);
  for (let i = 1; i < receipts.length; i++)
    assert(BigInt(receipts[i].ns) > BigInt(receipts[i - 1].ns));
});

for (const selection of ["candidate-v8", "perf-storage-01"])
  test(
    selection + " fixes writer argv, environment and shared retirement before dispatch",
    async (t) => {
      const root = "/tmp/okp-markdown-pilot-Practical";
      mockHost(t);
      const child = fakeChild();
      const spawn = t.mock.method(childProcess, "spawn", () => child);
      syncBuiltinESMExports();
      try {
        const start = nativeMixedFactory(root, selection);
        const executable = new URL("../runtime/node", import.meta.url).pathname;
        const owner = start(executable, root);
        assert.deepEqual(spawn.mock.calls[0].arguments, [
          "/usr/bin/bash",
          [
            new URL("../tools/native-mixed-worker-entry.sh", import.meta.url).pathname,
            root,
            selection,
          ],
          { cwd: root, env: { LANG: "C.UTF-8" }, stdio: ["pipe", "pipe", "inherit"], shell: false },
        ]);
        assert.throws(() => nativeMixedFactory(root, true), /NATIVE_WRITER_BUSY/);
        const close = once(owner, "close");
        owner.kill("SIGKILL");
        child.emit("exit", null, "SIGKILL");
        child.emit("close", null, "SIGKILL");
        assert.deepEqual(await close, [null, "SIGKILL"]);
        assert.equal(typeof nativeMixedFactory(root), "function");
      } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
      }
    },
  );
