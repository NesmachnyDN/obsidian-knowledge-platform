import { randomUUID } from "node:crypto";
import { MD_SCALE_PROFILE } from "../../core/extraction-profile.mjs";
import {
  bindRestrictedOwner,
  MAX_MARKDOWN_BATCH,
  PRACTICAL_COORDINATES,
  SCALE_MARKDOWN_COORDINATES,
} from "../../core/source-coordinates.mjs";
import { persistentRestrictedOwner } from "../../core/fixture-lifecycle.mjs";
import { readNamedView } from "../../core/named-sources.mjs";
import { pilotIndexStamp, pilotPaths } from "./named-pilot-paths.mjs";
import { bindRestrictedAuthority } from "./named-pilot-authority.mjs";
import { ordinaryInventory, visitRestrictedPracticalInventory } from "./ordinary-grant.mjs";
import {
  loadRestrictedCatalogRows,
  prepareDesiredRows,
  privateTempRoot,
  restrictedIdentities,
  saveRestrictedCatalog,
} from "./markdown-catalog.mjs";
import { restrictedPublicationFence, selectedReads } from "./named-pilot-reconcile.mjs";
import { openRestrictedLease } from "./restricted-lease.mjs";
import {
  checkStorageHeadroom,
  pageAllowance,
  reconcileRestricted,
  refreshRestrictedSelection,
} from "./restricted-reconcile.mjs";
import {
  reconciliationRequired,
  RestrictedWorkWindowExpired,
  validPaths,
  validToken,
} from "./markdown-maintenance-protocol.mjs";

import { decodeStat, encodeStat, openDiscoveryCheckpoint } from "./restricted-discovery.mjs";

// Only metadata is spooled. All three projections share the same bounded
// keyset walk; the root directory has the empty path key.
function snapshotRows(db, checkpoint) {
  db.exec(`CREATE TEMP TABLE okp_owner_snapshot(
    path_key TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL, stamp TEXT NOT NULL, revision TEXT
  ) WITHOUT ROWID`);
  const insert = db.prepare("INSERT INTO temp.okp_owner_snapshot VALUES(?,?,?,?)");
  const lookup = db.prepare(
    "SELECT stamp,revision FROM temp.okp_owner_snapshot WHERE path_key=? AND kind=?",
  );
  const page = db.prepare(`SELECT path_key AS key,stamp FROM temp.okp_owner_snapshot
    WHERE path_key>? AND kind=? ORDER BY path_key LIMIT ?`);
  function projection(kind) {
    function* entries() {
      let after = "";
      if (kind === "directory") yield ["", get("")];
      for (;;) {
        checkpoint();
        const rows = page.all(after, kind, MAX_MARKDOWN_BATCH);
        if (!rows.length) return;
        after = rows.at(-1).key;
        for (const row of rows) yield [row.key, decodeStat(row.stamp)];
      }
    }
    function get(key) {
      const row = lookup.get(key, kind);
      if (!row) return undefined;
      const stat = decodeStat(row.stamp);
      return kind === "observed" ? { stat, revision: row.revision } : stat;
    }
    return {
      get,
      has(key) {
        return get(key) !== undefined;
      },
      set() {
        throw Error("fixture-inventory-changed");
      },
      [Symbol.iterator]: entries,
      *keys() {
        for (const [key] of entries()) yield key;
      },
      size: 0,
    };
  }
  return {
    add({ pathKey, kind, stat, revision }) {
      insert.run(pathKey, kind, encodeStat(stat), revision ?? null);
    },
    directories: projection("directory"),
    files: projection("observed"),
    oversized: projection("oversized"),
    check: checkpoint,
  };
}

function observe(db, paths, prior, checkpoint, signal, memo) {
  const snapshot = snapshotRows(db, checkpoint);
  const desired = prepareDesiredRows(prior);
  let count = 0,
    excluded = 0,
    unsupported = 0,
    changed = false;
  visitRestrictedPracticalInventory(
    paths.root,
    paths.grant.stamp,
    (row) => {
      if (row.kind !== "excluded") snapshot.add(row);
      if (row.kind === "observed") {
        const existing = prior.idFor(row.pathKey);
        if (!existing) changed = true;
        desired.add({ id: existing ?? randomUUID(), pathKey: row.pathKey });
        count++;
      } else if (row.kind !== "directory") {
        if (!Number.isSafeInteger(++excluded)) throw Error("invalid-inventory-count");
        if (row.kind === "oversized") snapshot.oversized.size++;
        if (row.reason === "unsupported") unsupported++;
      }
    },
    signal,
    memo,
  );
  desired.seal(count);
  const observed = ordinaryInventory(paths.grant, true, snapshot);
  const byPath = { ...restrictedIdentities(desired), get: desired.idFor };
  if (!Number.isSafeInteger(count + excluded)) throw Error("invalid-inventory-count");
  return {
    desired,
    byPath,
    changed: changed || count !== restrictedIdentities(prior).size,
    observed: { ...observed, excluded, unsupported },
  };
}

function observeCheckpointed(db, paths, proof, checkpoint, signal, memo) {
  try {
    const discovery = observe(db, paths, proof, checkpoint, signal, memo);
    memo.flush();
    return discovery;
  } catch (error) {
    // At this point the guarded canonical connection is still open. Only
    // cooperative expiry may commit remaining already-verified metadata.
    if (error instanceof RestrictedWorkWindowExpired) memo.flush();
    throw error;
  }
}

function pageBudget(db, root, writing) {
  privateTempRoot(root);
  const available = checkStorageHeadroom(root);
  // Quarter allowances for TEMP, main growth and durable discovery scratch;
  // the remainder covers catalogue replacement, journals/WAL and the reserve.
  db.exec("PRAGMA main.cache_size=-2048; PRAGMA temp_store=FILE");
  if (writing) {
    const { page_count } = db.prepare("PRAGMA main.page_count").get();
    const limit = pageAllowance(db, "main", available, BigInt(page_count));
    if (db.prepare(`PRAGMA main.max_page_count=${limit}`).get().max_page_count !== limit)
      throw Error("index-storage-pressure");
  }
  return pageAllowance(db, "temp", available);
}

// The hook runs only during the guarded open. The raw connection stays
// inside this owner. Closing the view also retires all connection-local TEMP.
function openOwner(root, token, signal, writing, selected) {
  if (!validToken(token)) throw Error("REVOKED");
  const prior = bindRestrictedAuthority(root, token);
  let active = prior,
    view,
    proof,
    discovery,
    fence,
    checkVersion,
    lease,
    memo;
  function checkIdentity() {
    checkVersion?.();
    lease?.verify();
    if (active !== prior) prior.verifyCoordinates();
    active.checkCoordinates();
  }
  function checkpoint() {
    signal?.throwIfAborted();
    checkIdentity();
    checkStorageHeadroom(root);
  }
  function close() {
    try {
      view?.close();
    } finally {
      try {
        memo?.close();
      } finally {
        try {
          active.close();
          prior.close();
        } finally {
          lease?.close();
        }
      }
    }
  }
  try {
    const paths = pilotPaths(root, MD_SCALE_PROFILE);
    if (writing) {
      checkpoint();
      lease = openRestrictedLease(root);
    }
    const grant = bindRestrictedOwner(
      paths.db,
      prior,
      (db) => {
        const version = db.prepare("PRAGMA data_version");
        const initial = version.get().data_version;
        checkVersion = () => {
          if (version.get().data_version !== initial) throw Error("evidence-unavailable");
        };
        const budget = pageBudget(db, root, writing);
        const loaded = loadRestrictedCatalogRows(paths.catalog, db, root, budget, checkpoint);
        prior.checkFingerprint(loaded.observed);
        proof = loaded.proof;
        if (writing && !selected) {
          memo = openDiscoveryCheckpoint(root, lease, checkIdentity);
          discovery = observeCheckpointed(db, paths, proof, checkpoint, signal, memo);
        }
        return proof;
      },
      lease,
    );
    if (writing) {
      view = persistentRestrictedOwner(
        paths.db,
        grant,
        (keys) => {
          checkpoint();
          fence(keys);
        },
        checkIdentity,
      );
    } else {
      view = readNamedView(
        paths.db,
        "restricted",
        PRACTICAL_COORDINATES,
        undefined,
        true,
        undefined,
        grant,
      );
    }
    prior.verify();
    checkpoint();
    return {
      paths,
      view,
      proof,
      prior,
      discovery,
      close,
      retireDiscovery() {
        memo?.retire();
      },
      pausedToken() {
        // A pause may follow an atomic catalogue rotation. Rebind the exact
        // current authority, without certifying source/index completeness.
        checkIdentity();
        active.verify();
        return active.token;
      },
      publish(observed) {
        const { changed, desired } = discovery ?? {};
        function verifyPrior() {
          observed.verify();
          prior.verify();
          checkpoint();
        }
        if (changed) {
          const published = saveRestrictedCatalog(paths.catalog, desired, verifyPrior);
          prior.verifyCoordinates();
          active = bindRestrictedAuthority(root, undefined, published);
          prior.verifyCoordinates();
        } else verifyPrior();
        fence = restrictedPublicationFence(
          MD_SCALE_PROFILE,
          prior,
          () => active,
          observed,
          checkStorageHeadroom,
        );
        return active;
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}

export function openRestrictedWorkerReader(root, token) {
  const before = pilotIndexStamp(root, MD_SCALE_PROFILE);
  return { before, ...openOwner(root, token, undefined, false) };
}

export async function maintainRestrictedWorker(coordinates, root, token, paths, signal) {
  if (coordinates !== PRACTICAL_COORDINATES) throw Error("invalid-restricted-owner");
  if (paths !== undefined && !validPaths(paths, SCALE_MARKDOWN_COORDINATES))
    throw Error("invalid-refresh-hints");
  let owner;
  try {
    owner = openOwner(root, token, signal, true, paths);
    const { view, proof, discovery } = owner;
    if (paths) {
      if (paths.some((path) => !proof.idFor(path))) return reconciliationRequired();
      const selected = selectedReads(owner.paths, PRACTICAL_COORDINATES);
      const byPath = { get: proof.idFor, size: owner.prior.count };
      const authority = owner.publish(selected);
      return await refreshRestrictedSelection(view, byPath, paths, selected, authority, signal);
    }
    const { observed, byPath } = discovery;
    const authority = owner.publish(observed);
    const receipt = await reconcileRestricted(view, { byPath }, observed, authority, signal);
    owner.retireDiscovery();
    return receipt;
  } catch (error) {
    if (!(error instanceof RestrictedWorkWindowExpired)) throw error;
    // Before openOwner returns no catalogue publication has occurred. The
    // parent must still rebind the original exact authority before retry.
    const next = owner ? owner.pausedToken() : token;
    if (paths) return reconciliationRequired();
    return { token: next, paused: true };
  } finally {
    owner?.close();
  }
}
