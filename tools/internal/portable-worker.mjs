// Trusted local payload for the fixed portable worker.
// The caller cannot supply a path, executable, environment or worker script.
import { ordinaryRoot, cacheRoot } from "./ordinary-grant.mjs";
import { checkCopiedGrant } from "./named-pilot-authority.mjs";
import { fileURLToPath } from "node:url";
import { validMarkdownPilotRoot } from "../fixture-child-protocol.mjs";
import { checkedMarkdownSearchMode, isNamedMixedSearchMode } from "./current-fixture-reply.mjs";
import { RESTRICTED_PRACTICAL_MODE, restrictedReadProfile } from "./mixed-pilot-mode.mjs";
import { COPIED_CORPUS_PROFILE } from "../../core/source-coordinates.mjs";
import { validToken } from "./markdown-maintenance-protocol.mjs";
import { admitExecutable } from "./portable-executable.mjs";
import { observePhases } from "./copied-phases.mjs";
import { spawnOwnedWorker } from "./owned-reader-launch.mjs";

const NODE = fileURLToPath(new URL("../../runtime/node", import.meta.url));
export const PORTABLE_NODE_SHA256 =
  "72e21d4997cdf1d1b4046a02d2d8556a5efae6d1d734d077674bc6b1e83a117e";
const READER = fileURLToPath(new URL("../markdown-read-worker.mjs", import.meta.url));
const admitted = new WeakMap();

export async function admitPortableWorker(root, vault, route) {
  if (process.platform !== "linux" || process.arch !== "x64") throw Error("INCOMPATIBLE");
  if (route !== undefined && (route !== "copied-desktop" || vault !== "/pilot/Copy"))
    throw Error("BAD_REQUEST");
  if (vault === undefined ? !validMarkdownPilotRoot(root) : cacheRoot(vault) !== root)
    throw Error("BAD_REQUEST");
  const verify = await admitExecutable(NODE, PORTABLE_NODE_SHA256);
  const ticket = Object.freeze({});
  admitted.set(ticket, { root, verify, route });
  return ticket;
}

export function checkPortableWorker(ticket, root) {
  const binding = admitted.get(ticket);
  if (!binding || binding.root !== root) throw Error("INCOMPATIBLE");
  binding.verify();
  if (binding.route === "copied-desktop") checkCopiedGrant(root);
  return NODE;
}

export function spawnPortableReader(ticket, root, mode, token) {
  checkedMarkdownSearchMode(mode);
  return spawnFixedReader(ticket, root, mode, token);
}

// Mixed read authority is explicit; it does not admit a native extractor.
export function spawnPortableNamedMixedReader(ticket, root, token, mode = "named-mixed") {
  if (!isNamedMixedSearchMode(mode)) throw Error("invalid-search-mode");
  return spawnFixedReader(ticket, root, mode, token);
}

export function spawnPortableRestrictedPracticalReader(
  ticket,
  root,
  token,
  mode = RESTRICTED_PRACTICAL_MODE,
  trial,
) {
  if (!ordinaryRoot(root) || !restrictedReadProfile(mode)) throw Error("BAD_REQUEST");
  return spawnFixedReader(ticket, root, mode, token, trial);
}

function spawnFixedReader(ticket, root, mode, token, trial) {
  const executable = checkPortableWorker(ticket, root);
  if (!validToken(token)) throw Error("BAD_REQUEST");
  const restricted = restrictedReadProfile(mode);
  if (ordinaryRoot(root) && mode !== "verified" && !restricted) throw Error("BAD_REQUEST");
  const desktop = admitted.get(ticket).route === "copied-desktop";
  if (desktop && mode !== COPIED_CORPUS_PROFILE) throw Error("BAD_REQUEST");
  if (mode === COPIED_CORPUS_PROFILE)
    return spawnCopiedReader(executable, root, token, desktop, desktop ? trial : undefined);
  const marker =
    mode === RESTRICTED_PRACTICAL_MODE ? "ordinary-practical-markdown" : (restricted ?? "ordinary");
  return spawnOwnedWorker(
    executable,
    READER,
    root,
    ordinaryRoot(root) ? [mode, token, marker] : [mode, token],
    restricted ? { TMPDIR: root, SQLITE_TMPDIR: root } : undefined,
  );
}

// Prefix the existing private stdin stream with exactly 64 ASCII bytes.
// The worker consumes this prefix before installing the framed request reader.
function spawnCopiedReader(executable, root, token, desktop, trial) {
  if (!ordinaryRoot(root) || !validToken(token)) throw Error("BAD_REQUEST");
  const args = [COPIED_CORPUS_PROFILE, desktop ? "desktop-stdin" : "stdin"];
  trial?.begin("readerSpawnToReady");
  const child = spawnOwnedWorker(
    executable,
    READER,
    root,
    args,
    {
      TMPDIR: root,
      SQLITE_TMPDIR: root,
    },
    trial,
  );
  observePhases(child, trial, "reader");
  child.stdin.write(token, "ascii", (error) => {
    if (error) child.kill("SIGKILL");
  });
  return child;
}
