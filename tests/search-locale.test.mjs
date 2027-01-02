import assert from "node:assert/strict";
import test from "node:test";
import locale from "../tools/internal/search-locale.cjs";
import highlight from "../tools/internal/search-highlight.cjs";
import presentation from "../tools/internal/search-presentation.cjs";
import entry from "../plugin/desktop/entry.cjs";
import observedModal from "../plugin/synthetic/observed-search-modal.cjs";
import { DOCX_SCALE_PROFILE } from "../core/docx-scale-evidence.mjs";
import { BATCHED_PDF_PROFILE } from "../core/extraction-profile.mjs";
import { presentPractical } from "../tools/internal/practical-presentation.mjs";
import { setup } from "./support/search-modal-setup.mjs";
import { Modal } from "./support/modal-test-double.mjs";
import { fixture } from "./support/copied-desktop-fixture.mjs";
import { ItemView, statusHost } from "./support/pilot-host-harness.mjs";
import { setImmediate as turn } from "node:timers/promises";

const { searchLocale, translate, matchCountLabel, resultStatus } = locale;
function persistentSurface(host) {
  return class extends host.CaptureModal {
    persistent = true;
  };
}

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
  assert.equal(resultStatus("ru", 0, true), "На этой странице нет проверенных документов.");
  assert.equal(resultStatus("en", 0, false), "No verified fragments on this page.");
  assert.equal(resultStatus("en", 2, false), "2 verified fragments (up to 5)");
  assert.equal(resultStatus("ru", 1, false), "1 проверенный фрагмент (до 5)");
  assert.equal(matchCountLabel("en", 1, true), "1 match");
  assert.equal(
    locale.indexedStatus("ru", { total: 12, exact: true, kind: "sources" }),
    "В индексе найдено 12 документов",
  );
  assert.equal(
    locale.indexedStatus("ru", { total: 22, exact: false, kind: "fragments" }),
    "В индексе найдено ≥22 фрагмента",
  );
  assert.equal(
    locale.indexedStatus("en", { total: 1, exact: true, kind: "sources" }),
    "Found in index: 1 document",
  );
});

test("display-only highlighting is exact, token-aware and never inserts HTML", () => {
  const parent = new Modal().contentEl;
  const body = parent.createEl("span");
  const text = "Слово слово <слово> словокод word.word word_ word";
  highlight.markText(body, text, "слово");
  assert.equal(body.textContent, text);
  assert.deepEqual(marks(body), ["Слово", "слово", "слово"]);
  for (const mark of body.children.filter((child) => child.tag === "mark")) {
    assert.match(
      mark.attr.style,
      /background:var\(--text-highlight-bg, rgba\(var\(--color-yellow-rgb, 224, 172, 0\), 0\.32\)\);/u,
    );
    assert.match(mark.attr.style, /color:var\(--text-normal\);/u);
  }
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

async function retrySearch(modal, ru, previous) {
  const form = modal.contentEl.children[0];
  assert.equal(form.children[0].children[1], modal.submit);
  assert.equal(modal.submit.textContent, ru ? "Поиск" : "Search");
  assert.ok(!modal.submit.disabled);
  assert.deepEqual(modal.results.children, []);
  await form.handlers.submit({ preventDefault() {} });
  assert.equal(modal.hits.length, 1);
  assert.notEqual(modal.hits[0], previous);
  await modal.results.children[0].children[0].activate("Enter");
}

test("partial DOCX handoff preserves the full delivered window and structural address in RU and EN", async (t) => {
  const excerpt = "a".repeat(63) + " word " + "b".repeat(443);
  const text = "x".repeat(10) + excerpt + "y".repeat(78);
  const { hits } = presentPractical({
    hits: [
      {
        sourceId: "00000000-0000-4000-8000-000000000001",
        id: "h1",
        sourcePath: "Note.docx",
        profile: DOCX_SCALE_PROFILE,
        locator: {
          part: "word/document.xml",
          path: [2, 1, 3],
          startChar: 0,
          endChar: 600,
          cellRange: [1, 3],
        },
        label: "text",
        excerpt: text,
        matchSpan: [74, 78],
      },
    ],
  });
  for (const [language, accepted, requested, details] of [
    [
      "ru",
      "Obsidian принял запрос на открытие DOCX. Показ не подтверждён.",
      "Запрос на открытие DOCX отправлен. Показ не подтверждён.",
      " Нужен совместимый просмотрщик.\n" +
        "Note.docx: word/document.xml [2.1.3] символы [0,600) ячейка [1,3)\n" +
        "Фрагмент с совпадением [10, 522) из 600 единиц UTF-16: ",
    ],
    [
      "en",
      "Obsidian accepted the DOCX request. Display unconfirmed.",
      "DOCX request sent. Display unconfirmed.",
      " A compatible viewer is required.\n" +
        "Note.docx: word/document.xml [2.1.3] chars [0,600) cell [1,3)\n" +
        "Match excerpt [10, 522) of 600 UTF-16 units: ",
    ],
  ]) {
    for (const scenario of ["accepted", "requested", "failed", "fallback"]) {
      let status = scenario === "fallback" ? "accepted" : scenario;
      const { host, session, operations } = fixture(t, text, "Note.docx");
      const search = session.search;
      session.search = async () => ({ ...(await search()), hits: hits.map((hit) => ({ ...hit })) });
      session.pinFile = operations.pinFile;
      const notice = observedModal.createDocxNotice(host.Notice);
      t.after(notice.clear);
      const modal = observedModal.createObservedSearchModal(
        host.CaptureModal,
        host.plugin.app,
        session,
        async () => ({ kind: "native-docx-handoff", status }),
        () => {},
        scenario === "fallback" ? () => false : notice.show,
        () => true,
        language,
      );
      modal.open();
      t.after(() => modal.close());
      modal.input.value = "word";
      await modal.search();
      const previous = modal.hits[0];
      await modal.results.children[0].children[0].activate("Enter");
      const ru = language === "ru";
      if (status === "failed") {
        assert.equal(modal.closed, false);
        assert.deepEqual(modal.hits, []);
        assert.equal(host.notices.length, 0);
        assert.equal(
          modal.status.textContent,
          ru
            ? "Не удалось запросить открытие DOCX. Проверьте наличие совместимого просмотрщика и повторите поиск."
            : "DOCX opening request failed. Check for a compatible viewer and search again.",
        );
        status = "accepted";
        await retrySearch(modal, ru, previous);
      }
      const message = (status === "accepted" ? accepted : requested) + details + excerpt;
      if (scenario === "fallback") {
        assert.equal(modal.closed, false);
        assert.deepEqual(modal.hits, []);
        assert.equal(host.notices.length, 0);
        assert.equal(modal.status.textContent, message);
      } else {
        assert.equal(modal.closed, true);
        assert.equal(host.notices.length, 1);
        assert.equal(host.notices[0].text, message);
      }
    }
  }
});

test("legacy copied results disclose verified counts and incomplete coverage in both locales", async (t) => {
  for (const language of ["en", "ru"]) {
    const f = fixture(t);
    f.host.plugin.okpLocale = language;
    const original = f.session.search;
    await f.register().search();
    const { modal } = f.host;
    modal.input.value = "copied";
    await modal.search();
    const ru = language === "ru";
    const coverage = ru
      ? "Только проверенные результаты · Не показано: 1 · Актуальность и полнота не подтверждены. Могут отсутствовать файлы или фрагменты."
      : "Verified results only · Withheld: 1 · Freshness and completeness unverified. Files or fragments may be missing.";
    assert.equal(modal.status.attr.role, "status");
    assert.equal(modal.coverage.attr.role, "status");
    assert.equal(
      modal.status.textContent,
      ru ? "1 проверенный документ (до 5)" : "1 verified document (up to 5)",
    );
    assert.equal(modal.coverage.textContent, coverage);
    f.session.search = async () => ({ ...(await original()), hits: [], originalStamps: [] });
    await modal.search();
    assert.equal(
      modal.status.textContent,
      ru ? "На этой странице нет проверенных документов." : "No verified documents on this page.",
    );
    assert.equal(
      modal.coverage.textContent,
      coverage +
        (ru
          ? " Отсутствие результатов не означает отсутствие совпадений."
          : " Empty results are not exhaustive."),
    );
  }
});

for (const language of ["en", "ru"]) {
  test(`persistent legacy coverage survives accepted PDF handoff (${language})`, async (t) => {
    const { host, session, operations } = fixture(t, "copied", "Note.pdf");
    const search = session.search;
    session.search = async () => {
      const reply = await search();
      const { hits } = presentPractical({
        hits: [
          {
            sourceId: "00000000-0000-4000-8000-000000000001",
            sourcePath: "Note.pdf",
            revision: "a".repeat(64),
            profile: BATCHED_PDF_PROFILE,
            id: "p1l1",
            locator: {
              kind: "pdf-page",
              page: 1,
              line: 1,
              startWord: 0,
              endWord: 1,
              box: [1, 1, 10, 10],
            },
            excerpt: "copied",
            matchSpan: [0, 6],
          },
        ],
      });
      return { ...reply, hits };
    };
    session.pinFile = operations.pinFile;
    let status = "accepted";
    const modal = observedModal.createObservedSearchModal(
      persistentSurface(host),
      host.plugin.app,
      session,
      async () => ({ kind: "native-pdf-handoff", status }),
      () => {},
      undefined,
      () => true,
      language,
    );
    modal.open();
    t.after(() => modal.close());
    modal.input.value = "copied";
    await modal.search();
    const ru = language === "ru";
    assert.equal(
      modal.status.textContent,
      ru ? "1 проверенный документ (до 5)" : "1 verified document (up to 5)",
    );
    const [hit] = modal.hits;
    await modal.results.children[0].children[0].activate("Enter");
    assert.equal(
      modal.status.textContent,
      ru
        ? "Obsidian принял запрос на открытие PDF. Показ не подтверждён."
        : "Obsidian accepted the PDF request. Display unconfirmed.",
    );
    assert.equal(modal.closed, false);
    assert.deepEqual(modal.hits, [hit]);
    assert.match(modal.results.textContent, /Note\.pdf/u);
    assert.equal(
      modal.coverage.textContent,
      ru
        ? "Только проверенные результаты · Не показано: 1 · Актуальность и полнота не подтверждены. Могут отсутствовать файлы или фрагменты."
        : "Verified results only · Withheld: 1 · Freshness and completeness unverified. Files or fragments may be missing.",
    );
    status = "requested";
    await modal.results.children[0].children[0].activate("Enter");
    assert.equal(
      modal.status.textContent,
      ru
        ? "Запрос на открытие PDF отправлен. Показ не подтверждён."
        : "PDF request sent. Display unconfirmed.",
    );
    status = "failed";
    await modal.results.children[0].children[0].activate("Enter");
    assert.deepEqual(modal.hits, []);
    assert.equal(
      modal.status.textContent,
      ru
        ? "Не удалось запросить открытие PDF. Повторите поиск."
        : "PDF opening request failed. Search again.",
    );
    status = "accepted";
    await retrySearch(modal, ru, hit);
    assert.equal(modal.closed, false);
    assert.equal(host.notices.length, 0);
    assert.equal(
      modal.status.textContent,
      ru
        ? "Obsidian принял запрос на открытие PDF. Показ не подтверждён."
        : "Obsidian accepted the PDF request. Display unconfirmed.",
    );
  });
}

test("windowed copied result coverage preserves exact and lower-bound localized counts", async (t) => {
  for (const language of ["en", "ru"]) {
    const f = fixture(t);
    f.host.plugin.okpLocale = language;
    const sourceId = "00000000-0000-4000-8000-000000000001";
    const original = f.session.search;
    let exact = true;
    f.session.search = async ({ selection }) => {
      const reply = await original();
      reply.hits[0].sourceId = sourceId;
      return {
        ...reply,
        withheld: 4,
        window: {
          kind: selection.kind,
          offset: 0,
          total: exact ? 7 : 5,
          exact,
          hasPrevious: false,
          hasNext: exact ? true : null,
        },
        matchCounts: [{ sourceId, count: 1, complete: true }],
      };
    };
    f.session.pinFile = f.operations.pinFile;
    const modal = observedModal.createObservedSearchModal(
      persistentSurface(f.host),
      f.host.plugin.app,
      f.session,
      async () => undefined,
      () => {},
      undefined,
      () => true,
      language,
    );
    modal.open();
    t.after(() => modal.close());
    modal.input.value = "copied";
    const ru = language === "ru";
    for (exact of [true, false]) {
      await modal.search();
      assert.equal(modal.hits.length, 1);
      const indexed = exact
        ? ru
          ? "В индексе найдено 7 документов"
          : "Found in index: 7 documents"
        : ru
          ? "В индексе найдено ≥5 документов"
          : "Found in index: ≥5 documents";
      assert.equal(modal.status.textContent, indexed);
      const coverage = ru
        ? "Только проверенные результаты · Не показано на странице: 4 · Актуальность и полнота не подтверждены. Могут отсутствовать файлы или фрагменты."
        : "Verified results only · Withheld on page: 4 · Freshness and completeness unverified. Files or fragments may be missing.";
      const pageText =
        (ru ? "Проверено на странице 1 · " : "Verified on page 1 · ") +
        indexed +
        (exact
          ? ru
            ? " · Страница 1/2"
            : " · Page 1/2"
          : ru
            ? " · Общее число неизвестно · Следующая страница недоступна. Неизвестно, есть ли ещё результаты. Уточните запрос."
            : " · Total unknown · Next page unavailable. More results unknown. Refine your query.");
      const checkCoverage = () => {
        assert.equal(modal.coverage.textContent, coverage);
        assert.equal(modal.groupControls.children[0].textContent, pageText);
        const { previous, next, size } = modal.pageControls;
        assert.equal(previous.disabled, true);
        assert.equal(next.disabled, !exact);
        assert.equal(size.value, "5");
      };
      checkCoverage();
      await modal.results.children[0].children[0].activate("Enter");
      assert.equal(
        modal.status.textContent,
        ru
          ? "Запрос на открытие завершён. Показ не подтверждён."
          : "Opening request finished. Display unconfirmed.",
      );
      checkCoverage();
    }
  }
});

test("copied modal omits the selector and permits localized error recovery and reset", async (t) => {
  for (const language of ["en", "ru"]) {
    const f = fixture(t);
    f.host.plugin.okpLocale = language;
    const original = f.session.search;
    const sent = [];
    let failure;
    f.session.search = async (query) => {
      sent.push(query.predicate);
      if (failure) throw Error(failure);
      return original();
    };
    await f.register().search();
    const { modal } = f.host;
    const hasSelect = (element) => element.tag === "select" || element.children.some(hasSelect);
    assert(!hasSelect(modal.contentEl));
    assert.equal(modal.filter.type, undefined);
    modal.input.value = "copied";
    await modal.search();
    assert.deepEqual(sent, [null]);
    modal.filter.key.value = "status";
    modal.filter.key.handlers.input();
    assert.equal(modal.hits.length, 0);
    await modal.search();
    assert.equal(sent.length, 1);
    assert.equal(
      modal.status.textContent,
      language === "ru"
        ? "Заполните оба поля свойства — ключ и значение — или очистите фильтр."
        : "Fill in both the property key and value, or clear the filter.",
    );
    modal.filter.value.value = "18";
    for (const [code, en, ru] of [
      [
        "UNKNOWN_PROPERTY",
        "No values found for this key in the index. Change the key or clear the filter.",
        "В индексе нет значений для этого ключа. Измените ключ или очистите фильтр.",
      ],
      [
        "AMBIGUOUS_PROPERTY",
        "This key has values of different types. Choose another key or clear the filter.",
        "У этого ключа есть значения разных типов. Выберите другой ключ или очистите фильтр.",
      ],
      [
        "INVALID_PROPERTY_VALUE",
        "Change the value to match the property type or clear the filter.",
        "Укажите значение, соответствующее типу свойства, или очистите фильтр.",
      ],
    ]) {
      failure = code;
      await modal.search();
      assert.equal(modal.status.textContent, language === "ru" ? ru : en);
      assert.equal(modal.results.children.length, 0);
      assert.equal(modal.filter.value.disabled, false);
      modal.filter.reset.activate();
      failure = undefined;
      await modal.search();
      assert.equal(sent.at(-1), null);
      assert.equal(modal.hits.length, 1);
      modal.filter.key.value = "status";
      modal.filter.value.value = "18";
    }
    await modal.search();
    assert.deepEqual(sent.at(-1), { key: "status", type: "auto", value: "18" });
    failure = undefined;
    await modal.search();
    assert.equal(modal.hits.length, 1);
    modal.filter.reset.activate();
    assert.equal(modal.filter.key.focused, true);
    assert.equal(modal.hits.length, 0);
    await modal.search();
    assert.equal(sent.at(-1), null);
  }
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
  assert.equal(
    modal.coverage.textContent,
    "Только проверенные результаты · Не показано: 1 · Актуальность и полнота не подтверждены. Могут отсутствовать файлы или фрагменты.",
  );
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
  for (const withheld of [0, 1]) {
    f.session.search = async ({ selection }) => ({
      ...(await originalSearch()),
      hits: [],
      originalStamps: [],
      withheld,
      window: {
        kind: selection.kind,
        offset: 0,
        total: withheld,
        exact: true,
        hasPrevious: false,
        hasNext: false,
      },
    });
    await modal.search();
    assert.equal(modal.hits.length, 0);
    assert.equal(
      modal.coverage.textContent,
      `Только проверенные результаты · Не показано на странице: ${withheld} · Актуальность и полнота не подтверждены. Могут отсутствовать файлы или фрагменты. Отсутствие результатов не означает отсутствие совпадений.`,
    );
  }
  modal.invalidate();
  assert.match(modal.status.textContent, /Источники или доступ изменились/u);
  assert.equal(modal.results.children.length, 0);
});

test("Russian persistent view registers native command and ribbon labels, and controls retain phases", async () => {
  const { registerCopiedDesktopSearch } =
    await import("../plugin/desktop/copied-search-view.cjs").then((m) => m.default);
  const { registerOperationalIndexStatus } =
    await import("../plugin/desktop/copied-index-controls.cjs").then((m) => m.default);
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
  const right = statusHost("okp-index-status");
  class RightItemView extends ItemView {
    contentEl = new Modal().contentEl;
  }
  const status = registerOperationalIndexStatus(right.plugin, RightItemView, owner, "ru");
  right.item.listeners.get("click")();
  await turn();
  assert.equal(right.created, 1);
  assert.match(right.panel.contentEl.textContent, /На паузе.*Требуется сверка/u);
  const group = right.panel.contentEl.children[0].children[0];
  assert.equal(group.attr["aria-label"], "Управление индексом");
  const [start, pause, resume] = group.children[1].children;
  assert.deepEqual(
    [start, pause, resume].map((button) => button.textContent),
    ["Начать сверку", "Пауза после этапа", "Возобновить"],
  );
  assert.deepEqual([start.disabled, pause.disabled, resume.disabled], [true, true, false]);
  status.dispose();
  view.dispose();
});

for (const language of ["en", "ru"]) {
  test(`persistent Markdown distinguishes verified selection and unconfirmed display (${language})`, async (t) => {
    const { host, session, operations } = fixture(t);
    session.pinFile = operations.pinFile;
    const opening = Promise.withResolvers();
    let outcome = opening.promise;
    const modal = observedModal.createObservedSearchModal(
      persistentSurface(host),
      host.plugin.app,
      session,
      async () => outcome,
      () => {},
      undefined,
      () => true,
      language,
    );
    modal.open();
    t.after(() => modal.close());
    modal.input.value = "copied";
    await modal.search();
    const ru = language === "ru";
    const select = () => modal.results.children[0].children[0].activate("Enter");
    const pending = select();
    await turn();
    assert.equal(modal.status.attr.role, "status");
    assert.equal(modal.status.textContent, ru ? "Открытие…" : "Opening…");
    opening.resolve();
    await pending;
    assert.equal(
      modal.status.textContent,
      ru
        ? "Запрос на открытие завершён. Показ не подтверждён."
        : "Opening request finished. Display unconfirmed.",
    );
    let checks = 0;
    outcome = { kind: "markdown-selection", verifySelection: () => checks++ };
    await select();
    assert.equal(checks, 1);
    assert.equal(modal.shouldRestoreSelection, false);
    assert.equal(
      modal.status.textContent,
      ru ? "Markdown открыт. Совпадение выделено." : "Markdown opened. Match selected.",
    );
    outcome.verifySelection = () => {
      throw Error("private");
    };
    await select();
    assert.deepEqual(modal.hits, []);
    assert.equal(
      modal.status.textContent,
      ru ? "Результат недоступен. Повторите поиск." : "Result unavailable. Search again.",
    );
  });
}

test("localized submission guidance and recovery through the shared modal", async () => {
  for (const locale of ["en", "ru"]) {
    const ru = locale === "ru";
    let failure;
    const { modal, calls } = setup(
      async () => {
        if (failure) throw Error(failure);
        return [];
      },
      undefined,
      { locale, mixed: true },
    );
    for (const term of ["  ", "a".repeat(257), "a\u0085b"]) {
      modal.input.value = term;
      await modal.search();
      assert.equal(
        modal.status.textContent,
        ru
          ? "Введите от 1 до 256 символов, включая хотя бы один непробельный. Не используйте управляющие символы."
          : "Enter 1–256 characters, including at least one non-whitespace character. Avoid control characters.",
      );
    }
    modal.input.value = "marker";
    modal.filter.key.value = "status";
    await modal.search();
    assert.equal(
      modal.status.textContent,
      ru
        ? "Укажите ключ и значение свойства, выберите тип или очистите фильтр."
        : "Fill in the property key and value and select a type, or clear the filter.",
    );
    assert.deepEqual(calls, []);
    modal.filter.type.value = "string";
    modal.filter.value.value = "open";
    await modal.search();
    assert.deepEqual(calls, [
      [
        "search",
        { term: "marker", predicate: { key: "status", type: "string", value: "open" }, limit: 5 },
      ],
    ]);
    for (const code of ["RESULT_LIMIT", "DENIED", "private diagnostic", "UNKNOWN_PROPERTY"]) {
      failure = code;
      await modal.search();
      assert.equal(
        modal.status.textContent,
        code === "RESULT_LIMIT"
          ? ru
            ? "Результаты слишком объёмные для показа. Попробуйте уточнить запрос."
            : "The results were too large to show. Try a more specific query."
          : ru
            ? "Не удалось завершить поиск. Обратитесь за помощью к администратору."
            : "This search could not be completed. Contact your administrator for help.",
      );
      assert.equal(modal.results.children.length, 0);
    }
    assert.equal(calls.length, 5);
    modal.close();
  }
});

test("copied search reports the next page size and waits for submission", async (t) => {
  for (const language of ["en", "ru"]) {
    const ru = language === "ru";
    const f = fixture(t);
    f.host.plugin.okpLocale = language;
    const original = f.session.search;
    const limits = [];
    f.session.search = async (query) => {
      limits.push(query.limit);
      if (query.limit > 5) throw Error("RESULT_LIMIT");
      return original();
    };
    await f.register().search();
    const { modal } = f.host;
    modal.input.value = "copied";
    modal.pageSize = 10;
    await modal.search();
    assert.equal(
      modal.status.textContent,
      ru
        ? "Страница слишком велика. Повторите поиск — теперь по 5 результатов на странице."
        : "The page was too large. Search again with 5 results per page.",
    );
    assert.deepEqual(limits, [10]);
    await modal.search();
    assert.deepEqual(limits, [10, 5]);
    assert.equal(modal.hits.length, 1);
  }
});
