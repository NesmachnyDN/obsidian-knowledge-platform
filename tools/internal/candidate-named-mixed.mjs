// Inactive synthetic candidate. The owner must establish exclusive writer ownership
// and complete outer native retirement before acknowledging maintenance.
import { lstatSync } from "node:fs";
import { join } from "node:path";
import {
  CANDIDATE_MIXED_COORDINATES,
  PRACTICAL_COORDINATES,
  CANDIDATE_CORPUS_BYTES,
  bindPracticalEnvelope,
} from "../../core/source-coordinates.mjs";
import {
  BATCHED_PDF_PROFILE,
  DOCX_PROFILE,
  MD_PROFILE,
  MD_SCALE_PROFILE,
} from "../../core/extraction-profile.mjs";
import {
  persistentPracticalView,
  persistentCandidateMixedView,
  readCandidateMixedView,
  readPracticalNamedView,
  readAdmittedNamedCandidates,
} from "../../core/fixture-lifecycle.mjs";
import { DOCX_SCALE_PROFILE } from "../../core/docx-scale-evidence.mjs";
import { checkedReference, validCandidateMixedReference } from "../../core/original-reference.mjs";
import { isDeepStrictEqual } from "node:util";
import { bindNamedPilotAuthority, prepareNamedBootstrap } from "./named-pilot-authority.mjs";
import {
  currentPlan,
  prepareNamedRefresh,
  publishNamedPlan,
  reconcileCandidateIndex,
} from "./named-pilot-reconcile.mjs";
import { openBatchedPdfIndex } from "./batched-pdf-index.mjs";
import { unchanged } from "../fixture-inventory.mjs";
import { observeNamed, bindSelectedNamedReads } from "../markdown-inventory.mjs";
import {
  pilotPaths,
  pilotIndexStamp,
  verifyIndexOpen,
  verifyIndexStamp,
} from "./named-pilot-paths.mjs";
import { markdownEditorTarget } from "./markdown-editor-target.mjs";
import { reconciliationRequired, validPaths } from "./markdown-maintenance-protocol.mjs";
import { validSearch } from "../fixture-child-protocol.mjs";

const coordinates = CANDIDATE_MIXED_COORDINATES;

const writers = new Set();
async function practicalWrite(operation, root, ...args) {
  if (writers.has(root)) throw Error("candidate-writer-busy");
  writers.add(root);
  try {
    return await operation(PRACTICAL_COORDINATES, root, ...args);
  } finally {
    writers.delete(root);
  }
}

export const refreshPracticalNamedMixed = (...args) => practicalWrite(refreshNamed, ...args);
export const refreshSelectedPracticalMixed = (...args) => practicalWrite(refreshSelected, ...args);
export const refreshCandidateNamedMixed = (...args) => refreshNamed(coordinates, ...args);
export const refreshSelectedCandidateMixed = (...args) => refreshSelected(coordinates, ...args);

function openNamedWriter(
  paths,
  coordinates,
  adapters,
  observed,
  create = false,
  envelope,
  { onCreate, authority } = {},
) {
  if (coordinates !== PRACTICAL_COORDINATES)
    return persistentCandidateMixedView(paths.db, "public", {
      create,
      docxExtractor: adapters?.docxExtractor,
    });
  function bind(adapter) {
    if (!adapter) return undefined;
    if (typeof adapter !== "function") throw Error("unavailable-extraction-profile");
    return (key, revision, ...args) => {
      const original = observed.original(key, coordinates.maxBytes(key));
      if (original.revision !== revision) throw Error("revision-mismatch");
      return adapter(original.path, revision, ...args);
    };
  }
  return persistentPracticalView(paths.db, "public", {
    create,
    onCreate,
    verifyOpen: authority?.checkCoordinates,
    envelope: bindPracticalEnvelope(paths.db, "public", envelope),
    pdfExtractor: bind(adapters?.batchedPdfExtractor),
    docxExtractor: bind(adapters?.docxExtractor),
  });
}

function requireAdapters(sources, adapters) {
  if (
    sources.some(
      ({ profile }) =>
        (profile === BATCHED_PDF_PROFILE && typeof adapters?.batchedPdfExtractor !== "function") ||
        ((profile === DOCX_PROFILE || profile === DOCX_SCALE_PROFILE) &&
          typeof adapters?.docxExtractor !== "function"),
    )
  )
    throw Error("unavailable-extraction-profile");
}

function publishRefreshAuthority(refresh, indexed, move, coordinates, prior) {
  const published = publishNamedPlan(refresh, indexed, move, coordinates, prior?.verify);
  if (prior && !published) {
    prior.verify();
    return prior;
  }
  prior?.verifyCoordinates();
  const authority = bindNamedPilotAuthority(
    refresh.paths.root,
    undefined,
    coordinates,
    refresh.envelope,
    published,
  );
  prior?.verifyCoordinates();
  if (!isDeepStrictEqual(authority.sources, refresh.next.sources)) throw Error("REVOKED");
  return authority;
}

async function refreshNamed(coordinates, root, adapters, move, signal, envelope, expected) {
  signal?.throwIfAborted();
  const bootstrap =
    envelope !== undefined && expected === undefined
      ? prepareNamedBootstrap(root, coordinates, envelope)
      : undefined;
  let prior =
    expected === undefined
      ? undefined
      : bindNamedPilotAuthority(root, expected, coordinates, envelope);
  let view, authority;
  try {
    const refresh = prepareNamedRefresh(
      root,
      move,
      coordinates,
      envelope,
      (bootstrap ?? prior)?.sources,
    );
    const { paths, plan, observed } = refresh;
    requireAdapters(plan.sources, adapters);
    (bootstrap ?? prior)?.verify();
    const onCreate =
      bootstrap &&
      ((stat) => {
        prior = bootstrap.bindCreated(stat);
        return () => {
          prior.checkCoordinates();
          unchanged(stat, lstatSync(paths.db, { bigint: true }));
        };
      });
    view = openNamedWriter(
      paths,
      coordinates,
      adapters,
      observed,
      envelope === undefined ? !paths.exists : Boolean(bootstrap),
      envelope,
      { onCreate, authority: prior },
    );
    prior?.verify();
    const indexed = view.indexedSources();
    authority = publishRefreshAuthority(refresh, indexed, move, coordinates, prior);
    const changes = await writeCandidatePlan(
      coordinates,
      paths,
      plan,
      observed,
      view,
      indexed,
      authority,
      adapters,
      signal,
    );
    const summary = view.current(plan).summary;
    observed.verify();
    authority.verify();
    return { changes, summary };
  } finally {
    prior?.close();
    authority?.close();
    view?.close();
  }
}

async function writeCandidatePlan(
  coordinates,
  paths,
  plan,
  observed,
  view,
  indexed,
  authority,
  adapters,
  signal,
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

function bindOwnerAuthority(root, coordinates, envelope, expected) {
  if (envelope !== undefined && expected === undefined) throw Error("REVOKED");
  return bindNamedPilotAuthority(root, expected, coordinates, envelope);
}

function selectedRefreshReads(root, coordinates, authority, requested) {
  if (authority.envelope === undefined) return bindSelectedNamedReads(root, coordinates);
  const observed = observeNamed(
    root,
    coordinates,
    bindPracticalEnvelope(root, authority.scope, authority.envelope),
  );
  authority.verify();
  if (requested.some((path) => !observed.files.has(path))) return null;
  return { ...observed, stat: (path) => observed.files.get(path)?.stat };
}

async function refreshSelected(
  coordinates,
  root,
  pathsRequested,
  adapters,
  signal,
  envelope,
  expected,
) {
  signal?.throwIfAborted();
  if (!validPaths(pathsRequested, coordinates)) throw Error("invalid-refresh-hints");
  const required = reconciliationRequired();
  const authority = bindOwnerAuthority(root, coordinates, envelope, expected);
  let view;
  try {
    const paths = pilotPaths(root);
    const byPath = new Map(authority.sources.map(({ id, pathKey }) => [pathKey, id]));
    if (pathsRequested.some((path) => !byPath.has(path))) return required;
    const selected = selectedRefreshReads(paths.sources, coordinates, authority, pathsRequested);
    if (!selected) return required;
    view = openNamedWriter(paths, coordinates, adapters, selected, false, envelope, { authority });
    authority.verify();
    const indexed = view.indexedSources();
    if (
      indexed.length !== byPath.size ||
      indexed.some(
        (row) =>
          byPath.get(row.pathKey) !== row.id ||
          (row.outcome === "pending" && !pathsRequested.includes(row.pathKey)),
      )
    )
      return required;
    if (coordinates === PRACTICAL_COORDINATES)
      requireAdapters(
        indexed.filter((row) => pathsRequested.includes(row.pathKey)),
        adapters,
      );
    const files = new Map();
    try {
      for (const path of pathsRequested) {
        const captured = selected.files?.get(path);
        files.set(
          path,
          captured ?? { revision: selected.read.digest(path), stat: selected.stat(path) },
        );
      }
    } catch (error) {
      if (error.code === "ENOENT") return required;
      throw error;
    }
    const plan = {
      sources: indexed.map(({ id, pathKey, profile, revision }) => ({
        id,
        pathKey,
        profile,
        revision: files.get(pathKey)?.revision ?? revision,
      })),
      excluded: 0,
    };
    const changes = await writeCandidatePlan(
      coordinates,
      paths,
      plan,
      { ...selected, files },
      view,
      indexed,
      authority,
      adapters,
      signal,
    );
    selected.verify();
    authority.verify();
    return {
      ...required,
      status: "updated",
      changes: {
        processed: changes.processed,
        unchanged: pathsRequested.length - changes.processed,
      },
    };
  } finally {
    view?.close();
    authority.close();
  }
}

// A retained reader amortizes the committed proof until its physical authority retires.
function openOwnerReader(root, coordinates, verified, expected, envelope) {
  const authority = bindOwnerAuthority(root, coordinates, envelope, expected);
  let view;
  function close() {
    view?.close();
    view = undefined;
    authority.close();
  }
  try {
    const before = pilotIndexStamp(root);
    const { db, sources } = pilotPaths(root);
    const practical = coordinates === PRACTICAL_COORDINATES;
    if (practical)
      view = readPracticalNamedView(
        db,
        authority.scope,
        bindPracticalEnvelope(db, authority.scope, authority.envelope),
      );
    else
      view = verified
        ? readAdmittedNamedCandidates(db, authority.scope, coordinates, authority.sources)
        : readCandidateMixedView(db, authority.scope);
    const stamp = pilotIndexStamp(root);
    verifyIndexOpen(before, stamp);
    const verify = () => {
      authority.verify();
      verifyIndexStamp(stamp, pilotIndexStamp(root));
    };
    const catalog = authority.sources;
    const admission = new Map(catalog.map(({ id, pathKey }) => [id, pathKey]));
    function guarded(work) {
      try {
        verify();
        const result = work();
        verify();
        return result;
      } catch (error) {
        close();
        throw error;
      }
    }
    function search(query, mode = "strict", withSpan = false) {
      if (!validSearch(query) || !["strict", "verified"].includes(mode))
        throw Error("invalid-query");
      return guarded(() => {
        if (mode === "verified") {
          const selected = bindSelectedNamedReads(sources, coordinates);
          const result = practical
            ? view.verifiedCandidates(admission, query, selected.read, selected.verify, withSpan)
            : view.search(query, selected.read, selected.verify);
          return {
            basis: "verified-index-candidates",
            corpusFreshness: "unverified",
            completeWithinPlan: false,
            ...result,
          };
        }
        const observed = observeNamed(
          sources,
          coordinates,
          bindPracticalEnvelope(sources, authority.scope, authority.envelope),
        );
        const result = view.current(currentPlan(catalog, observed, coordinates), query, withSpan);
        observed.verify();
        return result;
      });
    }
    return {
      search,
      resolve: (ref, project = markdownEditorTarget) =>
        guarded(() => resolveNamedOriginal(view, catalog, sources, coordinates, ref, project)),
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}

export const openPracticalNamedReader = (root, expected, envelope) =>
  openOwnerReader(root, PRACTICAL_COORDINATES, false, expected, envelope);

export function searchCandidateNamedMixed(root, query, mode = "strict") {
  const reader = openOwnerReader(root, coordinates, mode === "verified");
  try {
    return reader.search(query, mode);
  } finally {
    reader.close();
  }
}

export function resolveCandidateOriginal(root, reference, project = markdownEditorTarget) {
  if (!validCandidateMixedReference(reference)) throw Error("invalid-evidence-reference");
  const reader = openOwnerReader(root, coordinates, false);
  try {
    return reader.resolve(reference, project);
  } finally {
    reader.close();
  }
}

function resolveNamedOriginal(view, catalog, sources, coordinates, reference, project) {
  if (coordinates === PRACTICAL_COORDINATES) reference = checkedReference(reference, coordinates);
  const entry = catalog.find(({ id }) => id === reference?.sourceId);
  if (!entry || coordinates.profile(entry.pathKey) !== (reference.profile ?? MD_PROFILE))
    throw Error("evidence-unavailable");
  const selected = bindSelectedNamedReads(sources, coordinates);
  let bytes;
  const read = (path, max) => {
    if (path !== entry.pathKey) throw Error("evidence-unavailable");
    bytes = selected.read(path, max);
    return bytes;
  };
  read.digest = (path) => {
    if (path !== entry.pathKey) throw Error("evidence-unavailable");
    return selected.read.digest(path);
  };
  const hit = view.resolve(reference, read);
  selected.verify();
  if (hit.sourcePath !== entry.pathKey) throw Error("evidence-unavailable");
  const path = entry.pathKey;
  if (!hit.profile) return { hit, original: project(path, bytes, hit) };
  const { profile, locator, label, excerpt } = hit;
  if (profile === MD_SCALE_PROFILE)
    return { hit, original: { ...project(path, bytes, hit), profile } };
  const original =
    profile === DOCX_SCALE_PROFILE
      ? { path, profile, locator, label, excerpt }
      : { path, profile, locator };
  return { hit, original };
}
export function resolveCandidatePdf(root, reference, expectedHit, signal) {
  signal?.throwIfAborted();
  if (reference?.profile !== BATCHED_PDF_PROFILE) throw Error("invalid-evidence-reference");
  const resolved = resolveCandidateOriginal(root, reference);
  signal?.throwIfAborted();
  if (!isDeepStrictEqual(resolved.hit, expectedHit)) throw Error("evidence-unavailable");
  return resolved;
}
