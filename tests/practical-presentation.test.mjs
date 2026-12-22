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
import { practicalMixedObservedReply } from "../tools/internal/current-fixture-reply.mjs";
import { bindScaleReads } from "../core/storage/scale-reads.mjs";
import { admitsHighlight } from "../core/highlight-work.mjs";
import {
  MD_SCALE_PROFILE,
  BATCHED_PDF_PROFILE,
  checkedBatchedPdfUnit,
  checkedScaleUnit,
} from "../core/extraction-profile.mjs";
import { DOCX_SCALE_PROFILE, checkedDocxScaleUnitBytes } from "../core/docx-scale-evidence.mjs";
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

function docUnit(excerpt, endChar) {
  return {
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
}

function docPreview(excerpt, endChar) {
  const hit = {
    sourceId: "00000000-0000-4000-8000-000000000001",
    sourcePath: "test.docx",
    revision,
    profile: DOCX_SCALE_PROFILE,
    ...docUnit(excerpt, endChar),
    matchSpan: [0, 1],
  };
  return presentPractical({ hits: [hit] }).hits[0];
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

function accepts(hit) {
  const validate = practicalMixedObservedReply(
    [{ id: hit.sourceId, pathKey: hit.sourcePath }],
    "verified",
  );
  const result = {
    basis: "verified-index-candidates",
    corpusFreshness: "unverified",
    completeWithinPlan: false,
    hits: [hit],
    withheld: 0,
  };
  return validate({ v: 1, id: 1, ok: true, result }, "search", 1, "public", 5);
}

// Start from an admitted full unit, then exercise the public receiver on the projection.
function projection(profile, excerpt, matchSpan) {
  const common = { sourceId: "00000000-0000-4000-8000-000000000001", revision, profile, matchSpan };
  let unit;
  if (profile === MD_SCALE_PROFILE) {
    const end = Buffer.byteLength(excerpt);
    unit = checkedScaleUnit({ id: "h1", start: 0, end, line: 1, excerpt }, end);
    common.sourcePath = "test.md";
  } else if (profile === BATCHED_PDF_PROFILE) {
    const locator = { ...pdfUnits[0].locator, endWord: excerpt.split(" ").length };
    unit = checkedBatchedPdfUnit({ id: pdfUnits[0].id, locator, excerpt });
    common.sourcePath = "test.pdf";
  } else {
    unit = docUnit(excerpt, [...excerpt].length);
    checkedDocxScaleUnitBytes(unit);
    common.sourcePath = "test.docx";
  }
  return presentPractical({ hits: [{ ...common, ...unit }] }).hits[0];
}

function project(profile, excerpt, matchSpan = [0, 1]) {
  const hit = projection(profile, excerpt, matchSpan);
  assert.ok(accepts(hit));
  return hit;
}

test("verified Markdown byte extent accounts for both bounds and forced pairs", () => {
  const hit = project(MD_SCALE_PROFILE, "a".repeat(513));
  for (const end of [1048576, 512, 516]) assert.equal(accepts({ ...hit, end }), false);
  for (const end of [513, 514, 515]) assert.ok(accepts({ ...hit, end }));
  const cut = project(MD_SCALE_PROFILE, "a".repeat(511) + "😀");
  for (const end of [514, 516, 517]) assert.equal(accepts({ ...cut, end }), false);
});

test("verified PDF word extent respects visible and possible hidden separators", () => {
  const hit = project(BATCHED_PDF_PROFILE, "a".repeat(517));
  const valid = (row, endWord) => accepts({ ...row, locator: { ...row.locator, endWord } });
  assert.equal(valid(hit, 65536), false);
  assert.equal(valid(hit, 4), false);
  assert.ok(valid(hit, 3));
  const cut = project(BATCHED_PDF_PROFILE, "a".repeat(511) + "😀 b");
  assert.equal(valid(cut, 3), false);
  const space = project(BATCHED_PDF_PROFILE, "a".repeat(511) + " b");
  assert.equal(valid(space, 1), false);
  assert.equal(valid(space, 3), false);
  assert.equal(accepts({ ...space, excerpt: " " + "a".repeat(511) }), false);
  const split = project(BATCHED_PDF_PROFILE, "a".repeat(514), [65, 66]);
  assert.equal(split.preview.offset, 1);
  assert.equal(valid(split, 2), false);
  const wide = project(BATCHED_PDF_PROFILE, "猫".repeat(513));
  assert.equal(accepts({ ...wide, preview: { ...wide.preview, length: 4194304 } }), false);
});

test("verified DOCX byte ceiling includes visible bytes and pairs implied by endChar", () => {
  const hit = project(DOCX_SCALE_PROFILE, "猫".repeat(513));
  const valid = (length, endChar, kind = "fts-match") =>
    accepts({
      ...hit,
      preview: { ...hit.preview, length, kind },
      locator: { ...hit.locator, endChar },
    });
  const resource = "span-resource-limit";
  assert.equal(valid(4194304, 4194304, resource), false);
  const limit = 4194304 - 1024;
  assert.ok(valid(limit, limit, resource));
  assert.equal(valid(limit, limit - 1, resource), false);
  assert.ok(valid(limit - 2, limit - 3, resource));
  assert.equal(valid(limit, limit), false);
  assert.equal(valid(515, 513), false);
  assert.equal(valid(515, 516), false);
  const split = project(DOCX_SCALE_PROFILE, "a".repeat(514), [65, 66]);
  assert.equal(accepts({ ...split, locator: { ...split.locator, endChar: 513 } }), false);
});

test("valid partial windows survive both cut directions, split gaps and PDF space edges", () => {
  for (const profile of [MD_SCALE_PROFILE, BATCHED_PDF_PROFILE, DOCX_SCALE_PROFILE]) {
    for (const left of ["", "a", "😀", "a ", "猫 😀", "a b "]) {
      for (const right of ["a", " b", "😀", "😀 b", "a b", "猫 😀"]) {
        const text = left + "a".repeat(511) + right;
        for (const pos of [left.length, 65, 66, 67, left.length + 510])
          project(profile, text, [pos, pos + 1]);
      }
    }
  }
});

test("real mixed producer and framed receivers agree on both sides of the work cutoff", async (t) => {
  const f = fixture(t);
  discardDerived(f);
  const dense = "b ".repeat(8189) + "bx";
  const cases = [
    ["cat", "cat " + dense, "fts-match"],
    ["dog", "dog " + dense + "z", "span-resource-limit"],
    ["red blue", "red" + ",".repeat(600) + " blue", "span-too-wide"],
    ["fox", "fox " + "b".repeat(507) + "😀", "fts-match"],
  ];
  assert.equal(Buffer.byteLength(cases[0][1]), 16384);
  assert.equal(Buffer.byteLength(cases[1][1]), 16385);
  writeFileSync(join(f.sources, initial), cases.map(([, text]) => text).join("\n"));
  for (const file of ["original.pdf", "original.docx"])
    writeFileSync(join(f.sources, file), "synthetic");
  await refreshPracticalNamedMixed(f.root, {
    batchedPdfExtractor: (_path, rev, sink) =>
      publishWire(
        rev,
        sink,
        cases.map(([, excerpt], i) => ({
          id: "p1l" + (i + 1),
          excerpt,
          locator: { ...pdfUnits[0].locator, line: i + 1, endWord: excerpt.split(" ").length },
        })),
      ),
    docxExtractor: (_path, rev) => ({
      revision: rev,
      profile: DOCX_SCALE_PROFILE,
      outcome: "complete",
      properties: [],
      reasons: [],
      units: cases.map(([, excerpt], i) => {
        const unit = docUnit(excerpt, [...excerpt].length);
        unit.locator.path[1] = i + 1;
        unit.id = unit.locator.part + ":" + unit.locator.path.join(".");
        return unit;
      }),
    }),
  });
  for (const mode of ["practical-mixed", "practical-mixed-verified"]) {
    const { session } = markdownFramedPeer(t, f, mode, mode, true);
    await session.ready;
    for (const [term, text, kind] of cases) {
      const { hits } = await session.search(q(term));
      assert.equal(hits.length, 3);
      assert.equal(new Set(hits.map((hit) => hit.profile)).size, 3);
      for (const hit of hits) {
        assert.equal(hit.preview.kind, kind);
        assert.equal(hit.preview.offset, 0);
        assert.equal(hit.excerpt, text.slice(0, term === "fox" ? 511 : 512));
        assert.equal(hit.preview.digest, sourceDigest(text));
        assert.equal((await session.original(hit)).path, hit.sourcePath);
      }
    }
    await session.close();
  }
});

function acceptsKind(hit, kind) {
  return accepts({ ...hit, preview: { ...hit.preview, kind } });
}

test("partial work bounds retain uncertainty and admit equality for every profile", () => {
  const resource = "span-resource-limit";
  const derived = ["fts-match", "span-too-wide", "span-unavailable"];
  for (const profile of [MD_SCALE_PROFILE, BATCHED_PDF_PROFILE, DOCX_SCALE_PROFILE]) {
    const short = project(profile, "cat " + "b".repeat(509));
    assert.equal(acceptsKind(short, resource), false);
    // Every visible byte is charged; the feasible upper endpoint is 16 KiB.
    const upperEdge = "猫" + "ab".repeat(255) + "x" + "猫".repeat(5290);
    assert.equal(Buffer.byteLength(upperEdge), 16384);
    assert.ok(admitsHighlight(Buffer.from(upperEdge)));
    assert.equal(acceptsKind(project(profile, upperEdge), resource), false);
    const overUpper = upperEdge + "a";
    assert.equal(admitsHighlight(Buffer.from(overUpper)), false);
    const uncertain = project(profile, overUpper, resource);
    for (const kind of derived)
      assert.equal(acceptsKind(uncertain, kind), profile !== MD_SCALE_PROFILE);

    // All 256 visible charges fit exactly at 1 MiB. An additional charge
    // can be hidden beyond the window, or visible and therefore impossible.
    const bytes = 1024 ** 2;
    const prefix = "cat " + "ab".repeat(126);
    const sparse = prefix + "b".repeat(bytes - prefix.length);
    assert.ok(admitsHighlight(Buffer.from(sparse)));
    const edge = project(profile, sparse, [0, 3]);
    assert.ok(acceptsKind(edge, resource));
    const hidden = sparse.slice(0, -1) + "z";
    assert.equal(admitsHighlight(Buffer.from(hidden)), false);
    const hiddenCharge = project(profile, hidden, resource);
    assert.deepEqual(hiddenCharge.excerpt, edge.excerpt);
    for (const kind of derived) assert.ok(acceptsKind(hiddenCharge, kind));
    const visible = prefix + "c".repeat(bytes - prefix.length);
    assert.equal(admitsHighlight(Buffer.from(visible)), false);
    const visibleCharge = project(profile, visible, resource);
    for (const kind of derived) assert.equal(acceptsKind(visibleCharge, kind), false);

    // A cut forces a hidden supplementary character with four charged bytes.
    const cut = prefix + "b".repeat(511 - prefix.length) + "😀" + "b".repeat(bytes - 515);
    assert.equal(admitsHighlight(Buffer.from(cut)), false);
    const cutHit = project(profile, cut, resource);
    assert.equal(cutHit.excerpt.length, 511);
    for (const kind of derived) assert.equal(acceptsKind(cutHit, kind), false);
  }
});

test("binary work bounds account for known hidden separators and code points", () => {
  const resource = "span-resource-limit";
  const visible = "é" + "ab".repeat(255) + "x";
  const prefix = "cat " + "ab".repeat(126);
  const bytes = 1024 ** 2;
  for (const [profile, upperTail, lowerTail] of [
    [BATCHED_PDF_PROFILE, " " + "猫".repeat(5290), " c"],
    [DOCX_SCALE_PROFILE, "😀" + "猫".repeat(5289), "😀"],
  ]) {
    const upperEdge = visible + upperTail;
    assert.equal(Buffer.byteLength(upperEdge), 16384);
    assert.ok(admitsHighlight(Buffer.from(upperEdge)));
    assert.equal(acceptsKind(project(profile, upperEdge), resource), false);
    const body =
      prefix + "b".repeat(bytes - prefix.length - Buffer.byteLength(lowerTail)) + lowerTail;
    assert.equal(admitsHighlight(Buffer.from(body)), false);
    const hit = project(profile, body, resource);
    assert.equal(hit.excerpt.length, 512);
    for (const kind of ["fts-match", "span-too-wide", "span-unavailable"])
      assert.equal(acceptsKind(hit, kind), false);
  }
});

// A visible ASCII window with exactly the requested number of charges.
function sparsePrefix(charges, length = 512) {
  const runs = "ab".repeat(charges).slice(0, charges);
  return runs.padEnd(length, runs.at(-1));
}

test("exact Markdown surplus charges mixed UTF-8 bytes at equality and above", () => {
  const bytes = 1024 ** 2;
  for (const [tail, minimum] of [
    ["é", 2],
    ["猫", 3],
    ["é猫", 5],
    ["猫猫", 6],
    ["😀", 3],
  ]) {
    for (const excess of [0, 1]) {
      const prefix = sparsePrefix(256 - minimum + excess);
      const text = prefix.padEnd(bytes - Buffer.byteLength(tail), prefix.at(-1)) + tail;
      const admitted = admitsHighlight(Buffer.from(text));
      assert.equal(admitted, excess === 0 && tail !== "😀");
      const hit = project(MD_SCALE_PROFILE, text, admitted ? [0, 1] : "span-resource-limit");
      assert.equal(acceptsKind(hit, "fts-match"), excess === 0);
    }
  }
  for (const excess of [0, 1]) {
    const text = sparsePrefix(246 + excess, 511) + "😀" + "b".repeat(bytes - 520) + "é猫";
    assert.equal(admitsHighlight(Buffer.from(text)), !excess);
    assert.equal(accepts(projection(MD_SCALE_PROFILE, text, [0, 1])), !excess);
  }
});

test("a forced cut separates the ASCII runs on both sides, with no duplicated pair charge", () => {
  const bytes = 1024 ** 2;
  for (const profile of [MD_SCALE_PROFILE, BATCHED_PDF_PROFILE, DOCX_SCALE_PROFILE]) {
    for (const excess of [0, 1]) {
      const prefix = sparsePrefix(251 + excess, 511);
      const text = prefix + "😀" + "b".repeat(bytes - 515);
      const reversed = "b".repeat(bytes - 515) + "😀" + prefix;
      assert.equal(admitsHighlight(Buffer.from(text)), !excess);
      assert.equal(admitsHighlight(Buffer.from(reversed)), !excess);
      const first = projection(profile, text, [0, 1]);
      const last = projection(profile, reversed, [reversed.length - 1, reversed.length]);
      assert.equal(first.excerpt.length, 511);
      assert.equal(last.excerpt.length, 511);
      assert.equal(last.preview.offset, reversed.length - 511);
      assert.equal(accepts(first), !excess);
      assert.equal(accepts(last), !excess);
    }
  }
});

test("PDF hidden word transitions reuse the cut pair as the required inner word", () => {
  const bytes = 1024 ** 2;
  for (const excess of [0, 1]) {
    const prefix = sparsePrefix(249 + excess, 510) + " ";
    const text = prefix + "😀 " + "c".repeat(bytes - 516);
    const reversed = "c".repeat(bytes - 516) + " 😀" + prefix.slice(0, -1).padStart(511, " ");
    for (const [body, span] of [
      [text, [0, 1]],
      [reversed, [reversed.length - 1, reversed.length]],
    ]) {
      assert.equal(Buffer.byteLength(body), bytes);
      assert.equal(admitsHighlight(Buffer.from(body)), !excess);
      const hit = projection(BATCHED_PDF_PROFILE, body, span);
      assert.equal(hit.excerpt.length, 511);
      assert.equal(accepts(hit), !excess);
    }
  }
});

test("sparse non-ASCII edges require hidden runs, but a hidden PDF separator can supply one", () => {
  const bytes = 1024 ** 2;
  for (const profile of [MD_SCALE_PROFILE, BATCHED_PDF_PROFILE, DOCX_SCALE_PROFILE]) {
    for (const excess of [0, 1]) {
      const prefix = sparsePrefix(253 + excess, 511) + "é";
      const text = prefix + "b".repeat(bytes - 513);
      const last = "b".repeat(bytes - 513) + "é" + prefix.slice(0, -1);
      assert.equal(admitsHighlight(Buffer.from(text)), !excess);
      assert.equal(admitsHighlight(Buffer.from(last)), !excess);
      assert.equal(accepts(projection(profile, text, [0, 1])), !excess);
      assert.equal(accepts(projection(profile, last, [last.length - 1, last.length])), !excess);
    }
  }
  const prefix = sparsePrefix(252, 511) + "é";
  const text = prefix + " " + "b".repeat(bytes - 514);
  assert.ok(admitsHighlight(Buffer.from(text)));
  project(BATCHED_PDF_PROFILE, text);
});

test("near-cutoff canonical projections preserve genuine kinds across mixed boundary shapes", () => {
  // Produce sparse and dense full bodies with both omitted sides, mixed
  // code points, ASCII continuations, separators, and cut candidates.
  for (const profile of [MD_SCALE_PROFILE, BATCHED_PDF_PROFILE, DOCX_SCALE_PROFILE]) {
    for (const left of ["a", "é", "😀 ", "猫😀", "a b "]) {
      for (const right of ["a", " b", "😀", "猫 é"]) {
        const middle = sparsePrefix(left.length % 2 ? 511 : 480, 511);
        const text = "a".repeat(262144) + left + middle + right + "a".repeat(262144);
        const admitted = admitsHighlight(Buffer.from(text));
        if (!admitted) project(profile, text, "span-resource-limit");
        else {
          for (const pos of [0, 262143, 262144 + left.length + 64, text.length - 1])
            project(profile, text, [pos, pos + 1]);
        }
      }
    }
  }
});

test("DOCX pair allocation accounts for both omitted sides and a continuing visible run", () => {
  const bytes = 1024 ** 2;
  for (const excess of [0, 1]) {
    for (const [tail, visibleCharges] of [
      ["😀", 251],
      ["😀a", 250],
    ]) {
      const visible = "é" + sparsePrefix(visibleCharges - 4 + excess, 510) + "é";
      const prefix = "a".repeat(bytes - Buffer.byteLength(visible + tail));
      const text = prefix + visible + tail;
      const pos = prefix.length + 64;
      const hit = projection(DOCX_SCALE_PROFILE, text, [pos, pos + 1]);
      assert.equal(hit.excerpt, visible);
      assert.equal(admitsHighlight(Buffer.from(text)), !excess);
      assert.equal(accepts(hit), !excess);
    }
    const visible = sparsePrefix(252 + excess);
    const text = "😀" + "a".repeat(bytes - 516) + visible;
    const hit = projection(DOCX_SCALE_PROFILE, text, [text.length - 1, text.length]);
    assert.equal(hit.excerpt, visible);
    assert.equal(accepts(hit), !excess);
    assert.equal(admitsHighlight(Buffer.from(text)), !excess);
  }
});

test("dense canonical hits retain five verified results and disclose a resource fallback", async (t) => {
  const f = fixture(t);
  discardDerived(f);
  const lines = ["a ", "A. ", "Á ", "a,", "a a "].map((s) => s.repeat(16384));
  writeFileSync(join(f.sources, initial), lines.join("\n"));
  await refreshPracticalNamedMixed(f.root);
  const mode = "practical-mixed-verified";
  const { session } = markdownFramedPeer(t, f, mode, mode, true);
  await session.ready;
  const { hits, withheld } = await session.search(q("a"));
  assert.equal(hits.length, 5);
  assert.equal(withheld, 0);
  for (const hit of hits) {
    assert.equal(hit.preview.kind, "span-resource-limit");
    assert.equal(hit.preview.offset, 0);
    assert.equal(hit.excerpt, lines[hit.line - 1].slice(0, 512));
    assert.equal(hit.preview.digest, sourceDigest(lines[hit.line - 1]));
    assert.equal(accepts({ ...hit, preview: { ...hit.preview, offset: 1 } }), false);
  }
  const original = await session.original(hits[0]);
  assert.equal(original.to.ch, hits[0].preview.length);
  const modal = createSearchModal(
    Modal,
    { mixed: true, namedMixed: true, coverageText: () => "" },
    () => {},
    true,
  );
  modal.open();
  modal.render({ hits });
  assert.match(
    modal.results.children[0].children[0].textContent,
    /First window \(FTS preview resource limit\) \[0, 512\)/u,
  );
  const phrase = await session.search(q("a a"));
  assert.ok(phrase.hits.length > 0);
  assert.ok(phrase.hits.every((h) => h.preview.kind === "span-resource-limit"));
  await session.close();
});

test("span budget precedes SQL and admitted malformed markers still fail closed", () => {
  let lookups = 0;
  let marked;
  const reads = bindScaleReads(
    {
      prepare: () => ({
        get() {
          lookups++;
          return { marked };
        },
      }),
    },
    true,
  );
  const span = (text) => reads.matchSpan(1, '"a"', Buffer.from(text));
  const dense = "a ".repeat(8192);
  marked = Buffer.concat([Buffer.from([255, 97, 254]), Buffer.from(dense.slice(1))]);
  assert.deepEqual(span(dense), [0, 1]);
  assert.equal(lookups, 1);
  for (const text of [dense + "a", "a ".repeat(262144), "Á ".repeat(65536), "- ".repeat(16384)])
    assert.equal(span(text), "span-resource-limit");
  assert.equal(lookups, 1);
  for (const invalid of [
    [255, 97],
    [254, 97],
    [255, 255, 97, 254],
    [255, 254, 97],
    [255, 98, 254],
  ]) {
    marked = Buffer.from(invalid);
    assert.equal(span("a"), null);
  }
});
