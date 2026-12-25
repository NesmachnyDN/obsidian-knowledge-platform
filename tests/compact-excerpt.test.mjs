import assert from "node:assert/strict";
import test from "node:test";
import { DOCX_PROFILE } from "../core/extraction-profile.mjs";

import { setup } from "./support/search-modal-setup.mjs";
import { VIEWPORT, assertRowFits, measureWrapped } from "./support/synthetic-layout.mjs";

test("long DOCX cell result keeps navigation first, toggles exact full text, and retains hit identity", async () => {
  const hit = {
    profile: DOCX_PROFILE,
    sourcePath: "Evidence.docx",
    locator: { part: "word/document.xml", path: [0, 3, 1, 0, 1], cellRange: [0, 1, 0, 2] },
    excerpt: "LOAD-DOCX-000000 " + "marker".repeat(45),
  };
  const { modal, calls, plugin } = setup(async () => [hit]);
  plugin.mixed = true;
  plugin.namedMixed = true;
  modal.input.value = "LOAD-DOCX-000000";
  await modal.search();
  const row = modal.results.children[0];
  const button = row.children[0];
  const toggle = row.children[1];
  assert.equal(button.tag, "button");
  assert.equal(button.attr.type, "button");
  const prefix = "Evidence.docx: word/document.xml [0.3.1.0.1] cell [0,1,0,2) — ";
  const full = prefix + hit.excerpt;
  const clipped = [...hit.excerpt].slice(0, 240).join("") + "…";
  assert.equal(button.textContent, prefix + clipped);
  assert.equal(toggle.tag, "button");
  assert.equal(toggle.attr.type, "button");
  assert.equal(toggle.attr["aria-expanded"], "false");
  for (const style of [
    "max-width: 100%",
    "height: auto",
    "white-space: normal",
    "overflow-wrap: anywhere",
  ])
    assert(button.attr.style.includes(style));
  await toggle.handlers.click();
  assert.equal(button.textContent, full);
  assert.equal(toggle.attr["aria-expanded"], "true");
  assert.equal(toggle.textContent, "Show less");
  assert.deepEqual(calls, [["search", { term: "LOAD-DOCX-000000", predicate: null, limit: 5 }]]);
  await toggle.handlers.click();
  assert.equal(button.textContent, prefix + clipped);
  assert.equal(toggle.attr["aria-expanded"], "false");
  await button.handlers.click();
  assert.deepEqual(
    calls.filter(([name]) => name === "open"),
    [["open", hit]],
  );
  assert.equal(calls.find(([name]) => name === "open")[1], hit);
});

test("long-hit boundaries, 1258 multiline text, short hits, stale toggle and preview disclosure", async () => {
  const at240 = "a".repeat(240);
  const at241 = "a".repeat(241);
  const emoji240 = "😀".repeat(120) + "x".repeat(120);
  const emoji241 = "😀".repeat(120) + "x".repeat(121);
  const multiline = ["line 1", "line 2", "line 3", "line 4", "line 5"].join("\n");
  const hit1258 = {
    sourceId: "g03",
    line: 1,
    excerpt: ["x".repeat(1230), "line 2", "line 3", "line 4", "line 5"].join("\n"),
  };
  assert.equal(hit1258.excerpt.length, 1258);
  const fourLines = multiline.split("\n").slice(0, 4).join("\n");
  const hit4 = { sourceId: "g04", line: 1, excerpt: fourLines };
  const hitEmoji240 = { sourceId: "g05", line: 1, excerpt: emoji240 };
  const hitEmoji241 = { sourceId: "g06", line: 1, excerpt: emoji241 };
  const hitPreview = {
    sourceId: "g07",
    line: 7,
    excerpt: emoji241,
    preview: { kind: "fts-match", offset: 3, length: 400 },
  };
  assert.equal(hitPreview.excerpt.at(-1), "x");
  const hits = [
    { sourceId: "g01", line: 1, excerpt: at240 },
    { sourceId: "g02", line: 1, excerpt: at241 },
    hit4,
    { sourceId: "g02b", line: 2, excerpt: multiline },
    { sourceId: "g01b", line: 2, excerpt: at240.replace("a", "b") },
    hit1258,
    hitEmoji240,
    hitEmoji241,
    hitPreview,
  ];
  const { modal, calls } = setup(async () => hits);
  modal.input.value = "x";
  await modal.search();
  const rows = modal.results.children;
  assert.equal(rows[0].children.length, 1);
  assert.equal(rows[0].children[0].textContent, "g01.md:1 — " + at240);
  assert.equal(rows[1].children[0].textContent, "g02.md:1 — " + at240 + "…");
  assert.equal(rows[1].children[1].attr["aria-expanded"], "false");
  assert.equal(rows[2].children.length, 1);
  assert.equal(rows[2].children[0].textContent, "g04.md:1 — " + hit4.excerpt);
  assert.equal(rows[2].children[0].textContent.match(/line \d/g).length, 4);
  assert.equal(rows[3].children.length, 2);
  assert.equal(rows[3].children[0].textContent, "g02b.md:2 — " + fourLines + "…");
  assert.equal(rows[3].children[0].textContent.match(/line \d/g).length, 4);
  await rows[3].children[1].handlers.click();
  assert.equal(rows[3].children[0].textContent, "g02b.md:2 — " + multiline);
  await rows[3].children[1].handlers.click();
  assert.equal(rows[3].children[0].textContent, "g02b.md:2 — " + fourLines + "…");
  assert.equal(rows[4].children.length, 1);
  assert.equal(rows[5].children[0].textContent, "g03.md:1 — " + "x".repeat(240) + "…");
  assert.equal(rows[5].children[0].textContent.split("\n").length, 1);
  await rows[1].children[1].handlers.click();
  assert.equal(rows[1].children[0].textContent, "g02.md:1 — " + at241);
  assert.equal(rows[1].children[1].attr["aria-expanded"], "true");
  await rows[1].children[1].handlers.click();
  assert.equal(rows[1].children[0].textContent, "g02.md:1 — " + at240 + "…");
  const toggle1258 = rows[5].children[1];
  await toggle1258.handlers.click();
  const full1258 = "g03.md:1 — " + hit1258.excerpt;
  assert.equal(rows[5].children[0].textContent, full1258);
  assert.equal(full1258.length, "g03.md:1 — ".length + hit1258.excerpt.length);
  await toggle1258.handlers.click();
  assert.equal(rows[5].children[0].textContent, "g03.md:1 — " + "x".repeat(240) + "…");
  assert.equal(rows[6].children.length, 1);
  await rows[7].children[1].handlers.click();
  assert.equal(rows[7].children[0].textContent, "g06.md:1 — " + emoji241);
  const previewPrefix = "g07.md:7 — FTS match [3, 364) of 400 UTF-16 units: ";
  const previewClip = [...emoji241].slice(0, 240).join("") + "…";
  const previewRow = rows.at(-1);
  assert.equal(previewRow.children.length, 2);
  assert.equal(previewRow.children[0].textContent, previewPrefix + previewClip);
  await previewRow.children[1].handlers.click();
  assert.equal(previewRow.children[0].textContent, previewPrefix + emoji241);
  assert.equal(previewRow.children[1].attr["aria-expanded"], "true");
  await previewRow.children[1].handlers.click();
  assert.equal(previewRow.children[0].textContent, previewPrefix + previewClip);
  assert.equal(previewRow.children[1].attr["aria-expanded"], "false");
  await previewRow.children[1].handlers.click();
  assert.equal(calls.filter(([name]) => name === "open").length, 0);
  const oldToggle = previewRow.children[1];
  const oldButton = previewRow.children[0];
  modal.input.value = "y";
  modal.input.handlers.input();
  await oldToggle.handlers.click();
  await oldButton.handlers.click();
  assert.equal(calls.filter(([name]) => name === "open").length, 0);
  await modal.search();
  assert.equal(modal.results.children.length, 9);
  await oldToggle.handlers.click();
  assert.equal(oldButton.textContent, previewPrefix + emoji241);
  assert.equal(oldToggle.attr["aria-expanded"], "true");
  assert.equal(modal.results.children.at(-1).children[0].textContent, previewPrefix + previewClip);
});

test("preview disclosure stays outside the bounded excerpt even with long metadata", async () => {
  // A 512-unit preview whose metadata extends well beyond the 240-point budget.
  // Previously the whole disclosure string was clipped, hiding the window kind
  // and [offset, end) of length UTF-16 units label in the collapsed row.
  const excerpt = "z".repeat(512);
  const hit = {
    sourceId: "g08",
    line: 7,
    excerpt,
    preview: { kind: "span-resource-limit", offset: 0, length: 1_000_000 },
  };
  const { modal } = setup(async () => [hit]);
  modal.input.value = "z";
  await modal.search();
  const row = modal.results.children[0];
  assert.equal(row.children.length, 2);
  const prefix =
    "g08.md:7 — First window (FTS preview resource limit) [0, 1000000) of 1000000 UTF-16 units: ";
  const clipped = [...excerpt].slice(0, 240).join("") + "…";
  assert.equal(row.children[0].textContent, prefix + clipped);
  assert(row.children[0].textContent.includes("[0, 1000000) of 1000000 UTF-16 units:"));
  assert(row.children[0].textContent.includes("First window (FTS preview resource limit)"));
  await row.children[1].handlers.click();
  assert.equal(row.children[0].textContent, prefix + excerpt);
  assert.equal(row.children[1].attr["aria-expanded"], "true");
  await row.children[1].handlers.click();
  assert.equal(row.children[0].textContent, prefix + clipped);
  // A complete window keeps the short kind label followed by an em dash and
  // the exact excerpt, without a toggle.
  const complete = {
    sourceId: "g09",
    line: 3,
    excerpt: "short match",
    preview: { kind: "fts-match", offset: 0, length: "short match".length },
  };
  const { modal: completeModal } = setup(async () => [complete]);
  completeModal.input.value = "short";
  await completeModal.search();
  const completeRow = completeModal.results.children[0];
  assert.equal(completeRow.children.length, 1);
  assert.equal(completeRow.children[0].textContent, "g09.md:3 — FTS match — short match");
});

test("synthetic 1024x799 layout: wrapped result and control bounds stay inside the viewport", async () => {
  const at240 = "a".repeat(240);
  const at241 = "a".repeat(241);
  const multiline = ["line 1", "line 2", "line 3", "line 4", "line 5"].join("\n");
  const word = "word ".repeat(80).trimEnd();
  const hits = [
    { sourceId: "g01", line: 1, excerpt: at240 },
    { sourceId: "g02", line: 1, excerpt: at241 },
    { sourceId: "g02b", line: 2, excerpt: multiline },
    { sourceId: "g03", line: 1, excerpt: word },
    { sourceId: "g04", line: 1, excerpt: "short" },
    {
      sourceId: "g05",
      line: 7,
      excerpt: "x".repeat(240),
      preview: { kind: "fts-match", offset: 3, length: 400 },
    },
    {
      sourceId: "g06",
      line: 1,
      excerpt: "x".repeat(1230),
    },
  ];
  const { modal } = setup(async () => hits);
  modal.input.value = "x";
  await modal.search();
  const rows = modal.results.children;
  const measured = rows.map((row) => assertRowFits(row, VIEWPORT));
  // Short row has one control and no toggle; long rows stay within the reduced viewport.
  assert.equal(rows[4].children.length, 1);
  assert.equal(measured[4].toggle.lines, 0);
  for (let i = 0; i < rows.length; i++) {
    const m = measured[i];
    assert.ok(m.content.width <= m.contentWidth, "content width bounds " + i);
    assert.ok(m.toggle.width <= m.contentWidth, "control width bounds " + i);
    assert.ok(m.height <= m.contentHeight, "row height bounds " + i);
    assert.equal(m.content.overViewport, false);
  }
  // Expanded rows recalculate bounded height without clipping the controls.
  const toggle = rows[1].children[1];
  const before = measured[1].content.height;
  await toggle.handlers.click();
  const expanded = assertRowFits(rows[1], VIEWPORT);
  assert.ok(expanded.content.height >= before);
  assert.equal(rows[1].children[0].textContent, "g02.md:1 — " + at241);
  await toggle.handlers.click();
  assertRowFits(rows[1], VIEWPORT);
  assert.equal(rows[1].children[0].textContent, "g02.md:1 — " + at240 + "…");
  // The 1258-character hit is clipped to 240 code points and no embedded line break.
  const long = rows.at(-1);
  assert.equal(long.children[0].textContent, "g06.md:1 — " + "x".repeat(240) + "…");
  assert.equal(long.children[0].textContent.split("\n").length, 1);
  // The wrapped box wraps that single logical line (it is wider than one row).
  assert.ok(measured[6].content.lines > 1);
  assert.equal(measured[6].content.overViewport, false);
  // A preview row keeps its full disclosure plus the collapsed excerpt inside bounds.
  const previewText = rows[5].children[0].textContent;
  assert(previewText.startsWith("g05.md:7 — FTS match [3, 243) of 400 UTF-16 units: "));
});

test("synthetic 1024x799 layout: the model rejects clipped or unbounded controls", () => {
  assert.equal(VIEWPORT.width, 1024);
  assert.equal(VIEWPORT.height, 799);
  assert.throws(
    () =>
      measureWrapped("text", {
        style: "white-space: normal; height: 40px; max-width: 100%;",
        width: 992,
        height: 559,
      }),
    /FIXED_HEIGHT/u,
  );
  assert.throws(
    () =>
      measureWrapped("text", {
        style: "white-space: nowrap; height: auto; max-width: 100%;",
        width: 992,
        height: 559,
      }),
    /UNWRAPPABLE/u,
  );
  // Positive boundary: a 240-point excerpt fits the reduced content box.
  const box = measureWrapped("a".repeat(240), {
    style: "max-width: 100%; height: auto; white-space: normal; overflow-wrap: anywhere;",
    width: VIEWPORT.width - 32,
    height: VIEWPORT.height - 240,
  });
  assert.equal(box.overViewport, false);
  assert.ok(box.height <= VIEWPORT.height - 240);
  // An over-tall block is reported by the model instead of silently clipped.
  const tall = measureWrapped("line\n".repeat(120), {
    style: "max-width: 100%; height: auto; white-space: normal; overflow-wrap: anywhere;",
    width: VIEWPORT.width - 32,
    height: VIEWPORT.height - 240,
  });
  assert.equal(tall.overViewport, true);
});
