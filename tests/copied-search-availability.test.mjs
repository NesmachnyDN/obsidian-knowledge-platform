import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import viewApi from "../plugin/desktop/copied-search-view.cjs";
import { ItemView, statusHost } from "./support/pilot-host-harness.mjs";

const { registerCopiedDesktopSearch, VIEW_TYPE } = viewApi;

function sidebar(t, locale, snapshot, searchIn) {
  const h = statusHost(VIEW_TYPE);
  const { plugin } = h;
  const commands = [];
  plugin.okpLocale = locale;
  plugin.app.workspace.getLeftLeaf = plugin.app.workspace.getRightLeaf;
  plugin.addCommand = (command) => commands.push(command);
  plugin.addRibbonIcon = () => ({ remove() {} });
  const right = statusHost("okp-index-status");
  const registerView = plugin.registerView;
  plugin.registerView = (type, create) => {
    if (type === VIEW_TYPE) registerView(type, create);
    else right.plugin.registerView(type, create);
  };
  const owner = {
    snapshot: () => snapshot,
    checkAdmission: () => !snapshot,
    searchIn: t.mock.fn(searchIn),
    subscribe: () => () => {},
    dispose() {},
  };
  const desktop = registerCopiedDesktopSearch(ItemView, plugin, () => owner, true, false);
  t.after(desktop.dispose);
  const command = commands.find(({ id }) => id === "open-okp-search");
  function status(expected) {
    const children = h.panel.contentEl.children;
    assert.equal(children.length, 1);
    assert.equal(children[0].attributes.get("role"), "status");
    assert.equal(children[0].textContent, expected);
  }
  return { command, status, owner, h };
}

const blocked = [
  "OKP search is unavailable. Retry is unavailable. Contact your administrator for help",
  "Поиск OKP сейчас недоступен. Повторить сверку пока нельзя. Обратитесь за помощью к администратору",
];
const unknown = [
  "Search is unavailable. Contact your administrator for help.",
  "Поиск недоступен. Обратитесь за помощью к администратору.",
];
const denied = [
  [
    "idle",
    false,
    "Search is unavailable. Start or resume reconciliation to check the index",
    "Поиск недоступен. Начните или возобновите сверку, чтобы проверить индекс",
  ],
  [
    "discovering",
    true,
    "Search is paused while files are being checked.",
    "Поиск приостановлен на время проверки файлов.",
  ],
  [
    "indexing",
    true,
    "Reconciling · search temporarily paused",
    "Сверка · поиск временно приостановлен",
  ],
  [
    "pausing",
    true,
    "Search is paused. You can cancel the pause request",
    "Поиск приостановлен. Можно отменить запрос на паузу",
  ],
  [
    "finalizing",
    true,
    "Search is paused. Wait for the index to finish saving",
    "Поиск приостановлен. Дождитесь сохранения индекса",
  ],
  [
    "paused",
    true,
    "Search is unavailable. Resume to check the index",
    "Поиск недоступен. Возобновите сверку, чтобы проверить индекс",
  ],
  [
    "paused",
    false,
    "Search is unavailable. Resume reconciliation",
    "Поиск недоступен. Возобновите сверку",
  ],
  [
    "retryable",
    true,
    "Search is unavailable. Retry reconciliation once",
    "Поиск недоступен. Повторите сверку один раз",
  ],
  ["unavailable", true, ...blocked],
  ["unknown", false, ...unknown],
  ["reconciled", false, ...unknown],
];

for (const locale of ["en", "ru"]) {
  const ru = locale === "ru";
  for (const [phase, dirty, en, russian] of denied) {
    test(`${locale} denied ${phase} dirty=${dirty}`, async (t) => {
      const { h, status, owner } = sidebar(t, locale, { phase, dirty });
      await h.plugin.app.workspace.getLeftLeaf(false).setViewState({ type: VIEW_TYPE });
      status(ru ? russian : en);
      assert.equal(owner.searchIn.mock.callCount(), 0);
    });
  }

  test(`${locale} admitted without a mounted surface`, async (t) => {
    const { command, status, owner } = sidebar(t, locale, null, async () => {});
    await command.callback();
    status(ru ? "Поиск недоступен." : "Search unavailable.");
    assert.equal(owner.searchIn.mock.callCount(), 1);
  });

  test(`${locale} connection, explicit recovery and session closure`, async (t) => {
    const pending = Promise.withResolvers();
    let surface;
    const { command, status, owner } = sidebar(t, locale, null, async (Surface) => {
      if (owner.searchIn.mock.callCount() === 0) {
        await pending.promise;
        throw Error("private detail");
      }
      surface = new (class extends Surface {
        input = { focus: t.mock.fn() };
        onOpen() {
          this.contentEl.createEl("p", { text: "hit" });
        }
        onClose() {
          this.contentEl.empty();
        }
      })();
      surface.open();
    });
    assert.equal(command.name, ru ? "Открыть поиск OKP" : "Open OKP Search");
    const activation = command.callback();
    await turn();
    status(ru ? "Подготовка поиска OKP…" : "Preparing OKP Search…");
    await command.callback();
    assert.equal(owner.searchIn.mock.callCount(), 1);
    pending.resolve();
    await activation;
    status(
      ru
        ? "Не удалось подключиться к поиску. Выберите «Открыть поиск OKP», чтобы повторить попытку."
        : "Search connection failed. Open OKP Search to retry.",
    );
    await command.callback();
    assert.equal(owner.searchIn.mock.callCount(), 2);
    assert.equal(surface.input.focus.mock.callCount(), 1);
    surface.close();
    status(
      ru
        ? "Сеанс поиска завершён. Выберите «Открыть поиск OKP», чтобы начать новый сеанс."
        : "Search session closed. Open OKP Search to start a new session.",
    );
    assert.equal(owner.searchIn.mock.callCount(), 2);
  });
}
