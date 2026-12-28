import assert from "node:assert/strict";
import test from "node:test";
import locale from "../tools/internal/search-locale.cjs";
import highlight from "../tools/internal/search-highlight.cjs";
import presentation from "../tools/internal/search-presentation.cjs";
import entry from "../plugin/desktop/entry.cjs";
import { Modal } from "./support/modal-test-double.mjs";
import { fixture } from "./support/copied-desktop-fixture.mjs";

const { searchLocale, translate, matchCountLabel, resultStatus } = locale;
const marks = (element) =>
  element.children.filter((child) => child.tag === "mark").map((child) => child.textContent);

test("registered desktop locale is the supported host API only, with EN fallback", () => {
  class Plugin {}
  const host = { Plugin, Modal };
  for (const [getLanguage, expected] of [
    [() => "ru", "ru"],
    [() => "ru-RU", "ru"],
    [() => "en", "en"],
    [() => "ja", "en"],
    [
      () => {
        throw Error("not available");
      },
      "en",
    ],
    [undefined, "en"],
  ]) {
    const Desktop = entry.createDesktopPlugin({ ...host, getLanguage });
    const instance = new Desktop();
    assert.equal(searchLocale(instance.okpLocale), expected);
  }
  assert.equal(translate("ja", "Search"), "Search");
  assert.equal(translate("ru", "Search"), "Поиск");
});

test("Russian match and document plurals preserve lower-bound disclosures", () => {
  for (const [count, form] of [
    [1, "совпадение"],
    [2, "совпадения"],
    [5, "совпадений"],
    [11, "совпадений"],
    [21, "совпадение"],
    [24, "совпадения"],
    [112, "совпадений"],
  ]) {
    assert.equal(matchCountLabel("ru", count, false), `≥${count} ${form}`);
  }
  assert.match(resultStatus("ru", 2, true), /2 проверенных документа/u);
  assert.match(resultStatus("ru", 5, false), /5 проверенных фрагментов/u);
  assert.match(resultStatus("ru", 0, true), /Корпус проверен не полностью/u);
  assert.equal(matchCountLabel("en", 1, true), "1 match");
});

test("display-only highlighting is exact, token-aware and never inserts HTML", () => {
  const parent = new Modal().contentEl;
  const body = parent.createEl("span");
  const text = "Слово слово <слово> словокод word.word word_ word";
  highlight.markText(body, text, "слово");
  assert.equal(body.textContent, text);
  assert.deepEqual(marks(body), ["Слово", "слово", "слово"]);
  highlight.markText(body, text, "word");
  assert.deepEqual(marks(body), ["word"]);
  highlight.markText(body, "word. word.word word..", "word");
  assert.deepEqual(marks(body), ["word"]);
  highlight.markText(body, "тест фраза; ТЕСТ ФРАЗА; тест другая фраза", "тест фраза");
  assert.deepEqual(marks(body), ["тест фраза", "ТЕСТ ФРАЗА"]);
  highlight.markText(body, "a.b axb", "a.b");
  assert.deepEqual(marks(body), ["a.b"]);
  highlight.markText(body, "<script>alert(1)</script>", "<script>");
  assert.equal(body.textContent, "<script>alert(1)</script>");
  assert.deepEqual(marks(body), []);
  assert.deepEqual(highlight.ranges("word middle word", "word", { left: false, right: false }), []);
});

test("verified copied preview highlights safely in both collapsed and expanded text", () => {
  const root = new Modal().contentEl;
  const body = root.createEl("span");
  const hit = {
    excerpt: "word middle word",
    preview: { kind: "fts-match", offset: 0, length: 16 },
  };
  presentation.markExcerpt(body, hit, "word middle word", "word");
  assert.deepEqual(marks(body), ["word", "word"]);
  presentation.markExcerpt(body, hit, "word middle wor…", "word", true);
  assert.equal(body.textContent, "word middle wor…");
  assert.deepEqual(marks(body), ["word"]);
  presentation.markExcerpt(
    body,
    { ...hit, preview: { kind: "span-unavailable" } },
    hit.excerpt,
    "word",
  );
  assert.deepEqual(marks(body), []);
  presentation.markExcerpt(
    body,
    { ...hit, preview: { kind: "fts-match", offset: 3, length: 25 } },
    hit.excerpt,
    "word",
  );
  assert.deepEqual(marks(body), []);
});

test("actual shared copied modal uses locale for controls, verified results and invalidation", async (t) => {
  const f = fixture(t, "Слово и слово. <слово>", "Слово.md");
  f.host.plugin.okpLocale = "ru";
  const originalSearch = f.session.search;
  f.session.search = async () => {
    const reply = await originalSearch();
    reply.hits[0].sourceId = "00000000-0000-4000-8000-000000000001";
    return reply;
  };
  await f.register().search();
  const { modal } = f.host;
  assert.equal(modal.title, "Поиск OKP");
  assert.equal(modal.submit.textContent, "Поиск");
  assert.equal(modal.filter.summary.textContent, "Фильтр по свойствам");
  assert.equal(modal.results.attr["aria-label"], "Результаты поиска");
  modal.input.value = "слово";
  await modal.search();
  assert.match(modal.status.textContent, /1 проверенный документ/u);
  assert.match(modal.coverage.textContent, /Не показано: 1/u);
  const row = modal.results.children[0];
  const button = row.children[0];
  assert.equal(button.children[0].textContent, "Слово.md");
  assert.deepEqual(marks(button.children[0]), ["Слово"]);
  assert.match(row.textContent, /Найти совпадения в документе/u);
  const drill = row.children.find((child) => child.textContent === "Найти совпадения в документе");
  assert.match(drill.attr.style, /margin: 0 12px 10px/u);
  assert.match(modal.groupControls.attr.style, /flex-wrap:wrap.*margin-top:12px/u);
  await drill.activate("Enter");
  assert.match(modal.status.textContent, /проверенный фрагмент/u);
  assert(modal.groupControls.children.some((child) => child.textContent === "По документам"));
  modal.invalidate();
  assert.match(modal.status.textContent, /Источники или доступ изменились/u);
  assert.equal(modal.results.children.length, 0);
});

test("Russian persistent view registers native command and ribbon labels, and controls retain phases", async () => {
  const { registerCopiedDesktopSearch } =
    await import("../plugin/desktop/copied-search-view.cjs").then((m) => m.default);
  const { mountIndexControls } = await import("../plugin/desktop/copied-index-controls.cjs").then(
    (m) => m.default,
  );
  const commands = [];
  let ribbon;
  const plugin = {
    okpLocale: "ru",
    app: { workspace: { getLeavesOfType: () => [] } },
    registerView() {},
    addCommand(command) {
      commands.push(command);
    },
    addRibbonIcon(_icon, title) {
      ribbon = title;
      return { remove() {} };
    },
  };
  const owner = {
    dispose() {},
    snapshot: () => ({ phase: "paused", dirty: true }),
    subscribe: () => () => {},
  };
  const view = registerCopiedDesktopSearch(class {}, plugin, () => owner, true, false);
  assert.equal(ribbon, "Поиск OKP");
  assert.deepEqual(
    commands.map(({ name }) => name),
    [
      "Открыть поиск OKP",
      "Поиск OKP по копии хранилища (только чтение)",
      "Начать сверку индекса OKP",
      "Приостановить индексирование OKP после текущего этапа",
      "Возобновить сверку индекса OKP",
    ],
  );
  const root = new Modal().contentEl;
  const controls = mountIndexControls(root, owner, () => true, "ru");
  assert.equal(root.children[0].attr["aria-label"], "Управление индексом");
  assert.match(root.textContent, /На паузе.*Требуется сверка/u);
  controls.dispose();
  view.dispose();
});
