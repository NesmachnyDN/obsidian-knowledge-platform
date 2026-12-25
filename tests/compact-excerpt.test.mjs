import assert from "node:assert/strict";
import test from "node:test";
import { DOCX_PROFILE } from "../core/extraction-profile.mjs";

import { setup } from "./support/search-modal-setup.mjs";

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
  const previewClip =
    [...emoji241].slice(0, 240 - previewPrefix.slice("g07.md:7 — ".length).length).join("") + "…";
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
