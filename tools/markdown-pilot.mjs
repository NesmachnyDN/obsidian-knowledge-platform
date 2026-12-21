// Dedicated public synthetic pilot. The host and the real Vault are not admitted.
import { lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  persistentMarkdownView,
  readMarkdownView,
  persistentNamedMixedView,
  readNamedMixedView,
} from "../core/fixture-lifecycle.mjs";
import { DOCX_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { exact } from "../core/evidence-shape.mjs";
import { sourceDigest, MAX_SOURCE_BYTES } from "../core/source-primitives.mjs";
import { evidenceReference, validMarkdownReference } from "../core/original-resolver.mjs";
import { MARKDOWN_COORDINATES, MIXED_COORDINATES } from "../core/source-coordinates.mjs";
import { unchanged } from "./fixture-inventory.mjs";
import { pilotPaths } from "./internal/named-pilot-paths.mjs";
import { markdownEditorTarget } from "./internal/markdown-editor-target.mjs";
import {
  supportedRuntime,
  checkedMixedResult,
  validSearch,
  MAX_REQUEST_BYTES,
} from "./fixture-child-protocol.mjs";
import { collect } from "./internal/fixture-file.mjs";
import { bindNamedPilotAuthority } from "./internal/named-pilot-authority.mjs";
import { validPaths, reconciliationRequired } from "./internal/markdown-maintenance-protocol.mjs";
import { loadCatalog, reconcileCatalog, saveCatalog } from "./internal/markdown-catalog.mjs";
import {
  bindSelectedNamedReads,
  observeMarkdown,
  observeNamedMixed,
} from "./markdown-inventory.mjs";
import {
  currentPlan,
  reconcileIndex,
  stageAndReplace,
  stageTargets,
} from "./internal/named-pilot-reconcile.mjs";

// Preserve the standalone worker facade and existing synchronous exports.
export function bindMarkdownPilotAuthority(root, expected) {
  return bindPilotView(root, expected, false);
}
export function bindNamedMixedPilotAuthority(root, expected) {
  return bindPilotView(root, expected, true);
}
function bindPilotView(root, expected, mixed) {
  const authority = bindNamedPilotAuthority(root, expected, mixed);
  const rawOriginal = (_path, bytes) => bytes.toString("base64");
  let admitted;
  function retire() {
    admitted = undefined;
    authority.close();
  }
  function verify() {
    try {
      authority.verify();
    } catch (error) {
      admitted = undefined;
      throw error;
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
    admitted ??= new Map(authority.sources.map(({ id, pathKey }) => [id, pathKey]));
    return verifiedNamedCandidates(
      root,
      admitted,
      query,
      mixed ? MIXED_COORDINATES : MARKDOWN_COORDINATES,
    );
  }
  function guardedOriginal(resolve) {
    return (hit) => {
      verify();
      try {
        const resolved = resolve(evidenceReference(hit));
        if (!isDeepStrictEqual(resolved.hit, hit)) throw Error("MISMATCH");
        return resolved.original;
      } finally {
        verify();
      }
    };
  }
  const bound = { ...authority, verify, close: retire };
  if (mixed)
    return {
      ...bound,
      search: guardedSearch((query) => checkedMixedResult(searchNamedMixedPilot(root, query))),
      searchVerified: guardedSearch((query) => checkedMixedResult(verified(query))),
      originalPayload: guardedOriginal((reference) =>
        resolveNamedMixedPilot(root, reference, rawOriginal),
      ),
    };
  return {
    ...bound,
    search: guardedSearch((query) => searchMarkdownPilot(root, query)),
    searchVerified: guardedSearch(verified),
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

export function refreshMarkdownPilot(root, move) {
  return refreshNamedPilot(root, move, MARKDOWN_COORDINATES);
}

// Programmatic trusted synthetic adapter only. No binary parser is launched here.
export function refreshNamedMixedPilot(root, adapters, move) {
  return refreshNamedPilot(root, move, MIXED_COORDINATES, adapters);
}

function refreshNamedPilot(root, move, coordinates, adapters) {
  const paths = pilotPaths(root);
  const mixed = coordinates === MIXED_COORDINATES;
  const previous = loadCatalog(paths.catalog, coordinates);
  const observed = mixed ? observeNamedMixed(paths.sources) : observeMarkdown(paths.sources);
  const next = reconcileCatalog(previous, observed.files, move, coordinates);
  const plan = currentPlan(next.sources, observed, coordinates);
  if (mixed) requireAdapters(plan.sources, adapters);
  const options = { create: !paths.exists };
  const view = mixed
    ? persistentNamedMixedView(paths.db, "public", { ...adapters, ...options })
    : persistentMarkdownView(paths.db, "public", options);
  try {
    const indexed = view.indexedSources();
    const before = new Map(previous.map((entry) => [entry.id, entry.pathKey]));
    if (move !== undefined && indexed.some((row) => before.get(row.id) !== row.pathKey))
      throw Error("refresh-before-move");
    observed.verify();
    if (next.changed) saveCatalog(paths.catalog, next.sources, coordinates);
    const changes = reconcileIndex(view, indexed, plan, observed.read);
    const summary = view.current(plan).summary;
    observed.verify();
    return { changes, summary };
  } finally {
    view.close();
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
export function refreshChangedMarkdown(root, request) {
  return refreshChangedNamed(root, request, MARKDOWN_COORDINATES);
}

// Programmatic trusted synthetic adapter; no new native execution authority.
export function refreshChangedNamedMixed(root, request, adapters) {
  return refreshChangedNamed(root, request, MIXED_COORDINATES, adapters);
}

function refreshChangedNamed(root, request, coordinates, adapters) {
  if (!exact(request, ["paths"]) || !validPaths(request.paths, coordinates))
    throw Error("invalid-refresh-hints");
  const paths = pilotPaths(root);
  const required = reconciliationRequired();
  if (!paths.exists) return required;
  const mixed = coordinates === MIXED_COORDINATES;
  const binding = bindNamedPilotAuthority(root, undefined, mixed);
  let view;
  try {
    const byPath = new Map(binding.sources.map(({ id, pathKey }) => [pathKey, id]));
    const selectedIds = new Set(request.paths.map((path) => byPath.get(path)));
    if (selectedIds.has(undefined)) return required;
    const selected = bindSelectedNamedReads(paths.sources, coordinates);
    view = mixed
      ? persistentNamedMixedView(paths.db, "public", { ...adapters, create: false })
      : persistentMarkdownView(paths.db, "public");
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
      binding.close();
    }
  }
}

// A read operation has one authoritative catalogue observation, one source
// observation and one canonical view. Recheck authority before returning data.
function withObservedView(root, consume, coordinates = MARKDOWN_COORDINATES) {
  const paths = pilotPaths(root);
  const stat = lstatSync(paths.catalog, { bigint: true });
  const mixed = coordinates === MIXED_COORDINATES;
  const catalog = loadCatalog(paths.catalog, coordinates);
  unchanged(stat, lstatSync(paths.catalog, { bigint: true }));
  const observed = mixed ? observeNamedMixed(paths.sources) : observeMarkdown(paths.sources);
  const view = mixed
    ? readNamedMixedView(paths.db, "public")
    : readMarkdownView(paths.db, "public");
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

// Explicitly incomplete candidate search. No global current coverage is
// synthesized from indexed revisions, even when every selected hit verifies.
function verifiedNamedCandidates(root, admitted, query, coordinates) {
  const paths = pilotPaths(root);
  const selected = bindSelectedNamedReads(paths.sources, coordinates);
  const view =
    coordinates === MIXED_COORDINATES
      ? readNamedMixedView(paths.db, "public")
      : readMarkdownView(paths.db, "public");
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
  const paths = pilotPaths(root);
  const selected = bindSelectedNamedReads(paths.sources);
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

// Only a navigation target crosses the CLI boundary, not the original text.
function cliResolution({ hit, original }) {
  const { path, from, to } = original;
  return { hit, target: hit.profile ? original : { path, from, to } };
}

function run(args) {
  const [action, root, from, to] = args;
  if (action === "--prepare" && args.length === 1) return prepareMarkdownPilot();
  if (action === "--refresh" && args.length === 2) return refreshMarkdownPilot(root);
  if (action === "--move" && args.length === 4) return refreshMarkdownPilot(root, { from, to });
  if (
    [
      "--search",
      "--search-verified",
      "--resolve",
      "--refresh-changed",
      "--search-mixed",
      "--search-mixed-verified",
      "--resolve-mixed",
    ].includes(action) &&
    args.length === 2
  ) {
    const input = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(collect(0, MAX_REQUEST_BYTES)),
    );
    if (action === "--refresh-changed") return refreshChangedMarkdown(root, input);
    if (action === "--search") return searchMarkdownPilot(root, input);
    if (action === "--search-verified") return searchVerifiedMarkdownCandidates(root, input);
    if (action === "--search-mixed-verified")
      return searchVerifiedNamedMixedCandidates(root, input);
    if (action === "--search-mixed") return checkedMixedResult(searchNamedMixedPilot(root, input));
    if (action === "--resolve-mixed")
      return checkedMixedResult(cliResolution(resolveNamedMixedPilot(root, input)));
    return cliResolution(resolveMarkdownPilot(root, input));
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
