import assert from "node:assert/strict";
import test from "node:test";

import {
  createSearchModal,
  registerInteractiveSearch,
} from "../tools/synthetic-plugin-fixture/search-modal.cjs";

class Element {
  children = [];
  handlers = {};
  value = "";
  textContent = "";
  disabled = false;

  createEl(tag, options = {}) {
    const child = new Element();
    child.tag = tag;
    child.textContent = options.text ?? "";
    child.attr = options.attr;
    this.children.push(child);
    return child;
  }

  addEventListener(event, handler) {
    this.handlers[event] = handler;
  }

  focus() {
    this.focused = true;
  }

  empty() {
    this.children = [];
  }
}

class Modal {
  contentEl = new Element();
  setTitle(title) {
    this.title = title;
  }

  open() {
    this.onOpen();
  }

  close() {
    this.onClose();
  }
}

const first = { sourceId: "g02", line: 2, excerpt: "<b>marker</b>" };
const second = { sourceId: "g01", line: 4, excerpt: "Новый marker" };

function setup(search = async () => [first, second], open = async () => {}) {
  const calls = [];
  const plugin = {
    app: {},
    async search() {
      calls.push(["search", this.query]);
      return search();
    },
    async open(hit) {
      calls.push(["open", hit]);
      return open(hit);
    },
    async stopFixture() {
      calls.push(["stop"]);
    },
  };
  const modal = createSearchModal(Modal, plugin, () => calls.push(["dismiss"]));
  modal.open();
  return { modal, calls, plugin };
}

test("interactive search forwards bounded input and renders ordered literal selectable hits", async () => {
  const { modal, calls } = setup();
  assert.equal(modal.input.focused, true);
  assert.equal(modal.input.attr.maxlength, "256");
  modal.input.value = "Новый marker";
  const event = { preventDefault: () => calls.push(["submit"]) };
  await modal.contentEl.children[0].handlers.submit(event);
  assert.deepEqual(calls, [
    ["submit"],
    ["search", { term: "Новый marker", predicate: null, limit: 5 }],
  ]);
  assert.deepEqual(
    modal.results.children.map((row) => row.children[0].textContent),
    ["g02.md:2 — <b>marker</b>", "g01.md:4 — Новый marker"],
  );
  await modal.results.children[1].children[0].handlers.click();
  await Promise.resolve();
  assert.deepEqual(calls.slice(2), [["open", second], ["stop"], ["dismiss"]]);
  assert.equal(modal.closed, true);
});

test("blank, control and oversized terms are refused; empty result is explicit", async () => {
  const { modal, calls } = setup(async () => []);
  for (const term of [
    "",
    " ",
    "bad\nterm",
    "bad\tterm",
    "bad\0term",
    "bad\u007fterm",
    "bad\u0085term",
    "bad\u009fterm",
    "a".repeat(257),
  ]) {
    modal.input.value = term;
    await modal.search();
    assert.match(modal.status.textContent, /valid search term/u);
  }
  assert.deepEqual(calls, []);
  modal.input.value = "absent";
  await modal.search();
  assert.equal(modal.status.textContent, "No results.");
  assert.deepEqual(modal.results.children, []);
});

test("editing or repeating a query invalidates old results and busy rejects duplicate operations", async () => {
  let finish;
  const { modal, calls } = setup(() => new Promise((resolve) => (finish = resolve)));
  modal.input.value = "first";
  const pending = modal.search();
  assert.equal(modal.submit.disabled, true);
  await modal.search();
  await modal.select(first);
  assert.equal(calls.length, 1);
  finish([first, second]);
  await pending;
  const old = modal.results.children[0].children[0];
  modal.input.value = "second";
  modal.input.handlers.input();
  old.handlers.click();
  assert.equal(calls.length, 1);
  assert.deepEqual(modal.results.children, []);
  const next = modal.search();
  finish([]);
  await next;
  assert.equal(modal.input.disabled, false);
  assert.equal(modal.status.textContent, "No results.");
});

test("closing during search retires the session and prevents late disclosure", async () => {
  let finish;
  const { modal, calls } = setup(() => new Promise((resolve) => (finish = resolve)));
  modal.input.value = "marker";
  const pending = modal.search();
  modal.close();
  modal.close();
  finish([first]);
  await pending;
  await modal.select(first);
  await modal.search();
  assert.deepEqual(
    calls.map(([name]) => name),
    ["search", "stop", "dismiss"],
  );
  assert.deepEqual(modal.contentEl.children, []);
  assert.deepEqual(modal.hits, []);
});

test("search and stale or revoked navigation errors are redacted; old results cannot reopen", async () => {
  const failed = setup(async () => {
    throw Error("private diagnostic");
  });
  failed.modal.input.value = "marker";
  await failed.modal.search();
  assert.equal(failed.modal.status.textContent, "Search unavailable.");
  for (const code of ["MISMATCH", "REVOKED"]) {
    const { modal, calls } = setup(undefined, async () => {
      throw Error(code);
    });
    modal.input.value = "marker";
    await modal.search();
    await modal.select(second);
    assert.equal(modal.status.textContent, "Result unavailable. Search again.");
    assert.deepEqual(modal.hits, []);
    await modal.select(second);
    assert.equal(calls.length, 2);
    assert.equal(modal.closed, false);
  }
});

test("a late response for edited input is not displayed, and a detached button is stale", async () => {
  let finish;
  const { modal, calls } = setup(() => new Promise((resolve) => (finish = resolve)));
  modal.input.value = "first";
  const pending = modal.search();
  modal.input.value = "second";
  modal.input.handlers.input();
  finish([first, second]);
  await pending;
  assert.deepEqual(modal.results.children, []);
  const next = modal.search();
  finish([first, second]);
  await next;
  const old = modal.results.children[0].children[0];
  const repeated = modal.search();
  finish([first, second]);
  await repeated;
  await old.handlers.click();
  assert.equal(calls.length, 3);
});

test("command admits one modal and waits for worker retirement before allowing reopen", async () => {
  let command, retired;
  const { plugin } = setup();
  plugin.addCommand = (entry) => (command = entry);
  plugin.stopFixture = () => new Promise((resolve) => (retired = resolve));
  registerInteractiveSearch(Modal, plugin);
  assert.equal(command.id, "interactive-search-fixture");
  plugin.busy = true;
  command.callback();
  assert.equal(plugin.interactive, undefined);
  plugin.busy = false;
  command.callback();
  const firstModal = plugin.interactive;
  command.callback();
  assert.equal(plugin.interactive, firstModal);
  firstModal.close();
  command.callback();
  assert.equal(plugin.interactive, firstModal);
  retired();
  await Promise.resolve();
  assert.equal(plugin.interactive, undefined);
  command.callback();
  assert.notEqual(plugin.interactive, firstModal);
  plugin.interactive.close();
  retired();
  await Promise.resolve();
});

test("failed retirement keeps admission closed; cancellation while opening cannot dismiss twice", async () => {
  let finish;
  const { modal, calls, plugin } = setup(
    undefined,
    () => new Promise((resolve) => (finish = resolve)),
  );
  plugin.stopFixture = async () => {
    calls.push(["stop"]);
    throw Error("unreaped");
  };
  modal.input.value = "marker";
  await modal.search();
  const pending = modal.select(second);
  modal.close();
  finish();
  await pending;
  assert.deepEqual(
    calls.map(([name]) => name),
    ["search", "open", "stop"],
  );
  assert.equal(modal.closed, true);
  assert.deepEqual(modal.contentEl.children, []);
});
