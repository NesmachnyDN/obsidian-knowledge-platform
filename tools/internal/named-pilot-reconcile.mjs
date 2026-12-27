import { join } from "node:path";
import { pilotPaths } from "./named-pilot-paths.mjs";
import { loadCatalog, reconcileCatalog, saveCatalog } from "./markdown-catalog.mjs";
import { bindSelectedNamedReads, observeNamed } from "../markdown-inventory.mjs";
import { ordinaryInventory } from "./ordinary-grant.mjs";
import {
  BATCHED_PDF_SOURCE_BYTES,
  COPIED_CORPUS_PROFILE,
  MARKDOWN_COORDINATES,
  PRACTICAL_COORDINATES,
  CANDIDATE_CORPUS_BYTES,
  SCALE_MARKDOWN_COORDINATES,
  bindPracticalEnvelope,
} from "../../core/source-coordinates.mjs";
import {
  BATCHED_PDF_PROFILE,
  MD_PROFILE,
  MD_SCALE_PROFILE,
  MD_SCALE_DESCRIPTOR,
} from "../../core/extraction-profile.mjs";
import { MAX_MARKDOWN_BATCH } from "../../core/source-coordinates.mjs";
import { MAX_SOURCE_BYTES } from "../../core/source-primitives.mjs";

export function bindOriginalExtractor(adapter, lookup, required = false) {
  if (!adapter && !required) return undefined;
  if (typeof adapter !== "function") throw Error("unavailable-extraction-profile");
  return (key, revision, ...args) => {
    const original = lookup(key);
    if (original.revision !== revision) throw Error("revision-mismatch");
    return adapter(original.path, revision, ...args);
  };
}

export function bindRequiredOriginalExtractors(adapters, lookup) {
  return {
    batchedPdfExtractor: bindOriginalExtractor(adapters.batchedPdfExtractor, lookup, true),
    docxExtractor: bindOriginalExtractor(adapters.docxExtractor, lookup, true),
  };
}

export function selectedReads(paths, coordinates) {
  return paths.grant
    ? ordinaryInventory(paths.grant)
    : bindSelectedNamedReads(paths.sources, coordinates);
}

export function selectedRefreshReads(paths, coordinates, authority, requested) {
  if (authority.envelope === undefined) return selectedReads(paths, coordinates);
  const observed = observeNamed(
    paths.sources,
    coordinates,
    bindPracticalEnvelope(paths.sources, authority.scope, authority.envelope),
  );
  authority.verify();
  if (requested.some((path) => !observed.files.has(path))) return null;
  return { ...observed, stat: (path) => observed.files.get(path)?.stat };
}

export function captureSelectedFiles(selected, requested, ordinary) {
  const files = new Map();
  try {
    for (const path of requested) {
      let captured = selected.files?.get(path);
      if (!captured) {
        const revision = selected.read.digest(path);
        captured = { revision, stat: selected.files?.get(path)?.stat ?? selected.stat(path) };
      }
      files.set(path, captured);
    }
  } catch (error) {
    if (error.code === "ENOENT" || (ordinary && error.message === "evidence-unavailable"))
      return null;
    throw error;
  }
  return files;
}

export function publicationFence(checkOwner, original, maxBytes = MAX_SOURCE_BYTES) {
  return (preparedPaths) => {
    checkOwner(preparedPaths === true);
    // The inventory binds each original to its observed file stamp and ancestors.
    // Recheck only this transaction's paths after storage.complete, before commit.
    if (Array.isArray(preparedPaths)) {
      for (const path of preparedPaths) original(path, maxBytes);
      checkOwner();
    }
  };
}

// A rotated catalogue retains the prior physical grant, while the current
// authority owns the new exact catalogue and the prepared source stamps.
export function restrictedPublicationFence(
  profile,
  prior,
  current,
  observed,
  checkStorage,
  verifyLease,
) {
  if (![MD_SCALE_PROFILE, COPIED_CORPUS_PROFILE].includes(profile)) return undefined;
  const verify = publicationFence(
    (full) => {
      const rotated = current();
      if (rotated) prior.verifyCoordinates();
      const owner = rotated ?? prior;
      (full ? owner.verify : owner.checkCoordinates)();
    },
    observed.original,
    profile === COPIED_CORPUS_PROFILE ? BATCHED_PDF_SOURCE_BYTES : MD_SCALE_DESCRIPTOR.maxBytes,
  );
  return (preparedPaths) => {
    verifyLease?.();
    if (Array.isArray(preparedPaths)) checkStorage(prior.root);
    verify(preparedPaths);
  };
}

export function selectionNeedsReconciliation(indexed, byPath, selectedIds) {
  return (
    indexed.length !== byPath.size ||
    indexed.some(
      (row) =>
        byPath.get(row.pathKey) !== row.id ||
        (row.outcome === "pending" && !selectedIds.has(row.id)),
    )
  );
}

export function finishNamedRefresh(view, plan, observed, authority, changes) {
  const summary = view.current(plan).summary;
  observed.verify();
  authority.verify();
  return {
    changes,
    summary,
    ...(authority.envelope === undefined && authority.profile !== MD_SCALE_PROFILE
      ? {}
      : { token: authority.token }),
    ...(authority.profile === MD_SCALE_PROFILE ? { oversized: observed.oversized.size } : {}),
  };
}

export function currentPlan(sources, observed, coordinates) {
  const bound = new Set(sources.map((entry) => entry.pathKey));
  return {
    sources: sources.map((entry) => ({
      ...entry,
      profile: coordinates.profile(entry.pathKey),
      revision: observed.files.get(entry.pathKey)?.revision ?? null,
    })),
    excluded:
      observed.excluded + [...observed.files.keys()].filter((path) => !bound.has(path)).length,
  };
}

// The authoritative catalogue may be ahead of the rebuildable index after an
// interrupted refresh. Retire obsolete rows and reconcile moves before adding
// newly assigned paths; unchanged compatible evidence is never re-extracted.
function retireAndMove(view, indexed, desired, read, changes) {
  const moved = new Set();
  for (const row of indexed) {
    if (!desired.has(row.id)) {
      if (!view.remove(row.id, row.generation)) throw Error("refresh-not-ready");
      changes.removed++;
    }
  }
  for (const row of indexed) {
    const target = desired.get(row.id);
    if (!target || target.pathKey === row.pathKey) continue;
    if (target.revision === row.revision && row.outcome !== "pending") {
      if (!view.rename(row.id, row.generation, target.pathKey, read))
        throw Error("refresh-not-ready");
      moved.add(row.id);
      changes.moved++;
    } else if (!view.remove(row.id, row.generation)) throw Error("refresh-not-ready");
  }
  return moved;
}

// The complete physical observation and checked indexed metadata already
// establish unchanged revisions for this quiescent owner operation. Pending
// sources still need normal durable admission, even with the same digest.
export function stageTargets(indexed, sources, moved, changes) {
  const previous = new Map(indexed.map((row) => [row.id, row]));
  return sources.filter((entry) => {
    if (moved.has(entry.id)) return false;
    const row = previous.get(entry.id);
    if (
      row?.pathKey !== entry.pathKey ||
      row.revision !== entry.revision ||
      row.outcome === "pending"
    )
      return true;
    changes.unchanged++;
    return false;
  });
}

export function stagePending(view, targets, changes) {
  const pending = [];
  for (let offset = 0; offset < targets.length; offset += MAX_MARKDOWN_BATCH) {
    const group = targets.slice(offset, offset + MAX_MARKDOWN_BATCH);
    const staged = view.stageMixedMany
      ? view.stageMixedMany(
          group.map(({ id, revision, pathKey, profile }) => ({ id, revision, pathKey, profile })),
        )
      : view.stageMany
        ? view.stageMany(group.map(({ id, revision, pathKey }) => ({ id, revision, pathKey })))
        : group.map(({ id, revision, profile, pathKey }) =>
            view.stage(id, revision, profile, pathKey),
          );
    staged.forEach(({ generation, outcome }, i) => {
      const { id, profile } = group[i];
      if (outcome === "pending") pending.push({ id, generation, profile });
      else changes.unchanged++;
    });
  }
  return pending;
}

export function stageAndReplace(view, targets, read, changes) {
  const pending = stagePending(view, targets, changes);
  // Retire changed revisions before applying any new content, so obsolete
  // indexed bytes cannot prevent an otherwise within-budget refresh.
  for (let offset = 0; offset < pending.length; offset += MAX_MARKDOWN_BATCH) {
    const group = pending.slice(offset, offset + MAX_MARKDOWN_BATCH);
    if (!replaceGroup(view, group, read)) throw Error("refresh-not-ready");
    changes.processed += group.length;
  }
}

// Group only Markdown within the current window, at the first MD position.
// Binary adapters retain individual durable admission and their relative order.
function replaceGroup(view, group, read) {
  const claims = group.map(({ id, generation }) => ({ id, generation }));
  if (view.replaceMany) return view.replaceMany(claims, read);
  const markdown = claims.filter((_claim, i) => group[i].profile === MD_PROFILE);
  let replaced = false;
  return group.every(({ id, generation, profile }) => {
    if (!view.replaceMarkdownMany || profile !== MD_PROFILE)
      return view.replace(id, generation, read);
    if (!replaced) replaced = view.replaceMarkdownMany(markdown, read);
    return replaced;
  });
}

function reconcileTargets(view, indexed, plan, read, changes) {
  const desired = new Map(plan.sources.map((entry) => [entry.id, entry]));
  const moved = retireAndMove(view, indexed, desired, read, changes);
  return stageTargets(indexed, plan.sources, moved, changes);
}

export function reconcileIndex(view, indexed, plan, read) {
  const changes = { processed: 0, unchanged: 0, removed: 0, moved: 0 };
  stageAndReplace(view, reconcileTargets(view, indexed, plan, read, changes), read, changes);
  return changes;
}

// The only asynchronous reconciliation path belongs to the candidate writer.
export async function reconcileCandidateIndex(view, indexed, plan, read, replacePdf, signal) {
  const changes = { processed: 0, unchanged: 0, removed: 0, moved: 0 };
  signal?.throwIfAborted();
  const targets = reconcileTargets(view, indexed, plan, read, changes);
  // Exclusive maintenance ownership has retired the previous writer. A pending
  // generation has no published evidence; replace its interrupted claim.
  const previous = new Map(indexed.map((row) => [row.id, row]));
  for (const target of targets) {
    const row = previous.get(target.id);
    if (
      row?.outcome === "pending" &&
      row.pathKey === target.pathKey &&
      row.revision === target.revision &&
      !view.remove(row.id, row.generation)
    )
      throw Error("refresh-not-ready");
  }
  const pending = stagePending(view, targets, changes);
  if (!replacePdf) {
    for (const { id, generation } of pending) {
      if (!(await view.replace(id, generation, read, signal))) throw Error("refresh-not-ready");
      changes.processed++;
    }
    return changes;
  }
  return replaceCandidateGroups(view, pending, read, replacePdf, signal, changes);
}

async function replaceCandidateGroups(view, pending, read, replacePdf, signal, changes) {
  for (let offset = 0; offset < pending.length; offset += MAX_MARKDOWN_BATCH) {
    const group = pending.slice(offset, offset + MAX_MARKDOWN_BATCH);
    const ordinary = group.filter(({ profile }) => profile !== BATCHED_PDF_PROFILE);
    signal?.throwIfAborted();
    if (!replaceGroup(view, ordinary, read)) throw Error("refresh-not-ready");
    for (const claim of group.filter(({ profile }) => profile === BATCHED_PDF_PROFILE)) {
      signal?.throwIfAborted();
      if (!(await replacePdf(claim))) throw Error("refresh-not-ready");
    }
    changes.processed += group.length;
  }
  return changes;
}

export function prepareNamedRefresh(root, move, coordinates, envelope, boundSources, profile) {
  const paths = pilotPaths(root, profile ?? coordinates === MARKDOWN_COORDINATES);
  const mixed = coordinates !== MARKDOWN_COORDINATES;
  const catalogCoordinates =
    profile === MD_SCALE_PROFILE ? SCALE_MARKDOWN_COORDINATES : coordinates;
  const previous = boundSources ?? loadCatalog(paths.catalog, catalogCoordinates, envelope);
  const observed = paths.grant
    ? ordinaryInventory(paths.grant, true)
    : observeNamed(
        paths.sources,
        coordinates,
        bindPracticalEnvelope(paths.sources, "public", envelope),
      );
  const next = reconcileCatalog(previous, observed.files, move, catalogCoordinates);
  const plan =
    profile === MD_SCALE_PROFILE
      ? { sources: next.sources, excluded: observed.excluded }
      : currentPlan(next.sources, observed, coordinates);
  return { paths, previous, observed, next, plan, mixed, envelope, catalogCoordinates };
}

export function publishNamedPlan(
  { paths, previous, observed, next, envelope, catalogCoordinates },
  indexed,
  move,
  coordinates,
  verifyPrior,
) {
  if (move !== undefined) {
    const before = new Map(previous.map((entry) => [entry.id, entry.pathKey]));
    if (indexed.some((row) => before.get(row.id) !== row.pathKey))
      throw Error("refresh-before-move");
  }
  observed.verify();
  if (next.changed)
    return saveCatalog(
      paths.catalog,
      next.sources,
      catalogCoordinates ?? coordinates,
      envelope,
      verifyPrior,
    );
}

export async function writeCandidatePlan(
  coordinates,
  paths,
  plan,
  observed,
  view,
  indexed,
  authority,
  adapters,
  signal,
  openBatchedPdfIndex,
) {
  let writer;
  try {
    const fence = () => {
      signal?.throwIfAborted();
      authority.verify();
      observed.verify();
    };
    if (coordinates === PRACTICAL_COORDINATES) {
      observed.read.observe = (key, max) => {
        signal?.throwIfAborted();
        authority.checkCoordinates();
        const { revision, bytes } = observed.original(key, max);
        return { revision, bytes };
      };
      return await reconcileCandidateIndex(view, indexed, plan, observed.read, undefined, signal);
    }
    writer = openBatchedPdfIndex(paths.db, "public", {
      corpusBytes: CANDIDATE_CORPUS_BYTES,
      candidateFailure: true,
      coordinates,
      fence,
    });
    const byId = new Map(plan.sources.map((row) => [row.id, row]));
    const replacePdf = ({ id, generation }) => {
      const { pathKey, revision } = byId.get(id);
      const bytes = Number(observed.files.get(pathKey).stat.size);
      return writer.replace(
        id,
        generation,
        bytes,
        (actual, sink, signal) => {
          if (actual !== revision) throw Error("revision-mismatch");
          return adapters.batchedPdfExtractor(join(paths.sources, pathKey), actual, sink, signal);
        },
        signal,
      );
    };
    const changes = await reconcileCandidateIndex(
      view,
      indexed,
      plan,
      observed.read,
      replacePdf,
      signal,
    );
    fence();
    return changes;
  } finally {
    writer?.close();
  }
}
