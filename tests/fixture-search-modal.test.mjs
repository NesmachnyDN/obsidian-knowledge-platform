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

test("property filter forwards exact text and numeric values with no coercion", async () => {
  const { modal, calls, plugin } = setup(async () =>
    plugin.query.predicate?.type === "string" ? [first] : [],
  );
  modal.input.value = "ERR-420";
  modal.filter.key.value = "version";
  modal.filter.type.value = "string";
  modal.filter.value.value = "2";
  await modal.search();
  assert.deepEqual(calls[0], [
    "search",
    { term: "ERR-420", predicate: { key: "version", type: "string", value: "2" }, limit: 5 },
  ]);
  assert.equal(modal.results.children.length, 1);
  modal.filter.type.value = "number";
  modal.filter.type.handlers.change();
  assert.deepEqual(modal.results.children, []);
  await modal.search();
  assert.deepEqual(calls[1], [
    "search",
    { term: "ERR-420", predicate: { key: "version", type: "number", value: 2 }, limit: 5 },
  ]);
  assert.equal(modal.status.textContent, "No results.");
  modal.filter.type.value = "none";
  modal.filter.key.value = "";
  modal.filter.value.value = "";
  await modal.search();
  assert.equal(calls[2][1].predicate, null);
});

test("incomplete and invalid property filters never submit or disclose their values", async () => {
  const { modal, calls } = setup();
  modal.input.value = "marker";
  for (const [key, type, value] of [
    ["version", "none", ""],
    ["", "string", "2"],
    ["bad key", "string", "2"],
    ["a".repeat(65), "string", "2"],
    ["version", "string", ""],
    ["version", "string", "private\u0085value"],
    ["version", "string", "a".repeat(257)],
    ["version", "unknown", "2"],
    ...[
      "",
      " 2",
      "2 ",
      "02",
      "+2",
      "2.",
      ".2",
      "0x2",
      "NaN",
      "1e999",
      "9007199254740992",
      "2\n",
    ].map((value) => ["version", "number", value]),
  ]) {
    modal.filter.key.value = key;
    modal.filter.type.value = type;
    modal.filter.value.value = value;
    await modal.search();
    assert.match(modal.status.textContent, /^Enter a valid property/u);
    assert.deepEqual(modal.results.children, []);
  }
  assert.deepEqual(calls, []);
  modal.filter.key.value = "version";
  modal.filter.type.value = "number";
  modal.filter.value.value = "-2.5e1";
  await modal.search();
  assert.deepEqual(calls[0][1].predicate, { key: "version", type: "number", value: -25 });
});

test("editing any field and reverting during a query discards late results and errors", async () => {
  let finish, fail;
  const { modal, calls } = setup(
    () =>
      new Promise((resolve, reject) => {
        finish = resolve;
        fail = reject;
      }),
  );
  modal.input.value = "marker";
  modal.filter.key.value = "version";
  modal.filter.type.value = "number";
  modal.filter.value.value = "2";
  for (const [field, event, changed] of [
    [modal.input, "input", "different"],
    [modal.filter.key, "input", "other"],
    [modal.filter.type, "change", "string"],
    [modal.filter.value, "input", "3"],
  ]) {
    const pending = modal.search();
    assert.equal(field.disabled, true);
    const previous = field.value;
    field.value = changed;
    field.handlers[event]();
    field.value = previous;
    field.handlers[event]();
    finish([first]);
    await pending;
    assert.deepEqual(modal.results.children, []);
    assert.equal(modal.status.textContent, "");
    assert.equal(field.disabled, false);
  }
  const pending = modal.search();
  modal.filter.value.handlers.input();
  fail(Error("private diagnostic"));
  await pending;
  assert.equal(modal.status.textContent, "");
  assert.equal(calls.length, 5);
});
