import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { compileFunction } from "node:vm";

import {
  createSearchModal,
  registerInteractiveSearch,
} from "../tools/synthetic-plugin-fixture/search-modal.cjs";

import { Modal } from "./support/modal-test-double.mjs";
import { gold, query } from "./support/p1a-oracle.mjs";
import { createObservedSearchModal } from "../plugin/synthetic/observed-search-modal.cjs";
import { FIXTURES } from "../tools/fixture-child-protocol.mjs";
import { DOCX_PROFILE } from "../core/extraction-profile.mjs";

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

test("long DOCX cell result retains its exact text in a wrapping button", async () => {
  const hit = {
    profile: DOCX_PROFILE,
    sourcePath: "Evidence.docx",
    locator: { part: "word/document.xml", path: [0, 3, 1, 0, 1], cellRange: [0, 1, 0, 2] },
    excerpt: "LOAD-DOCX-000000 " + "marker".repeat(30),
  };
  const { modal, calls, plugin } = setup(async () => [hit]);
  plugin.mixed = true;
  plugin.namedMixed = true;
  modal.input.value = "LOAD-DOCX-000000";
  await modal.search();
  const button = modal.results.children[0].children[0];
  assert.equal(button.tag, "button");
  assert.equal(button.attr.type, "button");
  assert.equal(
    button.textContent,
    "Evidence.docx: word/document.xml [0.3.1.0.1] cell [0,1,0,2) — " + hit.excerpt,
  );
  for (const style of [
    "max-width: 100%",
    "height: auto",
    "white-space: normal",
    "overflow-wrap: anywhere",
  ])
    assert(button.attr.style.includes(style));
  await button.handlers.click();
  assert.deepEqual(
    calls.filter(([name]) => name === "open"),
    [["open", hit]],
  );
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

test("legacy Markdown selection receipt closes the modal and holds command ownership until exit", async (t) => {
  const source = gold("seed").find((row) => row.source_id === "g01");
  const hit = { ...source.units[0], sourceId: source.source_id, revision: source.sha256, line: 9 };
  const raw = Buffer.from(source.utf8);
  const exit = Promise.withResolvers();
  let command,
    revokes = 0;
  const opened = [],
    selections = [];
  const worker = {
    ready: Promise.resolve(),
    exited: exit.promise,
    async search(query) {
      assert.deepEqual(query, { term: "ERR-42", predicate: null, limit: 5 });
      return [hit];
    },
    revoke() {
      revokes++;
    },
  };
  const editor = {
    getRange(from, to) {
      return source.utf8.split("\n")[from.line].slice(from.ch, to.ch);
    },
    setSelection(from, to) {
      selections.push({ from, to });
    },
    getCursor(which) {
      return selections[0][which];
    },
    getSelection() {
      return this.getRange(selections[0].from, selections[0].to);
    },
  };
  const modules = new Map([
    ["obsidian", { Modal, Plugin: class {} }],
    ["node:crypto", { createHash }],
    ["/work/tools/fixture-child-protocol.mjs", { FIXTURES }],
    ["/work/tools/synthetic-plugin-fixture/search-modal.cjs", { registerInteractiveSearch }],
    [
      "/work/tools/fixture-synthetic-launcher.mjs",
      { startSyntheticPluginWorker: async () => worker },
    ],
    ["/work/tools/fixture-search.mjs", { fixtureReader: () => () => raw }],
  ]);
  // Load the actual legacy class with only in-memory host and worker dependencies.
  const module = { exports: undefined };
  const main = new URL("../tools/synthetic-plugin-fixture/main.cjs", import.meta.url);
  compileFunction(readFileSync(main, "utf8"), ["require", "module"], { filename: main.pathname })(
    (name) => {
      assert(modules.has(name), name);
      return modules.get(name);
    },
    module,
  );
  const plugin = new module.exports();
  plugin.scope = "public";
  plugin.addCommand = (entry) => (command = entry);
  plugin.app = {
    workspace: {
      getLeaf() {
        return { view: { editor }, setViewState: async (state) => opened.push(state) };
      },
    },
  };
  const open = t.mock.method(plugin, "open");
  registerInteractiveSearch(Modal, plugin);
  command.callback();
  const modal = plugin.interactive;
  modal.input.value = "ERR-42";
  await modal.search();
  assert.equal(plugin.owned, worker);
  await modal.results.children[0].children[0].handlers.click();
  const from = { line: 8, ch: 0 },
    to = { line: 8, ch: 26 };
  assert.deepEqual(opened, [
    { type: "markdown", state: { file: "g01.md", mode: "source" }, active: true },
  ]);
  assert.deepEqual(selections, [{ from, to }]);
  assert.equal(open.mock.callCount(), 1);
  assert.deepEqual(await open.mock.calls[0].result, {
    id: hit.sourceId,
    revision: hit.revision,
    byteStart: 71,
    byteEnd: 104,
    line: 9,
    from,
    to,
    excerpt: hit.excerpt,
  });
  assert.equal(modal.closed, true);
  assert.equal(revokes, 1);
  assert.equal(plugin.owned, undefined);
  assert.equal(plugin.current, undefined);
  assert.deepEqual(modal.contentEl.children, []);
  await turn();
  command.callback();
  assert.equal(plugin.interactive, modal);
  exit.resolve();
  await turn();
  assert.equal(plugin.interactive, undefined);
  assert.equal(revokes, 1);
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

test("all frozen public Properties predicates can be expressed without coercion", async () => {
  const { modal, calls } = setup(async () => []);
  const cases = gold("oracle").cases.filter((row) => row[1] === "public");
  assert.equal(cases.length, 63);
  const options = new Set(modal.filter.type.children.map((option) => option.attr.value));
  for (const [i, row] of cases.entries()) {
    const expected = query(row);
    const predicate = expected.predicate ?? null;
    const type =
      predicate?.type === "list"
        ? "list-" + (predicate.value === null ? "null" : typeof predicate.value)
        : (predicate?.type ?? "none");
    assert(options.has(type), row[2]);
    modal.input.value = expected.term;
    modal.filter.key.value = predicate?.key ?? "";
    modal.filter.type.value = type;
    modal.filter.value.value = predicate === null ? "" : String(predicate.value);
    await modal.search();
    assert.deepEqual(calls[i], ["search", { term: expected.term, predicate, limit: 5 }], row[2]);
  }
  assert.equal(calls.length, 63);
  modal.filter.key.value = "value";
  modal.filter.type.value = "null";
  modal.filter.value.value = "null";
  await modal.search();
  assert.deepEqual(calls.at(-1)[1].predicate, { key: "value", type: "null", value: null });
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
    ["version", "boolean", "True"],
    ["version", "boolean", "1"],
    ["version", "boolean", " false"],
    ["version", "date", "2026-2-01"],
    ["version", "date", "2026-12-01T00:00:00Z"],
    ["version", "null", ""],
    ["version", "null", "NULL"],
    ["version", "list-null", "0"],
    ["version", "list-boolean", "False"],
    ["version", "list-number", "9007199254740992"],
    ["version", "list-date", "2026-12-01"],
    ["version", "list-string", ""],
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

const summary = {
  basis: "trusted-synthetic-plan",
  planned: 9,
  excluded: 2,
  unplanned: 1,
  outcomes: { complete: 2, partial: 1, empty: 1, failed: 1, pending: 3, unsupported: 1 },
  freshness: { current: 5, stale: 1, unverified: 3 },
  completeWithinPlan: false,
};
const observedHit = {
  ...first,
  sourcePath: "g22",
  revision: "a".repeat(64),
  id: "h1",
  start: 0,
  end: 13,
};

function observedSetup(search, navigate = async () => {}) {
  const calls = [];
  const exit = Promise.withResolvers();
  const session = {
    ready: Promise.resolve(),
    exited: exit.promise,
    async search(query) {
      calls.push(["search", query]);
      return search();
    },
    revoke() {
      calls.push(["revoke"]);
      exit.resolve();
    },
  };
  const modal = createObservedSearchModal(
    Modal,
    {},
    session,
    async (hit, current) => {
      calls.push(["navigate", hit]);
      return navigate(hit, current);
    },
    () => calls.push(["dismiss"]),
  );
  modal.open();
  modal.input.value = "marker";
  return { modal, calls };
}

test("observed presentation shows exact bounded counts and alias even without matches", async () => {
  let result = { summary, hits: [observedHit] };
  const { modal } = observedSetup(async () => result);
  await modal.search();
  assert.equal(modal.results.children[0].children[0].textContent, "g22.md:2 — <b>marker</b>");
  assert.equal(modal.coverage.attr.role, "status");
  assert.equal(
    modal.coverage.textContent,
    "Observed synthetic plan at search time — incomplete within plan. Planned: 9; excluded: 2; unplanned: 1. Outcomes — pending: 3, complete: 2, partial: 1, empty: 1, failed: 1, unsupported: 1. Freshness — current: 5, stale: 1, unverified: 3.",
  );
  result = { summary, hits: [] };
  await modal.search();
  assert.equal(modal.status.textContent, "No current matches.");
  assert.match(modal.coverage.textContent, /unsupported: 1/u);
  result = {
    hits: [],
    summary: {
      ...summary,
      planned: 1,
      unplanned: 0,
      completeWithinPlan: true,
      outcomes: { pending: 0, complete: 1, partial: 0, empty: 0, failed: 0, unsupported: 0 },
      freshness: { current: 1, stale: 0, unverified: 0 },
    },
  };
  await modal.search();
  assert.match(modal.coverage.textContent, / — complete within plan\./u);
  assert.match(modal.coverage.textContent, /excluded: 2/u);
  modal.invalidate();
  assert.equal(modal.coverage.textContent, "");
  assert.deepEqual(modal.hits, []);
  assert.match(modal.status.textContent, /Search again/u);
});

test("invalidation discards delayed response and old button; changed selected evidence cannot navigate", async () => {
  let deferred = Promise.withResolvers();
  const { modal, calls } = observedSetup(() => deferred.promise);
  const pending = modal.search();
  await Promise.resolve();
  modal.invalidate();
  deferred.resolve({ summary, hits: [observedHit] });
  await pending;
  assert.equal(modal.coverage.textContent, "");
  assert.deepEqual(modal.hits, []);
  deferred = Promise.withResolvers();
  const fresh = modal.search();
  deferred.resolve({ summary, hits: [observedHit] });
  await fresh;
  const old = modal.results.children[0].children[0];
  deferred = Promise.withResolvers();
  const selecting = modal.select(observedHit);
  deferred.resolve({ summary, hits: [{ ...observedHit, revision: "b".repeat(64) }] });
  await selecting;
  assert.equal(modal.status.textContent, "Result unavailable. Search again.");
  assert.equal(modal.coverage.textContent, "");
  await old.handlers.click();
  assert.equal(calls.filter(([op]) => op === "navigate").length, 0);
});

test("observed navigation rechecks exact hit and fences invalidation and close", async () => {
  let deferred = Promise.withResolvers();
  const opening = Promise.withResolvers();
  const { modal, calls } = observedSetup(
    () => deferred.promise,
    async (_, current) => {
      await opening.promise;
      assert.equal(current(), false);
    },
  );
  const firstSearch = modal.search();
  deferred.resolve({ summary, hits: [observedHit] });
  await firstSearch;
  deferred = Promise.withResolvers();
  const select = modal.select(observedHit);
  deferred.resolve({ summary, hits: [observedHit] });
  // Let the recheck and callback begin before invalidating.
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.filter(([op]) => op === "navigate").length, 1);
  modal.invalidate();
  opening.resolve();
  await select;
  assert.equal(modal.closed, false);
  assert.equal(modal.coverage.textContent, "");
  deferred = Promise.withResolvers();
  const secondSearch = modal.search();
  modal.close();
  deferred.resolve({ summary, hits: [observedHit] });
  await secondSearch;
  assert.deepEqual(modal.contentEl.children, []);
  assert.deepEqual(calls.slice(-2), [["revoke"], ["dismiss"]]);
});

test("observed input edit or failed search clears coverage; successful selection retires session", async () => {
  let reject = false;
  const { modal, calls } = observedSetup(async () => {
    if (reject) throw Error("private diagnostic");
    return { summary, hits: [observedHit] };
  });
  await modal.search();
  modal.input.handlers.input();
  assert.equal(modal.coverage.textContent, "");
  await modal.search();
  reject = true;
  await modal.search();
  assert.equal(modal.status.textContent, "Search unavailable.");
  assert.equal(modal.coverage.textContent, "");
  reject = false;
  await modal.search();
  await modal.select(observedHit);
  await Promise.resolve();
  assert.equal(modal.closed, true);
  assert.deepEqual(calls.slice(-3), [["navigate", observedHit], ["revoke"], ["dismiss"]]);
});

test("observed modal preserves typed PDF outcomes and refuses unrecognized receipts", async () => {
  for (const [outcome, status] of [
    [{ kind: "native-pdf-handoff", status: "accepted" }, undefined],
    [{ kind: "native-pdf-handoff", status: "requested" }, undefined],
    [{ kind: "native-pdf-handoff", status: "failed" }, "PDF opening request failed. Search again."],
    [{ kind: "native-pdf-handoff", status: "unknown" }, "Result unavailable. Search again."],
    [
      { id: observedHit.sourceId, excerpt: observedHit.excerpt },
      "Result unavailable. Search again.",
    ],
  ]) {
    const { modal, calls } = observedSetup(
      async () => ({ summary, hits: [observedHit] }),
      async () => outcome,
    );
    await modal.search();
    await modal.select(observedHit);
    assert.equal(modal.closed, status === undefined);
    assert.deepEqual(modal.hits, []);
    if (status !== undefined) {
      assert.equal(modal.status.textContent, status);
      assert.equal(modal.coverage.textContent, "");
      assert.deepEqual(calls.at(-1), ["navigate", observedHit]);
      modal.close();
    }
    await turn();
    assert.deepEqual(calls.slice(-3), [["navigate", observedHit], ["revoke"], ["dismiss"]]);
  }
});
