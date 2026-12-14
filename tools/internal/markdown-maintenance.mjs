import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { bindMarkdownPilotAuthority } from "../markdown-pilot.mjs";
import { supportedRuntime, sizeWithin, MAX_REQUEST_BYTES } from "../fixture-child-protocol.mjs";
import { ownMaintenanceChild } from "./markdown-maintenance-child.mjs";
import { reconciliationRequired, validPaths } from "./markdown-maintenance-protocol.mjs";

const worker = fileURLToPath(new URL("../markdown-maintenance-worker.mjs", import.meta.url));
const owners = new Set();

// Standalone synthetic owner only. Authority checks and successful rebind remain
// synchronous; canonical source observation, extraction and writes run in a child.
export function bindMarkdownMaintenance(root) {
  if (!supportedRuntime()) throw Error("INCOMPATIBLE");
  if (owners.has(root)) throw Error("BUSY");
  let authority = bindMarkdownPilotAuthority(root);
  owners.add(root);
  let active,
    closed = false,
    closing;
  function verify() {
    if (closed) throw Error("CLOSED");
    authority.verify();
  }
  async function run(op, paths) {
    if (active) throw Error("BUSY");
    verify();
    if (op === "selected" && !validPaths(paths)) throw Error("BAD_REQUEST");
    const request = { op, token: authority.token, ...(op === "selected" ? { paths } : {}) };
    if (!sizeWithin(request, MAX_REQUEST_BYTES)) return reconciliationRequired();
    try {
      const child = spawn(process.execPath, [worker, root], {
        stdio: ["pipe", "pipe", "ignore"],
        env: {},
        cwd: root,
        shell: false,
      });
      active = ownMaintenanceChild(child, request);
      const reply = await active.done;
      if (closed) throw Error("CLOSED");
      if (op === "selected") authority.verify();
      else {
        authority.verifyCoordinates();
        const next = bindMarkdownPilotAuthority(root, reply.token);
        try {
          authority.verifyCoordinates();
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
    } finally {
      active = undefined;
    }
  }
  return {
    sourceRoot: authority.sourceRoot,
    scope: authority.scope,
    verify,
    selected: (paths) => run("selected", paths),
    reconcile: () => run("reconcile"),
    close() {
      closed = true;
      active?.cancel();
      return (closing ??= (async () => {
        try {
          await active?.done;
        } catch {
          /* Retirement precedes rejection. */
        }
        authority.close();
        owners.delete(root);
      })());
    },
  };
}
