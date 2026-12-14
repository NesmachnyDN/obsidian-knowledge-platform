import { supportedRuntime } from "../../tools/fixture-child-protocol.mjs";
import { bindMarkdownPilotAuthority } from "../../tools/markdown-pilot.mjs";
import { bindMarkdownMaintenance } from "../../tools/internal/markdown-maintenance.mjs";
import { executeMarkdownMaintenance } from "../../tools/internal/markdown-maintenance-operation.mjs";

// Adapter coordination remains exercised on development Node using canonical
// operations. This test double makes no offload claim; pinned runs use the child.
export function testMarkdownMaintenance(root) {
  if (supportedRuntime()) return bindMarkdownMaintenance(root);
  let authority = bindMarkdownPilotAuthority(root);
  function run(op, paths) {
    authority.verify();
    const reply = executeMarkdownMaintenance(root, {
      op,
      token: authority.token,
      ...(op === "selected" ? { paths } : {}),
    });
    authority.verifyCoordinates();
    const next = bindMarkdownPilotAuthority(root, reply.token);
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
