import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./support/copied-desktop-fixture.mjs";
import { createObservedSearchModal } from "../plugin/synthetic/observed-search-modal.cjs";
import { BATCHED_PDF_PROFILE } from "../core/extraction-profile.mjs";
import { admitsHighlight } from "../core/highlight-work.mjs";
import { sourceDigest } from "../core/source-primitives.mjs";
import { presentPractical, validPracticalHit } from "../tools/internal/practical-presentation.mjs";

const marks = (element) =>
  element.children.filter((child) => child.tag === "mark").map((child) => child.textContent);

const short = "😀 match 😀";
const long = short + " " + "x".repeat(300) + " match " + "y".repeat(700);
const wide = "😀 match " + "!".repeat(600) + " end";
const limited = short + " " + "ab".repeat(9000);

for (const [locale, place, labels, badges, tips] of [
  [
    "en",
    "Page 5, line 12",
    [
      "Preview: match too long to show in full",
      "Preview: limit reached while locating match",
      "Preview: match location unknown",
      "Partial excerpt",
    ],
    ["2 matches", "≥2 matches"],
    [
      "Occurrences in indexed document text",
      "At least this many indexed occurrences; count or extraction incomplete",
    ],
  ],
  [
    "ru",
    "Страница 5, строка 12",
    [
      "Предпросмотр: совпадение слишком длинное для полного показа",
      "Предпросмотр: достигнут лимит определения места совпадения",
      "Предпросмотр: место совпадения неизвестно",
      "Неполный фрагмент",
    ],
    ["2 совпадения", "≥2 совпадения"],
    [
      "Совпадения в индексированном тексте документа",
      "Не менее указанного числа совпадений; подсчёт или извлечение неполны",
    ],
  ],
]) {
  test(`copied result inspection (${locale})`, async (t) => {
    const ru = locale === "ru";
    const sourcePath = "match.pdf";
    const location = sourcePath + ": " + (ru ? "страница 5, строка 12" : "page 5, line 12");
    const sourceId = "00000000-0000-4000-8000-000000000001";
    assert.equal(admitsHighlight(Buffer.from(limited)), false);
    for (const [index, [excerpt, matchSpan, kind]] of [
      [wide, [3, wide.length], "span-too-wide"],
      [limited, "span-resource-limit", "span-resource-limit"],
      [long, null, "span-unavailable"],
      [long, [3, 8], "fts-match"],
      [short, [3, 8], "fts-match"],
      [short, undefined, undefined],
    ].entries()) {
      const unit = {
        sourceId,
        sourcePath,
        revision: "a".repeat(64),
        profile: BATCHED_PDF_PROFILE,
        id: "p5l12",
        locator: {
          kind: "pdf-page",
          page: 5,
          line: 12,
          startWord: 0,
          endWord: excerpt.split(" ").length,
          box: [1, 1, 10, 10],
        },
        excerpt,
      };
      const hit = kind ? presentPractical({ hits: [{ ...unit, matchSpan }] }).hits[0] : unit;
      const full = excerpt.slice(0, 512);
      assert.equal(hit.excerpt, full);
      if (kind) {
        assert.ok(validPracticalHit(hit, sourcePath));
        assert.deepEqual(hit.preview, {
          kind,
          offset: 0,
          length: excerpt.length,
          digest: sourceDigest(excerpt),
        });
      }
      const { host, session, operations } = fixture(t, excerpt, sourcePath);
      session.pinFile = operations.pinFile;
      const search = session.search;
      let complete;
      session.search = async ({ selection }) => ({
        ...(await search()),
        hits: [hit],
        window: {
          kind: selection.kind,
          offset: 0,
          total: 2,
          exact: true,
          hasPrevious: false,
          hasNext: false,
        },
        matchCounts: [{ sourceId, count: 2, complete }],
      });
      class Surface extends host.CaptureModal {
        persistent = true;
      }
      const modal = createObservedSearchModal(
        Surface,
        host.plugin.app,
        session,
        async () => ({ kind: "native-pdf-handoff", status: "accepted" }),
        () => {},
        undefined,
        () => true,
        locale,
      );
      modal.open();
      t.after(() => modal.close());
      modal.input.value = index === 0 ? "match end" : "match";
      for (complete of [true, false]) {
        await modal.search({ kind: "sources", offset: 0 });
        const [button, ...actions] = modal.results.children[0].children;
        const [title, badge] = button.children[0].children;
        const body = button.children[2];
        const metadata = place + (labels[index] ? " · " + labels[index] : "");
        const highlighted = kind === "fts-match";
        const check = (text, expanded) => {
          assert.equal(
            button.textContent,
            "match.pdf" + badges[Number(!complete)] + metadata + text,
          );
          assert.equal(body.textContent, text);
          assert.deepEqual(marks(title), highlighted ? ["match"] : []);
          assert.deepEqual(
            marks(body),
            highlighted ? (expanded && index === 3 ? ["match", "match"] : ["match"]) : [],
          );
        };
        assert.equal(button.children[1].textContent, metadata);
        assert.equal(button.attr.title, location);
        assert.equal(button.attr["aria-description"], location);
        assert.equal(badge.attr.title, tips[Number(!complete)]);
        const clipped = index < 4 ? [...full].slice(0, 239).join("") + "…" : full;
        check(clipped, false);
        assert.equal(actions.length, index < 4 ? 2 : 1);
        const drill = actions.at(-1);
        assert.equal(
          drill.textContent,
          ru ? "Найти совпадения в документе" : "Find matches in document",
        );
        assert.equal(drill.disabled, false);
        if (index < 4) {
          const toggle = actions[0];
          assert.equal(toggle.textContent, ru ? "Показать ещё" : "Show more");
          assert.equal(toggle.attr["aria-expanded"], "false");
          toggle.activate("Enter");
          assert.equal(toggle.textContent, ru ? "Свернуть" : "Show less");
          assert.equal(toggle.attr["aria-expanded"], "true");
          check(full, true);
          toggle.activate(" ");
          assert.equal(toggle.attr["aria-expanded"], "false");
          check(clipped, false);
        }
        await button.activate("Enter");
        assert.equal(
          modal.status.textContent,
          ru
            ? "Obsidian принял запрос на открытие PDF. Показ не подтверждён."
            : "Obsidian accepted the PDF request. Display unconfirmed.",
        );
        await drill.activate("Enter");
        assert.equal(modal.pageControls.previous.disabled, true);
        assert.equal(modal.results.children[0].children.length, actions.length);
      }
    }
  });
}
