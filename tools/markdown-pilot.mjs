// Shared named Markdown operations for synthetic and explicitly granted roots.
import { lstatSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  persistentMarkdownView,
  readMarkdownView,
  persistentNamedMixedView,
  readNamedMixedView,
  readAdmittedNamedCandidates,
} from "../core/fixture-lifecycle.mjs";
import { DOCX_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { exact } from "../core/evidence-shape.mjs";
import { sourceDigest, MAX_SOURCE_BYTES } from "../core/source-primitives.mjs";
import { evidenceReference, validMarkdownReference } from "../core/original-resolver.mjs";
import {
  MARKDOWN_COORDINATES,
  MIXED_COORDINATES,
  CANDIDATE_MIXED_COORDINATES,
} from "../core/source-coordinates.mjs";
import { unchanged } from "./fixture-inventory.mjs";
import {
  pilotPaths,
  pilotIndexStamp,
  verifyIndexCoordinates,
  verifyIndexOpen,
  verifyIndexStamp,
} from "./internal/named-pilot-paths.mjs";
import { markdownEditorTarget } from "./internal/markdown-editor-target.mjs";
import { checkedMixedResult, validSearch } from "./fixture-child-protocol.mjs";
import { runPilotCli } from "./internal/markdown-pilot-cli.mjs";
import { bindNamedPilotAuthority } from "./internal/named-pilot-authority.mjs";
import { validPaths, reconciliationRequired } from "./internal/markdown-maintenance-protocol.mjs";
import { loadCatalog } from "./internal/markdown-catalog.mjs";
import { ordinaryRoot } from "./internal/ordinary-grant.mjs";
import { preparePilotFixture } from "./internal/prepare-pilot-fixture.mjs";
import {
  bindSelectedNamedReads,
  observeMarkdown,
  observeNamedMixed,
} from "./markdown-inventory.mjs";
import {
  currentPlan,
  prepareNamedRefresh,
  publishNamedPlan,
  reconcileIndex,
  stageAndReplace,
  stageTargets,
} from "./internal/named-pilot-reconcile.mjs";

import {
  searchCandidateNamedMixed,
  resolveCandidateOriginal,
} from "./internal/candidate-named-mixed.mjs";

export function bindCandidateMixedPilotAuthority(root, expected) {
  return bindPilotView(root, expected, CANDIDATE_MIXED_COORDINATES);
}
export function bindMarkdownPilotAuthority(root, expected) {
  return bindPilotView(root, expected, false);
}
export function bindNamedMixedPilotAuthority(root, expected) {
  return bindPilotView(root, expected, true);
}
function bindPilotView(root, expected, mixed) {
  const authority = bindNamedPilotAuthority(root, expected, mixed);
  const rawOriginal = (_path, bytes) => bytes.toString("base64");
  let reader;
  function closeReader() {
    reader?.close();
    reader = undefined;
  }
  function retire() {
    authority.close();
    closeReader();
  }
  function verify(check = authority.verify) {
    try {
      check();
      reader?.verifyCoordinates();
    } catch (error) {
      if (reader) retire();
      throw error;
    }
  }
  function guardedSearch(search) {
    return (term, predicate, limit) => {
      verify();
      closeReader();
      try {
        return search({ term, predicate, limit });
      } finally {
        verify();
      }
    };
  }
  function verified(term, predicate, limit) {
    verify();
    try {
      const query = { term, predicate, limit };
      if (!validSearch(query)) throw Error("invalid-query");
      reader ??= bindVerifiedNamedCandidates(
        root,
        authority.sources,
        mixed === CANDIDATE_MIXED_COORDINATES
          ? mixed
          : mixed
            ? MIXED_COORDINATES
            : MARKDOWN_COORDINATES,
      );
      const result = reader.search(query, verify);
      return mixed ? checkedMixedResult(result) : result;
    } catch (error) {
      if (error.message === "REVOKED") retire();
      else closeReader();
      verify();
      throw error;
    }
  }
  function guardedOriginal(resolve) {
    return (hit) => {
      verify();
      closeReader();
      try {
        const resolved = resolve(evidenceReference(hit));
        if (!isDeepStrictEqual(resolved.hit, hit)) throw Error("MISMATCH");
        return resolved.original;
      } finally {
        verify();
      }
    };
  }
  const bound = {
    ...authority,
    verify: () => verify(),
    verifyCoordinates: () => verify(authority.verifyCoordinates),
    searchVerified: verified,
    async verifyAsync() {
      try {
        await authority.verifyAsync();
        reader?.verifyCoordinates();
      } catch (error) {
        if (reader) retire();
        throw error;
      }
    },
    close: retire,
  };
  if (mixed === CANDIDATE_MIXED_COORDINATES)
    return {
      ...bound,
      search: guardedSearch((query) => checkedMixedResult(searchCandidateNamedMixed(root, query))),
      originalPayload: guardedOriginal((reference) =>
        resolveCandidateOriginal(root, reference, rawOriginal),
      ),
    };
  if (mixed)
    return {
      ...bound,
      search: guardedSearch((query) => checkedMixedResult(searchNamedMixedPilot(root, query))),
      originalPayload: guardedOriginal((reference) =>
        resolveNamedMixedPilot(root, reference, rawOriginal),
      ),
    };
  return {
    ...bound,
    search: guardedSearch((query) => searchMarkdownPilot(root, query)),
    original: guardedOriginal((reference) => resolveMarkdownPilot(root, reference)),
    originalVerified: guardedOriginal((reference) =>
      resolveSelectedMarkdown(root, authority.sources, reference),
    ),
    originalBytes: (mode) =>
      guardedOriginal((reference) =>
        mode === "verified"
          ? resolveSelectedMarkdown(root, authority.sources, reference, rawOriginal)
          : resolveMarkdownPilot(root, reference, rawOriginal),
      ),
  };
}

// Programmatic maintenance may use the already-admitted owner; the CLI binds its own.
function withOrdinaryWriter(root, admitted, work) {
  if (
    admitted &&
    (!ordinaryRoot(root) || admitted.scope !== "restricted" || admitted.root !== root)
  )
    throw Error("REVOKED");
  const owned = ordinaryRoot(root) && !admitted ? bindNamedPilotAuthority(root) : undefined;
  try {
    return work(admitted ?? owned);
  } finally {
    owned?.close();
  }
}

export function refreshMarkdownPilot(root, move, admitted) {
  return withOrdinaryWriter(root, admitted, (prior) =>
    refreshNamedPilot(root, move, MARKDOWN_COORDINATES, undefined, prior),
  );
}

// Programmatic trusted synthetic adapter only. No binary parser is launched here.
export function refreshNamedMixedPilot(root, adapters, move) {
  return refreshNamedPilot(root, move, MIXED_COORDINATES, adapters);
}

function refreshNamedPilot(root, move, coordinates, adapters, prior) {
  prior?.verify();
  const refresh = prepareNamedRefresh(root, move, coordinates, undefined, prior?.sources);
  const { paths, observed, plan, mixed } = refresh;
  if (mixed) requireAdapters(plan.sources, adapters);
  prior?.verify();
  let rotated;
  const verifyWrite =
    prior &&
    ((full = false) => {
      prior.verifyCoordinates();
      const owner = rotated ?? prior;
      (full ? owner.verify : owner.checkCoordinates)();
    });
  const options = { create: !paths.exists };
  const view = mixed
    ? persistentNamedMixedView(paths.db, paths.scope, { ...adapters, ...options })
    : persistentMarkdownView(paths.db, paths.scope, { ...options, verifyWrite });
  try {
    const indexed = view.indexedSources();
    const published = publishNamedPlan(refresh, indexed, move, coordinates, prior?.verify);
    if (prior && published) {
      prior.verifyCoordinates();
      rotated = bindNamedPilotAuthority(root, undefined, false, undefined, published);
      if (!isDeepStrictEqual(rotated.sources, refresh.next.sources)) throw Error("REVOKED");
    }
    verifyWrite?.();
    const changes = reconcileIndex(view, indexed, plan, observed.read);
    const summary = view.current(plan).summary;
    observed.verify();
    verifyWrite?.(true);
    return { changes, summary };
  } finally {
    view.close();
    rotated?.close();
  }
}

function requireAdapters(sources, adapters) {
  if (
    sources.some(
      ({ profile }) =>
        (profile === PDF_PROFILE && typeof adapters?.pdfExtractor !== "function") ||
        (profile === DOCX_PROFILE && typeof adapters?.docxExtractor !== "function"),
    )
  )
    throw Error("unavailable-extraction-profile");
}

// A known-path hint schedules work; it does not prove that the rest of the
// physical corpus is unchanged. Structural/uncertain state needs full refresh.
export function refreshChangedMarkdown(root, request, admitted) {
  return withOrdinaryWriter(root, admitted, (prior) =>
    refreshChangedNamed(root, request, MARKDOWN_COORDINATES, undefined, prior),
  );
}

// Programmatic trusted synthetic adapter; no new native execution authority.
export function refreshChangedNamedMixed(root, request, adapters) {
  return refreshChangedNamed(root, request, MIXED_COORDINATES, adapters);
}

function selectionNeedsReconciliation(indexed, byPath, selectedIds) {
  return (
    indexed.length !== byPath.size ||
    indexed.some(
      (row) =>
        byPath.get(row.pathKey) !== row.id ||
        (row.outcome === "pending" && !selectedIds.has(row.id)),
    )
  );
}

function refreshChangedNamed(root, request, coordinates, adapters, prior) {
  if (!exact(request, ["paths"]) || !validPaths(request.paths, coordinates))
    throw Error("invalid-refresh-hints");
  const paths = pilotPaths(root, coordinates === MARKDOWN_COORDINATES);
  const required = reconciliationRequired();
  if (!paths.exists) return required;
  const mixed = coordinates === MIXED_COORDINATES;
  const binding = prior ?? bindNamedPilotAuthority(root, undefined, mixed);
  let view;
  try {
    binding.verify();
    const byPath = new Map(binding.sources.map(({ id, pathKey }) => [pathKey, id]));
    const selectedIds = new Set(request.paths.map((path) => byPath.get(path)));
    if (selectedIds.has(undefined)) return required;
    const selected = bindSelectedNamedReads(paths.sources, coordinates);
    view = mixed
      ? persistentNamedMixedView(paths.db, paths.scope, { ...adapters, create: false })
      : persistentMarkdownView(paths.db, paths.scope, { verifyWrite: prior?.checkCoordinates });
    const indexed = view.indexedSources();
    if (selectionNeedsReconciliation(indexed, byPath, selectedIds)) return required;
    const desired = [];
    try {
      for (const pathKey of request.paths)
        desired.push({
          id: byPath.get(pathKey),
          pathKey,
          profile: coordinates.profile(pathKey),
          revision: sourceDigest(selected.read(pathKey, MAX_SOURCE_BYTES)),
        });
    } catch (error) {
      if (error.code === "ENOENT") return required;
      throw error;
    }
    selected.verify();
    binding.verify();
    if (mixed) requireAdapters(desired, adapters);
    const changes = { processed: 0, unchanged: 0 };
    const targets = stageTargets(indexed, desired, new Set(), changes);
    stageAndReplace(view, targets, selected.read, changes);
    selected.verify();
    return { ...required, status: "updated", changes };
  } finally {
    try {
      binding.verify();
    } finally {
      view?.close();
      if (!prior) binding.close();
    }
  }
}

// A read operation has one authoritative catalogue observation, one source
// observation and one canonical view. Recheck authority before returning data.
function withObservedView(root, consume, coordinates = MARKDOWN_COORDINATES) {
  const paths = pilotPaths(root, coordinates === MARKDOWN_COORDINATES);
  const stat = lstatSync(paths.catalog, { bigint: true });
  const mixed = coordinates === MIXED_COORDINATES;
  const catalog = loadCatalog(paths.catalog, coordinates);
  unchanged(stat, lstatSync(paths.catalog, { bigint: true }));
  const observed = mixed ? observeNamedMixed(paths.sources) : observeMarkdown(paths.sources);
  const view = mixed
    ? readNamedMixedView(paths.db, paths.scope)
    : readMarkdownView(paths.db, paths.scope);
  try {
    const result = consume(view, catalog, observed);
    observed.verify();
    unchanged(stat, lstatSync(paths.catalog, { bigint: true }));
    pilotPaths(root, coordinates === MARKDOWN_COORDINATES);
    return result;
  } finally {
    view.close();
  }
}

export function searchMarkdownPilot(root, query) {
  if (!validSearch(query)) throw Error("invalid-query");
  return withObservedView(root, (view, catalog, observed) =>
    view.current(currentPlan(catalog, observed, MARKDOWN_COORDINATES), query),
  );
}

// Named mixed strict observation returns only current typed canonical hits.
export function searchNamedMixedPilot(root, query) {
  if (!validSearch(query)) throw Error("invalid-query");
  return withObservedView(
    root,
    (view, catalog, observed) =>
      view.current(currentPlan(catalog, observed, MIXED_COORDINATES), query),
    MIXED_COORDINATES,
  );
}

export function resolveNamedMixedPilot(root, reference, projectMarkdown = markdownEditorTarget) {
  return withObservedView(
    root,
    (view, catalog, observed) => {
      const admitted = catalog.find((row) => row.id === reference?.sourceId);
      if (!admitted || observed.files.get(admitted.pathKey)?.revision !== reference?.revision)
        throw Error("evidence-unavailable");
      return resolveAtPath(view, reference, admitted.pathKey, observed.read, (path, bytes, hit) =>
        hit.profile
          ? { path, profile: hit.profile, locator: hit.locator }
          : projectMarkdown(path, bytes, hit),
      );
    },
    MIXED_COORDINATES,
  );
}

// Explicitly incomplete candidates, even when every selected original verifies.
function bindVerifiedNamedCandidates(root, sources, coordinates) {
  const ordinaryAllowed = coordinates === MARKDOWN_COORDINATES;
  let view, stamp;
  function close() {
    view?.close();
    view = undefined;
    stamp = undefined;
  }
  function verifyCoordinates() {
    if (view) verifyIndexCoordinates(stamp, pilotIndexStamp(root, ordinaryAllowed));
  }
  function search(query, verifyAuthority) {
    const before = pilotIndexStamp(root, ordinaryAllowed);
    if (view) verifyIndexCoordinates(stamp, before);
    if (view && !isDeepStrictEqual(before, stamp)) close();
    const paths = pilotPaths(root, ordinaryAllowed);
    if (!view) {
      view = readAdmittedNamedCandidates(paths.db, paths.scope, coordinates, sources);
      stamp = pilotIndexStamp(root, ordinaryAllowed);
      verifyIndexOpen(before, stamp);
    }
    const selected = bindSelectedNamedReads(paths.sources, coordinates);
    const result = view.search(query, selected.read, () => {
      selected.verify();
      verifyAuthority();
      verifyIndexStamp(stamp, pilotIndexStamp(root, ordinaryAllowed));
    });
    return {
      basis: "verified-index-candidates",
      corpusFreshness: "unverified",
      completeWithinPlan: false,
      ...result,
    };
  }
  return { search, close, verifyCoordinates };
}

export function searchVerifiedMarkdownCandidates(root, query) {
  return searchVerifiedNamedCandidates(root, query, false);
}

export function searchVerifiedNamedMixedCandidates(root, query) {
  return searchVerifiedNamedCandidates(root, query, true);
}

function searchVerifiedNamedCandidates(root, query, mixed) {
  if (!validSearch(query)) throw Error("invalid-query");
  const binding = bindPilotView(root, undefined, mixed);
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
  const paths = pilotPaths(root, true);
  const selected = bindSelectedNamedReads(paths.sources);
  const view = readMarkdownView(paths.db, paths.scope);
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
  return preparePilotFixture(refreshMarkdownPilot);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runPilotCli(process.argv.slice(2), {
    prepareMarkdownPilot,
    refreshMarkdownPilot,
    refreshChangedMarkdown,
    searchMarkdownPilot,
    searchVerifiedMarkdownCandidates,
    searchVerifiedNamedMixedCandidates,
    searchNamedMixedPilot,
    resolveNamedMixedPilot,
    resolveMarkdownPilot,
  });
}
