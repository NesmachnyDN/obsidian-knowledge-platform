// Private restartable digest observations and scheduling hints. The canonical catalogue,
// current membership walk and evidence writer remain the only authorities.
import { closeSync, lstatSync, openSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  COPIED_CORPUS_PROFILE,
  isNamedSourceId,
  MAX_MARKDOWN_BATCH,
  PRACTICAL_COORDINATES,
  SCALE_MARKDOWN_COORDINATES,
} from "../../core/source-coordinates.mjs";
import { sourceDigest } from "../../core/source-primitives.mjs";
import { transaction } from "../../core/storage/lexical-storage.mjs";
import { metadataFormat, privateRestrictedMetadataFile } from "./restricted-lease.mjs";
import { checkStorageHeadroom, pageAllowance } from "./restricted-reconcile.mjs";

import { pilotIndexStamp } from "./named-pilot-paths.mjs";
import { RestrictedWorkWindowExpired } from "./markdown-maintenance-protocol.mjs";

// An empty WAL can be created or removed by SQLite during open/close. A
// nonempty WAL or rollback journal makes the main-file stamp insufficient.
export function validationSnapshot(root, token) {
  const [main, wal, , journal] = pilotIndexStamp(root, COPIED_CORPUS_PROFILE);
  if (journal || (wal && wal.size !== 0n)) return null;
  return sourceDigest(JSON.stringify([token, encodeStat(main)]));
}

export function initialValidation(root, token, before, memo, signal, verify) {
  verify();
  const snapshot = validationSnapshot(root, token);
  const stable = snapshot && snapshot === before;
  const cursor = stable ? memo.validation.resume(snapshot) : null;
  return {
    cursor,
    complete() {
      if (stable) memo.validation.clearPressure(snapshot);
      memo.proofPressure(token, false);
    },
    identityPressure(expired) {
      memo.identityPressure(token, expired);
    },
    checkIdentityWindow() {
      try {
        signal.throwIfAborted();
      } catch (error) {
        if (error instanceof RestrictedWorkWindowExpired) this.identityPressure(true);
        throw error;
      }
    },
    check() {
      try {
        signal.throwIfAborted();
      } catch (error) {
        if (error instanceof RestrictedWorkWindowExpired) {
          verify();
          if (stable) {
            if (validationSnapshot(root, token) !== snapshot) throw Error("evidence-unavailable");
            memo.validation.save(snapshot, this.cursor, this.cursor === cursor);
          } else {
            // Every retry must restart at the first UUID. Record pressure without a cursor.
            memo.proofPressure(token, true);
          }
          verify();
        }
        throw error;
      }
    },
  };
}

const APPLICATION_ID = 0x4f4b4431;
const NAME = "restricted-discovery.sqlite";
const DIGEST = /^[0-9a-f]{64}$/u;
const stampKeys = ["dev", "ino", "mode", "nlink", "size", "mtimeNs", "ctimeNs"];

export function encodeStat(stat) {
  return JSON.stringify(stampKeys.map((key) => String(stat[key])));
}

export function decodeStat(value) {
  const values = JSON.parse(value);
  return Object.fromEntries(stampKeys.map((key, i) => [key, BigInt(values[i])]));
}

function checkedDiscoveryVersion(db, mixed) {
  const { id, version, rows } = metadataFormat(db, 7);
  const tables = ["binding", "observation", "progress", "validation", "walk"];
  if (version === 4) tables.push("walk_id");
  if (
    id !== APPLICATION_ID ||
    !(mixed ? [1, 2, 3, 4] : [1, 2]).includes(version) ||
    rows.length !== (version === 4 ? 6 : version + 1) ||
    rows.some(
      ({ name, type }, index) =>
        name !== tables[index] || type !== (name === "walk_id" ? "index" : "table"),
    )
  )
    throw Error("invalid-discovery-checkpoint");
  return version;
}

function prepare(db, binding, mixed) {
  const existing = metadataFormat(db, 7);
  if (!existing.rows.length && existing.id === 0 && existing.version === 0) {
    transaction(db, () => {
      db.exec("CREATE TABLE binding (stamp TEXT NOT NULL) STRICT");
      db.exec(
        "CREATE TABLE observation (path_key TEXT PRIMARY KEY NOT NULL, stamp TEXT NOT NULL, revision TEXT NOT NULL, proof TEXT NOT NULL) WITHOUT ROWID, STRICT",
      );
      db.prepare("INSERT INTO binding VALUES (?)").run(binding);
      db.exec("PRAGMA application_id=" + APPLICATION_ID + "; PRAGMA user_version=1");
    });
  }
  const version = checkedDiscoveryVersion(db, mixed);
  const stamps = db.prepare("SELECT stamp FROM binding LIMIT 2").all();
  if (stamps.length !== 1 || stamps[0].stamp !== binding)
    throw Error("invalid-discovery-checkpoint");
  upgradeProgress(db, version);
  if (mixed && version < 3) {
    transaction(db, () => {
      db.exec(
        "CREATE TABLE validation (snapshot TEXT NOT NULL, cursor TEXT NOT NULL, proof TEXT NOT NULL) STRICT",
      );
      db.exec("PRAGMA user_version=3");
    });
  }
  if (mixed && version < 4) {
    transaction(db, () => {
      db.exec(`CREATE TABLE walk (
        kind TEXT NOT NULL, path_key TEXT NOT NULL, stamp TEXT, revision TEXT,
        id TEXT, proof TEXT NOT NULL, PRIMARY KEY(kind,path_key)
      ) WITHOUT ROWID, STRICT`);
      db.exec("CREATE UNIQUE INDEX walk_id ON walk(id) WHERE id IS NOT NULL");
      db.exec("PRAGMA user_version=4");
    });
  }
}

// Upgrade only the disposable, lease-bound memo after checking its v1 binding.
function upgradeProgress(db, version) {
  if (version === 1) {
    transaction(db, () => {
      db.exec(
        "CREATE TABLE progress (token TEXT NOT NULL, cursor TEXT NOT NULL, proof TEXT NOT NULL) STRICT",
      );
      db.exec("PRAGMA user_version=2");
    });
  }
}

// A cursor can only select work. It cannot certify any path, revision, or
// absence. Even an exhausted cursor must lead back to a fresh full walk.
function schedule(db, binding, checkpoint, coordinates) {
  const page = db.prepare(
    "SELECT path_key FROM observation WHERE path_key>? ORDER BY path_key LIMIT ?",
  );
  const state = db.prepare("SELECT token,cursor,proof FROM progress LIMIT 7");
  const store = db.prepare("INSERT INTO progress VALUES (?,?,?)");
  function proof(token, cursor) {
    return sourceDigest(JSON.stringify([binding, "progress", token, cursor]));
  }
  function cursorFor(token) {
    checkpoint();
    const rows = state.all();
    if (!rows.length) return undefined;
    const row = rows[0];
    if (
      rows.length !== 1 ||
      !DIGEST.test(row.token) ||
      (row.cursor !== "" && !coordinates.path(row.cursor)) ||
      row.proof !== proof(row.token, row.cursor)
    )
      throw Error("invalid-discovery-checkpoint");
    return row.token === token ? row.cursor : undefined;
  }
  function pressure(phase, token, expired) {
    checkpoint();
    const marker = (name) => sourceDigest(JSON.stringify([binding, name, token]));
    const current = marker(phase);
    const phases = [
      "catalog-pressure",
      "identity-pressure",
      "proof-pressure",
      "post-admission-pressure",
      "publish-pressure",
      "finish-pressure",
    ];
    const allowed = new Set(phases.map(marker));
    const rows = state.all();
    const outstanding = new Set();
    for (const row of rows) {
      if (
        rows.length > phases.length ||
        !DIGEST.test(row.token) ||
        row.cursor !== "" ||
        row.proof !== proof(row.token, row.cursor) ||
        outstanding.has(row.token)
      )
        throw Error("invalid-discovery-checkpoint");
      outstanding.add(row.token);
    }
    if (expired && outstanding.has(current)) throw Error("discovery-window-pressure");
    // Retain the other phase for this authority and discard obsolete token markers.
    const retained = rows.filter((row) => allowed.has(row.token) && row.token !== current);
    if (!expired && retained.length === rows.length) return false;
    transaction(db, () => {
      db.exec("DELETE FROM progress");
      for (const row of retained) store.run(row.token, row.cursor, row.proof);
      if (expired) store.run(current, "", proof(current, ""));
    });
    return true;
  }
  return {
    pressure,
    page(token) {
      const cursor = cursorFor(token);
      if (cursor === undefined) return [];
      const keys = page.all(cursor, MAX_MARKDOWN_BATCH).map(({ path_key }) => path_key);
      if (!keys.every(coordinates.path)) throw Error("invalid-discovery-checkpoint");
      return keys;
    },
    save(token, cursor) {
      checkpoint();
      transaction(db, () => {
        db.exec("DELETE FROM progress");
        store.run(token, cursor, proof(token, cursor));
      });
    },
  };
}

// The cache is temporary metadata, not a second index. It can survive a
// paused/killed worker, but may be discarded after a verified complete walk.
export function openDiscoveryCheckpoint(
  root,
  lease,
  verify,
  coordinates = SCALE_MARKDOWN_COORDINATES,
) {
  verify();
  const path = join(root, NAME);
  const { dev } = lstatSync(root, { bigint: true });
  function file(suffix = "", optional = false) {
    return privateRestrictedMetadataFile(
      path + suffix,
      dev,
      optional,
      null,
      "invalid-discovery-checkpoint",
    );
  }
  try {
    closeSync(openSync(path, "wx", 0o600));
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const initial = file();
  function sameFile() {
    const stat = file();
    if (stat.ino !== initial.ino || stat.dev !== initial.dev)
      throw Error("invalid-discovery-checkpoint");
  }
  for (const suffix of ["-wal", "-shm"]) {
    if (file(suffix, true)) throw Error("invalid-discovery-checkpoint");
  }
  file("-journal", true);
  const db = new DatabaseSync(path);
  try {
    sameFile();
    db.exec("PRAGMA busy_timeout=0; PRAGMA cache_size=-2048; PRAGMA temp_store=FILE");
    if (db.prepare("PRAGMA journal_mode").get().journal_mode !== "delete")
      throw Error("invalid-discovery-checkpoint");
    const { page_count } = db.prepare("PRAGMA main.page_count").get();
    const limit = pageAllowance(db, "main", checkStorageHeadroom(root), BigInt(page_count));
    if (db.prepare("PRAGMA main.max_page_count=" + limit).get().max_page_count !== limit)
      throw Error("index-storage-pressure");
    prepare(db, lease.id, coordinates === PRACTICAL_COORDINATES);
    return bindCheckpoint(db, sameFile, file, path, root, verify, lease.id, coordinates);
  } catch (error) {
    db.close();
    throw error;
  }
}

// A validation cursor is meaningful only for the exact unchanged physical index.
// Keep it separate from discovery hints, which may survive index writes.
function bindValidation(db, binding, checkpoint, committed) {
  const state = db.prepare("SELECT snapshot,cursor,proof FROM validation LIMIT 2");
  const store = db.prepare("INSERT INTO validation VALUES (?,?,?)");
  const proof = (snapshot, cursor, stalled = false) =>
    sourceDigest(
      JSON.stringify([binding, stalled ? "validation-stall" : "validation-v1", snapshot, cursor]),
    );
  let stalled = false;
  function write(snapshot, cursor, pressure) {
    checkpoint();
    transaction(db, () => {
      db.exec("DELETE FROM validation");
      if (cursor !== null) store.run(snapshot, cursor, proof(snapshot, cursor, pressure));
    });
    committed();
    checkpoint();
  }
  return {
    resume(snapshot) {
      checkpoint();
      const rows = state.all();
      if (!rows.length) return null;
      const row = rows[0];
      const pressure = row.proof === proof(row.snapshot, row.cursor, true);
      if (
        rows.length !== 1 ||
        !DIGEST.test(row.snapshot) ||
        !(isNamedSourceId(row.cursor) || (pressure && row.cursor === "")) ||
        (!pressure && row.proof !== proof(row.snapshot, row.cursor))
      )
        throw Error("invalid-discovery-checkpoint");
      stalled = pressure && row.snapshot === snapshot;
      return row.snapshot === snapshot ? row.cursor || null : null;
    },
    save(snapshot, cursor, pressure) {
      if (pressure && stalled) throw Error("discovery-window-pressure");
      if (cursor !== null && !isNamedSourceId(cursor)) throw Error("invalid-discovery-checkpoint");
      write(snapshot, cursor ?? "", pressure);
    },
    clearPressure(snapshot) {
      if (stalled) write(snapshot, null, false);
    },
  };
}

function bindCheckpoint(db, sameFile, file, path, root, verify, binding, coordinates) {
  const version = db.prepare("PRAGMA data_version");
  const initialVersion = version.get().data_version;
  const lookup = db.prepare("SELECT stamp,revision,proof FROM observation WHERE path_key=?");
  const save = db.prepare(
    "INSERT INTO observation VALUES (?,?,?,?) ON CONFLICT(path_key) DO UPDATE SET stamp=excluded.stamp,revision=excluded.revision,proof=excluded.proof",
  );
  let batching = false,
    pending = 0,
    closed = false,
    stable = file();

  function proof(key, stamp, revision) {
    return sourceDigest(JSON.stringify([binding, key, stamp, revision]));
  }

  function checkpoint() {
    verify();
    sameFile();
    if (version.get().data_version !== initialVersion) throw Error("invalid-discovery-checkpoint");
    const stat = file();
    if (
      !batching &&
      !pending &&
      (stat.size !== stable.size ||
        stat.mtimeNs !== stable.mtimeNs ||
        stat.ctimeNs !== stable.ctimeNs)
    )
      throw Error("invalid-discovery-checkpoint");
    checkStorageHeadroom(root);
  }

  function flush() {
    checkpoint();
    if (!pending) return;
    db.exec("COMMIT");
    pending = 0;
    stable = file();
    checkpoint();
  }

  function close() {
    if (closed) return;
    closed = true;
    db.close();
  }

  // Walk rows and digest observations share a commit, including on restart.
  function batch(work) {
    flush();
    batching = true;
    try {
      transaction(db, () => {
        work();
        checkpoint();
      });
    } finally {
      batching = false;
      stable = file();
    }
    checkpoint();
  }

  const progress = schedule(db, binding, checkpoint, coordinates);
  function pressure(phase, token, expired) {
    if (progress.pressure(phase, token, expired)) {
      stable = file();
      checkpoint();
    }
  }
  const validation =
    coordinates === PRACTICAL_COORDINATES &&
    bindValidation(db, binding, checkpoint, () => {
      stable = file();
    });
  return {
    validation,
    walk: validation && { db, binding, batch, checkpoint },
    page: progress.page,
    // Copied writers retain up to one expiry per phase in the progress table.
    verifyCatalogue(authority, phase, scan) {
      try {
        authority.verify(scan);
      } catch (error) {
        if (error instanceof RestrictedWorkWindowExpired) pressure(phase, authority.token, true);
        throw error;
      }
      pressure(phase, authority.token, false);
    },
    catalogPressure(token, expired) {
      pressure("catalog-pressure", token, expired);
    },
    identityPressure(token, expired) {
      pressure("identity-pressure", token, expired);
    },
    proofPressure(token, expired) {
      pressure("proof-pressure", token, expired);
    },
    advance(token, cursor) {
      flush();
      progress.save(token, cursor);
      stable = file();
      checkpoint();
    },
    lookup(pathKey, stat) {
      const row = lookup.get(pathKey);
      if (!row || row.stamp !== encodeStat(stat)) return undefined;
      if (
        typeof row.revision !== "string" ||
        !DIGEST.test(row.revision) ||
        row.proof !== proof(pathKey, row.stamp, row.revision)
      )
        throw Error("invalid-discovery-checkpoint");
      return row.revision;
    },
    remember(pathKey, stat, revision) {
      if (!batching && !pending) {
        checkpoint();
        db.exec("BEGIN IMMEDIATE");
      }
      const stamp = encodeStat(stat);
      save.run(pathKey, stamp, revision, proof(pathKey, stamp, revision));
      if (!batching && ++pending === MAX_MARKDOWN_BATCH) flush();
    },
    flush,
    close,
    retire() {
      flush();
      if (validation) {
        // Retire the copied walk and every resume hint. Only lease-bound
        // observations for the completed membership survive a fresh walk.
        batch(() => {
          db.exec(`DELETE FROM observation WHERE path_key NOT IN
            (SELECT path_key FROM walk WHERE kind='observed');
            DELETE FROM walk;
            DELETE FROM progress;
            DELETE FROM validation;`);
        });
        close();
        return;
      }
      close();
      sameFile();
      for (const suffix of ["-wal", "-shm", "-journal"]) {
        if (file(suffix, true)) throw Error("invalid-discovery-checkpoint");
      }
      unlinkSync(path);
    },
  };
}

export function verifyOpenedCatalogue(prior, memo, scan) {
  if (scan) memo.verifyCatalogue(prior, "post-admission-pressure", scan);
  else prior.verify();
}

export function bindVersionFence(db) {
  const version = db.prepare("PRAGMA data_version");
  const initial = version.get().data_version;
  return () => {
    if (version.get().data_version !== initial) throw Error("evidence-unavailable");
  };
}
