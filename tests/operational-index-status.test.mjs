import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { emptyCopiedFormatOutcomes } from "../core/coverage-contract.mjs";
import statusApi from "../plugin/desktop/index-status.cjs";
import controls from "../plugin/desktop/copied-index-controls.cjs";
import { ItemView, statusHost, panelText } from "./support/pilot-host-harness.mjs";

const { VIEW_TYPE } = statusApi;
const { registerOperationalIndexStatus } = controls;

function harness(t, locale = "en") {
  const h = statusHost(VIEW_TYPE);
  const subscribers = new Set();
  let snapshot = { phase: "idle", aggregate: null };
  let searches = 0;
  let broken = false;
  const owner = {
    snapshot() {
      if (broken) throw Error("synthetic private detail");
      return snapshot;
    },
    subscribe(listener) {
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
  };
  const status = registerOperationalIndexStatus(
    h.plugin,
    ItemView,
    owner,
    () => searches++,
    locale,
  );
  t.after(status.dispose);
  return Object.assign(h, {
    subscribers,
    status,
    searchCount: () => searches,
    emit(next) {
      snapshot = next;
      for (const listener of subscribers) listener(next);
    },
    breakSnapshot() {
      broken = true;
    },
  });
}

test("operational status is a compact localized projection of only canonical available coverage", (t) => {
  const h = harness(t);
  const { item } = h;
  assert.equal(h.created, 0);
  assert.equal(h.items.length, 1);
  assert.equal(h.subscribers.size, 1);
  assert.equal(item.attributes.get("role"), "button");
  assert.equal(item.tabIndex, 0);
  assert.equal(item.textContent, "OKP: Index ready to start");
  for (const [phase, label] of [
    ["indexing", "Reconciling"],
    ["pausing", "Pause requested"],
    ["finalizing", "Finalizing"],
    ["paused", "Paused"],
    ["unavailable", "Index unavailable"],
    ["unknown", "Index unavailable"],
  ]) {
    h.emit({ phase, aggregate: { status: "reconciled", planned: 23 } });
    assert.equal(item.textContent, "OKP: " + label);
    assert.doesNotMatch(item.title, /23|0 catalogued/u);
  }
  h.emit({ phase: "paused", dirty: true });
  assert.equal(item.textContent, "OKP: Reconciliation required");
  assert.match(item.title, /Resume to restore search/u);
  h.emit({ phase: "reconciled", aggregate: { status: "reconciled" } });
  assert.equal(item.textContent, "OKP: Coverage unavailable");
  h.emit({
    phase: "reconciled",
    aggregate: {
      status: "reconciled",
      planned: 23,
      excluded: 1,
      outcomes: { complete: 19, partial: 1, failed: 2, pending: -1 },
      completeWithinPlan: false,
      privatePath: "DO-NOT-RENDER.md",
    },
  });
  assert.equal(item.textContent, "OKP: Reconciled · coverage incomplete");
  assert.match(item.title, /23 catalogued.*1 excluded.*19 complete.*1 partial.*2 failed/u);
  assert.match(item.title, /freshness and completeness: unverified/u);
  assert.doesNotMatch(item.title, /DO-NOT-RENDER|-1 pending/u);
  const renders = item.renders;
  h.emit({
    phase: "reconciled",
    aggregate: {
      status: "reconciled",
      planned: 23,
      excluded: 1,
      outcomes: { complete: 19, partial: 1, failed: 2 },
      completeWithinPlan: false,
    },
  });
  assert.equal(item.renders, renders);
  h.emit({
    phase: "reconciled",
    aggregate: { status: "reconciled", planned: 0, completeWithinPlan: true },
  });
  assert.equal(item.textContent, "OKP: Reconciled");
  assert.match(item.title, /0 catalogued.*Complete within plan.*unverified/u);
  h.breakSnapshot();
  h.emit({ phase: "reconciled" });
  assert.equal(item.textContent, "OKP: Index unavailable");
  assert.doesNotMatch(item.title, /synthetic private detail|0 catalogued/u);
});

test("right diagnostics show reconciled per-format outcomes in both locales, never unknown as zero", async (t) => {
  for (const locale of ["en", "ru"]) {
    const h = harness(t, locale);
    h.item.listeners.get("click")();
    await turn();
    const byFormat = emptyCopiedFormatOutcomes();
    byFormat.Markdown.complete = 2;
    byFormat.PDF.partial = 1;
    const outcomes = { pending: 0, complete: 2, partial: 1, empty: 0, failed: 0, unsupported: 0 };
    const aggregate = {
      status: "reconciled",
      planned: 3,
      outcomes,
      byFormat,
      completeWithinPlan: false,
    };
    h.emit({ phase: "reconciled", aggregate });
    const text = () => panelText(h.panel);
    assert.ok(
      h.panel.contentEl.children[1].children.some(
        (element) =>
          element.textContent === (locale === "en" ? "Coverage by format" : "Покрытие по форматам"),
      ),
    );
    const metrics = h.panel.contentEl.children[1];
    const labels = metrics.children.map((row) => row.textContent);
    assert.equal(labels.filter((label) => label === labels[0]).length, 1);
    assert.equal(labels.filter((label) => label === labels[3]).length, 1);
    assert.equal(labels.filter((label) => label === labels[4]).length, 1);
    assert.equal(h.panel.contentEl.children[2].children.length, 2);
    assert.match(text(), locale === "en" ? /Markdown · 2 catalogued/u : /Markdown · 2 в каталоге/u);
    assert.match(text(), locale === "en" ? /DOCX · 0 catalogued/u : /DOCX · 0 в каталоге/u);
    assert.doesNotMatch(h.item.title, /DOCX/u);
    h.emit({
      phase: "reconciled",
      aggregate: { ...aggregate, byFormat: { ...byFormat, privatePath: "hidden.md" } },
    });
    assert.match(
      text(),
      locale === "en" ? /Format coverage unavailable/u : /Покрытие по форматам недоступно/u,
    );
    assert.doesNotMatch(text(), /hidden.md|DOCX/u);
    h.emit({ phase: "indexing", aggregate });
    assert.doesNotMatch(text(), /Markdown|DOCX|PDF/u);
  }
});

test("right leaf is explicit, deferred and singular; status and panel share event projection", async (t) => {
  const h = harness(t, "ru");
  h.deferViews = true;
  const foreign = h.leaves[0];
  const click = h.item.listeners.get("click");
  const keydown = h.item.listeners.get("keydown");
  click();
  click();
  await turn();
  assert.equal(h.created, 1);
  assert.equal(h.revealed, 1);
  assert.equal(h.panel.getDisplayText(), "Индекс OKP");
  assert.equal(h.item.textContent, "OKP: Ожидает запуска");
  assert.equal(h.panel.contentEl.children[1].children[0].textContent, "Состояние индекса");
  const button = h.panel.contentEl.children[0];
  assert.equal(button.textContent, "Открыть поиск OKP");
  await button.listeners.get("click")();
  assert.equal(h.searchCount(), 1);
  const [progress, actions] = h.panel.contentEl.children[2].children;
  const [start, pause, resume] = actions.children;
  h.emit({ phase: "paused", dirty: true });
  assert.match(panelText(h.panel), /На паузе.*Требуется сверка/u);
  assert.equal(start.textContent, "Начать сверку");
  assert.equal(pause.textContent, "Пауза после этапа");
  assert.equal(resume.textContent, "Возобновить");
  assert.equal(start.disabled, true);
  assert.equal(pause.disabled, true);
  assert.equal(resume.disabled, false);
  assert.equal(progress.hidden, true);
  h.emit({
    phase: "reconciled",
    aggregate: { status: "reconciled", planned: 5, outcomes: { partial: 1 } },
  });
  assert.equal(h.item.textContent, "OKP: Сверка завершена · покрытие неполное");
  assert.match(panelText(h.panel), /5 в каталоге.*1 частичных/u);
  assert.equal(h.panel.contentEl.children[0], button);
  let prevented = false;
  keydown({
    key: " ",
    preventDefault() {
      prevented = true;
    },
  });
  await turn();
  assert.equal(prevented, true);
  assert.equal(h.created, 1);
  assert.equal(h.revealed, 2);
  h.status.dispose();
  assert.equal(h.subscribers.size, 0);
  assert.equal(h.item.listeners.size, 0);
  assert.equal(h.item.removed, true);
  assert.equal(h.panel, undefined);
  assert.ok(h.leaves.includes(foreign));
  click();
  await turn();
  assert.equal(h.created, 1);
});

for (const locale of ["en", "ru"]) {
  test(`recovery and blocked status use fixed localized diagnostics in ${locale}`, (t) => {
    const h = harness(t, locale);
    h.emit({ phase: "retryable", reason: "enrollment" });
    assert.match(
      h.item.title,
      locale === "ru" ? /повторите сверку один раз/u : /retry reconciliation once/u,
    );
    h.emit({ phase: "unavailable", reason: "publication" });
    assert.match(h.item.title, locale === "ru" ? /сохранить квитанцию/u : /publication failed/u);
    assert.match(h.item.title, locale === "ru" ? /повтор заблокирован/u : /retry blocked/u);
    for (const [reason, en, ru] of [
      [
        "readerPin",
        "Initial reader receipt pin failed",
        "Не удалось закрепить исходную квитанцию чтения",
      ],
      [
        "readerSnapshot",
        "Initial reader snapshot failed",
        "Не удалось получить исходный снимок для чтения",
      ],
      ["readerBind", "Reader startup failed", "Не удалось запустить чтение"],
      [
        "readerRepin",
        "Reader receipt recheck failed",
        "Не удалось повторно проверить квитанцию чтения",
      ],
      [
        "readerVerification",
        "Reader mapping or grant verification failed",
        "Не удалось проверить сопоставление или права чтения",
      ],
      ["readerRegistration", "Reader registration failed", "Не удалось зарегистрировать чтение"],
      [
        "readerAdmission",
        "Final reader admission failed",
        "Не удалось подтвердить итоговый допуск к чтению",
      ],
    ]) {
      h.emit({ phase: "unavailable", reason, retirementUnverified: true, admissionLost: true });
      const expected = locale === "ru" ? ru : en;
      assert.ok(h.item.title.includes(expected));
      assert.ok(
        h.item.title.includes(
          locale === "ru" ? "Остановка чтения не подтверждена" : "Reader retirement unverified",
        ),
      );
      assert.ok(
        h.item.title.includes(locale === "ru" ? "Доступ к пилоту отозван" : "Pilot access revoked"),
      );
    }
    h.emit({ phase: "unavailable", reason: "private token" });
    assert.doesNotMatch(h.item.title, /private token/u);
    assert.match(h.item.title, /Obsidian/u);
  });
}

test("right controls retain focus targets and retire on close, replacement and disposal", async (t) => {
  const h = harness(t);
  h.item.listeners.get("click")();
  await turn();
  const view = h.panel;
  const group = view.contentEl.children[2];
  const [progress, actions] = group.children;
  const [start, pause, resume] = actions.children;
  const retained = start.listeners.get("click");
  h.emit({ phase: "indexing" });
  assert.equal(view.contentEl.children[2], group);
  assert.equal(actions.children[1], pause);
  assert.equal(progress.hidden, false);
  assert.equal(pause.disabled, false);
  h.emit({ phase: "pausing" });
  assert.equal(resume.textContent, "Cancel pause request");
  assert.equal(resume.disabled, false);
  assert.match(panelText(view), /Pause requested · finishing current window/u);
  h.emit({ phase: "finalizing" });
  assert.ok([start, pause, resume].every((button) => button.disabled));
  assert.equal(progress.hidden, false);
  h.emit({ phase: "paused", dirty: true });
  assert.equal(actions.children[2], resume);
  assert.equal(resume.disabled, false);
  assert.equal(progress.hidden, true);
  h.emit({ phase: "idle" });
  assert.equal(actions.children[0], start);
  assert.equal(start.disabled, false);
  view.leaf.view = new ItemView(view.leaf);
  await retained();
  assert.equal(start.disabled, false);
  view.leaf.view = view;
  await view.onClose();
  assert.equal(start.listeners.has("click"), false);
  assert.equal(h.subscribers.size, 1);
  await view.onOpen();
  const fresh = view.contentEl.children[2].children[1].children[0];
  assert.notEqual(fresh, start);
  await retained();
  assert.equal(fresh.disabled, false);
  h.breakSnapshot();
  h.emit({ phase: "idle" });
  assert.equal(fresh.disabled, true);
  assert.match(panelText(view), /Index unavailable/u);
  h.status.dispose();
  assert.equal(fresh.listeners.has("click"), false);
  assert.equal(h.subscribers.size, 0);
});

test("optional status registration failure unsubscribes, preserves unrelated view and never invokes search", () => {
  const h = statusHost(VIEW_TYPE);
  const foreign = h.leaves[0];
  let calls = 0;
  const owner = {
    subscribe() {
      throw Error("synthetic subscription failure");
    },
    snapshot() {
      return { phase: "idle" };
    },
  };
  assert.throws(
    () => registerOperationalIndexStatus(h.plugin, ItemView, owner, () => calls++),
    /subscription failure/u,
  );
  assert.equal(h.item.removed, true);
  assert.equal(h.item.listeners.size, 0);
  assert.equal(h.created, 0);
  assert.equal(calls, 0);
  assert.deepEqual(h.leaves, [foreign]);
});
