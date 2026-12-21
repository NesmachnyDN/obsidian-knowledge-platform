import assert from "node:assert/strict";
import fs, {
  linkSync,
  lstatSync,
  mkdtempSync,
  renameSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { sourceDigest } from "../core/source-primitives.mjs";
import {
  digestInventoryFile,
  digestInventoryFileAsync,
  readInventoryFile,
  unchanged,
} from "../tools/fixture-inventory.mjs";
import { digestFixtureFileAsync } from "../tools/internal/fixture-file.mjs";
import {
  bindNamedPilotAuthority,
  bindNamedPilotAuthorityAsync,
} from "../tools/internal/named-pilot-authority.mjs";
import { observeCatalog, observeCatalogAsync } from "../tools/internal/markdown-catalog.mjs";
import { bindObservedSession } from "../tools/internal/observed-session.mjs";
import { fixture, q } from "./support/markdown-pilot.mjs";

test("async inventory preserves exact bounded digest and physical file admission", async (t) => {
  const root = mkdtempSync("/tmp/okp-async-inventory-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "catalogue");
  const device = lstatSync(root, { bigint: true }).dev;
  for (const size of [0, 3000, 65535, 65536, 65537, 131089, 16 * 1024 * 1024]) {
    const bytes = Buffer.alloc(size, 37);
    writeFileSync(path, bytes);
    const got = await digestInventoryFileAsync(path, device, size);
    const sync = digestInventoryFile(path, device, size);
    unchanged(got.stat, sync.stat);
    assert.equal(got.digest, sync.digest);
    assert.equal(got.digest, sourceDigest(bytes));
  }
  await assert.rejects(digestInventoryFileAsync(path, device, 16), /invalid-fixture-file/u);
  await assert.rejects(
    digestInventoryFileAsync(path, device + 1n, 16777216),
    /invalid-fixture-file/u,
  );
  const alias = join(root, "alias");
  linkSync(path, alias);
  await assert.rejects(digestInventoryFileAsync(path, device, 16777216), /invalid-fixture-file/u);
  rmSync(alias);
  symlinkSync(path, alias);
  await assert.rejects(digestInventoryFileAsync(alias, device, 16777216), /invalid-fixture-file/u);
  for (const size of [0, 65536, 65537]) {
    writeFileSync(path, Buffer.alloc(size));
    await assert.rejects(
      digestFixtureFileAsync(path, size, () => truncateSync(path, size + 1)),
      /input-byte-limit/u,
    );
  }
});

test("overlapping async digests keep scratch and collected bytes exclusively owned", async (t) => {
  const root = mkdtempSync("/tmp/okp-async-inventory-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const device = lstatSync(root, { bigint: true }).dev;
  const files = [
    Buffer.alloc(65536 * 8 + 13, 37),
    Buffer.alloc(65536 * 7 + 1, 91),
    Buffer.alloc(65535, 123),
  ].map((bytes, i) => {
    const path = join(root, String(i));
    writeFileSync(path, bytes);
    return { path, bytes };
  });
  const read = ({ path, bytes }, collect = false) =>
    digestInventoryFileAsync(path, device, bytes.length, collect);
  // The byte-collecting read has exactly the same allocation size as scratch.
  // It must retain its own bytes even after subsequent digest-only reads.
  const [first, second, collected] = await Promise.all([
    read(files[0]),
    read(files[1]),
    read(files[2], true),
  ]);
  for (const [i, result] of [first, second, collected].entries())
    assert.equal(result.digest, sourceDigest(files[i].bytes));
  assert.equal(first.bytes, undefined);
  assert.equal(second.bytes, undefined);

  const { path, bytes } = files[0];
  let checks = 0;
  await assert.rejects(
    digestFixtureFileAsync(path, bytes.length, () => {
      if (++checks === 2) throw Error("final-verification-failed");
    }),
    /final-verification-failed/u,
  );
  for (const file of files) assert.equal((await read(file)).digest, sourceDigest(file.bytes));
  assert.deepEqual(collected.bytes, files[2].bytes);
});

for (const read of [readInventoryFile, digestInventoryFile, digestInventoryFileAsync]) {
  for (const phase of ["open", "final"]) {
    for (const mutation of ["missing", "replacement", "unrelated"]) {
      test(`${read.name}: ${mutation} after admission at ${phase}`, async (t) => {
        const root = mkdtempSync("/tmp/okp-async-inventory-");
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const path = join(root, "catalogue");
        const device = lstatSync(root, { bigint: true }).dev;
        writeFileSync(path, "original");
        const originalStat = lstatSync;
        const failure = Object.assign(Error("unrelated failure"), { code: "EIO" });
        let observations = 0;
        // Change the real path after obtaining the initial identity or just
        // before the final path check, independently of thread scheduling.
        t.mock.method(fs, "lstatSync", (file, options) => {
          if (file !== path) return originalStat(file, options);
          const first = ++observations === 1;
          if (!first && phase === "final" && mutation === "unrelated") throw failure;
          const stat = first ? originalStat(file, options) : undefined;
          if (first === (phase === "open")) {
            renameSync(path, path + ".old");
            if (mutation === "replacement") writeFileSync(path, "original");
            if (mutation === "unrelated") symlinkSync(path + ".old", path);
          }
          return stat ?? originalStat(file, options);
        });
        syncBuiltinESMExports();
        try {
          const expected =
            mutation === "unrelated"
              ? phase === "open"
                ? { code: "ELOOP" }
                : (error) => error === failure
              : { message: "fixture-inventory-changed" };
          await assert.rejects(async () => read(path, device, 8), expected);
          assert.equal(observations, phase === "open" ? 1 : 2);
        } finally {
          t.mock.restoreAll();
          syncBuiltinESMExports();
        }
      });
    }
  }
  test(`${read.name}: initially missing path retains ENOENT`, async (t) => {
    const root = mkdtempSync("/tmp/okp-async-inventory-");
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const device = lstatSync(root, { bigint: true }).dev;
    await assert.rejects(async () => read(join(root, "missing"), device, 8), { code: "ENOENT" });
  });
}

test("async authority excludes overlapping checks and permanently rejects close or catalogue substitution", async (t) => {
  for (const action of ["close", "replace"]) {
    const f = fixture(t);
    const authority = bindNamedPilotAuthority(f.root);
    await authority.verifyAsync();
    const checking = authority.verifyAsync();
    await assert.rejects(authority.verifyAsync(), /BUSY/u);
    assert.throws(authority.verify, /BUSY/u);
    if (action === "close") authority.close();
    else {
      renameSync(f.catalog, f.catalog + ".old");
      writeFileSync(f.catalog, "{}");
    }
    await assert.rejects(checking, /REVOKED/u);
    await assert.rejects(authority.verifyAsync(), /REVOKED/u);
    assert.throws(authority.verify, /REVOKED/u);
  }
});

function guarded(t) {
  const exit = Promise.withResolvers();
  let hold;
  const calls = [];
  const hit = { id: "synthetic" };
  const session = bindObservedSession(
    {
      exited: exit.promise,
      async search(query) {
        calls.push(query);
        return { hits: [hit] };
      },
      revoke: () => exit.resolve(),
      cancel: () => false,
    },
    {
      verify: () => assert.fail("synchronous verification"),
      verifyAsync: async () => {
        await hold?.promise;
      },
    },
    "/synthetic",
    "public",
    async () => {
      calls.push("original");
      return { text: "original" };
    },
    true,
    true,
  );
  t.after(() => exit.resolve());
  return { session, calls, hit, block: () => (hold = Promise.withResolvers()) };
}

test("host reader reserves before first await, snapshots queries and refuses overlap", async (t) => {
  const { session, calls, hit, block } = guarded(t);
  const held = block();
  const input = q("first");
  const pending = session.search(input);
  input.term = "changed";
  await assert.rejects(session.search(q("second")), /BUSY/u);
  await assert.rejects(session.original(hit), /BUSY/u);
  assert.equal(calls.length, 0);
  held.resolve();
  assert.deepEqual(await pending, { hits: [hit] });
  assert.equal(calls[0].term, "first");
  assert.deepEqual(await session.original(hit), { text: "original" });
  await assert.rejects(session.original({ id: "forged" }), /MISMATCH/u);
  await session.close();
});

test("revocation and cancellation during pre-dispatch verification prevent late requests", async (t) => {
  for (const action of ["cancel", "revoke", "close"]) {
    const { session, calls, block } = guarded(t);
    const held = block();
    const pending = session.search(q("first"));
    const rejected = assert.rejects(pending, /REVOKED/u);
    let settled = false;
    const completion = session[action]();
    if (action === "close") {
      void completion.then(() => {
        settled = true;
      });
      await Promise.resolve();
      assert.equal(settled, false);
    }
    held.resolve();
    await rejected;
    await completion;
    assert.equal(calls.length, 0);
    await session.close();
  }
});

test("late search and original delivery are denied when authority is lost after dispatch", async (t) => {
  for (const kind of ["search", "original"]) {
    const exit = Promise.withResolvers();
    const response = Promise.withResolvers();
    const entered = Promise.withResolvers();
    const hit = { id: "synthetic" };
    let valid = true;
    const session = bindObservedSession(
      {
        exited: exit.promise,
        async search() {
          if (kind === "search") {
            entered.resolve();
            await response.promise;
          }
          return { hits: [hit] };
        },
        revoke: () => exit.resolve(),
        cancel: () => false,
      },
      {
        verify: () => assert.fail("synchronous verification"),
        async verifyAsync() {
          if (!valid) throw Error("REVOKED");
        },
      },
      "/synthetic",
      "public",
      async () => {
        entered.resolve();
        return response.promise;
      },
      true,
      true,
    );
    t.after(() => exit.resolve());
    if (kind === "original") await session.search(q("first"));
    const pending = kind === "search" ? session.search(q("first")) : session.original(hit);
    const rejected = assert.rejects(pending, /REVOKED/u);
    await entered.promise;
    valid = false;
    response.resolve({ text: "late" });
    await rejected;
    await session.exited;
    await assert.rejects(session.search(q("again")), /REVOKED/u);
  }
});

test("portable query admission rejects malformed shapes before verification or copying", async (t) => {
  const { session, calls, block } = guarded(t);
  const cyclic = {};
  cyclic.self = cyclic;
  const hiddenTerm = Object.defineProperty({ predicate: null, limit: 5, extra: cyclic }, "term", {
    value: "first",
  });
  const hiddenValue = Object.defineProperty(
    { key: "kind", type: "string", extra: cyclic },
    "value",
    { value: "adr" },
  );
  const accessor = Object.defineProperty(q("first"), "term", {
    enumerable: true,
    get: () => assert.fail("request getter executed"),
  });
  const hiddenHook = Object.defineProperty(q("first"), "toJSON", {
    value: () => assert.fail("request serialization hook executed"),
  });
  const malformed = [
    accessor,
    hiddenHook,
    { ...q("first"), [Symbol("extra")]: cyclic },
    hiddenTerm,
    q("first", hiddenValue),
    Object.assign(Object.create({ inherited: true }), q("first")),
    { ...q("first"), extra: cyclic },
    q(
      "first",
      Object.assign(Object.create({ inherited: true }), {
        key: "kind",
        type: "string",
        value: "adr",
      }),
    ),
    q("first", { key: "kind", type: "list", value: cyclic }),
    q("x".repeat(257)),
  ];
  const held = block();
  try {
    for (const query of malformed) await assert.rejects(session.search(query), /BAD_REQUEST/u);
    assert.deepEqual(calls, []);
  } finally {
    held.resolve();
    await session.close();
  }
});

test("async initial catalogue observation and authority preserve exact bytes, token and validation", async (t) => {
  const f = fixture(t);
  const bytes = readFileSync(f.catalog);
  for (const padded of [false, true]) {
    const input = padded
      ? Buffer.concat([bytes, Buffer.alloc(16 * 1024 * 1024 - bytes.length, 32)])
      : bytes;
    writeFileSync(f.catalog, input);
    const sync = observeCatalog(f.catalog),
      async = await observeCatalogAsync(f.catalog);
    unchanged(sync.stat, async.stat);
    assert.deepEqual(async.sources, sync.sources);
    assert.equal(async.digest, sourceDigest(input));
    const a = bindNamedPilotAuthority(f.root),
      b = await bindNamedPilotAuthorityAsync(f.root, a.token);
    assert.equal(b.token, a.token);
    assert.deepEqual(b.sources, a.sources);
    assert(Object.isFrozen(b.sources) && b.sources.every(Object.isFrozen));
    await b.verifyAsync();
    a.close();
    b.close();
  }
  for (const malformed of [
    Buffer.from([0xff]),
    Buffer.from('{"version":1,"sources":[{}]}'),
    Buffer.from("x"),
  ]) {
    writeFileSync(f.catalog, malformed);
    assert.throws(() => observeCatalog(f.catalog));
    await assert.rejects(observeCatalogAsync(f.catalog));
  }
});

test("async authority refuses substitutions during initial observation", async (t) => {
  for (const coordinate of ["catalog", "db"]) {
    const f = fixture(t);
    const path = f[coordinate],
      bytes = readFileSync(path);
    const binding = bindNamedPilotAuthorityAsync(f.root);
    renameSync(path, path + ".old");
    writeFileSync(path, bytes, { mode: 0o600 });
    await assert.rejects(binding, /fixture-inventory-changed|REVOKED|ENOENT/u);
  }
});

for (const method of ["search", "original"]) {
  test(`physical ${method} checks generation again after a reentrant cancellation`, async (t) => {
    const { session, calls, hit } = guarded(t);
    if (method === "original") await session.search(q("first"));
    calls.length = 0;
    const input = method === "search" ? q("first") : hit;
    await assert.rejects(
      session[method](input, () => {
        session.cancel();
        return true;
      }),
      /REVOKED/u,
    );
    assert.deepEqual(calls, []);
    await session.close();
  });
}
