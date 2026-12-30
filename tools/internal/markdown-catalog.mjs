// Owner-held identity metadata only; derived search/evidence remains in SQLite.
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fsyncSync,
  fstatSync,
  lstatSync,
  openSync,
  realpathSync,
  renameSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { setImmediate as yieldTurn } from "node:timers/promises";
import { exact } from "../../core/evidence-shape.mjs";
import { MAX_SOURCES, sourceDigest } from "../../core/source-primitives.mjs";
import {
  MARKDOWN_COORDINATES,
  MAX_MARKDOWN_BATCH,
  SCALE_MARKDOWN_COORDINATES,
  corpusByteLimit,
} from "../../core/source-coordinates.mjs";
import {
  closeTemporaryPublication,
  digestInventoryFile,
  digestInventoryFileAsync,
  readInventoryFile,
  unchanged,
  visitInventoryFile,
} from "../fixture-inventory.mjs";

import { identityPages, bindIdentityPageFilter } from "./catalog-page.mjs";

const MAX_CATALOG_BYTES = 16 * 1024 * 1024;

function validCatalogRecord(entry, coordinates) {
  return (
    exact(entry, ["id", "pathKey"]) && coordinates.id(entry.id) && coordinates.path(entry.pathKey)
  );
}

export function validateMarkdownCatalog(value, coordinates = MARKDOWN_COORDINATES, envelope) {
  corpusByteLimit(coordinates, "public", envelope);
  if (
    !exact(
      value,
      envelope === undefined ? ["version", "sources"] : ["version", "sources", "envelope"],
    ) ||
    value.envelope !== envelope ||
    value.version !== 1 ||
    !Array.isArray(value.sources) ||
    value.sources.length > MAX_SOURCES
  )
    throw Error("invalid-markdown-catalog");
  const ids = new Set(),
    paths = new Set();
  for (const entry of value.sources) {
    if (!validCatalogRecord(entry, coordinates) || ids.has(entry.id) || paths.has(entry.pathKey))
      throw Error("invalid-markdown-catalog");
    ids.add(entry.id);
    paths.add(entry.pathKey);
  }
  return value.sources;
}

function catalogRead(path, read = readInventoryFile) {
  const device = lstatSync(dirname(path), { bigint: true }).dev;
  const max = Math.min(MAX_CATALOG_BYTES, lstatSync(path).size);
  return read(path, device, max);
}

function catalogText(bytes) {
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function decodeCatalog(bytes, coordinates, envelope) {
  return validateMarkdownCatalog(JSON.parse(catalogText(bytes)), coordinates, envelope);
}

export function loadCatalog(path, coordinates, envelope) {
  return decodeCatalog(catalogRead(path).bytes, coordinates, envelope);
}

// Bound UTF-8 paths, JSON escaping, UUID and framing independently of catalogue size.
const CATALOG_PREFIX = Buffer.from('{"version":1,"sources":[');
const CATALOG_SUFFIX = Buffer.from("}\n");
const MAX_RECORD_BYTES = 4096;

function catalogRecordParser(visit, coordinates) {
  const record = Buffer.alloc(MAX_RECORD_BYTES);
  let phase = "prefix",
    offset = 0,
    length = 0,
    count = 0;
  let quoted = false,
    escaped = false;
  function invalid() {
    throw Error("invalid-markdown-catalog");
  }
  function frame(byte, expected, next) {
    if (byte !== expected[offset++]) invalid();
    if (offset === expected.length) {
      phase = next;
      offset = 0;
    }
  }
  function finishRecord() {
    const bytes = record.subarray(0, length);
    const row = JSON.parse(catalogText(bytes));
    if (
      !validCatalogRecord(row, coordinates) ||
      !bytes.equals(Buffer.from(JSON.stringify({ id: row.id, pathKey: row.pathKey })))
    )
      invalid();
    if (!Number.isSafeInteger(++count)) invalid();
    if (visit(Object.freeze(row))?.then) throw Error("invalid-catalog-visitor");
    length = 0;
    phase = "separator";
  }
  function part(byte) {
    if (length === record.length) invalid();
    record[length++] = byte;
    if (escaped) escaped = false;
    else if (quoted && byte === 92) escaped = true;
    else if (byte === 34) quoted = !quoted;
    else if (!quoted && byte === 125) finishRecord();
  }
  function begin(byte) {
    if (byte !== 123) invalid();
    length = 0;
    phase = "record";
    part(byte);
  }
  function step(byte) {
    if (phase === "prefix") frame(byte, CATALOG_PREFIX, "start");
    else if (phase === "suffix") frame(byte, CATALOG_SUFFIX, "done");
    else if (phase === "record") part(byte);
    else if (phase === "start" || phase === "separator" || phase === "required") {
      if (byte === 93 && phase !== "required") phase = "suffix";
      else if (byte === 44 && phase === "separator") phase = "required";
      else if (phase !== "separator") begin(byte);
      else invalid();
    } else invalid();
  }
  return {
    accept(chunk) {
      for (const byte of chunk) step(byte);
    },
    count() {
      if (phase !== "done") invalid();
      return count;
    },
  };
}

function restrictedCatalogExtent(path) {
  const device = lstatSync(dirname(path), { bigint: true }).dev;
  const maxBytes = Number(lstatSync(path, { bigint: true }).size);
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw Error("invalid-markdown-catalog");
  return { device, maxBytes };
}

function prepareRestrictedCatalogScan(path, visit, coordinates = SCALE_MARKDOWN_COORDINATES) {
  if (typeof visit !== "function") throw Error("invalid-catalog-visitor");
  return { ...restrictedCatalogExtent(path), parser: catalogRecordParser(visit, coordinates) };
}

// The worker proves uniqueness and the host verifies selected coordinates.
export function observeRestrictedCatalogEntries(path, visit, coordinates, checkpoint) {
  const { device, maxBytes, parser } = prepareRestrictedCatalogScan(path, visit, coordinates);
  const observed = visitInventoryFile(path, device, maxBytes, (chunk) => {
    checkpoint?.();
    parser.accept(chunk);
  });
  return { ...observed, count: parser.count() };
}

// The host yields between bounded reads without opening SQLite.
export async function observeRestrictedCatalogEntriesAsync(path, visit, coordinates) {
  const { device, maxBytes, parser } = prepareRestrictedCatalogScan(path, visit, coordinates);
  const observed = await digestInventoryFileAsync(path, device, maxBytes, false, parser.accept);
  return { ...observed, count: parser.count() };
}

function fingerprint({ bytes, stat }) {
  return { stat, digest: sourceDigest(bytes) };
}

export function observeCatalog(path, coordinates, envelope) {
  const observed = catalogRead(path);
  return {
    sources: decodeCatalog(observed.bytes, coordinates, envelope),
    ...fingerprint(observed),
  };
}

// Initial portable host observation retains the bounded bytes for the same
// strict validator; yield between CPU-heavy stages rather than adding a worker.
export async function observeCatalogAsync(path, coordinates, envelope) {
  const { bytes, ...observed } = await catalogRead(path, (file, device, max) =>
    digestInventoryFileAsync(file, device, max, true),
  );
  await yieldTurn();
  const text = catalogText(bytes);
  await yieldTurn();
  const parsed = JSON.parse(text);
  await yieldTurn();
  return { sources: validateMarkdownCatalog(parsed, coordinates, envelope), ...observed };
}

export function catalogFingerprint(path) {
  return catalogRead(path, digestInventoryFile);
}

export function catalogFingerprintAsync(path) {
  return catalogRead(path, digestInventoryFileAsync);
}

export function restrictedCatalogFingerprint(path, checkpoint) {
  const { device, maxBytes } = restrictedCatalogExtent(path);
  if (checkpoint) return visitInventoryFile(path, device, maxBytes, () => checkpoint());
  return digestInventoryFile(path, device, maxBytes);
}

export function restrictedCatalogFingerprintAsync(path) {
  const { device, maxBytes } = restrictedCatalogExtent(path);
  return digestInventoryFileAsync(path, device, maxBytes);
}

const restrictedRows = new WeakMap();

export function privateTempRoot(root) {
  const stat = lstatSync(root, { bigint: true });
  if (
    process.env.SQLITE_TMPDIR !== root ||
    process.env.TMPDIR !== root ||
    realpathSync(root) !== root ||
    !stat.isDirectory() ||
    stat.uid !== BigInt(process.getuid()) ||
    (stat.mode & 0o777n) !== 0o700n
  )
    throw Error("invalid-catalog-scratch");
  return `${stat.dev}:${stat.ino}`;
}

function prepareIdentityTable(db, root, pages) {
  if (!Number.isSafeInteger(pages) || pages < 1 || pages > 4294967294)
    throw Error("invalid-catalog-page-budget");
  if (db.isTransaction || db.prepare("SELECT 1 FROM temp.sqlite_schema LIMIT 1").get())
    throw Error("catalog-scratch-busy");
  db.exec("PRAGMA temp_store=FILE; PRAGMA temp.cache_size=-2048");
  const { page_size: size } = db.prepare("PRAGMA temp.page_size").get();
  const { bavail, bsize } = statfsSync(root, { bigint: true });
  if (BigInt(pages) * BigInt(size) > bavail * bsize) throw Error("index-storage-pressure");
  const max = db.prepare(`PRAGMA temp.max_page_count=${pages}`).get().max_page_count;
  if (
    max !== pages ||
    db.prepare("PRAGMA temp_store").get().temp_store !== 1 ||
    db.prepare("PRAGMA temp.cache_size").get().cache_size !== -2048
  )
    throw Error("invalid-catalog-page-budget");
  db.exec(
    "CREATE TEMP TABLE okp_owner_identity(id TEXT NOT NULL UNIQUE,path_key TEXT NOT NULL UNIQUE)",
  );
}

export function prepareRestrictedCatalogRows(db, root, pages, checkpoint, coordinates) {
  if (typeof checkpoint !== "function") throw Error("invalid-catalog-checkpoint");
  const identity = privateTempRoot(root);
  let failed = false;
  function check() {
    if (failed) throw Error("invalid-catalog-proof");
    try {
      checkpoint();
      if (privateTempRoot(root) !== identity) throw Error("invalid-catalog-scratch");
    } catch (error) {
      failed = true;
      throw error;
    }
  }
  check();
  prepareIdentityTable(db, root, pages);
  return bindIdentityRows(db, check, "okp_owner_identity", coordinates);
}

export function prepareDesiredRows(prior, durable) {
  const bound = restrictedRows.get(prior);
  if (!bound || bound.table !== "okp_owner_identity") throw Error("invalid-catalog-proof");
  bound.ready();
  if (durable) {
    const proof = Object.freeze({});
    const count = () => durable.size;
    restrictedRows.set(proof, { ...bound, table: "walk", rows: durable.rows, count });
    return proof;
  }
  const { db } = bound;
  db.exec(
    "CREATE TEMP TABLE okp_owner_desired(id TEXT NOT NULL UNIQUE,path_key TEXT NOT NULL UNIQUE)",
  );
  return bindIdentityRows(db, bound.ready, "okp_owner_desired", bound.coordinates);
}

function bindIdentityRows(db, check, table, coordinates = SCALE_MARKDOWN_COORDINATES) {
  let failed = false;
  const insert = db.prepare(`INSERT INTO temp.${table}(id,path_key) VALUES(?,?)`);
  const find = db.prepare(`SELECT path_key AS pathKey FROM temp.${table} WHERE id=?`);
  const byPath = db.prepare(`SELECT id FROM temp.${table} WHERE path_key=?`);
  let count = 0,
    sealed = false;
  function ready() {
    if (failed || !sealed) throw Error("invalid-catalog-proof");
    check();
  }
  function findPath(id) {
    if (!coordinates.id(id)) throw Error("invalid-markdown-catalog");
    return find.get(id)?.pathKey;
  }
  const proof = Object.freeze({
    add(row) {
      if (sealed || failed) throw Error("invalid-catalog-proof");
      try {
        if (count % MAX_MARKDOWN_BATCH === 0) check();
        if (!validCatalogRecord(row, coordinates)) throw Error("invalid-markdown-catalog");
        insert.run(row.id, row.pathKey);
        if (!Number.isSafeInteger(++count)) throw Error("invalid-markdown-catalog");
      } catch (error) {
        failed = true;
        throw error;
      }
    },
    seal(expectedCount) {
      if (failed || sealed || expectedCount !== count) throw Error("invalid-catalog-proof");
      check();
      sealed = true;
    },
    get(id) {
      ready();
      return findPath(id);
    },
    filterPage: bindIdentityPageFilter(db, table, ready, coordinates.id),
    idsForPage(keys) {
      if (!Array.isArray(keys) || keys.length > MAX_MARKDOWN_BATCH)
        throw Error("invalid-catalog-proof");
      ready();
      const ids = keys.map((key) => {
        if (!coordinates.path(key)) throw Error("invalid-markdown-catalog");
        return byPath.get(key)?.id;
      });
      ready();
      return ids;
    },
    idFor(pathKey) {
      ready();
      if (!coordinates.path(pathKey)) throw Error("invalid-markdown-catalog");
      return byPath.get(pathKey)?.id;
    },
    close() {
      if (!restrictedRows.delete(proof)) return;
      failed = true;
      db.exec(`DROP TABLE temp.${table}`);
    },
  });
  restrictedRows.set(proof, {
    db,
    table,
    coordinates,
    ready,
    rows: identityPages(db, ready, table),
    count: () => count,
  });
  return proof;
}

export function restrictedIdentities(proof) {
  const bound = restrictedRows.get(proof);
  if (!bound) throw Error("invalid-catalog-proof");
  bound.ready();
  return { rows: bound.rows, size: bound.count() };
}

// Bind the entire canonical descriptor scan to the provisional TEMP proof.
// A malformed/replaced catalogue or duplicate row cannot return a sealed proof.
export function loadRestrictedCatalogRows(path, db, root, pages, checkpoint, coordinates) {
  const proof = prepareRestrictedCatalogRows(db, root, pages, checkpoint, coordinates);
  try {
    const observed = observeRestrictedCatalogEntries(path, proof.add, coordinates, checkpoint);
    proof.seal(observed.count);
    return { proof, observed };
  } catch (error) {
    proof.close();
    throw error;
  }
}

function publishCatalog(path, write, verifyPrior) {
  const temporary = path + "." + randomUUID();
  const fd = openSync(temporary, "wx", 0o600);
  let published = false;
  try {
    const digest = write(fd);
    fsyncSync(fd);
    const staged = fstatSync(fd, { bigint: true });
    verifyPrior?.({ stat: staged, digest });
    unchanged(staged, lstatSync(temporary, { bigint: true }));
    renameSync(temporary, path);
    published = true;
    const dir = openSync(dirname(path), constants.O_RDONLY | constants.O_DIRECTORY);
    try {
      fsyncSync(dir);
    } finally {
      closeSync(dir);
    }
    if (verifyPrior) return { stat: fstatSync(fd, { bigint: true }), digest };
  } finally {
    closeTemporaryPublication(fd, temporary, published);
  }
}

export function saveCatalog(path, sources, coordinates, envelope, verifyPrior) {
  const value = { version: 1, sources, ...(envelope === undefined ? {} : { envelope }) };
  validateMarkdownCatalog(value, coordinates, envelope);
  const bytes = Buffer.from(JSON.stringify(value) + "\n");
  if (bytes.length > MAX_CATALOG_BYTES) throw Error("catalog-byte-limit");
  return publishCatalog(
    path,
    (fd) => {
      writeFileSync(fd, bytes);
      return verifyPrior ? sourceDigest(bytes) : undefined;
    },
    verifyPrior ? () => verifyPrior() : undefined,
  );
}

export function saveRestrictedCatalog(path, proof, verifyPrior) {
  const bound = restrictedRows.get(proof);
  if (!bound || typeof verifyPrior !== "function") throw Error("invalid-catalog-proof");
  bound.ready();
  return publishCatalog(
    path,
    (fd) => {
      const hash = createHash("sha256");
      const available = () => {
        const { bavail, bsize } = statfsSync(dirname(path), { bigint: true });
        return bavail * bsize - 64n * 1024n ** 2n;
      };
      const allowance = available() / 4n;
      let written = 0n;
      function write(bytes) {
        const length = BigInt(Buffer.byteLength(bytes));
        if (written + length > allowance || length > available())
          throw Error("index-storage-pressure");
        writeFileSync(fd, bytes);
        written += length;
        hash.update(bytes);
      }
      write(CATALOG_PREFIX);
      let count = 0;
      for (const row of bound.rows()) {
        if (!validCatalogRecord(row, bound.coordinates)) throw Error("invalid-markdown-catalog");
        const { id, pathKey } = row;
        if (count++) write(",");
        write(JSON.stringify({ id, pathKey }));
      }
      if (count !== bound.count()) throw Error("invalid-catalog-proof");
      write("]");
      write(CATALOG_SUFFIX);
      return hash.digest("hex");
    },
    (staged) => {
      bound.ready();
      verifyPrior(staged);
    },
  );
}

export function reconcileCatalog(previous, files, move, coordinates = MARKDOWN_COORDINATES) {
  const byPath = new Map(previous.map((entry) => [entry.pathKey, entry.id]));
  if (move !== undefined) {
    if (
      !exact(move, ["from", "to"]) ||
      !byPath.has(move.from) ||
      !coordinates.path(move.to) ||
      coordinates.profile(move.from) !== coordinates.profile(move.to) ||
      byPath.has(move.to) ||
      files.has(move.from) ||
      !files.has(move.to)
    )
      throw Error("invalid-markdown-move");
    byPath.set(move.to, byPath.get(move.from));
    byPath.delete(move.from);
  }
  const sources = [...files.keys()].sort().map((pathKey) => ({
    id: byPath.get(pathKey) ?? randomUUID(),
    pathKey,
  }));
  return { sources, changed: !isDeepStrictEqual(previous, sources) };
}
