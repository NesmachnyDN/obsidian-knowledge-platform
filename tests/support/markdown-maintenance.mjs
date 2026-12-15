import { spawn } from "node:child_process";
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

export function startMixedMaintenancePeer(root) {
  return startFixedMixedPeer(root, false);
}

export function startMixedResourceMaintenancePeer(root) {
  return startFixedMixedPeer(root, true);
}

function startFixedMixedPeer(root, resource) {
  // Fixed synthetic test peer; no native parser or arbitrary user input.
  const script = `
    import assert from "node:assert/strict";
    import { collect } from "./tools/fixture-search.mjs";
    import { MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES, supportedRuntime } from "./tools/fixture-child-protocol.mjs";
    import { encodeFrame } from "./tools/internal/fixture-stdio-frames.mjs";
    import { executeNamedMixedMaintenance } from "./tools/internal/markdown-maintenance-operation.mjs";
    import { pdfResult, docxResult } from "./tests/support/named-mixed-pilot.mjs";
    import { pdfResource, docxResource } from "./tests/support/named-mixed-resource.mjs";
    assert(supportedRuntime());
    const frame = collect(0, MAX_REQUEST_BYTES + 4);
    assert.equal(frame.readUInt32BE(), frame.length - 4);
    const request = JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(frame.subarray(4)));
    const reply = executeNamedMixedMaintenance(process.argv[1], request, {
      pdfExtractor: ${resource ? "pdfResource" : "pdfResult"},
      docxExtractor: ${resource ? "docxResource" : "docxResult"},
    });
    process.stdout.end(encodeFrame(reply, MAX_RESPONSE_BYTES));
  `;
  return spawn(process.execPath, ["--input-type=module", "-e", script, root], {
    env: {},
    stdio: ["pipe", "pipe", "ignore"],
  });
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
