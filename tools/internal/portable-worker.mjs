// Current trusted synthetic payload, not the historical mounted host witness.
// The caller cannot supply a path, executable, environment or worker script.
import { fileURLToPath } from "node:url";
import { validMarkdownPilotRoot } from "../fixture-child-protocol.mjs";
import { checkedMarkdownSearchMode } from "./current-fixture-reply.mjs";
import { validToken } from "./markdown-maintenance-protocol.mjs";
import { admitExecutable } from "./portable-executable.mjs";
import { spawnOwnedWorker } from "./owned-reader-launch.mjs";

const NODE = fileURLToPath(new URL("../../runtime/node", import.meta.url));
const DIGEST = "72e21d4997cdf1d1b4046a02d2d8556a5efae6d1d734d077674bc6b1e83a117e";
const READER = fileURLToPath(new URL("../markdown-read-worker.mjs", import.meta.url));
const MAINTENANCE = fileURLToPath(new URL("../markdown-maintenance-worker.mjs", import.meta.url));
const admitted = new WeakMap();

export async function admitPortableWorker(root) {
  if (process.platform !== "linux" || process.arch !== "x64") throw Error("INCOMPATIBLE");
  if (!validMarkdownPilotRoot(root)) throw Error("BAD_REQUEST");
  const verify = await admitExecutable(NODE, DIGEST);
  const ticket = Object.freeze({});
  admitted.set(ticket, { root, verify });
  return ticket;
}

export function checkPortableWorker(ticket, root) {
  const binding = admitted.get(ticket);
  if (!binding || binding.root !== root) throw Error("INCOMPATIBLE");
  binding.verify();
}

export function spawnPortableReader(ticket, root, mode, token) {
  checkPortableWorker(ticket, root);
  checkedMarkdownSearchMode(mode);
  if (!validToken(token)) throw Error("BAD_REQUEST");
  return spawnOwnedWorker(NODE, READER, root, [mode, token]);
}

export function spawnPortableMaintenance(ticket, root) {
  checkPortableWorker(ticket, root);
  return spawnOwnedWorker(NODE, MAINTENANCE, root, [], {});
}
