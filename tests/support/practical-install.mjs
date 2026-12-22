// Runs against an installed payload with its admitted Node. The fixed test
// writer supplies synthetic scale evidence through the existing child protocol.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { hostHarness } from "./pilot-host-harness.mjs";

export async function checkPracticalInstall(payload, execute) {
  const url = (name) => pathToFileURL(join(payload, name)).href;
  const { bindPortableNamedMixedPilot } = await import(
    url("tools/internal/portable-markdown-pilot.mjs")
  );
  const { registerManagedNativeMixedPilot } = await import(
    url("plugin/synthetic/observed-pilot.cjs")
  );
  const script = join(payload, "tools/markdown-pilot.mjs");
  const node = join(payload, "runtime/node");
  const { root, sources } = execute(node, script, ["--prepare-practical-mixed"]);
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
    serveMaintenance(process.argv[1], (root,request) => executePracticalMixedMaintenance(root,request,adapters));`;
  let pilot;
  try {
    for (const [file, text] of [
      [path, header + line],
      ["original.pdf", "synthetic PDF"],
      ["original.docx", "synthetic DOCX"],
    ])
      writeFileSync(join(sources, file), text, { mode: 0o600 });
    pilot = await bindPortableNamedMixedPilot(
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
      "candidate-v8",
    );
    await pilot.operations.reconcile();
    const search = (action, input = query) =>
      execute(node, script, [action, root], JSON.stringify(input));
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
    assert.equal(session.searchMode, "practical-mixed-verified");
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
    await session.close();
    await checkPracticalModal({ root, sources }, pilot, registerManagedNativeMixedPilot, {
      path,
      term,
      line,
      excerpt: "English 😀 поздно",
    });
    writeFileSync(join(sources, path), "edited");
    assert.equal((await search("--search-practical-mixed-verified")).withheld, 1);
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
