// Test-only fixed child launch. Does not import SQLite in the parent.
import assert from "node:assert/strict";
import childProcess, { spawn } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

export function startMixedMaintenancePeer(root, executable = process.execPath) {
  return startFixedMixedPeer(root, false, undefined, executable);
}

export function startMixedResourceMaintenancePeer(root, receipts) {
  return startFixedMixedPeer(root, true, receipts);
}

function startFixedMixedPeer(root, resource, receipts, executable = process.execPath) {
  // Fixed synthetic test peer; no native parser or arbitrary user input.
  const script = `
    import assert from "node:assert/strict";
    import { writeSync } from "node:fs";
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
    const counts = [0, 0];
    const count = (index, extract) => raw => { counts[index]++; return extract(raw); };
    const reply = executeNamedMixedMaintenance(process.argv[1], request, {
      pdfExtractor: ${resource ? "count(0, pdfResource)" : "pdfResult"},
      docxExtractor: ${resource ? "count(1, docxResource)" : "docxResult"},
    });
    ${resource ? "writeSync(3, JSON.stringify(counts));" : ""}
    process.stdout.end(encodeFrame(reply, MAX_RESPONSE_BYTES));
  `;
  const child = spawn(executable, ["--input-type=module", "-e", script, root], {
    env: {},
    stdio: resource ? ["pipe", "pipe", "ignore", "pipe"] : ["pipe", "pipe", "ignore"],
  });
  if (resource) collectResourceExtractionReceipt(child, receipts);
  return child;
}

// Independent, bounded test-only telemetry; never extend the product frame protocol.
// Register before the maintenance owner's close listener: retirement includes this pipe.
export function collectResourceExtractionReceipt(child, receipts) {
  const pipe = child.stdio[3];
  let raw = "",
    invalid = !pipe;
  pipe?.on("data", (chunk) => {
    if (raw.length + chunk.length > 128) invalid = true;
    else if (!invalid) raw += chunk.toString("utf8");
  });
  pipe?.on("error", () => {
    invalid = true;
  });
  child.once("close", (code, signal) => {
    let counts = null;
    try {
      if (!invalid && code === 0 && !signal) counts = JSON.parse(raw);
    } catch {
      /* Invalid receipt fails the trial. */
    }
    receipts.push(counts);
  });
}

// A test-only controlled child with explicit retirement and no OS process.
export function controlledMaintenanceChild() {
  const child = Object.assign(new EventEmitter(), {
    pid: 12345,
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kills: [],
  });
  child.kill = (signal) => {
    child.kills.push(signal);
    return true;
  };
  return child;
}

// Exercise reentrant closure at the installed portable factory boundary.
// A controlled child makes retirement and zero-byte dispatch deterministic.
export async function checkPortableFactoryClose(root, node, bindMixed, bindMarkdown, path) {
  for (const [op, boundary] of ["selected", "reconcile"].flatMap((op) =>
    ["factory", "predicate"].map((boundary) => [op, boundary]),
  )) {
    const child = controlledMaintenanceChild();
    const entered = Promise.withResolvers();
    let closing,
      ops,
      spawned = false;
    const close = () => {
      closing = ops.close();
      entered.resolve();
    };
    const launch = (executable, ownedRoot) => {
      assert.equal(executable, node);
      assert.equal(ownedRoot, root);
      spawned = true;
      if (boundary === "factory") close();
      return child;
    };
    ops = (await bindMixed(root, launch)).operations;
    const current = () => {
      if (spawned && boundary === "predicate" && !closing) close();
      return true;
    };
    const rejected = assert.rejects(
      op === "selected" ? ops.selected([path], current) : ops.reconcile(current),
      /MAINTENANCE_FAILED/u,
    );
    try {
      await entered.promise;
      assert.equal(ops.close(), closing);
      assert.deepEqual(child.kills, ["SIGKILL"]);
      assert.equal(child.stdin.readableLength, 0, "no request after reentrant close");
      await assert.rejects(bindMixed(root, launch), /BUSY/u);
      await assert.rejects(bindMarkdown(root), /BUSY/u);
    } finally {
      child.emit("close", null, "SIGKILL");
      await Promise.all([ops.close(), rejected]);
    }
    const next = await bindMixed(root, launch);
    await next.operations.close();
  }
}

// Capture actual installed reader frames, not just rejected promises.
export async function checkPortableReaderClose(root, node, bindMixed, bindMarkdown, launch) {
  const originalSpawn = childProcess.spawn;
  const frames = [];
  let children = 0;
  childProcess.spawn = function (command, args, ...rest) {
    const child = originalSpawn.call(this, command, args, ...rest);
    if (
      command === node &&
      args[0].endsWith("/tools/markdown-read-worker.mjs") &&
      args[1] === root
    ) {
      children++;
      const write = child.stdin.write;
      child.stdin.write = function (frame, ...options) {
        assert(Buffer.isBuffer(frame));
        assert.equal(frame.readUInt32BE(), frame.length - 4);
        frames.push(JSON.parse(frame.subarray(4)).op);
        return write.call(this, frame, ...options);
      };
    }
    return child;
  };
  syncBuiltinESMExports();
  try {
    for (const [method, action] of ["search", "original"].flatMap((method) =>
      ["owner", "cancel"].map((action) => [method, action]),
    )) {
      const pilot = await bindMixed(root, launch);
      const ops = pilot.operations;
      try {
        const session = await pilot.start();
        await session.ready;
        const query = { term: "EDIT-42", predicate: null, limit: 5 };
        const accepted = await session.search(query);
        assert.equal(accepted.hits.length, 2);
        // Positive control establishes that the instrumentation captures both
        // operation types, independently of the refusal being tested.
        await session.original(accepted.hits[0]);
        assert.deepEqual(frames.slice(-2), ["search", "original"]);
        const baseline = frames.length;
        let checks = 0,
          closing,
          contention;
        const admitted = () => {
          if (++checks === 2) {
            if (action === "owner") {
              closing = ops.close();
              contention = Promise.all([
                assert.rejects(bindMixed(root, launch), /BUSY/u),
                assert.rejects(bindMarkdown(root), /BUSY/u),
              ]);
            } else session.cancel();
          }
          return true;
        };
        const input = method === "search" ? query : accepted.hits[0];
        await assert.rejects(session[method](input, admitted), /REVOKED|CLOSED/u);
        assert.equal(checks, 2);
        assert(!frames.slice(baseline).some((op) => op === "search" || op === "original"));
        await contention;
        if (action === "owner") {
          assert(closing);
          await Promise.all([closing, session.exited]);
        } else {
          assert.deepEqual(await session.search(query), accepted);
          await session.close();
        }
      } finally {
        await ops.close();
      }
    }
    assert.equal(children, 4);
    const next = await bindMixed(root, launch);
    await next.operations.close();
  } finally {
    childProcess.spawn = originalSpawn;
    syncBuiltinESMExports();
  }
}
