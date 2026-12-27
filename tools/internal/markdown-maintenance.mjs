import { MD_SCALE_PROFILE } from "../../core/extraction-profile.mjs";
import { ordinaryRoot } from "./ordinary-grant.mjs";
import { mixedWriterMode } from "./mixed-pilot-mode.mjs";
import { spawnOwnedWorker } from "./owned-reader-launch.mjs";
import { admitPortableWorker, checkPortableWorker } from "./portable-worker.mjs";
import { fileURLToPath } from "node:url";
import {
  bindNamedPilotAuthority,
  bindNamedPilotAuthorityAsync,
  bindRestrictedAuthorityAsync,
} from "./named-pilot-authority.mjs";
import {
  MARKDOWN_COORDINATES,
  SCALE_MARKDOWN_COORDINATES,
  PERF_STORAGE_ENVELOPE,
  PRACTICAL_COORDINATES,
  MIXED_COORDINATES,
  CANDIDATE_MIXED_COORDINATES,
} from "../../core/source-coordinates.mjs";
import {
  supportedRuntime,
  validMarkdownPilotRoot,
  sizeWithin,
  MAX_REQUEST_BYTES,
} from "../fixture-child-protocol.mjs";
import { ownMaintenanceChild } from "./markdown-maintenance-child.mjs";
import {
  reconciliationRequired,
  isReconciliationRequired,
  RESTRICTED_HARD_DEADLINE_MS,
  validMaintenanceOutcomes,
  validPaths,
  validToken,
} from "./markdown-maintenance-protocol.mjs";

const worker = fileURLToPath(new URL("../markdown-maintenance-worker.mjs", import.meta.url));
const owners = new Set();

// Standalone synthetic owner only. Authority checks and successful rebind remain
// synchronous; canonical source observation, extraction and writes run in a child.
export function bindMarkdownMaintenance(root) {
  if (!supportedRuntime()) throw Error("INCOMPATIBLE");
  return bindMaintenance(root, MARKDOWN_COORDINATES, () =>
    spawnOwnedWorker(process.execPath, worker, root, [], {}),
  );
}

// The trusted owner supplies a fixed, already-admitted mixed child factory
// (including its native execution/descendant retirement boundary). No path,
// command or adapter arrives from a frame or renderer. The same owner slot
// and child lifecycle are used for both modes.
export function bindNamedMixedMaintenance(root, start) {
  if (typeof start !== "function") throw Error("BAD_REQUEST");
  if (!supportedRuntime()) throw Error("INCOMPATIBLE");
  return bindMaintenance(root, MIXED_COORDINATES, start);
}

// Same owner map and process-retirement contract as the standalone path.
export async function bindPortableMarkdownMaintenance(root, ticket) {
  checkPortableWorker(ticket, root);
  const { operations } = await reservePortableOwner(root, () => ticket);
  return operations;
}

// The same writer slot is held before executable admission starts. A pending
// old activation cannot be overtaken by a replacement on the same root.
export async function preparePortableMarkdownMaintenance(root, vault, profile) {
  if (profile !== undefined && (profile !== MD_SCALE_PROFILE || vault === undefined))
    throw Error("BAD_REQUEST");
  if (vault !== undefined)
    return reservePortableOwner(root, () => admitPortableWorker(root, vault), {
      vault,
      coordinates: profile === MD_SCALE_PROFILE ? SCALE_MARKDOWN_COORDINATES : MARKDOWN_COORDINATES,
    });
  if (!validMarkdownPilotRoot(root)) throw Error("BAD_REQUEST");
  return reservePortableOwner(root, () => admitPortableWorker(root));
}

// Only a trusted, already-admitted factory may supply the mixed child.
// The fixed packaged Node identity is checked before each factory invocation;
// native containment and descendant retirement remain the factory's contract.
export async function preparePortableNamedMixedMaintenance(
  root,
  start,
  candidate = false,
  expected,
) {
  if (!validMarkdownPilotRoot(root) || typeof start !== "function") throw Error("BAD_REQUEST");
  const mode = mixedWriterMode(candidate);
  if (mode === PERF_STORAGE_ENVELOPE ? !validToken(expected) : expected !== undefined)
    throw Error("BAD_REQUEST");
  return reservePortableOwner(root, () => admitPortableWorker(root), {
    coordinates:
      mode === "candidate-v8" || mode === PERF_STORAGE_ENVELOPE
        ? PRACTICAL_COORDINATES
        : mode
          ? CANDIDATE_MIXED_COORDINATES
          : MIXED_COORDINATES,
    start,
    envelope: mode === PERF_STORAGE_ENVELOPE ? mode : undefined,
    expected,
  });
}

function launchPortableMarkdown(executable, root, coordinates) {
  const mode = restrictedProfile(coordinates) ? "ordinary-practical-markdown" : "ordinary";
  const env = restrictedProfile(coordinates) ? { TMPDIR: root, SQLITE_TMPDIR: root } : {};
  return spawnOwnedWorker(executable, worker, root, ordinaryRoot(root) ? [mode] : [], env);
}

function restrictedProfile(coordinates) {
  return coordinates === SCALE_MARKDOWN_COORDINATES ? MD_SCALE_PROFILE : undefined;
}

async function reservePortableOwner(
  root,
  admit,
  {
    coordinates = MARKDOWN_COORDINATES,
    start = (executable, path) => launchPortableMarkdown(executable, path, coordinates),
    envelope,
    expected,
    vault,
  } = {},
) {
  reserveOwner(root);
  let authority;
  try {
    const ticket = await admit();
    checkPortableWorker(ticket, root);
    authority = restrictedProfile(coordinates)
      ? await bindRestrictedAuthorityAsync(root, expected)
      : await bindNamedPilotAuthorityAsync(
          root,
          expected,
          authorityCoordinates(coordinates),
          envelope,
        );
    checkPortableWorker(ticket, root);
    if (authority.vault !== vault) throw Error("REVOKED");
    const operations = ownedMaintenance(
      root,
      coordinates,
      () => start(checkPortableWorker(ticket, root), root),
      authority,
      true,
    );
    return { ticket, operations };
  } catch (error) {
    authority?.close();
    owners.delete(root);
    throw error;
  }
}

function authorityCoordinates(coordinates) {
  if (restrictedProfile(coordinates)) return PRACTICAL_COORDINATES;
  return coordinates === CANDIDATE_MIXED_COORDINATES || coordinates === PRACTICAL_COORDINATES
    ? coordinates
    : coordinates === MIXED_COORDINATES;
}

function reserveOwner(root) {
  if (owners.has(root)) throw Error("BUSY");
  owners.add(root);
}

function bindMaintenance(root, coordinates, start) {
  if (!validMarkdownPilotRoot(root)) throw Error("BAD_REQUEST");
  reserveOwner(root);
  try {
    const authority = bindNamedPilotAuthority(root, undefined, authorityCoordinates(coordinates));
    return ownedMaintenance(root, coordinates, start, authority);
  } catch (error) {
    owners.delete(root);
    throw error;
  }
}

function maintenanceMode(coordinates) {
  const profile = restrictedProfile(coordinates);
  const authorityMode = authorityCoordinates(coordinates);
  const extended =
    authorityMode === PRACTICAL_COORDINATES || coordinates === CANDIDATE_MIXED_COORDINATES;
  const flags = profile
    ? { profile }
    : coordinates === MARKDOWN_COORDINATES
      ? {}
      : { mixed: true, ...(coordinates === PRACTICAL_COORDINATES ? { practical: true } : {}) };
  const timeoutMs = profile ? RESTRICTED_HARD_DEADLINE_MS : extended ? 240_000 : 60_000;
  return { profile, authorityMode, flags, timeoutMs };
}

function nextMaintenanceAuthority(root, reply, profile, asyncAuthority, authorityMode, authority) {
  return profile
    ? bindRestrictedAuthorityAsync(root, reply.token)
    : asyncAuthority
      ? bindNamedPilotAuthorityAsync(root, reply.token, authorityMode, authority.envelope)
      : bindNamedPilotAuthority(root, reply.token, authorityMode, authority.envelope);
}

function verifyMaintenanceOutcome(next, result, profile) {
  if (profile === MD_SCALE_PROFILE && isReconciliationRequired(result)) return;
  if (
    next.vault !== undefined &&
    !validMaintenanceOutcomes(result?.outcomes, next.count ?? next.sources.length, profile)
  )
    throw Error("BAD_RESPONSE");
}

function ownedMaintenance(root, coordinates, start, authority, asyncAuthority = false) {
  const { profile, authorityMode, flags, timeoutMs } = maintenanceMode(coordinates);
  let active,
    checking,
    closed = false,
    closing;
  function verify() {
    if (closed) throw Error("CLOSED");
    authority.verify();
  }
  async function verifyAsync() {
    if (closed) throw Error("CLOSED");
    if (checking) throw Error("BUSY");
    const task = authority.verifyAsync();
    checking = task;
    try {
      await task;
      if (closed) throw Error("CLOSED");
      return authority.token;
    } finally {
      checking = undefined;
    }
  }
  async function run(op, paths, current = () => true) {
    if (active || checking) throw Error("BUSY");
    if (!asyncAuthority) verify();
    else if (closed) throw Error("CLOSED");
    if (op === "selected" && !validPaths(paths, coordinates)) throw Error("BAD_REQUEST");
    const request = {
      op,
      token: authority.token,
      ...(op === "selected" ? { paths: [...paths] } : {}),
    };
    // Reserve before the asynchronous verification or injected factory: either
    // can interleave with a new request or close.
    const settled = Promise.withResolvers();
    const operation = { done: settled.promise, child: undefined };
    active = operation;
    try {
      if (asyncAuthority) {
        await verifyAsync();
        if (!current()) throw Error("REVOKED");
      }
      if (!sizeWithin(request, MAX_REQUEST_BYTES)) return reconciliationRequired();
      return await execute(op, request, operation, current);
    } finally {
      active = undefined;
      settled.resolve();
    }
  }
  // A trusted factory may reenter the composed owner's close synchronously.
  // Recheck currency after it returns, but always adopt and retire its child,
  // even when a caller-supplied predicate throws.
  function dispatchAllowed(current) {
    try {
      return !closed && (!asyncAuthority || current() === true) && !closed;
    } catch {
      return false;
    }
  }
  async function execute(op, request, operation, current) {
    try {
      if (closed) throw Error("CLOSED");
      const child = start();
      operation.child = ownMaintenanceChild(child, request, {
        cancelled: !dispatchAllowed(current),
        ordinary: authority.vault !== undefined,
        profile,
        timeoutMs,
      });
      if (closed) operation.child.cancel();
      const reply = await operation.child.done;
      if (closed) throw Error("CLOSED");
      if (op === "selected") {
        if (asyncAuthority) await verifyAsync();
        else authority.verify();
      } else {
        authority.verifyCoordinates();
        let next = nextMaintenanceAuthority(
          root,
          reply,
          profile,
          asyncAuthority,
          authorityMode,
          authority,
        );
        if (profile || asyncAuthority) next = await next;
        try {
          if (closed) throw Error("CLOSED");
          authority.verifyCoordinates();
          verifyMaintenanceOutcome(next, reply.result, profile);
        } catch (error) {
          next.close();
          throw error;
        }
        authority.close();
        authority = next;
      }
      return reply.result;
    } catch {
      closed = true;
      authority.close();
      throw Error("MAINTENANCE_FAILED");
    }
  }
  return {
    ...flags,
    sourceRoot: authority.sourceRoot,
    ...(authority.vault
      ? {
          vault: authority.vault,
          subtree: authority.subtree,
          checkCoordinates: () => authority.verifyCoordinates(),
          // The coordinator reads this only after a successful current flush.
          // Reuse the already verified identity catalogue; no extra I/O.
          cataloguedCount() {
            if (closed || active || checking) throw Error("REVOKED");
            return authority.count ?? authority.sources.length;
          },
          checkedIndexBytes() {
            if (closed || active || checking) throw Error("REVOKED");
            return authority.checkedIndexBytes();
          },
        }
      : {}),
    scope: authority.scope,
    verify,
    ...(asyncAuthority
      ? {
          verifyAsync: async () => {
            if (active) throw Error("BUSY");
            return verifyAsync();
          },
        }
      : {}),
    selected: (paths, current) => run("selected", paths, current),
    reconcile: (current) => run("reconcile", undefined, current),
    close() {
      if (closing) return closing;
      closed = true;
      const operation = active;
      const verification = checking;
      if (asyncAuthority) authority.close();
      closing = (async () => {
        await operation?.done;
        await verification?.catch(() => {});
        authority.close();
        owners.delete(root);
      })();
      operation?.child?.cancel();
      return closing;
    },
  };
}
