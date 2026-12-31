import { randomUUID } from "node:crypto";
import { lstatSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { MAX_MARKDOWN_BATCH, PRACTICAL_COORDINATES } from "../../core/source-coordinates.mjs";
import { sourceDigest } from "../../core/source-primitives.mjs";
import { unchanged } from "../fixture-inventory.mjs";
import { prepareDesiredRows, restrictedIdentities } from "./markdown-catalog.mjs";
import { RestrictedWorkWindowExpired } from "./markdown-maintenance-protocol.mjs";
import {
  observeOriginal,
  ordinaryInventory,
  walkEntries,
  withOriginal,
} from "./ordinary-grant.mjs";
import { decodeStat, encodeStat } from "./restricted-discovery.mjs";

// Bound replay independently of the smaller admission and identity pages.
const checkpointPages = 4;
const checkpointRows = checkpointPages * MAX_MARKDOWN_BATCH;
const invalid = () => Error("invalid-discovery-checkpoint");
class DiscoveryPressure extends Error {}

// One sealed directory contributes all its children or none. A queued file
// is only a coordinate and stamp until the descriptor observer admits it.
function spool({ db, binding, batch, checkpoint }) {
  const put = db.prepare("INSERT INTO walk VALUES(?,?,?,?,?,?)");
  const putState = db.prepare(`INSERT INTO walk VALUES(?,?,?,?,?,?)
    ON CONFLICT(kind,path_key) DO UPDATE SET stamp=excluded.stamp,
      revision=NULL, id=NULL, proof=excluded.proof
    WHERE walk.stamp IS NOT excluded.stamp OR walk.proof IS NOT excluded.proof
      OR walk.revision IS NOT NULL OR walk.id IS NOT NULL`);
  const remove = db.prepare("DELETE FROM walk WHERE kind=? AND path_key=?");
  const find = db.prepare("SELECT * FROM walk WHERE kind=? AND path_key=?");
  const page = db.prepare(
    "SELECT * FROM walk WHERE kind=? AND path_key>? ORDER BY path_key LIMIT ?",
  );
  const first = db.prepare("SELECT * FROM walk WHERE kind=? ORDER BY path_key LIMIT 1");
  const proof = (kind, key, stamp, revision, id) =>
    sourceDigest(JSON.stringify([binding, kind, key, stamp, revision, id]));
  function checked(row) {
    if (!row) return;
    const { kind, path_key, stamp, revision, id } = row;
    if (row.proof !== proof(kind, path_key, stamp, revision, id)) throw invalid();
    return row;
  }
  function add(kind, key, stamp, revision = null, id = null) {
    put.run(kind, key, stamp, revision, id, proof(kind, key, stamp, revision, id));
  }
  function get(kind, key) {
    return checked(find.get(kind, key));
  }
  function* rows(kind, after = "") {
    for (;;) {
      checkpoint();
      const items = page.all(kind, after, MAX_MARKDOWN_BATCH);
      if (!items.length) return;
      for (const item of items) yield checked(item);
      after = items.at(-1).path_key;
    }
  }
  function save(state) {
    // A resumed ready walk can reach the same checkpoint without advancing.
    const stamp = JSON.stringify(state);
    putState.run("state", "", stamp, null, null, proof("state", "", stamp, null, null));
  }
  return {
    add,
    db,
    get,
    rows,
    save,
    batch,
    checkpoint,
    next: (kind) => checked(first.get(kind)),
    count: (kind) => db.prepare("SELECT count(*) AS n FROM walk WHERE kind=?").get(kind).n,
    remove: (row) => remove.run(row.kind, row.path_key),
    clear: () => db.exec("DELETE FROM walk"),
  };
}

function start(store, grant, token) {
  const saved = store.get("state", "");
  if (saved) {
    const state = JSON.parse(saved.stamp);
    if (state.token === token) {
      // Older walks have no independent membership record. Rebuild them.
      if (state.members !== undefined) {
        if (!store.get("directory", "") && !store.get("pending", "")) throw invalid();
        checkMembership(store, state);
        return state;
      }
    }
  }
  const state = {
    token,
    members: { directories: 1, files: 0 },
    count: 0,
    excluded: 0,
    unsupported: 0,
    oversized: 0,
    changed: false,
    phase: "directory",
    cursor: "",
    pressure: null,
  };
  store.batch(() => {
    store.clear();
    withOriginal(
      grant,
      new Map(),
      "",
      (_path, _device, stat) => store.add("pending", "", encodeStat(stat)),
      true,
    );
    store.save(state);
  });
  return state;
}

// Enumeration adds members. Queue transitions preserve these totals, including
// binaries subsequently classified as oversized or empty.
function checkMembership(store, state) {
  const { directories, files } = state.members;
  const observed = store.count("observed");
  const oversized = store.count("oversized");
  if (
    !Number.isSafeInteger(directories) ||
    !Number.isSafeInteger(files) ||
    directories !== store.count("pending") + store.count("directory") ||
    files !== store.count("file") + observed + oversized + store.count("excluded") ||
    observed !== state.count ||
    oversized !== state.oversized
  )
    throw invalid();
}

function projections(store) {
  function projection(kind) {
    return {
      get(key) {
        const row = store.get(kind, key) ?? (kind === "directory" && store.get("pending", key));
        if (!row) return;
        const stat = decodeStat(row.stamp);
        return kind === "observed" ? { stat, revision: row.revision } : stat;
      },
      has(key) {
        return this.get(key) !== undefined;
      },
      set() {
        throw Error("fixture-inventory-changed");
      },
    };
  }
  return {
    directories: projection("directory"),
    files: projection("observed"),
    oversized: projection("oversized"),
  };
}

// Node Dir exposes no restartable cookie. Only the raw directory read is
// indivisible. No hashing, UUID assignment or recursive walk runs inside it.
function enumerate(store, grant, directories, row, state, signal) {
  const key = row.path_key;
  function visit(path, device, before) {
    let entries = 0;
    const visitor = {
      shallow: true,
      coordinates: PRACTICAL_COORDINATES,
      entry() {
        if (entries++ % MAX_MARKDOWN_BATCH === 0) store.checkpoint();
      },
      directory(child, stat) {
        if (stat.dev !== device) throw Error("invalid-markdown-directory");
        store.add("pending", child, encodeStat(stat));
        state.members.directories++;
      },
      markdown(file, child) {
        store.add("file", child, encodeStat(lstatSync(file, { bigint: true })));
        state.members.files++;
      },
      excluded(_child, reason) {
        state.excluded++;
        if (reason === "unsupported") state.unsupported++;
      },
    };
    walkEntries(path, key, key ? key.split("/").length : 0, visitor, signal);
    unchanged(before, statSync(path, { bigint: true }));
    store.remove(row);
    store.add("directory", key, row.stamp);
    return entries;
  }
  return withOriginal(grant, directories, key, visit, true);
}

function enumerateBatch(store, grant, directories, row, state, checkpoint, signal) {
  let expired;
  store.batch(() => {
    let entries = 0;
    for (let count = 0; row && count < MAX_MARKDOWN_BATCH && entries < checkpointRows; count++) {
      // Only a sealed directory can advance the shared counters. A large
      // indivisible scan ends the group even if it exceeds the entry budget.
      const next = { ...state, members: { ...state.members }, pressure: null };
      store.db.exec("SAVEPOINT directory_unit");
      try {
        if (count) checkpoint();
        entries += enumerate(store, grant, directories, row, next, signal);
      } catch (error) {
        if (!(error instanceof RestrictedWorkWindowExpired)) throw error;
        store.db.exec("ROLLBACK TO directory_unit");
        markPressure(state, "directory:" + row.path_key);
        expired = error;
        break;
      }
      store.db.exec("RELEASE directory_unit");
      Object.assign(state, next);
      store.checkpoint();
      row = store.next("pending");
    }
    store.save(state);
  });
  if (expired) throw expired;
}

function observeFile(store, grant, directories, row, state, memo, observed) {
  const key = row.path_key;
  withOriginal(grant, directories, key, (path, device) => {
    const result = observeOriginal(grant, path, key, device, memo);
    unchanged(decodeStat(row.stamp), result.stat);
    unchanged(result.stat, lstatSync(path, { bigint: true }));
    store.remove(row);
    if (result.kind === "observed") {
      state.count++;
      observed.push({ key, stamp: row.stamp, revision: result.revision });
    } else {
      state.excluded++;
      if (result.kind === "oversized") state.oversized++;
      else state.unsupported++;
      store.add(result.kind, key, row.stamp);
    }
  });
}

function verifyStamp(grant, directories, row) {
  const key = row.path_key;
  if (row.kind === "directory") {
    const path = join(grant.sources, key);
    if (realpathSync(path) !== path) throw Error("fixture-inventory-changed");
    unchanged(decodeStat(row.stamp), lstatSync(path, { bigint: true }));
  } else {
    withOriginal(grant, directories, key, (path) =>
      unchanged(decodeStat(row.stamp), lstatSync(path, { bigint: true })),
    );
  }
}

const phases = ["directory", "observed", "oversized", "excluded"];

// Persist the progress of the expensive verification pass. Its cursor is a
// scheduling hint. A prefix checked in a previous window may have changed.
function verifyPages(store, grant, directories, state, checkpoint) {
  let pending = 0;
  try {
    while (state.phase !== "ready") {
      const kind = state.phase;
      for (const row of store.rows(kind, state.cursor)) {
        checkpoint();
        verifyStamp(grant, directories, row);
        state.cursor = row.path_key;
        if (++pending === checkpointRows) {
          store.batch(() => store.save(state));
          pending = 0;
        }
      }
      state.phase = phases[phases.indexOf(kind) + 1] ?? "ready";
      state.cursor = "";
    }
    store.batch(() => store.save(state));
  } catch (error) {
    if (pending && error instanceof RestrictedWorkWindowExpired)
      store.batch(() => store.save(state));
    throw error;
  }
}

function markPressure(state, unit, fastCompletion) {
  if (state.pressure === unit) throw new DiscoveryPressure("discovery-window-pressure");
  state.pressure = unit;
  if (fastCompletion) state.fastCompletion = true;
  else delete state.fastCompletion;
}

function boundedUnit(store, unit, work, fastCompletion = false) {
  try {
    return work();
  } catch (error) {
    if (!(error instanceof RestrictedWorkWindowExpired)) throw error;
    const committed = JSON.parse(store.get("state", "").stamp);
    markPressure(committed, unit, fastCompletion);
    store.batch(() => store.save(committed));
    throw error;
  }
}

// Only skip already committed work. A coverage prefix can be reused solely
// against the same physical index snapshot and the same sealed walk.
function reconciliationProgress(store, state, indexSnapshot) {
  let snapshot;
  let pending = 0;
  function flush() {
    if (!pending) return;
    store.batch(() => store.save(state));
    pending = 0;
  }
  function pageComplete() {
    if (++pending === checkpointPages) flush();
  }
  return {
    flush,
    retired: state.retired,
    applied: state.applied,
    applicationExpiry(id, revision) {
      const previous = state.applicationStall;
      if (previous?.id === id && previous.revision === revision)
        throw new DiscoveryPressure("discovery-window-pressure");
      state.applicationStall = { id, revision };
      store.batch(() => store.save(state));
    },
    applicationCommitted(id) {
      // A later source can expire before the batch cursor advances.
      if (state.applicationStall?.id !== id) return;
      delete state.applicationStall;
      store.batch(() => store.save(state));
    },
    advance(phase, cursor) {
      state[phase] = cursor;
      if (phase === "applied") delete state.applicationStall;
      state.coverage = null;
      pageComplete();
    },
    coverage() {
      snapshot = indexSnapshot();
      return snapshot && state.coverage?.snapshot === snapshot ? state.coverage : undefined;
    },
    invalidate() {
      store.batch(store.clear);
    },
    saveCoverage(summary) {
      if (!snapshot) return;
      // The next page mutates the counters before its cursor is safe to save.
      state.coverage = { ...structuredClone(summary), snapshot };
      pageComplete();
    },
  };
}

function finish(store, grant, snapshot, state, prior, checkpoint, indexSnapshot) {
  const identities = restrictedIdentities(prior);
  const changed = state.changed || state.count !== identities.size;
  const byPath = {
    size: state.count,
    get: (key) => store.get("observed", key)?.id,
    *rows(after) {
      for (const row of store.rows("observed", after)) {
        checkpoint();
        yield { id: row.id, pathKey: row.path_key };
      }
    },
  };
  const desired = changed ? prepareDesiredRows(prior, byPath) : undefined;
  const observed = ordinaryInventory(grant, true, snapshot);
  function rotated(token, pressure = null) {
    state.token = token;
    delete state.applicationStall;
    state.changed = false;
    state.pressure = pressure;
    store.batch(() => store.save(state));
  }
  function verify() {
    checkpoint();
    checkMembership(store, state);
    if (store.next("pending") || store.next("file")) throw invalid();
    verifyStamp(grant, snapshot.directories, store.get("directory", ""));
    for (const kind of phases) {
      for (const row of store.rows(kind)) {
        checkpoint();
        verifyStamp(grant, snapshot.directories, row);
      }
    }
    checkpoint();
  }
  return {
    changed,
    desired,
    verifyPrior() {
      // A fast-path completion expiry has no saved coverage. Its first
      // retry sweeps the same live tree during publication.
      if (!changed && state.pressure === "completion" && state.fastCompletion) {
        boundedUnit(store, "completion", verify);
        state.pressure = null;
        delete state.fastCompletion;
        store.batch(() => store.save(state));
      } else verify();
    },
    // Completion starts only after retirement, application and coverage. The
    // sealed walk and matching token let a retry proceed to the final sweep.
    completionRetry:
      !changed &&
      state.pressure === "completion" &&
      state.coverage?.planned === state.count &&
      Boolean(state.coverage.snapshot) &&
      state.coverage.snapshot === indexSnapshot(),
    byPath: {
      ...byPath,
      get: changed ? byPath.get : prior.idFor,
      idsForPage: changed ? undefined : prior.idsForPage,
      progress: reconciliationProgress(store, state, indexSnapshot),
    },
    publish(work, recoveryToken) {
      try {
        return boundedUnit(store, "publication", work);
      } catch (error) {
        if (error instanceof RestrictedWorkWindowExpired || error instanceof DiscoveryPressure) {
          // A committed rename changes authority even if the full rebind expired.
          // Carry the sealed walk and its pressure forward under the receipt token.
          const token = recoveryToken();
          if (token) {
            rotated(token, "publication");
            // Always return the new token following a committed rotation.
            // Repeated pressure remains recorded for the next full admission.
            if (error instanceof DiscoveryPressure)
              throw new RestrictedWorkWindowExpired("maintenance-window-expired");
          }
        } else if (error.message === "fixture-inventory-changed" || error.code === "ENOENT")
          store.batch(store.clear);
        throw error;
      }
    },
    observed: {
      ...observed,
      verify: (fastCompletion) => boundedUnit(store, "completion", verify, fastCompletion),
      excluded: state.excluded,
      unsupported: state.unsupported,
    },
    rotated,
  };
}

export function discoverCopied(grant, prior, token, memo, checkpoint, signal, indexSnapshot) {
  const store = spool(memo.walk);
  try {
    const state = start(store, grant, token);
    const snapshot = projections(store);
    const { directories } = snapshot;
    let row;
    while ((row = store.next("pending"))) {
      checkpoint();
      enumerateBatch(store, grant, directories, row, state, checkpoint, signal);
    }
    while ((row = store.next("file"))) {
      checkpoint();
      store.batch(() => {
        // Keep individual commits for new hashes. A bounded group of
        // cached candidates can roll back together without losing body work.
        for (let page = 0; page < checkpointPages && row; page++) {
          const observed = [];
          for (let count = 1; ; count++) {
            observeFile(store, grant, directories, row, state, memo, observed);
            row = store.next("file");
            if (row && !memo.lookup(row.path_key, decodeStat(row.stamp))) row = null;
            if (!row || count === MAX_MARKDOWN_BATCH) break;
            checkpoint();
          }
          // Resolve identities in bounded pages inside the same walk transaction.
          const ids = prior.idsForPage(observed.map(({ key }) => key));
          observed.forEach(({ key, stamp, revision }, i) => {
            state.changed ||= !ids[i];
            store.add("observed", key, stamp, revision, ids[i] ?? randomUUID());
          });
          if (row) checkpoint();
        }
        store.save(state);
      });
    }
    checkMembership(store, state);
    if (!Number.isSafeInteger(state.count + state.excluded)) throw invalid();
    snapshot.oversized.size = state.oversized;
    // A resumed sealed walk may already have committed application or
    // coverage cursors. Use the original resumable path in that case.
    const resumed = state.phase === "ready";
    verifyPages(store, grant, directories, state, checkpoint);
    return { ...finish(store, grant, snapshot, state, prior, checkpoint, indexSnapshot), resumed };
  } catch (error) {
    if (!(error instanceof RestrictedWorkWindowExpired) && !(error instanceof DiscoveryPressure))
      store.batch(store.clear);
    throw error;
  }
}
