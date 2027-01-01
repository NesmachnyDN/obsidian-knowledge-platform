import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { q, initial, fixture, discardDerived } from "./support/markdown-pilot.mjs";
import { markdownFramedPeer } from "./support/markdown-framed-peer.mjs";
import { refreshPracticalNamedMixed } from "../tools/internal/candidate-named-mixed.mjs";
import { practicalMixedObservedReply } from "../tools/internal/current-fixture-reply.mjs";
import { createSearchModal } from "../tools/synthetic-plugin-fixture/search-modal.cjs";
import { Modal } from "./support/modal-test-double.mjs";
import { pdfUnits, publishWire } from "./support/practical-pdf.mjs";
import { DOCX_SCALE_PROFILE } from "../core/docx-scale-evidence.mjs";
import { admitsHighlight } from "../core/highlight-work.mjs";

const derived = ["fts-match", "span-too-wide", "span-unavailable"];
const resource = "span-resource-limit";
const cases = [
  ["dense late match", "md", "b ".repeat(524286) + " cat", resource, derived],
  ["short admitted match", "md", "cat " + "b".repeat(509), "fts-match", [resource]],
  [
    "C2 exact MD byte surplus",
    "md",
    "b".repeat(512) + "猫".repeat(20000) + " cat",
    resource,
    derived,
  ],
  [
    "MD overUpper byte extent with a searchable token",
    "md",
    "cat 猫" + "ab".repeat(253) + "x" + "猫".repeat(5290) + "a",
    resource,
    derived,
  ],
  [
    "C2 exact PDF word transitions",
    "pdf",
    "b".repeat(1048576 - 402) + " c".repeat(199) + " cat",
    resource,
    derived,
  ],
  [
    "C2 exact DOCX non-ASCII edge",
    "docx",
    "ab".repeat(31) + "b".repeat(449) + "é" + "b".repeat(4194304 - 517) + " cat",
    resource,
    derived,
  ],
];

async function publish(t, extension, excerpt) {
  const f = fixture(t);
  discardDerived(f);
  if (extension === "md") {
    writeFileSync(join(f.sources, initial), excerpt);
    await refreshPracticalNamedMixed(f.root);
  } else {
    writeFileSync(join(f.sources, initial), "other");
    writeFileSync(join(f.sources, "original." + extension), "synthetic");
    await refreshPracticalNamedMixed(f.root, {
      batchedPdfExtractor: (_path, rev, sink) =>
        publishWire(rev, sink, [
          {
            ...pdfUnits[0],
            excerpt,
            locator: { ...pdfUnits[0].locator, endWord: excerpt.split(" ").length },
          },
        ]),
      docxExtractor: (_path, rev) => ({
        revision: rev,
        profile: DOCX_SCALE_PROFILE,
        outcome: "complete",
        properties: [],
        reasons: [],
        units: [
          {
            id: "word/document.xml:0.1",
            label: "text",
            excerpt,
            locator: {
              kind: "docx-structure",
              part: "word/document.xml",
              path: [0, 1],
              startChar: 0,
              endChar: [...excerpt].length,
              cellRange: null,
            },
          },
        ],
      }),
    });
  }
  return f;
}

for (const [name, extension, excerpt, genuine, rejectedKinds] of cases) {
  for (const mode of ["practical-mixed", "practical-mixed-verified"]) {
    test(`${mode} refuses impossible kind-only mutations before rendering: ${name}`, async (t) => {
      const f = await publish(t, extension, excerpt);
      assert.equal(admitsHighlight(Buffer.from(excerpt)), genuine !== resource);
      const verified = mode.endsWith("-verified");
      const contradictions = [];
      for (const kind of rejectedKinds) {
        const peer = markdownFramedPeer(t, f, mode, mode, true);
        await peer.session.ready;
        const validate = practicalMixedObservedReply(
          peer.binding.sources,
          verified ? "verified" : "strict",
        );
        let packet;
        peer.mapReply((message) => {
          if (message.result) packet = structuredClone(message);
          return message;
        });
        const modal = createSearchModal(
          Modal,
          {
            mixed: true,
            namedMixed: true,
            verified,
            coverageText: () => "",
            search: () => peer.session.search(q("cat")),
          },
          () => {},
          true,
        );
        modal.open();
        modal.input.value = "cat";
        await modal.search();
        assert.equal(modal.hits.length, 1);
        const [hit] = modal.hits;
        assert.equal(hit.preview.kind, genuine);
        assert.equal(hit.preview.offset, 0);
        assert.equal(hit.preview.length, excerpt.length);
        assert.equal(hit.excerpt, excerpt.slice(0, 512));
        const label =
          genuine === resource
            ? /First window \(FTS preview resource limit\) \[0, 512\)/u
            : /FTS match \[0, 512\)/u;
        assert.match(modal.results.children[0].children[0].textContent, label);
        const target = await peer.session.original(hit);
        assert.equal(target.path, hit.sourcePath);
        if (extension === "md") assert.equal(target.to.ch, excerpt.length);
        else assert.deepEqual(target.locator, hit.locator);
        const accepted = (message) => validate(message, "search", message.id, "public", 5);
        assert.ok(accepted(packet));
        const forged = structuredClone(packet);
        forged.result.hits[0].preview.kind = kind;
        const valid = accepted(forged);
        peer.mapReply((message) => {
          if (message.result) message.result.hits[0].preview.kind = kind;
          return message;
        });
        await modal.search();
        const rows = modal.hits.length;
        const rendered = modal.results.children.length;
        const status = modal.status.textContent;
        const failed = peer.session.failed();
        if (rows)
          await assert.rejects(peer.session.original(modal.hits[0]), /BAD_RESPONSE|REVOKED/);
        contradictions.push({ kind, valid, rows, rendered, status, failed });
        await peer.session.close();
      }
      assert.deepEqual(
        contradictions,
        rejectedKinds.map((kind) => ({
          kind,
          valid: false,
          rows: 0,
          rendered: 0,
          status: "This search could not be completed. Contact your administrator for help.",
          failed: true,
        })),
      );
    });
  }
}
