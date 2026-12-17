import { startMixedMaintenancePeer } from "./mixed-maintenance-peer.mjs";
export {
  startMixedMaintenancePeer,
  startMixedResourceMaintenancePeer,
  collectResourceExtractionReceipt,
} from "./mixed-maintenance-peer.mjs";
import { supportedRuntime } from "../../tools/fixture-child-protocol.mjs";
import {
  bindMarkdownPilotAuthority,
  bindNamedMixedPilotAuthority,
} from "../../tools/markdown-pilot.mjs";
import {
  bindMarkdownMaintenance,
  bindNamedMixedMaintenance,
} from "../../tools/internal/markdown-maintenance.mjs";
import {
  executeMarkdownMaintenance,
  executeNamedMixedMaintenance,
} from "../../tools/internal/markdown-maintenance-operation.mjs";

// Adapter coordination remains exercised on development Node using canonical
// operations. This test double makes no offload claim; pinned runs use the child.
export function testMarkdownMaintenance(root) {
  if (supportedRuntime()) return bindMarkdownMaintenance(root);
  return testMaintenance(root, bindMarkdownPilotAuthority, executeMarkdownMaintenance);
}

export function testNamedMixedMaintenance(f) {
  if (supportedRuntime())
    return bindNamedMixedMaintenance(f.root, () => startMixedMaintenancePeer(f.root));
  return {
    ...testMaintenance(f.root, bindNamedMixedPilotAuthority, (root, request) =>
      executeNamedMixedMaintenance(root, request, f.adapters),
    ),
    mixed: true,
  };
}

function testMaintenance(root, bind, execute) {
  let authority = bind(root);
  function run(op, paths) {
    authority.verify();
    const reply = execute(root, {
      op,
      token: authority.token,
      ...(op === "selected" ? { paths } : {}),
    });
    authority.verifyCoordinates();
    const next = bind(root, reply.token);
    authority.close();
    authority = next;
    return reply.result;
  }
  return {
    sourceRoot: authority.sourceRoot,
    scope: authority.scope,
    verify: () => authority.verify(),
    selected: (paths) => run("selected", paths),
    reconcile: () => run("reconcile"),
    close: () => authority.close(),
  };
}
