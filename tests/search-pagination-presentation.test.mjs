import assert from "node:assert/strict";
import test from "node:test";
import { Modal } from "./support/modal-test-double.mjs";
import { renderGroupingControls } from "../tools/internal/search-presentation.cjs";

for (const [locale, back, forward, caption] of [
  ["en", "Previous", "Next", "Results per page"],
  ["ru", "Назад", "Далее", "Результатов на странице"],
]) {
  test(`compact native pagination (${locale})`, () => {
    const groupControls = new Modal().contentEl;
    const modal = { locale, groupControls, pageSize: 5, shown: true };
    renderGroupingControls(modal, { kind: "sources", offset: 0 }, {}, (current) => current());
    const { previous, next, size } = modal.pageControls;
    for (const [button, arrow, name] of [
      [previous, "←", back],
      [next, "→", forward],
    ]) {
      assert.equal(button.tag, "button");
      assert.equal(button.attr.type, "button");
      assert.equal(button.textContent, arrow);
      assert.equal(button.attr.title, name);
      assert.equal(button.attr["aria-label"], name);
      assert.match(button.attr.style, /padding: 2px 6px/u);
      assert.equal(button.disabled, true);
    }
    const label = groupControls.children.find((el) => el.tag === "label");
    assert.equal(label.children[0], size);
    assert.ok(label.textContent.startsWith(caption));
    assert.equal(size.tag, "select");
    assert.match(size.attr.style, /width: auto/u);
    assert.match(size.attr.style, /justify-self: start/u);
    assert.deepEqual(
      size.children.map((el) => el.attr.value),
      ["5", "10", "20"],
    );
    assert.equal(size.value, "5");
    size.value = "15";
    size.handlers.change();
    assert.equal(modal.pageSize, 5);
  });
}

for (const [locale, labels, unknown, limit] of [
  [
    "en",
    [
      "1–5 · Found in index: 10 documents · Page 1/2",
      "In this document · Verified on page 5 · Found in index: ≥5 fragments · Total unknown",
      "100001–100005 · Found in index: 100010 documents · Page 20001/20002",
      "6–10 · Found in index: 10 documents · Page 2/2",
    ],
    "Next page unavailable. More results unknown. Refine your query.",
    "Page limit reached. More results in the index, but no next page. Refine your query.",
  ],
  [
    "ru",
    [
      "1–5 · В индексе найдено 10 документов · Страница 1/2",
      "В этом документе · Проверено на странице 5 · В индексе найдено ≥5 фрагментов · Общее число неизвестно",
      "100001–100005 · В индексе найдено 100010 документов · Страница 20001/20002",
      "6–10 · В индексе найдено 10 документов · Страница 2/2",
    ],
    "Следующая страница недоступна. Неизвестно, есть ли ещё результаты. Уточните запрос.",
    "Достигнут предел страниц. В индексе есть ещё результаты, но следующая страница недоступна. Уточните запрос.",
  ],
]) {
  test(`copied page status and actions (${locale})`, () => {
    for (const [index, offset, total, hasNext, note] of [
      [0, 0, 10, true, ""],
      [1, 0, 5, null, unknown],
      [2, 100000, 100010, true, limit],
      [3, 5, 10, false, ""],
    ]) {
      const groupControls = new Modal().contentEl;
      const calls = [];
      const modal = {
        locale,
        groupControls,
        pageSize: 5,
        shown: true,
        search: (...args) => calls.push(args),
      };
      const selection = { kind: hasNext === null ? "source" : "sources", offset };
      const window = {
        ...selection,
        total,
        hasNext,
        hasPrevious: offset > 0,
        exact: hasNext !== null,
      };
      renderGroupingControls(modal, selection, { window, hits: Array(5) }, (current) => current());
      const status = groupControls.children[0];
      assert.equal(status.attr.role, "status");
      assert.equal(status.textContent, labels[index] + (note ? " · " + note : ""));
      const { previous, next, size } = modal.pageControls;
      assert.equal(previous.disabled, offset === 0);
      assert.equal(next.disabled, index !== 0);
      assert.equal(Boolean(size.disabled), false);
      if (!previous.disabled) previous.handlers.click();
      if (!next.disabled) next.handlers.click();
      size.value = "10";
      size.handlers.change();
      assert.deepEqual(calls, [
        ...(offset ? [[{ ...selection, offset: offset - 5 }, "previous"]] : []),
        ...(index === 0 ? [[{ ...selection, offset: 5 }, "next"]] : []),
        [{ ...selection, offset: 0 }, "size"],
      ]);
    }
  });
}
