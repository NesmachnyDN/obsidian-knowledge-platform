import { pilotIndexStamp, verifyIndexOpen, verifyIndexStamp } from "./named-pilot-paths.mjs";
import { privateTempRoot } from "./markdown-catalog.mjs";
import { lstatSync, statfsSync } from "node:fs";
import { join } from "node:path";
import {
  COPIED_CORPUS_PROFILE,
  MAX_MARKDOWN_BATCH,
  PRACTICAL_COORDINATES,
  SCALE_MARKDOWN_COORDINATES,
} from "../../core/source-coordinates.mjs";
import { repairableDocxFailure, repairablePdfFailure } from "../../core/fixture-staging.mjs";
import { BATCHED_PDF_PROFILE, MD_SCALE_PROFILE } from "../../core/extraction-profile.mjs";
import { DOCX_SCALE_PROFILE } from "../../core/docx-scale-evidence.mjs";
import { classify } from "../../core/current-coverage.mjs";
import {
  CURRENT_OUTCOMES,
  CURRENT_FRESHNESS,
  completeWithinPlan,
  emptyCopiedFormatOutcomes,
  validCopiedFormatOutcomes,
} from "../../core/coverage-contract.mjs";
import {
  reconciliationRequired,
  validPaths,
  RestrictedWorkWindowExpired,
} from "./markdown-maintenance-protocol.mjs";
import { persistentRestrictedOwner } from "../../core/fixture-lifecycle.mjs";
import { readNamedView } from "../../core/named-sources.mjs";
import {
  captureSelectedFiles,
  selectedReads,
  stagePending,
  bindRequiredOriginalExtractors,
} from "./named-pilot-reconcile.mjs";

// Keep a reserve for SQLite/WAL growth and claim cleanup. This is a pressure
// check, not a reservation against concurrent filesystem users.
export function checkStorageHeadroom(root) {
  const { bavail, bsize } = statfsSync(root, { bigint: true });
  const available = bavail * bsize - 64n * 1024n ** 2n;
  if (available < 0n) throw Error("index-storage-pressure");
  return available;
}

// Check the physical WAL before admitting another transaction and again
// before publication. SQLite can append frames during COMMIT itself.
export function bindWalPressure(root, available) {
  const path = join(root, "index.sqlite-wal");
  const allowance = available / 4n;
  function check() {
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1n || stat.size > allowance))
      throw Error("index-storage-pressure");
  }
  check();
  return check;
}

// The only writes before this point are TEMP identity rows and private
// checkpoints. Keep the same proved connection through the retirement barrier.
export function guardDiscovery(db, root, opening) {
  if (!opening) return;
  db.exec("PRAGMA query_only=ON");
  const current = () => pilotIndexStamp(root, COPIED_CORPUS_PROFILE);
  const stamp = current();
  verifyIndexOpen(opening, stamp);
  if (stamp[1]?.size !== 0n) throw Error("evidence-unavailable");
  const check = () => verifyIndexStamp(stamp, current());
  return {
    check,
    enableWrites() {
      check();
      db.exec("PRAGMA query_only=OFF");
    },
  };
}

export function openView(
  path,
  grant,
  { writing, checkpoint, session, adapters, coordinates, checkIdentity },
) {
  if (!writing)
    return readNamedView(
      path,
      "restricted",
      PRACTICAL_COORDINATES,
      undefined,
      true,
      undefined,
      grant,
    );
  return persistentRestrictedOwner(
    path,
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
}

export function pageBudget(db, root, writing) {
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

export function pageAllowance(db, schema, available, existing = 0n) {
  const max = 4294967294n;
  const { page_size } = db.prepare("PRAGMA " + schema + ".page_size").get();
  const pages = existing + available / (4n * BigInt(page_size));
  if (pages <= existing) throw Error("index-storage-pressure");
  return Number(pages > max ? max : pages);
}

function* pages(view, signal, after = "") {
  for (;;) {
    signal?.throwIfAborted();
    const rows = view.indexedPage(after);
    if (!rows.length) return;
    after = rows.at(-1).id;
    yield rows;
  }
}

function pageIdentities(byPath, rows) {
  const keys = rows.map(({ pathKey }) => pathKey);
  return byPath.idsForPage ? byPath.idsForPage(keys) : keys.map((key) => byPath.get(key));
}

function retire(view, byPath, changes, signal, root) {
  const progress = byPath.progress;
  for (const rows of pages(view, signal, progress?.retired)) {
    const ids = pageIdentities(byPath, rows);
    for (const [i, row] of rows.entries()) {
      const obsolete = ids[i] !== row.id;
      if (obsolete) {
        checkStorageHeadroom(root);
        const retired = recoverPending(view, row);
        if (!retired && !view.remove(row.id, row.generation)) throw Error("refresh-not-ready");
        changes.removed++;
      }
    }
    progress?.advance("retired", rows.at(-1).id);
  }
}

function recoverPending(view, row) {
  if (row?.outcome !== "pending" || !view.recoverRetiredClaim) return false;
  const recovery = view.recoverRetiredClaim(row.id, row.generation);
  if (recovery === "refused") throw Error("refresh-not-ready");
  return recovery === "retired";
}

function target(id, pathKey, files) {
  return {
    id,
    pathKey,
    profile: PRACTICAL_COORDINATES.profile(pathKey),
    revision: files.get(pathKey).revision,
  };
}

async function apply(view, byPath, files, read, root, changes, signal) {
  const progress = byPath.progress;
  const entries = [];
  async function flush() {
    signal?.throwIfAborted();
    const indexed = view.indexedBatch(entries.map(({ id }) => id));
    const batch = entries.filter((entry, i) => {
      const previous = indexed[i];
      if (previous && previous.pathKey !== entry.pathKey) throw Error("refresh-not-ready");
      if (previous?.outcome === "pending") {
        recoverPending(view, previous);
        return true;
      }
      if (previous?.revision !== entry.revision) return true;
      changes.unchanged++;
      return false;
    });
    entries.length = 0;
    if (!batch.length) return;
    checkStorageHeadroom(root);
    // Restricted owner has no aggregate original-byte budget. Publish this
    // bounded staged group now; committed generations survive the next window.
    const pending = stagePending(view, batch, changes);
    const revisions = progress && new Map(batch.map(({ id, revision }) => [id, revision]));
    for (const { id, generation } of pending) {
      try {
        signal?.throwIfAborted();
        checkStorageHeadroom(root);
        if (!(await view.replace(id, generation, read, signal))) throw Error("refresh-not-ready");
      } catch (error) {
        // The writer has already rolled back provisional evidence and released its claim.
        if (error instanceof RestrictedWorkWindowExpired && progress)
          progress.applicationExpiry(id, revisions.get(id));
        throw error;
      }
      changes.processed++;
      progress?.applicationCommitted(id);
    }
  }
  const rows = byPath.rows ? byPath.rows(progress?.applied) : byPath;
  for (const row of rows) {
    const { pathKey, id } = byPath.rows ? row : { pathKey: row[0], id: row[1] };
    entries.push(target(id, pathKey, files));
    if (entries.length === MAX_MARKDOWN_BATCH) {
      await flush();
      progress?.advance("applied", pathKey);
    }
  }
  if (entries.length) {
    const last = entries.at(-1).pathKey;
    await flush();
    progress?.advance("applied", last);
  }
}

function formatCoverage(progress, planning) {
  if (planning) return { byFormat: emptyCopiedFormatOutcomes() };
  // An old copied coverage cursor has no format breakdown. Replay only this
  // existing metadata verification pass, preserving applied/retired cursors.
  const saved = progress?.coverage();
  const previous =
    saved && validCopiedFormatOutcomes(saved.byFormat, saved.outcomes) ? saved : undefined;
  return {
    previous,
    byFormat: progress ? (previous?.byFormat ?? emptyCopiedFormatOutcomes()) : undefined,
  };
}

const formatByProfile = new Map([
  [MD_SCALE_PROFILE, "Markdown"],
  [BATCHED_PDF_PROFILE, "PDF"],
  [DOCX_SCALE_PROFILE, "DOCX"],
]);
function addFormatOutcome(byFormat, profile, outcome) {
  if (!byFormat) return;
  const format = formatByProfile.get(profile);
  if (!format) throw Error("refresh-not-ready");
  byFormat[format][outcome]++;
}

function summary(view, byPath, observed, signal, planning = false) {
  const progress = byPath.progress;
  const { previous, byFormat } = formatCoverage(progress, planning);

  const outcomes =
    previous?.outcomes ?? Object.fromEntries(CURRENT_OUTCOMES.map((key) => [key, 0]));
  const freshness =
    previous?.freshness ?? Object.fromEntries(CURRENT_FRESHNESS.map((key) => [key, 0]));
  let planned = previous?.planned ?? 0;
  function verify(row, expectedId) {
    signal?.throwIfAborted();
    const { id, pathKey } = row;
    if (expectedId !== id) return mismatch(planning);
    const entry = target(id, pathKey, observed.files);
    const status = classify(entry, row);
    if (status.freshness !== "current") return mismatch(planning);
    addFormatOutcome(byFormat, entry.profile, status.outcome);
    outcomes[status.outcome]++;
    freshness[status.freshness]++;
    planned++;
  }
  if (progress) {
    for (const rows of pages(view, signal, previous?.cursor)) {
      const ids = pageIdentities(byPath, rows);
      for (const [i, row] of rows.entries()) {
        if (verify(row, ids[i]) === false) return;
      }
      if (!planning)
        progress.saveCoverage({ cursor: rows.at(-1).id, planned, outcomes, freshness, byFormat });
    }
  } else view.visitIndexed((row) => verify(row, byPath.get(row.pathKey)));
  if (planned !== byPath.size) return mismatch(planning);
  return coverageSummary(observed, planned, outcomes, freshness, byFormat);
}

function mismatch(planning) {
  if (!planning) throw Error("refresh-not-ready");
  return false;
}

function coverageSummary(observed, planned, outcomes, freshness, byFormat) {
  return {
    basis: PRACTICAL_COORDINATES.basis,
    planned,
    excluded: observed.excluded,
    unplanned: 0,
    outcomes,
    ...(byFormat ? { byFormat } : {}),
    freshness,
    completeWithinPlan:
      !observed.unsupported &&
      !observed.oversized.size &&
      completeWithinPlan(planned, 0, outcomes, freshness),
  };
}

// The sealed walk supplies exact revisions. Only a complete, current bijection
// can bypass retirement, staging and the second metadata pass.
export function unchangedCopiedPlan(view, discovery, signal, token) {
  if (discovery.changed || discovery.resumed) return;
  const { observed, byPath } = discovery;
  const coverage = summary(view, byPath, observed, signal, true);
  if (!coverage) return;
  return {
    token,
    summary: coverage,
    changes: { processed: 0, unchanged: coverage.planned, removed: 0, moved: 0 },
    oversized: observed.oversized.size,
    unsupported: observed.unsupported,
  };
}

export async function reconcileRestricted(view, plan, observed, authority, signal) {
  const byPath = plan.byPath ?? new Map(plan.sources.map(({ id, pathKey }) => [pathKey, id]));
  const changes = { processed: 0, unchanged: 0, removed: 0, moved: 0 };
  retire(view, byPath, changes, signal, authority.root);
  await apply(view, byPath, observed.files, observed.read, authority.root, changes, signal);
  byPath.progress?.flush?.();
  const coverage = summary(view, byPath, observed, signal);
  byPath.progress?.flush?.();
  observed.verify();
  authority.verify();
  return {
    changes,
    summary: coverage,
    token: authority.token,
    oversized: observed.oversized.size,
    ...(observed.unsupported === undefined ? {} : { unsupported: observed.unsupported }),
  };
}

// A retry may advance existing identities independently of the full walk.
// No removals, new identities, or coverage claims are allowed here.
export async function resumeKnown({ paths, memo, token, proof, publish, view, signal }) {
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
async function resumeRestrictedPage(view, targets, selected, authority, signal) {
  const changes = { processed: 0, unchanged: 0 };
  await apply(view, targets, selected.files, selected.read, authority.root, changes, signal);
  selected.verify();
  authority.verify();
}

async function applyFailedRepair(view, targets, files, read, root, changes, signal, repair) {
  const docx = repair === DOCX_SCALE_PROFILE;
  const profile = docx ? DOCX_SCALE_PROFILE : BATCHED_PDF_PROFILE;
  const repairable = docx ? repairableDocxFailure : repairablePdfFailure;
  const repairOne = docx ? view.repairFailedDocx : view.repairFailedPdf;
  const entries = [...targets].map(([pathKey, id]) => target(id, pathKey, files));
  const rows = view.indexedBatch(entries.map(({ id }) => id));
  // Establish all selected coordinates and revisions before any invalidation.
  if (
    entries.some(
      (entry, i) =>
        entry.profile !== profile ||
        rows[i]?.pathKey !== entry.pathKey ||
        rows[i].revision !== entry.revision,
    )
  )
    throw Error("refresh-not-ready");
  for (const [i, entry] of entries.entries()) {
    signal?.throwIfAborted();
    const previous = rows[i];
    if (!repairable(previous)) {
      changes.unchanged++;
      continue;
    }
    checkStorageHeadroom(root);
    const recovered = await repairOne(
      entry.id,
      entry.revision,
      entry.pathKey,
      previous.generation,
      read,
      signal,
    );
    if (recovered) changes.processed++;
    else if (docx) changes.unchanged++;
    else throw Error("refresh-not-ready");
  }
}

export async function refreshRestrictedSelection(
  view,
  byPath,
  paths,
  selected,
  authority,
  signal,
  repair = false,
) {
  const requested = new Set(paths);
  const changes = { processed: 0, unchanged: 0 };
  let count = 0;
  let mismatch = false;
  view.visitIndexed(({ pathKey, id, outcome }) => {
    signal?.throwIfAborted();
    count++;
    if (byPath.get(pathKey) !== id || (outcome === "pending" && !requested.has(pathKey)))
      mismatch = true;
  });
  if (mismatch || count !== byPath.size) return reconciliationRequired();
  const files = captureSelectedFiles(selected, paths, true);
  if (!files) return reconciliationRequired();
  const targets = new Map(paths.map((path) => [path, byPath.get(path)]));
  const args = [view, targets, files, selected.read, authority.root, changes, signal];
  if (repair) await applyFailedRepair(...args, repair);
  else await apply(...args);
  const rows = view.indexedBatch([...targets.values()]);
  let failed = 0;
  for (const [i, pathKey] of paths.entries()) {
    const status = classify(target(targets.get(pathKey), pathKey, files), rows[i]);
    if (status.freshness !== "current") throw Error("refresh-not-ready");
    if (status.outcome === "failed") failed++;
  }
  selected.verify();
  authority.verify();
  if (failed) return { ...reconciliationRequired(), status: "failed", failed };
  return { ...reconciliationRequired(), status: "updated", changes };
}

export function restrictedWorkerProfile(coordinates, paths, adapters, discoverCopied, repair) {
  if (
    (repair !== false && repair !== true && repair !== DOCX_SCALE_PROFILE) ||
    (repair && (!adapters || !paths))
  )
    throw Error("invalid-restricted-owner");
  if (adapters && typeof discoverCopied !== "function") throw Error("invalid-restricted-owner");
  const profile = adapters ? COPIED_CORPUS_PROFILE : MD_SCALE_PROFILE;
  if (coordinates !== PRACTICAL_COORDINATES) throw Error("invalid-restricted-owner");
  const allowed = adapters ? PRACTICAL_COORDINATES : SCALE_MARKDOWN_COORDINATES;
  if (paths !== undefined && !validPaths(paths, allowed)) throw Error("invalid-refresh-hints");
  return profile;
}

export async function refreshOwnerSelection(owner, paths, signal, repair) {
  const { view, proof } = owner;
  if (paths.some((path) => !proof.idFor(path))) return reconciliationRequired();
  const selected = selectedReads(owner.paths, PRACTICAL_COORDINATES);
  const byPath = { get: proof.idFor, size: owner.prior.count };
  const authority = owner.publish(selected);
  const result = await refreshRestrictedSelection(
    view,
    byPath,
    paths,
    selected,
    authority,
    signal,
    repair,
  );
  owner.checkpoint();
  return result;
}
