// Owner-held identity metadata only; derived search/evidence remains in SQLite.
import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fsyncSync,
  fstatSync,
  lstatSync,
  openSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { setImmediate as yieldTurn } from "node:timers/promises";
import { exact } from "../../core/evidence-shape.mjs";
import { MAX_SOURCES, sourceDigest } from "../../core/source-primitives.mjs";
import { MARKDOWN_COORDINATES, corpusByteLimit } from "../../core/source-coordinates.mjs";
import {
  digestInventoryFile,
  digestInventoryFileAsync,
  readInventoryFile,
} from "../fixture-inventory.mjs";

const MAX_CATALOG_BYTES = 16 * 1024 * 1024;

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
    if (
      !exact(entry, ["id", "pathKey"]) ||
      !coordinates.id(entry.id) ||
      !coordinates.path(entry.pathKey) ||
      ids.has(entry.id) ||
      paths.has(entry.pathKey)
    )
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

// A previously validated catalogue is unchanged only if its exact bytes and
// descriptor identity still match; a second decode cannot add evidence.
export function catalogFingerprint(path) {
  return catalogRead(path, digestInventoryFile);
}

export function catalogFingerprintAsync(path) {
  return catalogRead(path, digestInventoryFileAsync);
}

// A single owner commits the complete catalogue before derived reconciliation.
// Normal process interruption cannot expose a partially written JSON document.
export function saveCatalog(path, sources, coordinates, envelope, verifyPrior) {
  const value = { version: 1, sources, ...(envelope === undefined ? {} : { envelope }) };
  validateMarkdownCatalog(value, coordinates, envelope);
  const bytes = Buffer.from(JSON.stringify(value) + "\n");
  if (bytes.length > MAX_CATALOG_BYTES) throw Error("catalog-byte-limit");
  const temporary = path + "." + randomUUID();
  const fd = openSync(temporary, "wx", 0o600);
  let published = false;
  try {
    writeFileSync(fd, bytes);
    fsyncSync(fd);
    verifyPrior?.();
    renameSync(temporary, path);
    published = true;
    const dir = openSync(dirname(path), constants.O_RDONLY | constants.O_DIRECTORY);
    try {
      fsyncSync(dir);
    } finally {
      closeSync(dir);
    }
    if (verifyPrior) return { stat: fstatSync(fd, { bigint: true }), digest: sourceDigest(bytes) };
  } finally {
    closeSync(fd);
    if (!published) unlinkSync(temporary);
  }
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
