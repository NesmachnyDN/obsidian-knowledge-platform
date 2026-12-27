import { randomUUID } from "node:crypto";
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
import { bindRestrictedAuthority, publishedRecoveryToken } from "./named-pilot-authority.mjs";
import { ordinaryInventory, visitRestrictedPracticalInventory } from "./ordinary-grant.mjs";
import {
  loadRestrictedCatalogRows,
  prepareDesiredRows,
  privateTempRoot,
  restrictedIdentities,
  saveRestrictedCatalog,
} from "./markdown-catalog.mjs";
import {
  bindRequiredOriginalExtractors,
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
import {
  decodeStat,
  encodeStat,
  openDiscoveryCheckpoint,
  initialValidation,
  validationSnapshot,
  verifyOpenedCatalogue,
} from "./restricted-discovery.mjs";
// The root directory has the empty path key.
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
function closeOwnerResources(view, memo, active, prior, lease) {
  try {
    view?.close();
  } finally {
    try {
      memo?.close();
    } finally {
      try {
        active?.close();
        prior?.close();
      } finally {
        lease?.close();
      }
    }
  }
}
function bindVersionFence(db) {
  const version = db.prepare("PRAGMA data_version");
  const initial = version.get().data_version;
  return () => {
    if (version.get().data_version !== initial) throw Error("evidence-unavailable");
  };
}
function pauseDiscovery(memo, token, mixedWriter, prior, active, resumed) {
  if (!mixedWriter && prior.count && active === prior && !resumed) memo.advance(token, "");
  else memo.flush();
}

function ownerOperations(options, session) {
  const { root, profile, paths, prior, view, proof, checkpoint, mixedWriter, signal, memo } =
    options;
  const { token, discoverCopied, connection, close, checkIdentity, leaseRecoveryCheck } = options;
  function recoveryToken() {
    if (!session.published) return undefined;
    leaseRecoveryCheck();
    return publishedRecoveryToken(root, session.published, prior);
  }
  function publish(observed, discovery) {
    function verifyPrior() {
      if (mixedWriter) memo.verifyCatalogue(prior, "publish-pressure", checkpoint);
      else prior.verify();
      if (discovery?.verifyPrior) {
        if (!discovery.completionRetry) discovery.verifyPrior();
      } else observed.verify();
      checkpoint();
    }
    if (discovery?.changed) {
      const published = saveRestrictedCatalog(paths.catalog, discovery.desired, verifyPrior);
      prior.verifyCoordinates();
      session.published = published;
      const scan = mixedWriter ? checkpoint : undefined;
      session.active = bindRestrictedAuthority(root, undefined, published, profile, scan);
      session.published = undefined;
      prior.verifyCoordinates();
    } else verifyPrior();
    session.originals = observed;
    session.fence = restrictedPublicationFence(
      profile,
      prior,
      () => session.active,
      observed,
      checkStorageHeadroom,
    );
    if (!mixedWriter) return session.active;
    return {
      token: session.active.token,
      root,
      verify: () => memo.verifyCatalogue(session.active, "finish-pressure", checkpoint),
    };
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
        session.resumed = await resumeKnown({ paths, memo, token, proof, publish, view, signal });
      session.preparing = true;
      const discovery = mixedWriter
        ? discoverCopied(paths.grant, proof, token, memo, checkpoint, signal, () =>
            validationSnapshot(root, session.active.token),
          )
        : observe(connection, paths, proof, checkpoint, signal, memo);
      memo.flush();
      const authority = mixedWriter
        ? discovery.publish(() => publish(discovery.observed, discovery), recoveryToken)
        : publish(discovery.observed, discovery);
      if (mixedWriter && discovery.changed) discovery.rotated(authority.token);
      session.preparing = false;
      return { ...discovery, authority };
    },
    close,
    retireDiscovery() {
      memo?.retire();
    },
    pausedToken() {
      if (mixedWriter && session.published) return recoveryToken();
      checkIdentity();
      if (!mixedWriter) session.active.verify();
      if (session.preparing)
        pauseDiscovery(memo, token, mixedWriter, prior, session.active, session.resumed);
      return session.active.token;
    },
  };
}

function openOwner(root, token, signal, writing, selected, profile, adapters, discoverCopied) {
  const coordinates =
    profile === COPIED_CORPUS_PROFILE ? PRACTICAL_COORDINATES : SCALE_MARKDOWN_COORDINATES;
  const session = { preparing: false, resumed: false };
  if (!validToken(token)) throw Error("REVOKED");
  const mixedWriter = writing && profile === COPIED_CORPUS_PROFILE;
  let admitting = mixedWriter,
    prior,
    paths,
    view,
    proof,
    connection,
    checkVersion,
    checkWal,
    lease,
    memo;
  function leaseRecoveryCheck() {
    checkVersion?.();
    lease?.verify();
  }
  function checkIdentity() {
    leaseRecoveryCheck();
    if (!session.active) {
      if (pilotPaths(root, profile).grant.stamp !== paths.grant.stamp) throw Error("REVOKED");
      return;
    }
    // During atomic rotation only the new binding/recovery path checks the catalogue.
    if (session.published || session.active !== prior) prior.verifyCoordinates();
    if (!session.published) session.active.checkCoordinates();
  }
  function checkpoint() {
    signal?.throwIfAborted();
    checkIdentity();
    checkStorageHeadroom(root);
    checkWal?.();
  }
  const close = () => closeOwnerResources(view, memo, session.active, prior, lease);
  try {
    paths = pilotPaths(root, profile);
    if (writing) {
      checkpoint();
      lease = openRestrictedLease(root, profile);
      checkWal = bindWalPressure(root, checkStorageHeadroom(root));
      if (mixedWriter) memo = openDiscoveryCheckpoint(root, lease, checkIdentity, coordinates);
    }
    const scan = mixedWriter ? checkpoint : undefined;
    session.active = bindRestrictedAuthority(root, token, undefined, profile, scan);
    prior = session.active;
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
        if (!mixedWriter && writing && !selected) {
          memo = openDiscoveryCheckpoint(root, lease, checkIdentity, coordinates);
          connection = db;
        }
        return proof;
      },
      lease,
      signal,
      mixedWriter
        ? () => {
            memo.catalogPressure(token, false);
            admitting = false;
            return initialValidation(root, token, before, memo, signal, checkIdentity);
          }
        : undefined,
      scan,
    );
    if (writing) {
      view = persistentRestrictedOwner(
        paths.db,
        grant,
        (keys) => {
          checkpoint();
          session.fence(keys);
        },
        checkIdentity,
        adapters &&
          bindRequiredOriginalExtractors(adapters, (key) => {
            checkpoint();
            return session.originals.original(key, coordinates.maxBytes(key));
          }),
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
    verifyOpenedCatalogue(prior, memo, scan);
    checkpoint();
    return ownerOperations(
      {
        root,
        profile,
        paths,
        prior,
        view,
        proof,
        checkpoint,
        mixedWriter,
        signal,
        memo,
        token,
        discoverCopied,
        connection,
        close,
        checkIdentity,
        leaseRecoveryCheck,
      },
      session,
    );
  } catch (error) {
    try {
      if (admitting && memo && error instanceof RestrictedWorkWindowExpired) {
        checkVersion = undefined;
        memo.catalogPressure(token, true);
      }
    } finally {
      close();
    }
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
  owner.checkpoint();
  return result;
}

function restrictedWorkerError(error, owner, token, paths, progress) {
  if (!(error instanceof RestrictedWorkWindowExpired)) {
    if (
      error.code === "ENOENT" ||
      error.message === "refresh-not-ready" ||
      error.message === "fixture-inventory-changed"
    )
      progress?.invalidate();
    throw error;
  }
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
