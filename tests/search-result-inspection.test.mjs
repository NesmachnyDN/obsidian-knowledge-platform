import assert from "node:assert/strict";
import test from "node:test";
import { Modal } from "./support/modal-test-double.mjs";
import { resultButton } from "../tools/internal/search-presentation.cjs";

for (const [locale, place, labels, badges, tips] of [
  [
    "en",
    "Page 5, line 12",
    [
      "Preview: match too long to show in full",
      "Preview: search limit reached before locating match",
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
      "Предпросмотр: достигнут лимит поиска, место совпадения неизвестно",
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
  test(`copied result inspection (${locale})`, () => {
    const sourcePath = "folder/match.pdf";
    const location = sourcePath + ": " + place;
    const excerpt = "😀 match 😀";
    for (const [index, preview] of [
      { kind: "span-too-wide", offset: 0, length: 1000 },
      { kind: "span-resource-limit", offset: 0, length: 1000 },
      { kind: "span-unavailable", offset: 0, length: 1000 },
      { kind: "fts-match", offset: 2, length: 1000 },
      { kind: "fts-match", offset: 0, length: excerpt.length },
      undefined,
    ].entries()) {
      for (const complete of [true, false]) {
        const hit = {
          sourcePath,
          locator: { page: 5, line: 12 },
          excerpt,
          preview,
          matchCount: { count: 2, complete },
        };
        const { button, body } = resultButton(new Modal().contentEl, location, hit, excerpt, {
          locale,
          term: "match",
        });
        const [title, badge] = button.children[0].children;
        const metadata = place + (labels[index] ? " · " + labels[index] : "");
        assert.equal(
          button.textContent,
          "match.pdf" + badges[Number(!complete)] + metadata + excerpt,
        );
        assert.equal(button.children[1].textContent, metadata);
        assert.equal(button.attr.title, location);
        assert.equal(button.attr["aria-description"], location);
        assert.equal(badge.attr.title, tips[Number(!complete)]);
        assert.equal(body.textContent, excerpt);
        for (const element of [title, body]) {
          assert.equal(
            element.children.some((child) => child.tag === "mark"),
            preview?.kind === "fts-match",
          );
        }
      }
    }
  });
}
