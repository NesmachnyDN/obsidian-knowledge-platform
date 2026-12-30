import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import {
  chmodSync,
  closeSync,
  linkSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join } from "node:path";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { test } from "node:test";

import {
  loadCatalog,
  loadRestrictedCatalogRows,
  observeRestrictedCatalogEntries,
  observeRestrictedCatalogEntriesAsync,
  prepareRestrictedCatalogRows,
  restrictedCatalogFingerprint,
  restrictedCatalogFingerprintAsync,
  saveCatalog,
  saveRestrictedCatalog,
} from "../tools/internal/markdown-catalog.mjs";
import { MAX_MARKDOWN_BATCH, SCALE_MARKDOWN_COORDINATES } from "../core/source-coordinates.mjs";
import { unchanged } from "../tools/fixture-inventory.mjs";

function context(t) {
  const root = mkdtempSync("/tmp/okp-catalog-scan-");
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return join(root, "identity.json");
}

function entry(n, pathKey = n + ".md") {
  return { id: "00000000-0000-4000-8000-" + n.toString(16).padStart(12, "0"), pathKey };
}

test("owner serialization is observed exactly, including escaped and UTF-8 record boundaries", (t) => {
  const path = context(t);
  const items = [entry(1, 'a"}.md'), entry(2, "юникод/日本語/😀.md")];
  saveCatalog(path, items, SCALE_MARKDOWN_COORDINATES);
  const actual = [];
  const observed = observeRestrictedCatalogEntries(path, (row) => {
    assert(Object.isFrozen(row));
    actual.push(row);
  });
  assert.deepEqual(actual, items);
  assert.equal(observed.count, items.length);
  assert.equal(observed.stat.size, lstatSync(path, { bigint: true }).size);
  assert.equal(
    observed.digest,
    createHash("sha256")
      .update(JSON.stringify({ version: 1, sources: items }) + "\n")
      .digest("hex"),
  );
  saveCatalog(join(path, "..", "empty.json"), [], SCALE_MARKDOWN_COORDINATES);
  assert.equal(
    observeRestrictedCatalogEntries(join(path, "..", "empty.json"), assert.fail).count,
    0,
  );
});

test("legacy catalogue publication preserves the zero-argument verification contract", (t) => {
  const path = context(t);
  const items = [entry(1)];
  saveCatalog(path, items, SCALE_MARKDOWN_COORDINATES);
  const before = readFileSync(path);
  const result = saveCatalog(path, [entry(2)], SCALE_MARKDOWN_COORDINATES, undefined, (...args) => {
    assert.equal(args.length, 0);
    assert.deepEqual(readFileSync(path), before);
  });
  const actual = observeRestrictedCatalogEntries(path, () => {});
  assert.equal(actual.digest, result.digest);
  unchanged(result.stat, actual.stat);
});

test("catalogue publication preserves substituted scratch and canonical bytes", (t) => {
  const { path, root, db } = proofContext(t);
  saveCatalog(path, [entry(9)], SCALE_MARKDOWN_COORDINATES);
  const bytes = readFileSync(path);
  const proof = prepareRestrictedCatalogRows(db, root, 100, () => {});
  try {
    proof.add(entry(1));
    proof.seal(1);
    for (const publish of [
      (verify) => saveCatalog(path, [entry(2)], SCALE_MARKDOWN_COORDINATES, undefined, verify),
      (verify) => saveRestrictedCatalog(path, proof, verify),
    ]) {
      let temporary, moved;
      assert.throws(
        () =>
          publish(() => {
            temporary = join(
              dirname(path),
              readdirSync(dirname(path)).find((n) => n.startsWith("identity.json.")),
            );
            moved = temporary + "-moved";
            fs.renameSync(temporary, moved);
            writeFileSync(temporary, "unowned replacement", { flag: "wx" });
          }),
        /fixture-inventory-changed/u,
      );
      assert.deepEqual(readFileSync(path), bytes);
      assert.equal(readFileSync(temporary, "utf8"), "unowned replacement");
      assert(lstatSync(moved).isFile());
      rmSync(temporary);
      rmSync(moved);
    }
  } finally {
    proof.close();
  }
});

test("bounded catalogue record observation crosses the fixture 16 MiB and source count ceilings", async (t) => {
  const path = context(t);
  const fd = openSync(path, "wx", 0o600);
  const digest = createHash("sha256");
  const count = 17000;
  const prefix = Array.from({ length: 4 }, () => "ю".repeat(120)).join("/");
  function item(i) {
    return entry(i, prefix + "/" + i + '"}.md');
  }
  function put(text) {
    const bytes = Buffer.from(text);
    assert.equal(writeSync(fd, bytes), bytes.length);
    digest.update(bytes);
  }
  try {
    put('{"version":1,"sources":[');
    for (let i = 0; i < count; i++) put((i === 0 ? "" : ",") + JSON.stringify(item(i)));
    put("]}\n");
  } finally {
    closeSync(fd);
  }
  assert(lstatSync(path).size > 16 * 1024 ** 2);
  let rows = 0;
  const receipt = observeRestrictedCatalogEntries(path, (row) => {
    assert.deepEqual(row, item(rows++));
  });
  assert.equal(receipt.count, count);
  assert.equal(rows, count);
  assert.equal(receipt.digest, digest.digest("hex"));
  let hostRows = 0,
    interleaved = false;
  const host = await observeRestrictedCatalogEntriesAsync(path, (row) => {
    assert.deepEqual(row, item(hostRows++));
    if (hostRows === 1)
      setImmediate(() => {
        interleaved = true;
      });
  });
  assert.equal(hostRows, count);
  assert(interleaved, "host yields between bounded chunks");
  assert.equal(host.count, receipt.count);
  assert.equal(host.digest, receipt.digest);
  unchanged(receipt.stat, host.stat);
  assert.throws(() => loadCatalog(path, SCALE_MARKDOWN_COORDINATES));
  for (const observed of [
    restrictedCatalogFingerprint(path),
    await restrictedCatalogFingerprintAsync(path),
  ]) {
    assert.equal(observed.digest, receipt.digest);
    unchanged(receipt.stat, observed.stat);
  }
});

test("incomplete, noncanonical, malformed, invalid path and oversized record observations fail closed", (t) => {
  const path = context(t);
  const value = JSON.stringify(entry(1));
  for (const raw of [
    "",
    '{"version":1,"sources":[]}',
    '{"version":1,"sources":[]}\n\n',
    '{"version":1,"sources":[' + value + ",]}\n",
    '{"version":1,"sources":[' + value + value + "]}\n",
    '{"sources":[],"version":1}\n',
    '{"version":1,"sources":[' + JSON.stringify({ pathKey: "1.md", id: entry(1).id }) + "]}\n",
    '{"version":1,"sources":[' + JSON.stringify(entry(1, "../bad.md")) + "]}\n",
    '{"version":1,"sources":[' + JSON.stringify(entry(1, "x".repeat(4096) + ".md")) + "]}\n",
    Buffer.concat([
      Buffer.from('{"version":1,"sources":[{"id":"' + entry(1).id + '","pathKey":"'),
      Buffer.from([0xff]),
      Buffer.from('.md"}]}\n'),
    ]),
  ]) {
    writeFileSync(path, raw);
    assert.throws(() => observeRestrictedCatalogEntries(path, () => {}));
  }
});

test("provisional rows require owner uniqueness proof; file replacement and aliasing are refused", (t) => {
  const path = context(t);
  const raw = JSON.stringify({ version: 1, sources: [entry(1), entry(1, "different.md")] }) + "\n";
  writeFileSync(path, raw);
  const ids = new Set();
  assert.throws(
    () =>
      observeRestrictedCatalogEntries(path, (row) => {
        if (ids.has(row.id)) throw Error("duplicate-owner-identity");
        ids.add(row.id);
      }),
    /duplicate-owner-identity/u,
  );
  assert.throws(() => loadCatalog(path, SCALE_MARKDOWN_COORDINATES), /invalid-markdown-catalog/u);
  assert.throws(
    () =>
      observeRestrictedCatalogEntries(path, () => {
        writeFileSync(path, raw + " ");
      }),
    /fixture-inventory-changed/u,
  );
  writeFileSync(path, raw);
  const alias = path + ".alias";
  symlinkSync(path, alias);
  assert.throws(() => observeRestrictedCatalogEntries(alias, assert.fail), /invalid-fixture-file/u);
  rmSync(alias);
  linkSync(path, alias);
  assert.throws(() => observeRestrictedCatalogEntries(path, assert.fail), /invalid-fixture-file/u);
  rmSync(alias);
  assert.throws(
    () => observeRestrictedCatalogEntries(path, () => Promise.resolve()),
    /invalid-catalog-visitor/u,
  );
});

function proofContext(t) {
  const root = mkdtempSync("/tmp/okp-catalog-proof-");
  const path = join(root, "identity.json");
  const prior = { SQLITE_TMPDIR: process.env.SQLITE_TMPDIR, TMPDIR: process.env.TMPDIR };
  Object.assign(process.env, { SQLITE_TMPDIR: root, TMPDIR: root });
  const main = join(root, "test.sqlite");
  const db = new DatabaseSync(main);
  db.exec("CREATE TABLE untouched(value INTEGER); INSERT INTO untouched VALUES(42)");
  const initial = readFileSync(main);
  t.after(() => {
    db.close();
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { force: true, recursive: true });
  });
  return { path, root, db, main, initial };
}

function assertPrior(path, bytes) {
  assert.deepEqual(readFileSync(path), bytes);
  assert(!readdirSync(dirname(path)).some((name) => name.startsWith("identity.json.")));
}

test("sealed TEMP uniqueness proof publishes bounded canonical rows beyond old catalogue limits", (t) => {
  const { path, root, db, main, initial } = proofContext(t);
  const size = 17000;
  const prefix = Array.from({ length: 4 }, () => "ю".repeat(120)).join("/");
  function record(i) {
    return entry(i, prefix + "/" + String(i).padStart(6, "0") + ".md");
  }
  let checkpoints = 0;
  const proof = prepareRestrictedCatalogRows(db, root, 22000, () => {
    checkpoints++;
  });
  try {
    for (let i = size - 1; i >= 0; i--) proof.add(record(i));
    assert.throws(() => proof.get(record(0).id), /invalid-catalog-proof/u);
    proof.seal(size);
    assert.equal(proof.get(record(1234).id), record(1234).pathKey);
    assert.equal(proof.idFor(record(1234).pathKey), record(1234).id);
    assert.equal(proof.idFor("missing.md"), undefined);
    assert.equal(proof.get(entry(size).id), undefined);
    assert.throws(() => proof.add(record(0)), /invalid-catalog-proof/u);
    saveCatalog(path, [], SCALE_MARKDOWN_COORDINATES);
    const prior = readFileSync(path);
    let staged;
    const result = saveRestrictedCatalog(path, proof, (candidate) => {
      assert.deepEqual(readFileSync(path), prior);
      staged = candidate;
    });
    assert.equal(staged.digest, result.digest);
    assert.equal(staged.stat.dev, result.stat.dev);
    assert.equal(staged.stat.ino, result.stat.ino);
    assert.equal(staged.stat.size, result.stat.size);
    assert.equal(staged.stat.mtimeNs, result.stat.mtimeNs);
    assert(result.stat.size > 16n * 1024n ** 2n);
    let observed = 0;
    const actual = observeRestrictedCatalogEntries(path, (row) => {
      assert.deepEqual(row, record(observed++));
    });
    assert.equal(observed, size);
    assert.equal(actual.digest, result.digest);
    unchanged(result.stat, actual.stat);
    assert(checkpoints > size / 16);
    assert.throws(() => loadCatalog(path, SCALE_MARKDOWN_COORDINATES));
    assert.deepEqual(readFileSync(main), initial);
  } finally {
    proof.close();
  }
  assert.throws(() => saveRestrictedCatalog(path, proof, () => {}), /invalid-catalog-proof/u);
  assert.equal(db.prepare("SELECT count(*) AS n FROM temp.sqlite_schema").get().n, 0);
  const reopened = loadRestrictedCatalogRows(path, db, root, 22000, () => {});
  try {
    assert.equal(reopened.observed.count, size);
    assert.equal(reopened.proof.get(record(1234).id), record(1234).pathKey);
  } finally {
    reopened.proof.close();
  }
});

test("duplicate identity or path poisons provisional proof; no partial catalogue publication", (t) => {
  const { path, root, db } = proofContext(t);
  saveCatalog(path, [entry(9)], SCALE_MARKDOWN_COORDINATES);
  const bytes = readFileSync(path);
  for (const duplicate of [entry(1, "other.md"), entry(2, "1.md")]) {
    const proof = prepareRestrictedCatalogRows(db, root, 100, () => {});
    try {
      proof.add(entry(1));
      assert.throws(() => proof.add(duplicate));
      assert.throws(() => proof.seal(1), /invalid-catalog-proof/u);
      assert.throws(
        () => saveRestrictedCatalog(path, proof, assert.fail),
        /invalid-catalog-proof/u,
      );
      assertPrior(path, bytes);
    } finally {
      proof.close();
    }
  }
  assert.throws(() => saveRestrictedCatalog(path, {}, assert.fail), /invalid-catalog-proof/u);
});

test("scratch page pressure, malformed row, cancellation and prior revocation preserve owner catalogue", (t) => {
  const { path, root, db, main, initial } = proofContext(t);
  saveCatalog(path, [entry(8)], SCALE_MARKDOWN_COORDINATES);
  const bytes = readFileSync(path);
  const tiny = prepareRestrictedCatalogRows(db, root, 8, () => {});
  try {
    assert.throws(() => {
      for (let i = 0; i < 2048; i++) tiny.add(entry(i, "x".repeat(200) + i + ".md"));
    }, /full/u);
    assert.throws(() => tiny.seal(2048), /invalid-catalog-proof/u);
    assertPrior(path, bytes);
  } finally {
    tiny.close();
  }
  const bad = prepareRestrictedCatalogRows(db, root, 100, () => {});
  try {
    assert.throws(() => bad.add(entry(1, "../escape.md")), /invalid-markdown-catalog/u);
    assert.throws(() => bad.seal(0), /invalid-catalog-proof/u);
  } finally {
    bad.close();
  }
  let interrupted = false;
  const proof = prepareRestrictedCatalogRows(db, root, 100, () => {
    if (interrupted) throw Error("interrupted");
  });
  try {
    proof.add(entry(1));
    proof.seal(1);
    assert.throws(
      () =>
        saveRestrictedCatalog(path, proof, () => {
          throw Error("REVOKED");
        }),
      /REVOKED/u,
    );
    assertPrior(path, bytes);
    interrupted = true;
    assert.throws(() => saveRestrictedCatalog(path, proof, assert.fail), /interrupted/u);
    assertPrior(path, bytes);
  } finally {
    proof.close();
  }
  assert.deepEqual(readFileSync(main), initial);
});

test("loaded proof binds the full scan, rejects malformed or duplicated catalogue and frees TEMP objects", (t) => {
  const { path, root, db } = proofContext(t);
  for (const raw of [
    JSON.stringify({ version: 1, sources: [entry(1), entry(1, "another.md")] }) + "\n",
    JSON.stringify({ version: 1, sources: [entry(1)] }),
  ]) {
    writeFileSync(path, raw);
    assert.throws(() => loadRestrictedCatalogRows(path, db, root, 100, () => {}));
    assert.equal(db.prepare("SELECT count(*) AS n FROM temp.sqlite_schema").get().n, 0);
  }
  saveCatalog(path, [entry(1)], SCALE_MARKDOWN_COORDINATES);
  const loaded = loadRestrictedCatalogRows(path, db, root, 100, () => {});
  try {
    assert.equal(loaded.proof.get(entry(1).id), "1.md");
    assert.equal(loaded.observed.count, 1);
  } finally {
    loaded.proof.close();
  }
});

test("catalogue replacement stops at its byte allowance before atomic publication", (t) => {
  const { path, root, db } = proofContext(t);
  saveCatalog(path, [entry(99)], SCALE_MARKDOWN_COORDINATES);
  const bytes = readFileSync(path);
  const proof = prepareRestrictedCatalogRows(db, root, 100, () => {});
  try {
    proof.add(entry(1));
    proof.seal(1);
    const statfs = fs.statfsSync;
    t.mock.method(fs, "statfsSync", (name, options) => ({
      ...statfs(name, options),
      bsize: 1n,
      bavail: 64n * 1024n ** 2n + 128n,
    }));
    syncBuiltinESMExports();
    assert.throws(() => saveRestrictedCatalog(path, proof, assert.fail), /index-storage-pressure/u);
    assertPrior(path, bytes);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    proof.close();
  }
});

test("stream interrupted after partial output leaves old identity bytes and no named scratch", (t) => {
  const { path, root, db } = proofContext(t);
  saveCatalog(path, [entry(99)], SCALE_MARKDOWN_COORDINATES);
  const bytes = readFileSync(path);
  let checks = 0;
  let stop = Infinity;
  const proof = prepareRestrictedCatalogRows(db, root, 100, () => {
    if (++checks === stop) throw Error("interrupted");
  });
  try {
    for (let i = 0; i < 32; i++) proof.add(entry(i));
    proof.seal(32);
    stop = checks + 3; // ready, first page, then interruption before second page.
    assert.throws(() => saveRestrictedCatalog(path, proof, assert.fail), /interrupted/u);
    assertPrior(path, bytes);
  } finally {
    proof.close();
  }
});

test("TEMP placement, page budget and connection exclusivity fail closed", (t) => {
  const { root, db } = proofContext(t);
  assert.throws(
    () => prepareRestrictedCatalogRows(db, root, 0, () => {}),
    /invalid-catalog-page-budget/u,
  );
  assert.throws(
    () => prepareRestrictedCatalogRows(db, root, 4294967294, () => {}),
    /index-storage-pressure/u,
  );
  assert.throws(
    () => prepareRestrictedCatalogRows(db, root, 100, null),
    /invalid-catalog-checkpoint/u,
  );
  process.env.SQLITE_TMPDIR = "/tmp";
  try {
    assert.throws(
      () => prepareRestrictedCatalogRows(db, root, 100, () => {}),
      /invalid-catalog-scratch/u,
    );
  } finally {
    process.env.SQLITE_TMPDIR = root;
  }
  db.exec("BEGIN");
  try {
    assert.throws(
      () => prepareRestrictedCatalogRows(db, root, 100, () => {}),
      /catalog-scratch-busy/u,
    );
  } finally {
    db.exec("ROLLBACK");
  }
  const proof = prepareRestrictedCatalogRows(db, root, 100, () => {});
  try {
    assert.throws(
      () => prepareRestrictedCatalogRows(db, root, 100, () => {}),
      /catalog-scratch-busy/u,
    );
    proof.add(entry(1));
    assert.throws(() => proof.seal(2), /invalid-catalog-proof/u);
    proof.seal(1);
    assert.throws(() => proof.idFor("../bad.md"), /invalid-markdown-catalog/u);
    assert.throws(() => proof.get("bad"), /invalid-markdown-catalog/u);
    chmodSync(root, 0o755);
    try {
      assert.throws(() => proof.get(entry(1).id), /invalid-catalog-scratch/u);
    } finally {
      chmodSync(root, 0o700);
    }
    assert.throws(() => proof.get(entry(1).id), /invalid-catalog-proof/u);
  } finally {
    proof.close();
  }
});

test("bounded catalogue admission pages preserve exact identity and fail closed at both fences", (t) => {
  const { root, db } = proofContext(t);
  let checks = 0,
    failAt = Infinity;
  const proof = prepareRestrictedCatalogRows(db, root, 100, () => {
    if (++checks === failAt) throw Error("REVOKED");
  });
  const a = entry(1),
    b = entry(2);
  try {
    assert.throws(() => proof.filterPage([a]), /invalid-catalog-proof/u);
    assert.throws(() => proof.idsForPage([a.pathKey]), /invalid-catalog-proof/u);
    proof.add(a);
    proof.add(b);
    proof.seal(2);
    const page = [a, { ...b, pathKey: a.pathKey }, entry(3), b, { id: entry(3).id }];
    const before = checks;
    assert.deepEqual(proof.filterPage(page), [a, b]);
    assert.equal(checks - before, 2);
    const keys = [b.pathKey, "missing.md", a.pathKey, b.pathKey];
    assert.deepEqual(proof.idsForPage(keys), [b.id, undefined, a.id, b.id]);
    assert.equal(checks - before, 4);
    assert.throws(() => proof.idsForPage(["../bad.md"]), /invalid-markdown-catalog/u);
    assert.throws(
      () => proof.idsForPage(Array(MAX_MARKDOWN_BATCH + 1).fill(a.pathKey)),
      /invalid-catalog-proof/u,
    );
    assert.deepEqual(proof.filterPage([]), []);
    assert.deepEqual(
      proof.filterPage(Array(MAX_MARKDOWN_BATCH).fill(a)),
      Array(MAX_MARKDOWN_BATCH).fill(a),
    );
    assert.throws(
      () => proof.filterPage(Array(MAX_MARKDOWN_BATCH + 1).fill(a)),
      /invalid-catalog-proof/u,
    );
    assert.throws(() => proof.filterPage(null), /invalid-catalog-proof/u);
    assert.throws(() => proof.filterPage([{ ...a, id: "bad" }]), /invalid-markdown-catalog/u);
    failAt = checks + 2;
    assert.throws(() => proof.filterPage([a, b]), /REVOKED/u);
    assert.throws(() => proof.filterPage([a]), /invalid-catalog-proof/u);
  } finally {
    proof.close();
  }
  assert.throws(() => proof.filterPage([a]), /invalid-catalog-proof/u);
});

test("catalogue path pages refuse revocation at either boundary", (t) => {
  const { root, db } = proofContext(t);
  for (const boundary of [1, 2]) {
    let remaining = Infinity;
    const proof = prepareRestrictedCatalogRows(db, root, 100, () => {
      if (--remaining === 0) throw Error("REVOKED");
    });
    try {
      proof.add(entry(1));
      proof.seal(1);
      remaining = boundary;
      assert.throws(() => proof.idsForPage([entry(1).pathKey]), /REVOKED/u);
      assert.throws(() => proof.idsForPage([]), /invalid-catalog-proof/u);
    } finally {
      proof.close();
    }
  }
});
