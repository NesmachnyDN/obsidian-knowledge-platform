import assert from "node:assert/strict";
import test from "node:test";
import { lstatSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inventoryStamp } from "../tools/fixture-inventory.mjs";
import { setup } from "./support/search-modal-setup.mjs";
import { COPIED_CORPUS_PROFILE } from "../core/source-coordinates.mjs";
import { MD_SCALE_PROFILE, BATCHED_PDF_PROFILE } from "../core/extraction-profile.mjs";
import { DOCX_SCALE_PROFILE } from "../core/docx-scale-evidence.mjs";
import { VERSION } from "../tools/fixture-child-protocol.mjs";
import { streamedPracticalReply } from "../tools/internal/current-fixture-reply.mjs";
import { presentPractical } from "../tools/internal/practical-presentation.mjs";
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

function copiedPage({ term, predicate, limit, selection }, sourceId, stamp) {
  const { kind, offset } = selection;
  const documents = kind === "sources";
  const otherOnly = term === "other-only" || predicate?.value === "other-only";
  const empty = term === "absent" || (otherOnly && kind === "source");
  const total = empty ? 0 : otherOnly ? 1 : documents ? 7 : kind === "source" ? 12 : 18;
  const consumed = Math.min(limit, total - offset);
  const withheld =
    empty || otherOnly ? 0 : term === "stale" ? consumed : documents ? (offset ? 1 : 4) : 0;
  const hits = Array.from({ length: consumed - withheld }, (_, index) => {
    const rank = offset + index;
    const document = otherOnly
      ? 1
      : documents
        ? rank
        : kind === "source"
          ? Number(selection.sourceId.at(-1)) - 1
          : Math.max(0, rank - 11);
    const line = document && kind !== "source" ? 1 : rank + 1;
    const start = (line - 1) * 7;
    return {
      sourceId: document ? sourceId.slice(0, -1) + (document + 1) : sourceId,
      sourcePath: document ? `Note-${document}.md` : "Note.md",
      revision: "a".repeat(64),
      profile: MD_SCALE_PROFILE,
      id: `h${line}`,
      line,
      start,
      end: start + 6,
      excerpt: "copied",
      matchSpan: [0, 6],
    };
  });
  const result = presentPractical(
    {
      basis: "verified-index-candidates",
      corpusFreshness: "unverified",
      completeWithinPlan: false,
      hits,
      withheld,
      originalStamps: hits.map((hit) => stamp(hit.sourcePath)),
      window: {
        kind,
        offset,
        total,
        exact: true,
        hasPrevious: offset > 0,
        hasNext: offset + limit < total,
      },
      ...(documents
        ? {
            matchCounts: hits.map((hit) => ({
              sourceId: hit.sourceId,
              count: hit.sourceId === sourceId ? 12 : 1,
              complete: true,
            })),
          }
        : {}),
    },
    limit,
  );
  const validate = streamedPracticalReply(COPIED_CORPUS_PROFILE);
  assert(validate({ v: VERSION, id: 1, ok: true, result }, "search", 1, "restricted", limit));
  return result;
}

async function checkDirectFragments(modal, calls, sourceId) {
  const newDrill = modal.results.children[0].children.find(
    (el) => el.textContent === "Find matches in document",
  );
  await newDrill.handlers.click();
  assert(modal.modeButtons.every((button) => button.attr["aria-pressed"] === "false"));
  await modal.search();
  assert.deepEqual(calls.at(-1).selection, { kind: "source", sourceId, offset: 0, count: true });
  assert.match(modal.groupControls.textContent, /In this document/u);
  await modal.modeButtons[1].handlers.click();
  assert.deepEqual(calls.at(-1).selection, { kind: "fragments", offset: 0, count: true });
  assert.equal(modal.modeButtons[1].attr["aria-pressed"], "true");
  assert.doesNotMatch(modal.groupControls.textContent, /In this document/u);
}

async function setupCopiedPagination(t, additionalText = "copied", fail = () => false) {
  const { fixture } = await import("./support/copied-desktop-fixture.mjs");
  const f = fixture(t, "copied\n".repeat(12));
  for (let i = 1; i <= 6; i++) writeFileSync(join(f.directory, `Note-${i}.md`), additionalText);
  const stamp = (path) => inventoryStamp(lstatSync(join(f.directory, path), { bigint: true }));
  const calls = [];
  const sourceId = "00000000-0000-4000-8000-000000000001";
  f.session.search = async (query) => {
    calls.push(query);
    if (fail(query)) throw Error("RESULT_LIMIT");
    return copiedPage(query, sourceId, stamp);
  };
  f.operations.pinFile = (path, expected) => {
    assert.equal(stamp(path), expected);
    return () => {
      f.operations.check();
      assert.equal(stamp(path), expected);
    };
  };
  await f.register().search();
  const { modal } = f.host;
  return { modal, calls, sourceId };
}

test("copied search defaults to documents, drills down and returns to a new guarded query", async (t) => {
  const { modal, calls, sourceId } = await setupCopiedPagination(t);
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
  const control = (text) =>
    modal.groupControls.children.find((el) => (el.attr["aria-label"] ?? el.textContent) === text);
  const focused = [];
  const render = modal.render.bind(modal);
  modal.render = (response) => {
    render(response);
    for (const [name, element] of Object.entries(modal.pageControls)) {
      element.focus = () => {
        if (!element.disabled && !modal.closed) focused.push(name);
      };
    }
  };
  const checkPages = async (first) => {
    const documents = first.kind === "sources";
    assert.match(
      modal.coverage.textContent,
      documents ? /Withheld on page: 4/u : /Withheld on page: 0/u,
    );
    assert.match(
      modal.groupControls.textContent,
      documents
        ? /Verified on page 1 · Found in index: 7 documents/u
        : /1–5 · Found in index: 12 fragments/u,
    );
    assert.equal(control("Previous").disabled, true);
    const next = control("Next");
    assert(next);
    await next.activate("Enter");
    assert.deepEqual(focused.splice(0), [documents ? "size" : "next"]);
    assert.deepEqual(calls.at(-1).selection, { ...first, offset: 5, count: true });
    assert.match(
      modal.coverage.textContent,
      documents ? /Withheld on page: 1/u : /Withheld on page: 0/u,
    );
    assert.match(
      modal.groupControls.textContent,
      documents
        ? /Verified on page 1 · Found in index: 7 documents/u
        : /6–10 · Found in index: 12 fragments/u,
    );
    assert.equal(control("Next").disabled, documents);
    if (!documents) {
      await control("Next").activate(" ");
      assert.deepEqual(focused.splice(0), ["size"]);
      assert.match(modal.groupControls.textContent, /11–12 · Found in index: 12 fragments/u);
      assert.equal(control("Next").disabled, true);
      await control("Previous").activate("Enter");
      assert.deepEqual(focused.splice(0), ["previous"]);
    }
    const previous = control("Previous");
    assert(previous);
    const pageCalls = calls.length;
    await next.handlers.click();
    assert.equal(calls.length, pageCalls);
    await previous.activate(" ");
    assert.deepEqual(focused.splice(0), ["size"]);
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
  assert.match(modal.status.textContent, /12 fragments/u);
  assert.doesNotMatch(modal.results.children[0].textContent, /12 matches/u);
  await checkPages({ kind: "source", sourceId, offset: 0 });
  const back = control("By documents");
  assert(back);
  await back.handlers.click();
  assert.deepEqual(focused.splice(0), ["size"]);
  assert.deepEqual(calls.at(-1).selection, { kind: "sources", offset: 0, count: true });
  await checkDirectFragments(modal, calls, sourceId);
  await control("Next").activate("Enter");
  assert.deepEqual(focused.splice(0), ["next"]);
  const size = modal.pageControls.size;
  size.value = "10";
  await size.handlers.change();
  assert.deepEqual(focused.splice(0), ["size"]);
  assert.equal(calls.at(-1).limit, 10);
  assert.equal(calls.at(-1).selection.offset, 0);
  assert.equal(calls.at(-1).term, "copied");
  assert.match(modal.groupControls.textContent, /1–10 · Found in index: 18 fragments · Page 1\/2/u);
  assert.equal(control("Previous").disabled, true);
  assert.equal(control("Next").disabled, false);
  await control("Next").handlers.click();
  assert.match(
    modal.groupControls.textContent,
    /11–18 · Found in index: 18 fragments · Page 2\/2/u,
  );
  assert.equal(control("Next").disabled, true);
  modal.pageControls.size.value = "20";
  await modal.pageControls.size.handlers.change();
  assert.equal(calls.at(-1).limit, 20);
  assert.match(modal.groupControls.textContent, /1–18 · Found in index: 18 fragments · Page 1\/1/u);
  assert.equal(control("Previous").disabled, true);
  assert.equal(control("Next").disabled, true);
  for (const [term, total] of [
    ["absent", 0],
    ["stale", 18],
  ]) {
    modal.input.value = term;
    await modal.search();
    assert.equal(modal.hits.length, 0);
    assert.match(modal.status.textContent, new RegExp(`${total} fragments`, "u"));
    assert.match(modal.groupControls.textContent, /Verified on page 0/u);
    assert.equal(
      modal.coverage.textContent,
      `Verified results only · Withheld on page: ${total} · Freshness and completeness unverified. Files or fragments may be missing. Empty results are not exhaustive.`,
    );
    assert.equal(control("Previous").disabled, true);
    assert.equal(control("Next").disabled, true);
  }
  const n = calls.length;
  await drill.handlers.click();
  assert.equal(calls.length, n);
});

test("new query or source authority invalidation drops document scope and stale return page", async (t) => {
  const { modal, calls, sourceId } = await setupCopiedPagination(t, "other-only");
  const enterDocument = async () => {
    modal.input.value = "copied";
    modal.input.handlers.input();
    modal.filter.reset.handlers.click();
    await modal.search();
    assert.deepEqual(calls.at(-1).selection, { kind: "sources", offset: 0, count: true });
    const drill = modal.results.children[0].children.find(
      (el) => el.textContent === "Find matches in document",
    );
    await drill.handlers.click();
    assert.deepEqual(calls.at(-1).selection, { kind: "source", sourceId, offset: 0, count: true });
    await modal.search();
    assert.deepEqual(calls.at(-1).selection, { kind: "source", sourceId, offset: 0, count: true });
    assert.match(modal.groupControls.textContent, /In this document/u);
    assert(modal.returnPage);
  };
  const checkReset = async (otherOnly) => {
    await modal.search();
    assert.deepEqual(calls.at(-1).selection, { kind: "sources", offset: 0, count: true });
    assert.equal(modal.returnPage, undefined);
    assert.equal(modal.sourceId, undefined);
    assert.equal(modal.modeButtons[0].attr["aria-pressed"], "true");
    assert.doesNotMatch(modal.groupControls.textContent, /In this document/u);
    if (otherOnly) {
      assert.equal(modal.hits.length, 1);
      assert.notEqual(modal.hits[0].sourceId, sourceId);
      assert.equal(modal.hits[0].sourcePath, "Note-1.md");
    }
  };
  await enterDocument();
  modal.input.value = "other-only";
  modal.input.handlers.input();
  await checkReset(true);
  await enterDocument();
  modal.filter.key.value = "status";
  modal.filter.value.value = "other-only";
  modal.filter.value.handlers.input();
  await checkReset(true);
  await enterDocument();
  modal.invalidate();
  await checkReset(false);
  await enterDocument();
  modal.input.value = "other-only";
  await checkReset(true);
});

test("failed drill-down cannot retain hidden source scope on retry or mode switch", async (t) => {
  const { modal, calls, sourceId } = await setupCopiedPagination(
    t,
    "copied",
    (query) => query.selection.kind === "source",
  );
  modal.input.value = "copied";
  await modal.search();
  const failDrill = async () => {
    await modal.search({ kind: "source", sourceId, offset: 0 });
    assert.equal(modal.shown, false);
    assert.equal(modal.sourceId, undefined);
    assert.equal(modal.returnPage, undefined);
  };
  await failDrill();
  await modal.search();
  assert.deepEqual(calls.at(-1).selection, { kind: "sources", offset: 0, count: true });
  await failDrill();
  await modal.modeButtons[1].handlers.click();
  await modal.search();
  assert.deepEqual(calls.at(-1).selection, { kind: "fragments", offset: 0, count: true });
  assert.equal(modal.modeButtons[1].attr["aria-pressed"], "true");
  assert.doesNotMatch(modal.groupControls.textContent, /In this document/u);
});

test("oversized copied page restores enabled retry focus and ignores stale errors", async (t) => {
  const { fixture } = await import("./support/copied-desktop-fixture.mjs");
  const f = fixture(t, "copied\n".repeat(12));
  const stamp = (path) => inventoryStamp(lstatSync(join(f.directory, path), { bigint: true }));
  const sourceId = "00000000-0000-4000-8000-000000000001";
  const calls = [];
  let rejectPage;
  let started;
  f.session.search = async (query) => {
    calls.push(query.limit);
    if (query.limit > 5) {
      const pending = Promise.withResolvers();
      rejectPage = pending.reject;
      started.resolve();
      return pending.promise;
    }
    return copiedPage(query, sourceId, stamp);
  };
  await f.register().search();
  const { modal } = f.host;
  modal.input.value = "copied";
  await modal.search({ kind: "source", sourceId, offset: 0 });
  let focusCount = 0;
  modal.submit.focus = () => {
    if (!modal.submit.disabled && !modal.closed) focusCount++;
  };
  const reject = async () => {
    modal.pageSize = 10;
    started = Promise.withResolvers();
    const pending = modal.search({ kind: "source", sourceId, offset: 0 }, "size");
    assert.equal(modal.submit.disabled, true);
    await started.promise;
    return {
      pending,
      fail: () => {
        rejectPage(Error("RESULT_LIMIT"));
        rejectPage = undefined;
      },
    };
  };
  const first = await reject();
  first.fail();
  await first.pending;
  assert.equal(modal.pageSize, 5);
  assert.equal(modal.submit.disabled, false);
  assert.equal(focusCount, 1);
  assert.equal(
    modal.status.textContent,
    "The page was too large. Search again with 5 results per page.",
  );
  await modal.search({ kind: "source", sourceId, offset: 0 });
  assert.equal(calls.at(-1), 5);
  const stale = await reject();
  modal.invalidate();
  stale.fail();
  await stale.pending;
  assert.equal(focusCount, 1);
  const closed = await reject();
  modal.close();
  closed.fail();
  await closed.pending;
  assert.equal(focusCount, 1);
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
  assert.equal(b.children[1].textContent, "Page 5, line 12 · Preview: match location unknown");
  const partial = render({ ...first, preview: { kind: "fts-match", offset: 2, length: 10 } });
  assert.match(partial.children[1].textContent, /Partial excerpt/u);
  assert.doesNotMatch(partial.textContent, /FTS/u);
  const lower = render({ ...first, matchCount: { count: 15, complete: false } });
  assert.equal(lower.children[0].children[1].textContent, "≥15 matches");
  assert.match(lower.children[0].children[1].attr.title, /incomplete/u);
});

const navigationCases = [
  [
    "rejected original recheck",
    "Note.md",
    MD_SCALE_PROFILE,
    { id: "h1", line: 1, start: 0, end: 6 },
    undefined,
  ],
  [
    "failed PDF handoff",
    "Note.pdf",
    BATCHED_PDF_PROFILE,
    {
      id: "p1l1",
      locator: {
        kind: "pdf-page",
        page: 1,
        line: 1,
        startWord: 0,
        endWord: 1,
        box: [1, 1, 10, 10],
      },
    },
    { kind: "native-pdf-handoff", status: "failed" },
  ],
  [
    "failed DOCX handoff",
    "Note.docx",
    DOCX_SCALE_PROFILE,
    {
      id: "word/document.xml:0.1",
      label: "text",
      locator: {
        kind: "docx-structure",
        part: "word/document.xml",
        path: [0, 1],
        startChar: 0,
        endChar: 6,
        cellRange: null,
      },
    },
    { kind: "native-docx-handoff", status: "failed" },
  ],
  [
    "DOCX Notice unavailable",
    "Note.docx",
    DOCX_SCALE_PROFILE,
    {
      id: "word/document.xml:0.1",
      label: "text",
      locator: {
        kind: "docx-structure",
        part: "word/document.xml",
        path: [0, 1],
        startChar: 0,
        endChar: 6,
        cellRange: null,
      },
    },
    { kind: "native-docx-handoff", status: "accepted" },
  ],
  [
    "successful Markdown selection",
    "Note.md",
    MD_SCALE_PROFILE,
    { id: "h1", line: 1, start: 0, end: 6 },
    { kind: "markdown-selection", verifySelection() {} },
    "Markdown opened. Match selected.",
  ],
  [
    "accepted PDF handoff",
    "Note.pdf",
    BATCHED_PDF_PROFILE,
    {
      id: "p1l1",
      locator: {
        kind: "pdf-page",
        page: 1,
        line: 1,
        startWord: 0,
        endWord: 1,
        box: [1, 1, 10, 10],
      },
    },
    { kind: "native-pdf-handoff", status: "accepted" },
    "Obsidian принял запрос на открытие PDF. Показ не подтверждён.",
    "ru",
  ],
  [
    "accepted DOCX handoff",
    "Note.docx",
    DOCX_SCALE_PROFILE,
    {
      id: "word/document.xml:0.1",
      label: "text",
      locator: {
        kind: "docx-structure",
        part: "word/document.xml",
        path: [0, 1],
        startChar: 0,
        endChar: 6,
        cellRange: null,
      },
    },
    { kind: "native-docx-handoff", status: "accepted" },
    "Obsidian accepted the DOCX request. Display unconfirmed.",
  ],
];
for (const [
  failure,
  sourcePath,
  profile,
  coordinate,
  outcome,
  retainedStatus,
  language = "en",
] of navigationCases) {
  const retaining = Boolean(retainedStatus);
  for (const exactRetained of retaining ? [false, true] : [false]) {
    test(`navigation after ${failure}: ${retaining ? (exactRetained ? "retained exact withheld count" : "retained inexact count") : "clears hidden document scope before retry"}`, async (t) => {
      const { fixture } = await import("./support/copied-desktop-fixture.mjs");
      const { default: observedModal } =
        await import("../plugin/synthetic/observed-search-modal.cjs");
      const f = fixture(t, "copied", sourcePath);
      const { host, session, operations } = f;
      const sourceId = "00000000-0000-4000-8000-000000000001";
      const stamp = inventoryStamp(lstatSync(join(f.directory, sourcePath), { bigint: true }));
      const calls = [];
      let rejectOriginal = false;
      let navigations = 0;
      session.pinFile = operations.pinFile;
      session.search = async (query) => {
        calls.push(query);
        if (rejectOriginal) throw Error("REVOKED");
        const { selection, limit } = query;
        const reply = presentPractical(
          {
            basis: "verified-index-candidates",
            corpusFreshness: "unverified",
            completeWithinPlan: false,
            hits: [
              {
                sourceId,
                sourcePath,
                revision: "a".repeat(64),
                profile,
                ...coordinate,
                excerpt: "copied",
                matchSpan: [0, 6],
              },
            ],
            withheld: retaining ? 4 : 0,
            originalStamps: [stamp],
            window: {
              kind: selection.kind,
              offset: selection.offset,
              total: retaining ? (exactRetained ? 7 : 5) : 1,
              exact: !retaining || exactRetained,
              hasPrevious: false,
              hasNext: retaining ? (exactRetained ? true : null) : false,
            },
            ...(selection.kind === "sources"
              ? { matchCounts: [{ sourceId, count: 1, complete: true }] }
              : {}),
          },
          limit,
        );
        const validate = streamedPracticalReply(COPIED_CORPUS_PROFILE);
        assert(
          validate(
            { v: VERSION, id: 1, ok: true, result: reply },
            "search",
            1,
            "restricted",
            limit,
          ),
        );
        return reply;
      };
      class Surface extends host.CaptureModal {
        persistent = true;
      }
      const modal = observedModal.createObservedSearchModal(
        Surface,
        host.plugin.app,
        session,
        async () => {
          navigations++;
          return outcome;
        },
        () => {},
        () => retaining,
        () => true,
        language,
      );
      modal.open();
      t.after(() => modal.close());
      modal.input.value = "copied";
      const form = modal.contentEl.children[0];
      await form.handlers.submit({ preventDefault() {} });
      assert.equal(modal.hits.length, 1);
      if (!exactRetained) await modal.search({ kind: "source", sourceId, offset: 0 });
      assert.equal(modal.hits.length, 1);
      assert.equal(modal.sourceId, exactRetained ? undefined : sourceId);
      assert.equal(Boolean(modal.returnPage), !exactRetained);
      const indexedCount = exactRetained
        ? language === "ru"
          ? "В индексе найдено 7 документов"
          : "Found in index: 7 documents"
        : language === "ru"
          ? "В индексе найдено ≥5 фрагментов"
          : "Found in index: ≥5 fragments";
      if (retaining) assert.equal(modal.status.textContent, indexedCount);
      const previousHit = modal.hits[0];
      rejectOriginal = !outcome;
      await modal.select(previousHit);
      assert.equal(navigations, outcome ? 1 : 0);
      if (retaining) {
        assert.equal(modal.status.textContent, retainedStatus);
        assert.equal(modal.shown, true);
        assert.equal(modal.closed, false);
        assert.deepEqual(modal.hits, [previousHit]);
        assert.equal(modal.sourceId, exactRetained ? undefined : sourceId);
        assert(modal.groupControls.textContent.includes(indexedCount));
        assert(
          modal.groupControls.textContent.includes(
            language === "ru" ? "Проверено на странице 1" : "Verified on page 1",
          ),
        );
        assert(
          modal.groupControls.textContent.includes(
            language === "ru"
              ? exactRetained
                ? "Страница 1/2"
                : "Общее число неизвестно"
              : exactRetained
                ? "Page 1/2"
                : "Total unknown",
          ),
        );
        return;
      }
      assert.equal(modal.shown, false);
      assert.equal(modal.hits.length, 0);
      assert.equal(modal.closed, false);
      rejectOriginal = false;
      await form.handlers.submit({ preventDefault() {} });
      assert.deepEqual(calls.at(-1).selection, { kind: "sources", offset: 0, count: true });
      assert.equal(modal.sourceId, undefined);
      assert.equal(modal.sourceFields, undefined);
      assert.equal(modal.returnPage, undefined);
      assert.equal(modal.modeButtons[0].attr["aria-pressed"], "true");
    });
  }
}

for (const [view, control, edit] of [
  ["source", "Next", "term"],
  ["source", "Previous", "property"],
  ["source", "size", "property"],
  ["source", "By documents", "term"],
  ["sources", "drill", "property"],
  ["fragments", "Next", "term"],
  ["sources", "Next", "property"],
]) {
  test(`stale ${view} ${control} action starts a fresh page after a changed ${edit}`, async (t) => {
    const { modal, calls, sourceId } = await setupCopiedPagination(t, "other-only");
    modal.input.value = "copied";
    await modal.search();
    const button = (text) =>
      modal.groupControls.children.find((el) => (el.attr["aria-label"] ?? el.textContent) === text);
    const drill = () =>
      modal.results.children[0].children.find(
        (el) => el.textContent === "Find matches in document",
      );
    if (view === "source") {
      if (control === "By documents") await button("Next").handlers.click();
      const selected = modal.hits[0].sourceId;
      await drill().handlers.click();
      assert.equal(modal.sourceId, selected);
      assert.equal(modal.returnPage.offset, control === "By documents" ? 5 : 0);
      if (control === "Previous") await button("Next").handlers.click();
    } else if (view === "fragments") {
      await modal.modeButtons[1].handlers.click();
    }
    const action =
      control === "drill"
        ? drill()
        : control === "size"
          ? modal.pageControls.size
          : button(control);
    assert(action);
    if (edit === "term") modal.input.value = "other-only";
    else {
      modal.filter.key.value = "status";
      modal.filter.value.value = "other-only";
    }
    if (control === "size") {
      action.value = "10";
      await action.handlers.change();
      assert.equal(calls.at(-1).limit, 10);
    } else await action.handlers.click();
    const kind = view === "fragments" ? "fragments" : "sources";
    assert.deepEqual(calls.at(-1).selection, { kind, offset: 0, count: true });
    assert.equal(modal.sourceId, undefined);
    assert.equal(modal.sourceFields, undefined);
    assert.equal(modal.returnPage, undefined);
    assert.equal(modal.hits.length, 1);
    assert.notEqual(modal.hits[0].sourceId, sourceId);
  });
}
