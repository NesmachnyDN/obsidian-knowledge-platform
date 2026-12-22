import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { q, initial, fixture, discardDerived } from "./support/markdown-pilot.mjs";
import { markdownFramedPeer } from "./support/markdown-framed-peer.mjs";
import { refreshPracticalNamedMixed } from "../tools/internal/candidate-named-mixed.mjs";
import { practicalNativeAuthority } from "../tools/internal/native-converter.mjs";
import { mixedWriterMode } from "../tools/internal/mixed-pilot-mode.mjs";
import { practicalMixedOriginalProtocol } from "../tools/internal/markdown-original-protocol.mjs";
import { presentPractical, validPracticalHit } from "../tools/internal/practical-presentation.mjs";
import { checkPracticalModal } from "./support/practical-install.mjs";
import observed from "../plugin/synthetic/observed-pilot.cjs";
import { maintenance, hostHarness } from "./support/pilot-host-harness.mjs";
import handoff from "../plugin/synthetic/native-file-handoff.cjs";
import { evidenceReference } from "../core/original-reference.mjs";
import { BATCHED_PDF_PROFILE } from "../core/extraction-profile.mjs";
import { DOCX_SCALE_PROFILE } from "../core/docx-scale-evidence.mjs";
import { pdfUnits, publishWire } from "./support/practical-pdf.mjs";

const revision = "a".repeat(64);
test("fixed binary authority enforces separate scale ceilings and closed mode selection", () => {
  const identities = (pdf, docx) =>
    JSON.stringify({
      "test.pdf": { sha256: revision, bytes: pdf },
      "test.docx": { sha256: revision, bytes: docx },
    });
  const pdf = 64 * 1024 ** 2,
    docx = pdf / 2;
  const authority = practicalNativeAuthority(identities(pdf, docx));
  assert.equal(authority.pdf.get(revision), pdf);
  assert.equal(authority.docx.get(revision), docx);
  for (const invalid of [identities(pdf + 1, 1), identities(1, docx + 1), "{}", '{"../x.pdf":{}}'])
    assert.throws(() => practicalNativeAuthority(invalid), /NATIVE_AUTHORITY_INVALID/);
  for (const invalid of [null, 3, "3", "practical-mixed", {}])
    assert.throws(() => mixedWriterMode(invalid), /INVALID_SYNTHETIC_MODE/);
});

test("bounded frames disclose and resolve full-scale mixed originals with fresh proof", async (t) => {
  const f = fixture(t);
  discardDerived(f);
  const suffix = " late Поиск 😀";
  const fill = (size) => '"'.repeat(size - Buffer.byteLength(suffix)) + suffix;
  const header = "---\r\nactive: true\r\n---\r\n";
  const md = fill(1024 ** 2 - Buffer.byteLength(header));
  const binary = fill(4 * 1024 ** 2);
  writeFileSync(join(f.sources, initial), header + md);
  for (const file of ["original.pdf", "original.docx"])
    writeFileSync(join(f.sources, file), "synthetic");
  const unit = { ...pdfUnits[0], excerpt: binary, locator: { ...pdfUnits[0].locator, endWord: 4 } };
  const doc = {
    id: "word/document.xml:0.1",
    label: "heading",
    excerpt: binary,
    locator: {
      kind: "docx-structure",
      part: "word/document.xml",
      path: [0, 1],
      startChar: 0,
      endChar: binary.length - 1,
      cellRange: null,
    },
  };
  await refreshPracticalNamedMixed(f.root, {
    batchedPdfExtractor: (_path, rev, sink) => publishWire(rev, sink, [unit]),
    docxExtractor: (_path, rev) => ({
      revision: rev,
      profile: DOCX_SCALE_PROFILE,
      outcome: "complete",
      properties: [],
      reasons: [],
      units: [doc],
    }),
  });
  const open = async (mode) => {
    const peer = markdownFramedPeer(t, f, mode, mode, true);
    await peer.session.ready;
    return peer;
  };
  const strict = await open("practical-mixed");
  const query = q("поиск");
  const audit = await strict.session.search(query);
  assert.equal(audit.summary.outcomes.partial, 1);
  assert.equal(audit.summary.outcomes.complete, 2);
  assert.equal(audit.hits.length, 3);
  assert.equal(audit.summary.completeWithinPlan, false);
  await strict.session.close();
  const { session } = await open("practical-mixed-verified");
  const result = await session.search(query);
  assert.deepEqual(result.hits, audit.hits);
  assert.equal(result.withheld, 0);
  assert.equal(result.completeWithinPlan, false);
  console.log("mixed projected result bytes", Buffer.byteLength(JSON.stringify(result)));
  for (const hit of result.hits) {
    assert.match(hit.excerpt, /Поиск 😀$/u);
    assert.ok(hit.preview.offset > 100000);
    assert.ok(hit.excerpt.length <= 512);
    const target = await session.original(hit);
    assert.equal(target.path, hit.sourcePath);
    if (hit.profile === BATCHED_PDF_PROFILE) assert.equal(target.locator.page, 1);
    else if (hit.profile === DOCX_SCALE_PROFILE) assert.deepEqual(target.locator, doc.locator);
    else {
      const h = hostHarness(f);
      await h.leaf.setViewState({ state: { file: initial } });
      const receipt = handoff.selectMarkdownOriginal(
        h.leaf,
        target,
        hit.excerpt,
        () => true,
        hit.preview,
      );
      receipt.verifySelection();
      assert.equal(h.leaf.view.editor.getSelection(), md);
      h.editorText = "a\nb\nc\nchanged";
      assert.throws(receipt.verifySelection, /MISMATCH/);
    }
    const packet = { v: 1, id: 1, op: "original", input: evidenceReference(hit) };
    assert.ok(practicalMixedOriginalProtocol.validRequest(packet));
    assert.ok(
      !practicalMixedOriginalProtocol.validRequest({
        ...packet,
        input: { ...packet.input, excerpt: hit.excerpt },
      }),
    );
    assert.ok(
      !validPracticalHit({ ...hit, preview: { ...hit.preview, offset: -1 } }, hit.sourcePath),
    );
    await assert.rejects(session.original({ ...hit, sourcePath: "unbound.md" }), /MISMATCH/);
  }
  await session.close();
  const docHit = result.hits.find((hit) => hit.profile === DOCX_SCALE_PROFILE);
  const pilot = {
    start: async () => (await open("practical-mixed-verified")).session,
    operations: { ...maintenance(f.sources), mixed: true, practical: true },
  };
  await checkPracticalModal(f, pilot, observed.registerManagedNativeMixedPilot, {
    path: initial,
    term: query.term,
    line: md,
    excerpt: docHit.excerpt,
  });
  const forged = await open("practical-mixed-verified");
  forged.mapReply((message) => {
    if (message.result)
      message.result.hits[0].excerpt = message.result.hits[0].excerpt.replace("Поиск", "ПоисК");
    return message;
  });
  const tampered = await forged.session.search(query);
  await assert.rejects(forged.session.original(tampered.hits[0]), /BAD_RESPONSE|REVOKED/);
  const next = await open("practical-mixed-verified");
  writeFileSync(join(f.sources, initial), "changed");
  assert.equal((await next.session.search(query)).withheld, 1);
  next.mapReply((message) =>
    message.result
      ? {
          ...message,
          result: { ...message.result, hits: [...message.result.hits, ...message.result.hits] },
        }
      : message,
  );
  await assert.rejects(next.session.search(query), /BAD_RESPONSE|REVOKED/);
  assert.equal(next.session.failed(), true);
});

test("five maximally escaped windows fit the complete frame and duplicate units refuse", () => {
  const hits = Array.from({ length: 5 }, (_, i) => ({
    sourceId: "x",
    id: String(i),
    excerpt: "\u0001".repeat(1024 ** 2 - 5) + " Late",
  }));
  const projected = presentPractical({ hits }, "Late");
  console.log("five escaped projected hits bytes", Buffer.byteLength(JSON.stringify(projected)));
  assert.equal(projected.hits.length, 5);
  assert.throws(() => presentPractical({ hits: [...hits, hits[0]] }, "Late"), /RESULT_LIMIT/);
  assert.ok(Buffer.byteLength(JSON.stringify(projected)) < 65536);
  assert.throws(() => presentPractical({ hits: [hits[0], hits[0]] }, "Late"), /BAD_RESPONSE/);
});
