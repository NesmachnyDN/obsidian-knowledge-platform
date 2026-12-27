import { randomUUID } from "node:crypto";
import { sourceDigest } from "../../core/source-primitives.mjs";
import { MD_SCALE_PROFILE } from "../../core/extraction-profile.mjs";
import {
  COPIED_CORPUS_PROFILE,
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
import {
  bindOriginalExtractor,
  restrictedPublicationFence,
  selectedReads,
} from "./named-pilot-reconcile.mjs";
import { openRestrictedLease } from "./restricted-lease.mjs";
import {
  bindWalPressure,
  checkStorageHeadroom,
  pageAllowance,
  reconcileRestricted,
  refreshRestrictedSelection,
  resumeRestrictedPage,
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
  const identities = restrictedIdentities(prior);
  // An empty catalogue has no lookups. A stable catalogue already has a
  // sealed proof, so avoid rebuilding its UUID table on every retry.
  let desired = identities.size ? undefined : prepareDesiredRows(prior);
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
        if (desired) desired.add({ id: randomUUID(), pathKey: row.pathKey });
        else if (!changed && !prior.idFor(row.pathKey)) changed = true;
        count++;
      } else if (row.kind !== "directory") {
        if (!Number.isSafeInteger(++excluded)) throw Error("invalid-inventory-count");
        if (row.kind === "oversized") snapshot.oversized.size++;
        if (row.reason === "unsupported") unsupported++;
      }
    },
    signal,
    memo,
    paths.grant.profile,
  );
  changed ||= count !== identities.size;
  if (changed && !desired) {
    desired = prepareDesiredRows(prior);
    for (const pathKey of snapshot.files.keys())
      desired.add({ id: prior.idFor(pathKey) ?? randomUUID(), pathKey });
  }
  desired?.seal(count);
  const observed = ordinaryInventory(paths.grant, true, snapshot);
  const proof = desired ?? prior;
  const byPath = { ...restrictedIdentities(proof), get: proof.idFor };
  if (!Number.isSafeInteger(count + excluded)) throw Error("invalid-inventory-count");
  return {
    desired,
    byPath,
    changed,
    observed: { ...observed, excluded, unsupported },
  };
}

function pageBudget(db, root, writing) {
  privateTempRoot(root);
  const available = checkStorageHeadroom(root);
  // Quarter allowances for TEMP, main growth and durable discovery scratch;
  // the remainder covers catalogue replacement, journals/WAL and the reserve.
  db.exec("PRAGMA main.cache_size=-2048; PRAGMA temp_store=FILE");
  if (writing) {
    db.exec("PRAGMA wal_autocheckpoint=256; PRAGMA journal_size_limit=0");
    const { page_count } = db.prepare("PRAGMA main.page_count").get();
    const limit = pageAllowance(db, "main", available, BigInt(page_count));
    if (db.prepare(`PRAGMA main.max_page_count=${limit}`).get().max_page_count !== limit)
      throw Error("index-storage-pressure");
  }
  return pageAllowance(db, "temp", available);
}

async function resumeKnown({ paths, memo, token, proof, publish, view, signal }) {
  let resumed = false;
  let keys = memo.page(token);
  while (keys.length) {
    const selected = selectedReads(paths, PRACTICAL_COORDINATES);
    const targets = new Map();
    for (const key of keys) {
      const id = proof.idFor(key);
      if (id && selected.captureCached(key, memo)) targets.set(key, id);
    }
    if (targets.size) {
      const authority = publish(selected);
      await resumeRestrictedPage(view, targets, selected, authority, signal);
    }
    memo.advance(token, keys.at(-1));
    resumed = true;
    keys = memo.page(token);
  }
  return resumed;
}

function openRestrictedReadView(path, grant) {
  return readNamedView(
    path,
    "restricted",
    PRACTICAL_COORDINATES,
    undefined,
    true,
    undefined,
    grant,
  );
}

function bindAdapters(adapters, check) {
  return {
    batchedPdfExtractor: bindOriginalExtractor(adapters.batchedPdfExtractor, check, true),
    docxExtractor: bindOriginalExtractor(adapters.docxExtractor, check, true),
  };
}

function closeOwnerResources(view, memo, active, prior, lease) {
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

// An empty WAL can be created or removed by SQLite during open/close. A
// nonempty WAL or rollback journal makes the main-file stamp insufficient.
function validationSnapshot(root, token) {
  const [main, wal, , journal] = pilotIndexStamp(root, COPIED_CORPUS_PROFILE);
  if (journal || (wal && wal.size !== 0n)) return null;
  return sourceDigest(JSON.stringify([token, encodeStat(main)]));
}

function initialValidation(root, token, before, memo, signal, verify) {
  verify();
  const snapshot = validationSnapshot(root, token);
  const stable = snapshot && snapshot === before;
  const cursor = stable ? memo.validation.resume(snapshot) : null;
  return {
    cursor,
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
        if (
          error instanceof RestrictedWorkWindowExpired &&
          stable &&
          this.cursor !== cursor &&
          PRACTICAL_COORDINATES.id(this.cursor)
        ) {
          verify();
          if (validationSnapshot(root, token) !== snapshot) throw Error("evidence-unavailable");
          memo.validation.save(snapshot, this.cursor);
          verify();
        }
        throw error;
      }
    },
  };
}

function bindVersionFence(db) {
  const version = db.prepare("PRAGMA data_version");
  const initial = version.get().data_version;
  return () => {
    if (version.get().data_version !== initial) throw Error("evidence-unavailable");
  };
}

// A cooperative pause alone can commit observations. An exhausted cursor gets
// a clean full attempt rather than consuming every verification window.
function pauseDiscovery(memo, token, mixedWriter, prior, active, resumed) {
  if (!mixedWriter && prior.count && active === prior && !resumed) memo.advance(token, "");
  else memo.flush();
}

function openOwner(root, token, signal, writing, selected, profile, adapters, discoverCopied) {
  const coordinates =
    profile === COPIED_CORPUS_PROFILE ? PRACTICAL_COORDINATES : SCALE_MARKDOWN_COORDINATES;
  let originals;
  if (!validToken(token)) throw Error("REVOKED");
  const prior = bindRestrictedAuthority(root, token, undefined, profile);
  let active = prior,
    view,
    proof,
    connection,
    preparing = false,
    resumed = false,
    fence,
    checkVersion,
    checkWal,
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
    checkWal?.();
  }
  const close = () => closeOwnerResources(view, memo, active, prior, lease);
  try {
    const paths = pilotPaths(root, profile);
    if (writing) {
      checkpoint();
      lease = openRestrictedLease(root, profile);
      checkWal = bindWalPressure(root, checkStorageHeadroom(root));
    }
    const mixedWriter = writing && profile === COPIED_CORPUS_PROFILE;
    const before = mixedWriter ? validationSnapshot(root, token) : null;
    const grant = bindRestrictedOwner(
      paths.db,
      prior,
      (db) => {
        checkVersion = bindVersionFence(db);
        const budget = pageBudget(db, root, writing);
        const loaded = loadRestrictedCatalogRows(
          paths.catalog,
          db,
          root,
          budget,
          checkpoint,
          coordinates,
        );
        prior.checkFingerprint(loaded.observed);
        proof = loaded.proof;
        if (writing && (!selected || mixedWriter)) {
          memo = openDiscoveryCheckpoint(root, lease, checkIdentity, coordinates);
          connection = db;
        }
        return proof;
      },
      lease,
      signal,
      mixedWriter
        ? () => initialValidation(root, token, before, memo, signal, checkIdentity)
        : undefined,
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
        adapters &&
          bindAdapters(adapters, (key) => {
            checkpoint();
            return originals.original(key, coordinates.maxBytes(key));
          }),
      );
    } else {
      view = openRestrictedReadView(paths.db, grant);
    }
    prior.verify();
    checkpoint();
    function publish(observed, discovery) {
      function verifyPrior() {
        observed.verify();
        prior.verify();
        checkpoint();
      }
      if (discovery?.changed) {
        const published = saveRestrictedCatalog(paths.catalog, discovery.desired, verifyPrior);
        prior.verifyCoordinates();
        active = bindRestrictedAuthority(root, undefined, published, profile);
        prior.verifyCoordinates();
      } else verifyPrior();
      originals = observed;
      fence = restrictedPublicationFence(
        profile,
        prior,
        () => active,
        observed,
        checkStorageHeadroom,
      );
      return active;
    }
    return {
      paths,
      view,
      proof,
      prior,
      publish,
      checkpoint,
      async discover() {
        if (!mixedWriter && signal && prior.count)
          resumed = await resumeKnown({ paths, memo, token, proof, publish, view, signal });
        preparing = true;
        const discovery = mixedWriter
          ? discoverCopied(paths.grant, proof, token, memo, checkpoint, signal, () =>
              validationSnapshot(root, active.token),
            )
          : observe(connection, paths, proof, checkpoint, signal, memo);
        memo.flush();
        const authority = mixedWriter
          ? discovery.publish(() => publish(discovery.observed, discovery))
          : publish(discovery.observed, discovery);
        if (mixedWriter && discovery.changed) discovery.rotated(authority.token);
        preparing = false;
        return { ...discovery, authority };
      },
      close,
      retireDiscovery() {
        memo?.retire();
      },
      pausedToken() {
        // A pause may follow an atomic catalogue rotation. Rebind the exact
        // current authority, without certifying source/index completeness.
        checkIdentity();
        active.verify();
        if (preparing) pauseDiscovery(memo, token, mixedWriter, prior, active, resumed);
        return active.token;
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}

export function openRestrictedWorkerReader(root, token, profile = MD_SCALE_PROFILE) {
  const before = pilotIndexStamp(root, profile);
  return { before, ...openOwner(root, token, undefined, false, undefined, profile) };
}

async function refreshOwnerSelection(owner, paths, signal) {
  const { view, proof } = owner;
  if (paths.some((path) => !proof.idFor(path))) return reconciliationRequired();
  const selected = selectedReads(owner.paths, PRACTICAL_COORDINATES);
  const byPath = { get: proof.idFor, size: owner.prior.count };
  const authority = owner.publish(selected);
  const result = await refreshRestrictedSelection(view, byPath, paths, selected, authority, signal);
  // COMMIT can append WAL frames after the publication fence. Check the
  // original allowance and remaining reserve while the lease is still held.
  owner.checkpoint();
  return result;
}

function restrictedWorkerError(error, owner, token, paths, progress) {
  if (!(error instanceof RestrictedWorkWindowExpired)) {
    if (error.message === "refresh-not-ready" || error.message === "fixture-inventory-changed")
      progress?.invalidate();
    throw error;
  }
  // Before openOwner returns no catalogue publication has occurred. The
  // parent must still rebind the original exact authority before retry.
  const next = owner ? owner.pausedToken() : token;
  if (paths) return reconciliationRequired();
  return { token: next, paused: true };
}

export async function maintainRestrictedWorker(
  coordinates,
  root,
  token,
  paths,
  signal,
  adapters,
  discoverCopied,
) {
  if (adapters && typeof discoverCopied !== "function") throw Error("invalid-restricted-owner");
  const profile = adapters ? COPIED_CORPUS_PROFILE : MD_SCALE_PROFILE;
  if (coordinates !== PRACTICAL_COORDINATES) throw Error("invalid-restricted-owner");
  const allowed = adapters ? PRACTICAL_COORDINATES : SCALE_MARKDOWN_COORDINATES;
  if (paths !== undefined && !validPaths(paths, allowed)) throw Error("invalid-refresh-hints");
  let owner, progress;
  try {
    owner = openOwner(root, token, signal, true, paths, profile, adapters, discoverCopied);
    const { view } = owner;
    if (paths) return await refreshOwnerSelection(owner, paths, signal);
    const { observed, byPath, authority } = await owner.discover();
    progress = byPath.progress;
    const receipt = await reconcileRestricted(view, { byPath }, observed, authority, signal);
    signal?.throwIfAborted();
    owner.retireDiscovery();
    signal?.throwIfAborted();
    return receipt;
  } catch (error) {
    return restrictedWorkerError(error, owner, token, paths, progress);
  } finally {
    owner?.close();
  }
}
