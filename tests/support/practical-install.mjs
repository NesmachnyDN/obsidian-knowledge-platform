// Runs against an installed payload with its admitted Node. The fixed test
// writer supplies synthetic scale evidence through the existing child protocol.
import assert from "node:assert/strict";
import childProcess, { spawn } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { mock } from "node:test";
import {
  copyFileSync,
  lstatSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { hostHarness } from "./pilot-host-harness.mjs";

const firstBindCases = ["correct", "missing", "malformed", "wrong", "catalogue", "index"];

export async function checkMeasurementFirstBind(payload, scenario) {
  const load = (name) => import(pathToFileURL(join(payload, name + ".mjs")).href);
  const { bindPortableNamedMixedPilot } = await load("tools/internal/portable-markdown-pilot");
  const { preparePilotFixture } = await load("tools/internal/prepare-pilot-fixture");
  const { refreshPracticalNamedMixed } = await load("tools/internal/candidate-named-mixed");
  const { PRACTICAL_COORDINATES, PERF_STORAGE_ENVELOPE: mode } =
    await load("core/source-coordinates");
  const f = await preparePilotFixture(
    (root) => refreshPracticalNamedMixed(root, undefined, undefined, undefined, mode),
    PRACTICAL_COORDINATES,
    mode,
  );
  let owner,
    writes = 0;
  const launch = () => {
    writes++;
    throw Error("unexpected writer dispatch");
  };
  const spawned = mock.method(childProcess, "spawn", () => {
    throw Error("unexpected reader dispatch");
  });
  syncBuiltinESMExports();
  try {
    const target = scenario === "catalogue" ? f.catalog : f.db;
    if (scenario === "catalogue" || scenario === "index") {
      const original = lstatSync(target).ino;
      copyFileSync(target, target + ".replacement");
      renameSync(target + ".replacement", target);
      assert.notEqual(lstatSync(target).ino, original);
    }
    const snapshot = () =>
      [f.catalog, f.db].map((path) => {
        const { ino, size, mtimeNs, ctimeNs } = lstatSync(path, { bigint: true });
        return { ino, size, mtimeNs, ctimeNs, bytes: readFileSync(path) };
      });
    const before = snapshot();
    const entries = readdirSync(f.root).sort();
    const expected = { missing: undefined, malformed: "invalid", wrong: "0".repeat(64) };
    const bind = async () => {
      owner = await bindPortableNamedMixedPilot(
        f.root,
        launch,
        mode,
        Object.hasOwn(expected, scenario) ? expected[scenario] : f.token,
      );
    };
    try {
      if (scenario === "correct") {
        await bind();
        assert.equal(await owner.operations.verifyAsync(), f.token);
      } else {
        await assert.rejects(bind(), /BAD_REQUEST|REVOKED/u);
      }
    } finally {
      assert.equal(writes, 0);
      assert.equal(spawned.mock.callCount(), 0);
      assert.deepEqual(snapshot(), before);
      assert.deepEqual(readdirSync(f.root).sort(), entries);
    }
  } finally {
    try {
      await owner?.operations.close();
    } finally {
      spawned.mock.restore();
      syncBuiltinESMExports();
      rmSync(f.root, { recursive: true, force: true });
    }
  }
}

export async function checkPracticalInstall(payload, execute) {
  for (const scenario of firstBindCases) await checkMeasurementFirstBind(payload, scenario);
  for (const measurement of [false, true]) await checkRoute(payload, execute, measurement);
}

async function checkRoute(payload, execute, measurement) {
  const url = (name) => pathToFileURL(join(payload, name)).href;
  const { bindPortableNamedMixedPilot } = await import(
    url("tools/internal/portable-markdown-pilot.mjs")
  );
  const { registerManagedNativeMixedPilot } = await import(
    url("plugin/synthetic/observed-pilot.cjs")
  );
  const script = join(payload, "tools/markdown-pilot.mjs");
  const node = join(payload, "runtime/node");
  const mode = measurement ? "perf-storage-01" : "practical-mixed";
  const { root, sources, token: initial } = execute(node, script, ["--prepare-" + mode]);
  const term = "ПОЗДНО";
  const tail = ' English "😀" поздно';
  const header = "---\r\nactive: true\r\n---\r\n";
  const line = '"'.repeat(1024 ** 2 - Buffer.byteLength(header + tail)) + tail;
  const path = "Архитектура/Решение 17.md";
  const query = { term, predicate: null, limit: 5 };
  const source = `
    import {serveMaintenance} from ${JSON.stringify(url("tools/internal/maintenance-worker-entry.mjs"))};
    import {executePracticalMixedMaintenance} from ${JSON.stringify(url("tools/internal/markdown-maintenance-operation.mjs"))};
    import {publishWire, pdfUnits} from ${JSON.stringify(new URL("./practical-pdf.mjs", import.meta.url).href)};
    import {pdfBatchedWire} from ${JSON.stringify(url("tools/internal/pdf-batched-wire.mjs"))};
    import {DOCX_SCALE_PROFILE} from ${JSON.stringify(url("core/docx-scale-evidence.mjs"))};
    const excerpt = 'English 😀 поздно';
    const adapters = {
      batchedPdfExtractor: (_path, revision, sink) => publishWire(revision,sink,[{...pdfUnits[0], excerpt, locator:{...pdfUnits[0].locator,endWord:3}}],undefined,undefined,pdfBatchedWire),
      docxExtractor: (_path, revision) => ({revision, profile:DOCX_SCALE_PROFILE, outcome:'complete', properties:[], reasons:[], units:[{
        id:'word/document.xml:0.1', label:'heading',excerpt,locator:{kind:'docx-structure',part:'word/document.xml',path:[0,1],startChar:0,endChar:[...excerpt].length,cellRange:null}
      }]})
    };
    serveMaintenance(process.argv[1], (root,request) => executePracticalMixedMaintenance(root,request,adapters,undefined,${measurement ? JSON.stringify(mode) : "undefined"}));`;
  let pilot;
  try {
    for (const [file, text] of [
      [path, header + line],
      ["original.pdf", "synthetic PDF"],
      ["original.docx", "synthetic DOCX"],
    ])
      writeFileSync(join(sources, file), text, { mode: 0o600 });
    const bind = (expected) =>
      bindPortableNamedMixedPilot(
        root,
        (executable, ownedRoot) => {
          assert.equal(executable, node);
          assert.equal(ownedRoot, root);
          return spawn(node, ["--input-type=module", "-e", source, root], {
            cwd: root,
            env: {},
            stdio: ["pipe", "pipe", "inherit"],
          });
        },
        measurement ? mode : "candidate-v8",
        ...(measurement ? [expected] : []),
      );
    pilot = await bind(initial);
    await pilot.operations.reconcile();
    const token = await pilot.operations.verifyAsync();
    if (measurement) {
      assert.notEqual(token, initial);
      assert.throws(() =>
        execute(node, script, ["--search-" + mode, root, initial], JSON.stringify(query)),
      );
      assert.throws(() =>
        execute(node, script, ["--search-practical-mixed", root], JSON.stringify(query)),
      );
    }
    const search = (action, input = query) =>
      execute(
        node,
        script,
        [action.replace("practical-mixed", mode), root, ...(measurement ? [token] : [])],
        JSON.stringify(input),
      );
    const strict = await search("--search-practical-mixed");
    assert.equal(strict.summary.outcomes.partial, 1);
    assert.equal(strict.summary.outcomes.complete, 2);
    const verified = await search("--search-practical-mixed-verified");
    assert.deepEqual(strict.hits, verified.hits);
    assert.equal(verified.hits.length, 3);
    const { evidenceReference } = await import(url("core/original-reference.mjs"));
    const targets = verified.hits.map((hit) => {
      const resolved = search("--resolve-practical-mixed", evidenceReference(hit));
      assert.equal(resolved.hit.preview.kind, "reference-first");
      assert.equal(resolved.hit.preview.offset, 0);
      return resolved.target;
    });
    const session = await pilot.start();
    await session.ready;
    assert.equal(session.searchMode, mode + "-verified");
    assert.deepEqual(await session.search(query), verified);
    for (const [index, hit] of verified.hits.entries()) {
      assert.deepEqual(await session.original(hit), targets[index]);
      await assert.rejects(session.original({ ...hit, excerpt: "forged" }), /MISMATCH/);
    }
    const selected = await session.search({
      ...query,
      predicate: { key: "active", type: "boolean", value: true },
    });
    assert.deepEqual(
      selected.hits.map((hit) => hit.sourcePath),
      [path],
    );
    if (measurement) {
      assert.equal((await pilot.operations.selected([path])).status, "updated");
      assert.deepEqual(await session.search(query), verified);
    }
    await session.close();
    await checkPracticalModal({ root, sources }, pilot, registerManagedNativeMixedPilot, {
      path,
      term,
      line,
      excerpt: "English 😀 поздно",
    });
    writeFileSync(join(sources, path), "edited");
    assert.equal((await search("--search-practical-mixed-verified")).withheld, 1);
    if (measurement) {
      await pilot.operations.close();
      await assert.rejects(bind(initial), /REVOKED/u);
      pilot = await bind(token);
      assert.equal(await pilot.operations.verifyAsync(), token);
    }
  } finally {
    try {
      await pilot?.operations.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
}

export async function checkPracticalModal(
  { root, sources },
  pilot,
  registerManagedNativeMixedPilot,
  { path, term, line, excerpt },
) {
  const h = hostHarness({ root, sources });
  const files = new Map(
    ["pdf", "docx"].map((extension) => [
      "original." + extension,
      { extension, path: "original." + extension },
    ]),
  );
  const calls = [];
  h.plugin.app.vault.getFileByPath = (file) => files.get(file);
  h.plugin.app.metadataCache = { getFirstLinkpathDest: (file) => files.get(file) };
  h.plugin.app.workspace.openLinkText = async (link) => calls.push(link);
  const registration = registerManagedNativeMixedPilot(
    h.CaptureModal,
    h.plugin,
    root,
    pilot.start,
    pilot.operations,
    undefined,
    h.Notice,
  );
  try {
    for (const file of [path, "original.pdf", "original.docx"]) {
      await h.commands[0].callback();
      h.modal.input.value = term;
      await h.modal.search();
      const hit = h.modal.hits.find((row) => row.sourcePath === file);
      assert.ok(hit, h.modal.status.textContent);
      assert.ok(hit.excerpt.toLowerCase().includes(term.toLowerCase()));
      await h.modal.select(hit);
      assert.equal(h.modal.closed, true, h.modal.status.textContent);
      await h.modal.idle;
    }
    assert.deepEqual(h.selected.at(-1), {
      from: { line: 3, ch: 0 },
      to: { line: 3, ch: line.length },
    });
    assert.deepEqual(calls, ["original.pdf#page=1", "original.docx"]);
    assert.match(h.notices.at(-1).text, /word\/document.xml/u);
    assert.ok(h.notices.at(-1).text.endsWith(excerpt));
  } finally {
    await registration.dispose();
  }
}
