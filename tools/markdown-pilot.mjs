// Dedicated public synthetic pilot. The host and the real Vault are not admitted.
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  MAX_MARKDOWN_BATCH,
  persistentMarkdownView,
  readMarkdownView,
} from "../core/fixture-lifecycle.mjs";
import { MD_PROFILE } from "../core/extraction-profile.mjs";
import { exact } from "../core/evidence-shape.mjs";
import { sourceDigest } from "../core/lexical.mjs";
import { MAX_SOURCE_BYTES } from "../core/markdown.mjs";
import { validMarkdownReference } from "../core/original-resolver.mjs";
import { MARKDOWN_COORDINATES } from "../core/source-coordinates.mjs";
import { unchanged } from "./fixture-inventory.mjs";
import { markdownEditorTarget } from "./internal/markdown-editor-target.mjs";
import {
  supportedRuntime,
  validSearch,
  MAX_REQUEST_BYTES,
  validMarkdownPilotRoot,
} from "./fixture-child-protocol.mjs";
import { collect } from "./fixture-search.mjs";
import {
  loadCatalog,
  catalogFingerprint,
  observeCatalog,
  reconcileCatalog,
  saveCatalog,
} from "./internal/markdown-catalog.mjs";
import { bindSelectedMarkdownReads, observeMarkdown } from "./markdown-inventory.mjs";

function ownedStat(path, device, directory, optional = false) {
  let stat;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if (optional && error.code === "ENOENT") return null;
    throw error;
  }
  if (
    stat.uid !== process.getuid() ||
    (stat.mode & 0o077) !== 0 ||
    stat.dev !== device ||
    realpathSync(path) !== path ||
    (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)
  )
    throw Error("invalid-pilot-coordinate");
  return stat;
}

function pilotPaths(root) {
  if (!validMarkdownPilotRoot(root)) throw Error("invalid-pilot-root");
  const device = lstatSync(root).dev;
  ownedStat(root, device, true);
  const sources = join(root, "sources"),
    catalog = join(root, "identity.json"),
    db = join(root, "index.sqlite");
  ownedStat(sources, device, true);
  ownedStat(catalog, device, false);
  const exists = Boolean(ownedStat(db, device, false, true));
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    if (ownedStat(db + suffix, device, false, true) && !exists) throw Error("orphan-index-sidecar");
  }
  return { root, sources, catalog, db, exists };
}

// Bind a quiescent synthetic read channel to one catalogue and the same owned
// directory/index identities. No persistent connection or cached revisions.
export function bindMarkdownPilotAuthority(root, expected) {
  const rawOriginal = (_path, bytes) => bytes.toString("base64");
  function coordinates() {
    const paths = pilotPaths(root);
    if (!paths.exists) throw Error("invalid-pilot-coordinate");
    return [paths.root, paths.sources, paths.db].map((path) => {
      const { dev, ino } = lstatSync(path, { bigint: true });
      return `${dev}:${ino}`;
    });
  }
  const before = coordinates();
  const catalog = join(root, "identity.json");
  const initial = observeCatalog(catalog);
  const stamp = ["dev", "ino", "size", "mtimeNs", "ctimeNs"].map((key) =>
    String(initial.stat[key]),
  );
  const token = sourceDigest(JSON.stringify([root, "public", before, stamp, initial.digest]));
  if (expected !== undefined && token !== expected) throw Error("REVOKED");
  let retired = false,
    admitted;
  function retire() {
    retired = true;
    admitted = undefined;
  }
  function verifyCoordinates() {
    if (retired || coordinates().some((value, i) => value !== before[i])) throw Error("REVOKED");
  }
  function checkCoordinates() {
    verifyCoordinates();
    unchanged(initial.stat, lstatSync(catalog, { bigint: true }));
  }
  function verify() {
    if (retired) throw Error("REVOKED");
    try {
      checkCoordinates();
      const actual = catalogFingerprint(catalog);
      unchanged(initial.stat, actual.stat);
      if (initial.digest !== actual.digest) throw Error("REVOKED");
      checkCoordinates();
    } catch {
      retire();
      throw Error("REVOKED");
    }
  }
  function guardedSearch(search) {
    return (term, predicate, limit) => {
      verify();
      try {
        return search({ term, predicate, limit });
      } finally {
        verify();
      }
    };
  }
  // Catalogue coordinates are immutable for this authority; revisions and
  // eligibility must still be checked in the canonical index on every query.
  function verified(query) {
    if (!validSearch(query)) throw Error("invalid-query");
    admitted ??= new Map(initial.sources.map(({ id, pathKey }) => [id, pathKey]));
    return verifiedMarkdownCandidates(root, admitted, query);
  }
  function guardedOriginal(resolve) {
    return (hit) => {
      verify();
      try {
        const { sourceId, revision, id, start, end } = hit;
        const resolved = resolve({ sourceId, revision, id, start, end });
        if (!isDeepStrictEqual(resolved.hit, hit)) throw Error("MISMATCH");
        return resolved.original;
      } finally {
        verify();
      }
    };
  }
  verify();
  return {
    sourceRoot: join(root, "sources"),
    scope: "public",
    token,
    verifyCoordinates,
    sources: Object.freeze(initial.sources.map((row) => Object.freeze(row))),
    verify,
    search: guardedSearch((query) => searchMarkdownPilot(root, query)),
    searchVerified: guardedSearch(verified),
    original: guardedOriginal((reference) => resolveMarkdownPilot(root, reference)),
    originalVerified: guardedOriginal((reference) =>
      resolveSelectedMarkdown(root, initial.sources, reference),
    ),
    originalBytes: (mode) =>
      guardedOriginal((reference) =>
        mode === "verified"
          ? resolveSelectedMarkdown(root, initial.sources, reference, rawOriginal)
          : resolveMarkdownPilot(root, reference, rawOriginal),
      ),
    close: retire,
  };
}

function currentPlan(sources, observed) {
  const bound = new Set(sources.map((entry) => entry.pathKey));
  return {
    sources: sources.map((entry) => ({
      ...entry,
      profile: MD_PROFILE,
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
function stageTargets(indexed, sources, moved, changes) {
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

function stageAndReplace(view, targets, read, changes) {
  const pending = [];
  for (let offset = 0; offset < targets.length; offset += MAX_MARKDOWN_BATCH) {
    const group = targets.slice(offset, offset + MAX_MARKDOWN_BATCH);
    const staged = view.stageMany(
      group.map(({ id, revision, pathKey }) => ({ id, revision, pathKey })),
    );
    staged.forEach(({ generation, outcome }, i) => {
      const { id } = group[i];
      if (outcome === "pending") pending.push({ id, generation });
      else changes.unchanged++;
    });
  }
  // Retire changed revisions before applying any new content, so obsolete
  // indexed bytes cannot prevent an otherwise within-budget refresh.
  for (let offset = 0; offset < pending.length; offset += MAX_MARKDOWN_BATCH) {
    const group = pending.slice(offset, offset + MAX_MARKDOWN_BATCH);
    if (!view.replaceMany(group, read)) throw Error("refresh-not-ready");
    changes.processed += group.length;
  }
}

function reconcileIndex(view, indexed, plan, read) {
  const desired = new Map(plan.sources.map((entry) => [entry.id, entry]));
  const changes = { processed: 0, unchanged: 0, removed: 0, moved: 0 };
  const moved = retireAndMove(view, indexed, desired, read, changes);
  const targets = stageTargets(indexed, plan.sources, moved, changes);
  stageAndReplace(view, targets, read, changes);
  return changes;
}

export function refreshMarkdownPilot(root, move) {
  const paths = pilotPaths(root);
  const previous = loadCatalog(paths.catalog);
  const observed = observeMarkdown(paths.sources);
  const next = reconcileCatalog(previous, observed.files, move);
  const plan = currentPlan(next.sources, observed);
  const view = persistentMarkdownView(paths.db, "public", { create: !paths.exists });
  try {
    const indexed = view.indexedSources();
    const before = new Map(previous.map((entry) => [entry.id, entry.pathKey]));
    if (move !== undefined && indexed.some((row) => before.get(row.id) !== row.pathKey))
      throw Error("refresh-before-move");
    observed.verify();
    if (next.changed) saveCatalog(paths.catalog, next.sources);
    const changes = reconcileIndex(view, indexed, plan, observed.read);
    const summary = view.current(plan).summary;
    observed.verify();
    return { changes, summary };
  } finally {
    view.close();
  }
}

// A known-path hint schedules work; it does not prove that the rest of the
// physical corpus is unchanged. Structural/uncertain state needs full refresh.
export function refreshChangedMarkdown(root, request) {
  if (
    !exact(request, ["paths"]) ||
    !Array.isArray(request.paths) ||
    request.paths.length < 1 ||
    request.paths.length > MAX_MARKDOWN_BATCH ||
    !Array.from(request.paths).every(MARKDOWN_COORDINATES.path) ||
    new Set(request.paths).size !== request.paths.length
  )
    throw Error("invalid-refresh-hints");
  const paths = pilotPaths(root);
  const incomplete = { corpusFreshness: "unverified", completeWithinPlan: false };
  const required = { status: "reconciliation-required", ...incomplete };
  if (!paths.exists) return required;
  const binding = bindMarkdownPilotAuthority(root);
  let view;
  try {
    const byPath = new Map(binding.sources.map(({ id, pathKey }) => [pathKey, id]));
    const selectedIds = new Set(request.paths.map((path) => byPath.get(path)));
    if (selectedIds.has(undefined)) return required;
    const selected = bindSelectedMarkdownReads(paths.sources);
    view = persistentMarkdownView(paths.db, "public");
    const indexed = view.indexedSources();
    if (
      indexed.length !== byPath.size ||
      indexed.some(
        (row) =>
          byPath.get(row.pathKey) !== row.id ||
          (row.outcome === "pending" && !selectedIds.has(row.id)),
      )
    )
      return required;
    const desired = [];
    try {
      for (const pathKey of request.paths)
        desired.push({
          id: byPath.get(pathKey),
          pathKey,
          revision: sourceDigest(selected.read(pathKey, MAX_SOURCE_BYTES)),
        });
    } catch (error) {
      if (error.code === "ENOENT") return required;
      throw error;
    }
    selected.verify();
    binding.verify();
    const changes = { processed: 0, unchanged: 0 };
    const targets = stageTargets(indexed, desired, new Set(), changes);
    stageAndReplace(view, targets, selected.read, changes);
    selected.verify();
    return { status: "updated", ...incomplete, changes };
  } finally {
    try {
      binding.verify();
    } finally {
      view?.close();
      binding.close();
    }
  }
}

// A read operation has one authoritative catalogue observation, one source
// observation and one canonical view. Recheck authority before returning data.
function withObservedView(root, consume) {
  const paths = pilotPaths(root);
  const stat = lstatSync(paths.catalog, { bigint: true });
  const catalog = loadCatalog(paths.catalog);
  unchanged(stat, lstatSync(paths.catalog, { bigint: true }));
  const observed = observeMarkdown(paths.sources);
  const view = readMarkdownView(paths.db, "public");
  try {
    const result = consume(view, catalog, observed);
    observed.verify();
    unchanged(stat, lstatSync(paths.catalog, { bigint: true }));
    pilotPaths(root);
    return result;
  } finally {
    view.close();
  }
}

export function searchMarkdownPilot(root, query) {
  if (!validSearch(query)) throw Error("invalid-query");
  return withObservedView(root, (view, catalog, observed) =>
    view.current(currentPlan(catalog, observed), query),
  );
}

// Explicitly incomplete candidate search. No global current coverage is
// synthesized from indexed revisions, even when every selected hit verifies.
function verifiedMarkdownCandidates(root, admitted, query) {
  const paths = pilotPaths(root);
  const selected = bindSelectedMarkdownReads(paths.sources);
  const view = readMarkdownView(paths.db, "public");
  try {
    const result = view.verifiedCandidates(admitted, query, selected.read);
    selected.verify();
    return {
      basis: "verified-index-candidates",
      corpusFreshness: "unverified",
      completeWithinPlan: false,
      ...result,
    };
  } finally {
    view.close();
  }
}

export function searchVerifiedMarkdownCandidates(root, query) {
  if (!validSearch(query)) throw Error("invalid-query");
  const binding = bindMarkdownPilotAuthority(root);
  try {
    return binding.searchVerified(query.term, query.predicate, query.limit);
  } finally {
    binding.close();
  }
}

function resolveAtPath(view, reference, pathKey, read, project) {
  let bytes;
  const hit = view.resolve(reference, (path, max) => {
    if (path !== pathKey) throw Error("evidence-unavailable");
    bytes = read(path, max);
    return bytes;
  });
  return { hit, original: project(pathKey, bytes, hit) };
}

function resolveSelectedMarkdown(root, catalog, reference, project = markdownEditorTarget) {
  if (!validMarkdownReference(reference, MARKDOWN_COORDINATES))
    throw Error("invalid-evidence-reference");
  const admitted = catalog.find((row) => row.id === reference.sourceId);
  if (!admitted) throw Error("evidence-unavailable");
  const paths = pilotPaths(root);
  const selected = bindSelectedMarkdownReads(paths.sources);
  const view = readMarkdownView(paths.db, "public");
  try {
    const resolved = resolveAtPath(view, reference, admitted.pathKey, selected.read, project);
    selected.verify();
    return resolved;
  } finally {
    view.close();
  }
}

export function resolveMarkdownPilot(root, reference, project = markdownEditorTarget) {
  if (!validMarkdownReference(reference, MARKDOWN_COORDINATES))
    throw Error("invalid-evidence-reference");
  return withObservedView(root, (view, catalog, observed) => {
    const admitted = catalog.find((row) => row.id === reference.sourceId);
    if (!admitted || observed.files.get(admitted.pathKey)?.revision !== reference.revision)
      throw Error("evidence-unavailable");
    return resolveAtPath(view, reference, admitted.pathKey, observed.read, project);
  });
}

export function prepareMarkdownPilot() {
  const root = mkdtempSync("/tmp/okp-markdown-pilot-");
  try {
    const sources = join(root, "sources");
    mkdirSync(sources, { mode: 0o700 });
    mkdirSync(join(sources, ".obsidian"), { mode: 0o700 });
    writeFileSync(join(sources, ".obsidian", "community-plugins.json"), "[]\n", {
      flag: "wx",
      mode: 0o600,
    });
    mkdirSync(join(sources, "Архитектура"), { mode: 0o700 });
    writeFileSync(
      join(sources, "Архитектура", "Решение 17.md"),
      "---\nkind: adr\n---\nРешение REQ-17\n",
      { flag: "wx", mode: 0o600 },
    );
    saveCatalog(join(root, "identity.json"), []);
    refreshMarkdownPilot(root);
    return { root, sources, catalog: join(root, "identity.json"), db: join(root, "index.sqlite") };
  } catch (error) {
    // Only the fresh owned scratch, before disclosure.
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

function run(args) {
  const [action, root, from, to] = args;
  if (action === "--prepare" && args.length === 1) return prepareMarkdownPilot();
  if (action === "--refresh" && args.length === 2) return refreshMarkdownPilot(root);
  if (action === "--move" && args.length === 4) return refreshMarkdownPilot(root, { from, to });
  if (
    ["--search", "--search-verified", "--resolve", "--refresh-changed"].includes(action) &&
    args.length === 2
  ) {
    const input = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(collect(0, MAX_REQUEST_BYTES)),
    );
    if (action === "--refresh-changed") return refreshChangedMarkdown(root, input);
    if (action === "--search") return searchMarkdownPilot(root, input);
    if (action === "--search-verified") return searchVerifiedMarkdownCandidates(root, input);
    const {
      hit,
      original: { path, from, to },
    } = resolveMarkdownPilot(root, input);
    return { hit, target: { path, from, to } };
  }
  throw Error("invalid-arguments");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (!supportedRuntime()) throw Error("INCOMPATIBLE");
    process.stdout.write(JSON.stringify(run(process.argv.slice(2))) + "\n");
  } catch {
    process.stderr.write("Markdown pilot failed: invalid fixture, request, index or runtime.\n");
    process.exitCode = 1;
  }
}
