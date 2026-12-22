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
import { createSearchModal } from "../tools/synthetic-plugin-fixture/search-modal.cjs";
import { Modal } from "./support/modal-test-double.mjs";
import { sourceDigest } from "../core/source-primitives.mjs";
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
  const wrongTarget = await open("practical-mixed-verified");
  const [selected] = (await wrongTarget.session.search(query)).hits;
  wrongTarget.mapReply((message) => {
    if (message.target) message.target.original.path = "unbound.md";
    return message;
  });
  await assert.rejects(wrongTarget.session.original(selected), /BAD_RESPONSE|REVOKED/);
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

test("five escaped ranked windows fit the complete frame and duplicate units refuse", async (t) => {
  const f = fixture(t);
  discardDerived(f);
  const line = "\u0001".repeat(2048) + " Late";
  writeFileSync(join(f.sources, initial), Array(5).fill(line).join("\n"));
  await refreshPracticalNamedMixed(f.root);
  const mode = "practical-mixed-verified";
  const peer = markdownFramedPeer(t, f, mode, mode, true);
  await peer.session.ready;
  let frameBytes;
  peer.mapReply((message) => {
    frameBytes = Buffer.byteLength(JSON.stringify({ ...message, id: Number.MAX_SAFE_INTEGER }));
    return message;
  });
  const { hits } = await peer.session.search(q("Late"));
  assert.ok(frameBytes < 65536);
  console.log("five escaped verified envelope bytes", frameBytes);
  assert.equal(hits.length, 5);
  assert.ok(
    hits.every((hit) => hit.preview.kind === "fts-match" && hit.excerpt === line.slice(-512)),
  );
  assert.throws(() => presentPractical({ hits: [...hits, hits[0]] }), /RESULT_LIMIT/);
  assert.throws(() => presentPractical({ hits: [hits[0], hits[0]] }), /BAD_RESPONSE/);
  await peer.session.close();
});

test("ranked phrase windows follow the indexed occurrence", async (t) => {
  const f = fixture(t);
  discardDerived(f);
  const decoy = "concatenate " + "x".repeat(1536) + " ";
  const tail = 'cat red, blue req-17_a.b CAFÉ ПОИСК "left",right ÿþ� <mark> untouched';
  const lines = [decoy + tail, "red" + " ".repeat(600) + "blue", "prefix\0" + decoy + "nulmatch"];
  writeFileSync(join(f.sources, initial), lines.join("\n"));
  await refreshPracticalNamedMixed(f.root);
  const peer = markdownFramedPeer(
    t,
    f,
    "practical-mixed-verified",
    "practical-mixed-verified",
    true,
  );
  await peer.session.ready;
  for (const [term, expected] of [
    ["cat", "cat"],
    ["red blue", "red, blue"],
    ["req-17_a.b", "req-17_a.b"],
    ["cafe", "CAFÉ"],
    ["поиск", "ПОИСК"],
    ['left"right', 'left",right'],
  ]) {
    const { hits } = await peer.session.search(q(term));
    const hit = hits.find((h) => h.line === 1);
    assert.ok(hit.preview.offset > 1024);
    assert.ok(hit.excerpt.includes(expected));
    assert.equal(hit.preview.kind, "fts-match");
    if (term === "cat") assert.equal(hit.preview.offset + hit.excerpt.indexOf(expected), 1549);
    assert.equal(
      hit.excerpt,
      lines[0].slice(hit.preview.offset, hit.preview.offset + hit.excerpt.length),
    );
    if (term === "red blue") {
      const fallback = hits.find((h) => h.line === 2);
      assert.equal(fallback.preview.offset, 0);
      assert.equal(fallback.preview.kind, "span-too-wide");
      const modal = createSearchModal(
        Modal,
        { mixed: true, namedMixed: true, coverageText: () => "" },
        () => {},
        true,
      );
      modal.open();
      modal.render({ hits: [hit, fallback] });
      const [match, first] = modal.results.children.map((row) => row.children[0].textContent);
      assert.match(match, /FTS match \[/u);
      assert.match(first, /First window \(FTS span exceeds window\) \[0, 512\)/u);
    }
  }
  for (const fragment of ["req", "17_a", "a.b"])
    assert.equal((await peer.session.search(q(fragment))).hits.length, 0);
  const [nul] = (await peer.session.search(q("nulmatch"))).hits;
  assert.equal(nul.preview.kind, "span-unavailable");
  assert.equal(nul.preview.offset, 0);
  peer.mapReply((message) => {
    if (message.result) message.result.hits[0].preview.kind = "fts-match";
    return message;
  });
  const tampered = await peer.session.search(q("nulmatch"));
  await assert.rejects(peer.session.original(tampered.hits[0]), /BAD_RESPONSE|REVOKED/);
  await peer.session.close();
});

function docPreview(excerpt, endChar) {
  const hit = {
    sourceId: "00000000-0000-4000-8000-000000000001",
    sourcePath: "test.docx",
    revision,
    profile: DOCX_SCALE_PROFILE,
    id: "word/document.xml:0.1",
    label: "text",
    excerpt,
    locator: {
      kind: "docx-structure",
      part: "word/document.xml",
      path: [0, 1],
      startChar: 0,
      endChar,
      cellRange: null,
    },
  };
  return presentPractical({ hits: [{ ...hit, matchSpan: [0, 1] }] }).hits[0];
}

test("complete DOCX previews require canonical character coordinates", () => {
  const hit = docPreview("abcd", 4);
  const valid = (endChar) =>
    validPracticalHit({ ...hit, locator: { ...hit.locator, endChar } }, hit.sourcePath);
  assert.ok(valid(4));
  assert.equal(valid(2), false);
  const pair = docPreview("a😀", 2);
  assert.ok(validPracticalHit(pair, pair.sourcePath));
  assert.equal(
    validPracticalHit({ ...pair, locator: { ...pair.locator, endChar: 3 } }, pair.sourcePath),
    false,
  );
});

test("short windows always prove the entire excerpt; only long slices can lose a surrogate unit", () => {
  for (const length of [511, 512, 513]) {
    const hit = docPreview("a".repeat(length), length);
    const valid = (patch) => validPracticalHit({ ...hit, ...patch }, hit.sourcePath);
    assert.ok(valid({}));
    for (const preview of [
      { ...hit.preview, offset: -0 },
      { ...hit.preview, length: hit.excerpt.length - 1 },
      { ...hit.preview, kind: "reference-first" },
      { ...hit.preview, extra: true },
    ])
      assert.equal(valid({ preview }), false);
    if (length === 513) assert.equal(valid({ excerpt: hit.excerpt.slice(1) }), false);
    if (length <= 512) {
      assert.equal(
        valid({ excerpt: hit.excerpt.slice(1), preview: { ...hit.preview, offset: 1 } }),
        false,
      );
      assert.equal(valid({ preview: { ...hit.preview, digest: sourceDigest("wrong") } }), false);
    }
  }
  const terminal = "😀" + " ".repeat(510) + "a";
  const canonical = docPreview("abcd", 4);
  const last = presentPractical({
    hits: [
      {
        ...canonical,
        excerpt: terminal,
        locator: { ...canonical.locator, endChar: 512 },
        matchSpan: [512, 513],
      },
    ],
  }).hits[0];
  assert.equal(last.preview.offset, 2);
  assert.equal(last.excerpt, terminal.slice(2));
  assert.ok(validPracticalHit(last, last.sourcePath));
  const hit = docPreview("a".repeat(511) + "😀", 512);
  assert.equal(hit.excerpt.length, 511);
  assert.ok(validPracticalHit(hit, hit.sourcePath));
});
