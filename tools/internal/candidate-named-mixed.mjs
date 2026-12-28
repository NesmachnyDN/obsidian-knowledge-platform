import { lstatSync } from "node:fs";
import { maintainRestrictedWorker, openRestrictedWorkerReader } from "./restricted-owner.mjs";
import { leasedRestrictedOperation } from "./restricted-lease.mjs";
import {
  COPIED_CORPUS_PROFILE,
  CANDIDATE_MIXED_COORDINATES,
  PRACTICAL_COORDINATES,
  SCALE_MARKDOWN_COORDINATES,
  bindPracticalEnvelope,
} from "../../core/source-coordinates.mjs";
import {
  BATCHED_PDF_PROFILE,
  DOCX_PROFILE,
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
import { validCandidateMixedReference } from "../../core/original-reference.mjs";
import { isDeepStrictEqual } from "node:util";
import { bindNamedPilotAuthority, prepareNamedBootstrap } from "./named-pilot-authority.mjs";
import {
  bindOriginalExtractor,
  currentPlan,
  finishNamedRefresh,
  prepareNamedRefresh,
  publishNamedPlan,
  restrictedPublicationFence,
  writeCandidatePlan,
  selectedRefreshReads,
  captureSelectedFiles,
  selectionNeedsReconciliation,
  selectedReads,
} from "./named-pilot-reconcile.mjs";
import { openBatchedPdfIndex } from "./batched-pdf-index.mjs";
import { unchanged, inventoryStamp } from "../fixture-inventory.mjs";
import { observeNamed } from "../markdown-inventory.mjs";
import { resolveNamedOriginal } from "./current-original.mjs";
import {
  pilotPaths,
  pilotIndexStamp,
  verifyIndexOpen,
  verifyIndexStamp,
} from "./named-pilot-paths.mjs";
import { markdownEditorTarget } from "./markdown-editor-target.mjs";
import { reconciliationRequired, validPaths } from "./markdown-maintenance-protocol.mjs";
import { validSearch } from "../fixture-child-protocol.mjs";
import {
  reconcileRestricted,
  refreshRestrictedSelection,
  checkStorageHeadroom,
} from "./restricted-reconcile.mjs";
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
export const writeCopiedCorpus = (root, token, paths, signal, adapters, discoverCopied) =>
  practicalWrite(maintainRestrictedWorker, root, token, paths, signal, adapters, discoverCopied);
export const maintainRestrictedMarkdown = (root, token, paths, signal) =>
  practicalWrite(maintainRestrictedWorker, root, token, paths, signal);
export const refreshPracticalNamedMixed = (root, adapters, move, signal, envelope, expected) =>
  practicalWrite(refreshNamed, root, adapters, move, signal, envelope, expected);
export function refreshRestrictedPracticalMarkdown(root, expected, signal) {
  if (expected === undefined) throw Error("REVOKED");
  return practicalWrite(
    leasedRestrictedOperation(refreshNamed, expected),
    root,
    undefined,
    undefined,
    signal,
    undefined,
    expected,
    MD_SCALE_PROFILE,
  );
}
export const refreshSelectedPracticalMixed = (root, paths, adapters, signal, envelope, expected) =>
  practicalWrite(refreshSelected, root, paths, adapters, signal, envelope, expected);
export function refreshSelectedRestrictedPracticalMarkdown(root, paths, expected, signal) {
  if (expected === undefined) throw Error("REVOKED");
  return practicalWrite(
    leasedRestrictedOperation(refreshSelected, expected),
    root,
    paths,
    undefined,
    signal,
    undefined,
    expected,
    MD_SCALE_PROFILE,
  );
}
export const refreshCandidateNamedMixed = (...args) => refreshNamed(coordinates, ...args);
export const refreshSelectedCandidateMixed = (...args) => refreshSelected(coordinates, ...args);
function openNamedWriter(
  paths,
  coordinates,
  adapters,
  observed,
  create = false,
  envelope,
  { onCreate, authority, verifyWrite } = {},
) {
  if (coordinates !== PRACTICAL_COORDINATES)
    return persistentCandidateMixedView(paths.db, "public", {
      create,
      docxExtractor: adapters?.docxExtractor,
    });
  const lookup = (key) => observed.original(key, coordinates.maxBytes(key));
  return persistentPracticalView(paths.db, paths.scope, {
    create,
    onCreate,
    verifyOpen: authority?.checkCoordinates,
    verifyWrite,
    envelope: bindPracticalEnvelope(paths.db, paths.scope, envelope),
    pdfExtractor: bindOriginalExtractor(adapters?.batchedPdfExtractor, lookup),
    docxExtractor: bindOriginalExtractor(adapters?.docxExtractor, lookup),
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
function publishRefreshAuthority(refresh, indexed, move, coordinates, prior, profile) {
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
    profile,
  );
  prior?.verifyCoordinates();
  if (!isDeepStrictEqual(authority.sources, refresh.next.sources)) throw Error("REVOKED");
  return authority;
}
function preparePublication(refresh, view, move, coordinates, prior, profile) {
  if (profile === MD_SCALE_PROFILE) checkStorageHeadroom(refresh.paths.root);
  const indexed = profile === MD_SCALE_PROFILE ? undefined : view.indexedSources();
  const authority = publishRefreshAuthority(refresh, indexed, move, coordinates, prior, profile);
  return { indexed, authority };
}
async function refreshNamed(
  coordinates,
  root,
  adapters,
  move,
  signal,
  envelope,
  expected,
  profile,
  verifyLease,
) {
  signal?.throwIfAborted();
  const bootstrap =
    envelope !== undefined && expected === undefined
      ? prepareNamedBootstrap(root, coordinates, envelope)
      : undefined;
  let prior =
    expected === undefined
      ? undefined
      : bindNamedPilotAuthority(root, expected, coordinates, envelope, undefined, profile);
  let view, authority;
  try {
    const refresh = prepareNamedRefresh(
      root,
      move,
      coordinates,
      envelope,
      (bootstrap ?? prior)?.sources,
      profile,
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
    const verifyWrite = restrictedPublicationFence(
      profile,
      prior,
      () => authority,
      observed,
      checkStorageHeadroom,
      verifyLease,
    );
    view = openNamedWriter(
      paths,
      coordinates,
      adapters,
      observed,
      envelope === undefined ? !paths.exists : Boolean(bootstrap),
      envelope,
      { onCreate, authority: prior, verifyWrite },
    );
    prior?.verify();
    const publication = preparePublication(refresh, view, move, coordinates, prior, profile);
    authority = publication.authority;
    return await finishRefresh(refresh, view, publication.indexed, authority, adapters, signal);
  } finally {
    prior?.close();
    authority?.close();
    view?.close();
  }
}

async function finishRefresh(refresh, view, indexed, authority, adapters, signal) {
  const { paths, plan, observed } = refresh;
  if (authority.profile === MD_SCALE_PROFILE)
    return await reconcileRestricted(view, plan, observed, authority, signal);
  const changes = await writeCandidatePlan(
    refresh.catalogCoordinates,
    paths,
    plan,
    observed,
    view,
    indexed,
    authority,
    adapters,
    signal,
    openBatchedPdfIndex,
  );
  return finishNamedRefresh(view, plan, observed, authority, changes);
}

function bindOwnerAuthority(root, coordinates, envelope, expected, profile) {
  if ((envelope !== undefined || profile !== undefined) && expected === undefined)
    throw Error("REVOKED");
  return bindNamedPilotAuthority(root, expected, coordinates, envelope, undefined, profile);
}

async function refreshSelected(
  coordinates,
  root,
  pathsRequested,
  adapters,
  signal,
  envelope,
  expected,
  profile,
  verifyLease,
) {
  signal?.throwIfAborted();
  if (
    !validPaths(
      pathsRequested,
      profile === MD_SCALE_PROFILE ? SCALE_MARKDOWN_COORDINATES : coordinates,
    )
  )
    throw Error("invalid-refresh-hints");
  const required = reconciliationRequired();
  const authority = bindOwnerAuthority(root, coordinates, envelope, expected, profile);
  let view;
  try {
    const paths = pilotPaths(root, profile);
    const byPath = new Map(authority.sources.map(({ id, pathKey }) => [pathKey, id]));
    if (pathsRequested.some((path) => !byPath.has(path))) return required;
    const selected = selectedRefreshReads(paths, coordinates, authority, pathsRequested);
    if (!selected) return required;
    const verifyWrite = restrictedPublicationFence(
      profile,
      authority,
      () => undefined,
      selected,
      checkStorageHeadroom,
      verifyLease,
    );
    view = openNamedWriter(paths, coordinates, adapters, selected, false, envelope, {
      authority,
      verifyWrite,
    });
    authority.verify();
    if (profile === MD_SCALE_PROFILE)
      return await refreshRestrictedSelection(
        view,
        byPath,
        pathsRequested,
        selected,
        authority,
        signal,
      );
    const indexed = view.indexedSources();
    if (
      selectionNeedsReconciliation(
        indexed,
        byPath,
        new Set(pathsRequested.map((path) => byPath.get(path))),
      )
    )
      return required;
    if (coordinates === PRACTICAL_COORDINATES)
      requireAdapters(
        indexed.filter((row) => pathsRequested.includes(row.pathKey)),
        adapters,
      );
    const files = captureSelectedFiles(selected, pathsRequested, Boolean(paths.grant));
    if (!files) return required;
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
      openBatchedPdfIndex,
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

function openOwnerReader(root, coordinates, verified, expected, envelope, profile, worker) {
  const authority =
    worker?.prior ?? bindOwnerAuthority(root, coordinates, envelope, expected, profile);
  let view = worker?.view;
  function close() {
    view?.close();
    view = undefined;
    authority.close();
  }
  try {
    const before = worker?.before ?? pilotIndexStamp(root, profile);
    const paths = pilotPaths(root, profile);
    const { db, sources } = paths;
    const practical = coordinates === PRACTICAL_COORDINATES;
    if (!worker && practical)
      view = readPracticalNamedView(
        db,
        authority.scope,
        bindPracticalEnvelope(db, authority.scope, authority.envelope),
      );
    else if (!worker)
      view = verified
        ? readAdmittedNamedCandidates(db, authority.scope, coordinates, authority.sources)
        : readCandidateMixedView(db, authority.scope);
    const stamp = pilotIndexStamp(root, profile);
    verifyIndexOpen(before, stamp);
    const verify = () => {
      authority.verify();
      verifyIndexStamp(stamp, pilotIndexStamp(root, profile));
    };
    const catalog = authority.sources;
    const admission = worker?.proof ?? new Map(catalog.map(({ id, pathKey }) => [id, pathKey]));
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
    function search(
      query,
      mode = worker || profile === MD_SCALE_PROFILE ? "verified" : "strict",
      withSpan = false,
    ) {
      if (
        !validSearch(query, profile === COPIED_CORPUS_PROFILE) ||
        !["strict", "verified"].includes(mode) ||
        ((worker || profile === MD_SCALE_PROFILE) && mode !== "verified")
      )
        throw Error("invalid-query");
      return guarded(() => {
        if (mode === "verified") {
          const selected = selectedReads(paths, coordinates);
          const result = practical
            ? view.verifiedCandidates(admission, query, selected.read, selected.verify, withSpan)
            : view.search(query, selected.read, selected.verify);
          return {
            basis: "verified-index-candidates",
            corpusFreshness: "unverified",
            completeWithinPlan: false,
            ...result,
            ...(profile === COPIED_CORPUS_PROFILE && withSpan
              ? {
                  originalStamps: result.hits.map((hit) =>
                    inventoryStamp(selected.files.get(hit.sourcePath).stat),
                  ),
                }
              : {}),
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
        guarded(() =>
          resolveNamedOriginal(view, catalog ?? admission, paths, coordinates, ref, project),
        ),
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
export const openPracticalNamedReader = (root, expected, envelope) =>
  openOwnerReader(root, PRACTICAL_COORDINATES, false, expected, envelope);
export function copiedCorpusReader(root, token) {
  const profile = COPIED_CORPUS_PROFILE;
  const worker = openRestrictedWorkerReader(root, token, profile);
  return {
    grant: worker.prior,
    reader: openOwnerReader(root, PRACTICAL_COORDINATES, true, token, undefined, profile, worker),
  };
}
export function openRestrictedPracticalMarkdownReader(root, expected, fixedWorker = false) {
  const worker = fixedWorker ? openRestrictedWorkerReader(root, expected) : undefined;
  const profile = MD_SCALE_PROFILE;
  return openOwnerReader(root, PRACTICAL_COORDINATES, true, expected, undefined, profile, worker);
}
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
export function resolveCandidatePdf(root, reference, expectedHit, signal) {
  signal?.throwIfAborted();
  if (reference?.profile !== BATCHED_PDF_PROFILE) throw Error("invalid-evidence-reference");
  const resolved = resolveCandidateOriginal(root, reference);
  signal?.throwIfAborted();
  if (!isDeepStrictEqual(resolved.hit, expectedHit)) throw Error("evidence-unavailable");
  return resolved;
}
