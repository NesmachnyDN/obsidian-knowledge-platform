import { MD_PROFILE } from "../../core/extraction-profile.mjs";
import { MAX_MARKDOWN_BATCH } from "../../core/source-coordinates.mjs";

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

export function stageAndReplace(view, targets, read, changes) {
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

export function reconcileIndex(view, indexed, plan, read) {
  const desired = new Map(plan.sources.map((entry) => [entry.id, entry]));
  const changes = { processed: 0, unchanged: 0, removed: 0, moved: 0 };
  const moved = retireAndMove(view, indexed, desired, read, changes);
  const targets = stageTargets(indexed, plan.sources, moved, changes);
  stageAndReplace(view, targets, read, changes);
  return changes;
}
