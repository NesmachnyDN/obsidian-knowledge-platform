// Inactive synthetic candidate. The owner must establish exclusive writer ownership
// and complete outer native retirement before acknowledging maintenance.
import { join } from "node:path";
import {
  CANDIDATE_MIXED_COORDINATES,
  CANDIDATE_CORPUS_BYTES,
} from "../../core/source-coordinates.mjs";
import { BATCHED_PDF_PROFILE, DOCX_PROFILE, MD_PROFILE } from "../../core/extraction-profile.mjs";
import {
  persistentCandidateMixedView,
  readCandidateMixedView,
  readAdmittedNamedCandidates,
} from "../../core/fixture-lifecycle.mjs";
import { validCandidateMixedReference } from "../../core/original-reference.mjs";
import { isDeepStrictEqual } from "node:util";
import { bindNamedPilotAuthority } from "./named-pilot-authority.mjs";
import {
  currentPlan,
  prepareNamedRefresh,
  publishNamedPlan,
  reconcileCandidateIndex,
} from "./named-pilot-reconcile.mjs";
import { openBatchedPdfIndex } from "./batched-pdf-index.mjs";
import { observeCandidateMixed, bindSelectedNamedReads } from "../markdown-inventory.mjs";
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

export async function refreshCandidateNamedMixed(root, adapters, move, signal) {
  signal?.throwIfAborted();
  const refresh = prepareNamedRefresh(root, move, coordinates);
  const { paths, plan, observed } = refresh;
  if (
    plan.sources.some(
      ({ profile }) =>
        (profile === BATCHED_PDF_PROFILE && typeof adapters?.batchedPdfExtractor !== "function") ||
        (profile === DOCX_PROFILE && typeof adapters?.docxExtractor !== "function"),
    )
  )
    throw Error("unavailable-extraction-profile");
  const view = persistentCandidateMixedView(paths.db, "public", {
    create: !paths.exists,
    docxExtractor: adapters?.docxExtractor,
  });
  let authority;
  try {
    const indexed = view.indexedSources();
    publishNamedPlan(refresh, indexed, move, coordinates);
    authority = bindNamedPilotAuthority(root, undefined, coordinates);
    const changes = await writeCandidatePlan(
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
    authority?.close();
    view.close();
  }
}

async function writeCandidatePlan(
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

export async function refreshSelectedCandidateMixed(root, pathsRequested, adapters, signal) {
  if (!validPaths(pathsRequested, coordinates)) throw Error("invalid-refresh-hints");
  const required = reconciliationRequired();
  const authority = bindNamedPilotAuthority(root, undefined, coordinates);
  let view;
  try {
    const paths = pilotPaths(root);
    const byPath = new Map(authority.sources.map(({ id, pathKey }) => [pathKey, id]));
    if (pathsRequested.some((path) => !byPath.has(path))) return required;
    const selected = bindSelectedNamedReads(paths.sources, coordinates);
    view = persistentCandidateMixedView(paths.db, "public", {
      docxExtractor: adapters?.docxExtractor,
    });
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
    const files = new Map();
    try {
      for (const path of pathsRequested) {
        const revision = selected.read.digest(path);
        files.set(path, { revision, stat: selected.stat(path) });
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
      paths,
      plan,
      { ...selected, files },
      view,
      indexed,
      authority,
      adapters,
      signal,
    );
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

// Scope, catalogue identity and committed v6 schema are fixed by the owner.
function withCandidateReader(root, consume, verified = false) {
  const authority = bindNamedPilotAuthority(root, undefined, coordinates);
  const before = pilotIndexStamp(root);
  const { db, sources } = pilotPaths(root);
  let view;
  try {
    view = verified
      ? readAdmittedNamedCandidates(db, authority.scope, coordinates, authority.sources)
      : readCandidateMixedView(db, authority.scope);
    const stamp = pilotIndexStamp(root);
    verifyIndexOpen(before, stamp);
    const verify = () => {
      authority.verify();
      verifyIndexStamp(stamp, pilotIndexStamp(root));
    };
    const result = consume(view, authority.sources, sources, verify);
    verify();
    return result;
  } finally {
    view?.close();
    authority.close();
  }
}

export function searchCandidateNamedMixed(root, query, mode = "strict") {
  if (!validSearch(query) || !["strict", "verified"].includes(mode)) throw Error("invalid-query");
  return withCandidateReader(
    root,
    (view, catalog, sources, verify) => {
      if (mode === "verified") {
        const selected = bindSelectedNamedReads(sources, coordinates);
        return {
          basis: "verified-index-candidates",
          corpusFreshness: "unverified",
          completeWithinPlan: false,
          ...view.search(query, selected.read, () => {
            selected.verify();
            verify();
          }),
        };
      }
      const observed = observeCandidateMixed(sources);
      const result = view.current(currentPlan(catalog, observed, coordinates), query);
      observed.verify();
      return result;
    },
    mode === "verified",
  );
}

// Selected original resolution, using the same scope and physical-index fence.
export function resolveCandidateOriginal(root, reference, project = markdownEditorTarget) {
  if (!validCandidateMixedReference(reference)) throw Error("invalid-evidence-reference");
  return withCandidateReader(root, (view, catalog, sources) => {
    const entry = catalog.find(({ id }) => id === reference.sourceId);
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
    return {
      hit,
      original: hit.profile
        ? { path: entry.pathKey, profile: hit.profile, locator: hit.locator }
        : project(entry.pathKey, bytes, hit),
    };
  });
}
export function resolveCandidatePdf(root, reference, expectedHit, signal) {
  signal?.throwIfAborted();
  if (reference?.profile !== BATCHED_PDF_PROFILE) throw Error("invalid-evidence-reference");
  const resolved = resolveCandidateOriginal(root, reference);
  signal?.throwIfAborted();
  if (!isDeepStrictEqual(resolved.hit, expectedHit)) throw Error("evidence-unavailable");
  return resolved;
}
