import assert from "node:assert/strict";
import test from "node:test";
import { setup } from "./support/search-modal-setup.mjs";
import {
  expansionButton,
  styleModal,
  resultButton,
} from "../tools/internal/search-presentation.cjs";

const hit = { sourceId: "folder/Guide", line: 12, excerpt: "<script>literal text</script>" };

test("search presentation groups controls, keeps keyboard form submit and resets active properties", async () => {
  const { modal, calls } = setup(async () => [hit]);
  const form = modal.contentEl.children[0];
  const [query, details] = form.children;
  assert.equal(form.tag, "form");
  assert.equal(query.children[0].children[0], modal.input);
  assert.equal(modal.input.focused, true);
  assert.match(query.attr.style, /flex-wrap: wrap/u);
  assert.equal(query.children[1], modal.submit);
  assert.equal(modal.submit.attr.type, "submit");
  assert.equal(modal.submit.attr.class, "mod-cta");
  assert.equal(details.tag, "details");
  assert.equal(details.attr.open, undefined);
  assert.equal(details.children[0].textContent, "Properties filter");
  modal.input.value = "marker";
  modal.filter.key.value = "status";
  modal.filter.type.value = "string";
  modal.filter.value.value = "approved";
  modal.filter.value.handlers.input();
  assert.match(details.children[0].textContent, /configured/u);
  await form.handlers.submit({ preventDefault() {} });
  assert.equal(calls[0][1].predicate.value, "approved");
  const result = modal.results.children[0].children[0];
  assert.equal(result.children[0].textContent, "folder/Guide.md:12 — ");
  assert.equal(result.children[1].textContent, hit.excerpt);
  assert.equal(result.children[1].tag, "span");
  assert.match(result.children[1].attr.style, /white-space: pre-wrap/u);
  modal.filter.reset.handlers.click();
  assert.equal(modal.input.value, "marker");
  assert.equal(modal.filter.type.value, "none");
  assert.equal(modal.filter.key.value, "");
  assert.equal(modal.filter.value.value, "");
  assert.equal(details.children[0].textContent, "Properties filter");
  assert.equal(modal.results.children.length, 0);
  await result.handlers.click();
  assert.equal(calls.length, 1);
  await form.handlers.submit({ preventDefault() {} });
  assert.equal(calls.at(-1)[1].predicate, null);
});

test("only copied results reserve horizontal inset space in the expansion width", () => {
  const { modal } = setup(async () => []);
  const row = modal.results.createEl("li");
  const legacy = expansionButton(row);
  const copied = expansionButton(row, "en", true);
  assert.deepEqual(legacy.attr.style.match(/max-width: [^;]+/gu), ["max-width: 100%"]);
  assert.match(copied.attr.style, /margin: 0 12px 10px; max-width: calc\(100% - 24px\);/u);
});

test("only the actual modal receives viewport-bounded sizing; sidebar can reuse presentation", () => {
  const modal = { modalEl: { style: {} } };
  styleModal(modal);
  assert.equal(modal.modalEl.style.width, "min(760px, calc(100vw - 32px))");
  assert.equal(modal.modalEl.style.overflowY, "auto");
  assert.doesNotThrow(() => styleModal({}));
});

test("copied search defaults to documents, drills down and returns to a new guarded query", async (t) => {
  const { fixture } = await import("./support/copied-desktop-fixture.mjs");
  const f = fixture(t);
  const calls = [];
  const originalSearch = f.session.search;
  const sourceId = "00000000-0000-4000-8000-000000000001";
  f.session.search = async (query) => {
    calls.push(query);
    const reply = await originalSearch();
    reply.hits[0].sourceId = sourceId;
    const { kind, offset } = query.selection;
    reply.withheld = offset === 0 ? 4 : 1;
    reply.window = {
      kind,
      offset,
      total: 7,
      exact: true,
      hasPrevious: offset > 0,
      hasNext: offset === 0,
    };
    if (query.selection?.kind === "sources")
      reply.matchCounts = [{ sourceId, count: 12, complete: true }];
    return reply;
  };
  await f.register().search();
  const { modal } = f.host;
  modal.input.value = "copied";
  await modal.search();
  assert.deepEqual(calls.at(-1).selection, { kind: "sources", offset: 0, count: true });
  assert.match(modal.status.textContent, /7 documents/u);
  assert.equal(modal.modeButtons[0].attr["aria-pressed"], "true");
  assert.doesNotMatch(modal.groupControls.textContent, /1–5/u);
  const result = modal.results.children[0].children[0];
  assert.equal(result.children[0].children[0].textContent, "Note.md");
  assert.equal(result.children[0].children[1].textContent, "12 matches");
  assert.equal(result.attr.title, "Note.md:1");
  assert.equal(result.attr["aria-description"], result.attr.title);
  assert.equal(result.children[1].textContent, "Line 1");
  assert.doesNotMatch(result.textContent, /FTS match/u);
  const control = (text) => modal.groupControls.children.find((el) => el.textContent === text);
  const checkPages = async (first) => {
    assert.match(modal.coverage.textContent, /withheld on page: 4/u);
    assert.equal(control("Previous").disabled, true);
    const next = control("Next");
    assert(next);
    await next.handlers.click();
    assert.deepEqual(calls.at(-1).selection, { ...first, offset: 5, count: true });
    assert.match(modal.coverage.textContent, /withheld on page: 1/u);
    assert.equal(control("Next").disabled, true);
    const previous = control("Previous");
    assert(previous);
    const pageCalls = calls.length;
    await next.handlers.click();
    assert.equal(calls.length, pageCalls);
    await previous.handlers.click();
    assert.deepEqual(calls.at(-1).selection, { ...first, count: true });
    await previous.handlers.click();
    assert.equal(calls.length, pageCalls + 1);
  };
  await checkPages({ kind: "sources", offset: 0 });
  const drill = modal.results.children[0].children.find(
    (el) => el.textContent === "Find matches in document",
  );
  assert(drill);
  await drill.handlers.click();
  assert.deepEqual(calls.at(-1).selection, { kind: "source", sourceId, offset: 0, count: true });
  assert.match(modal.status.textContent, /7 fragments/u);
  assert.doesNotMatch(modal.results.children[0].textContent, /12 matches/u);
  await checkPages({ kind: "source", sourceId, offset: 0 });
  const back = control("By documents");
  assert(back);
  await back.handlers.click();
  assert.deepEqual(calls.at(-1).selection, { kind: "sources", offset: 0, count: true });
  await modal.modeButtons[1].handlers.click();
  assert.deepEqual(calls.at(-1).selection, { kind: "fragments", offset: 0, count: true });
  await control("Next").handlers.click();
  const size = modal.pageControls.size;
  size.value = "10";
  await size.handlers.change();
  assert.equal(calls.at(-1).limit, 10);
  assert.equal(calls.at(-1).selection.offset, 0);
  assert.equal(calls.at(-1).term, "copied");
  const n = calls.length;
  await drill.handlers.click();
  assert.equal(calls.length, n);
});

test("compact results distinguish identical basenames by accessible full locators and disclose preview limits", () => {
  const { modal } = setup(async () => []);
  const rows = modal.results;
  const first = {
    sourcePath: "folder/one/Guide.pdf",
    locator: { page: 5, line: 12 },
    excerpt: "match",
  };
  const second = {
    ...first,
    sourcePath: "folder/two/Guide.pdf",
    preview: { kind: "span-unavailable" },
  };
  const render = (hit) =>
    resultButton(rows.createEl("li"), hit.sourcePath + ": page 5, line 12", hit, hit.excerpt)
      .button;
  const a = render(first);
  const b = render(second);
  assert.equal(a.children[0].textContent, "Guide.pdf");
  assert.equal(b.children[0].textContent, "Guide.pdf");
  assert.notEqual(a.attr.title, b.attr.title);
  assert.equal(b.attr["aria-description"], b.attr.title);
  assert.match(a.children[0].attr.style, /text-overflow: ellipsis/u);
  assert.equal(a.children[1].textContent, "Page 5, line 12");
  assert.match(b.children[1].textContent, /Match not located in preview/u);
  const partial = render({ ...first, preview: { kind: "fts-match", offset: 2, length: 10 } });
  assert.match(partial.children[1].textContent, /Partial excerpt/u);
  assert.doesNotMatch(partial.textContent, /FTS/u);
  const lower = render({ ...first, matchCount: { count: 15, complete: false } });
  assert.equal(lower.children[0].children[1].textContent, "≥15 matches");
  assert.match(lower.children[0].children[1].attr.title, /incomplete/u);
});
