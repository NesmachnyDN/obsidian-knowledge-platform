import assert from "node:assert/strict";
import test from "node:test";
import { DOCX_PROFILE } from "../core/extraction-profile.mjs";
import { sourceDigest } from "../core/source-primitives.mjs";

import { setup } from "./support/search-modal-setup.mjs";
import { VIEWPORT, assertRowFits, measureWrapped, wrapCount } from "./support/synthetic-layout.mjs";

test("long DOCX cell result keeps navigation first, toggles exact full text, and retains hit identity", async () => {
  const hit = {
    profile: DOCX_PROFILE,
    sourcePath: "Evidence.docx",
    locator: { part: "word/document.xml", path: [0, 3, 1, 0, 1], cellRange: [0, 1, 0, 2] },
    excerpt: "LOAD-DOCX-000000 " + "marker".repeat(45),
  };
  const { modal, calls } = setup(async () => [hit], undefined, {
    mixed: true,
    namedMixed: true,
  });
  modal.input.value = "LOAD-DOCX-000000";
  await modal.search();
  const row = modal.results.children[0];
  assert.equal(row.children.length, 2);
  const button = row.children[0];
  const toggle = row.children[1];
  assert.equal(button.tag, "button");
  assert.equal(button.attr.type, "button");
  assert.equal(button.attr["aria-expanded"], undefined);
  assert.equal(button.attr["aria-controls"], undefined);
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
  assert.equal(toggle.textContent, "Show more");
  await button.handlers.click();
  assert.deepEqual(
    calls.filter(([name]) => name === "open"),
    [["open", hit]],
  );
  assert.equal(calls.find(([name]) => name === "open")[1], hit);
});

function boundaryPreviewHit(emoji241, emoji240, at240, at241) {
  const hitPreview = {
    sourceId: "g07",
    line: 7,
    excerpt: emoji241,
    preview: { kind: "fts-match", offset: 3, length: 400 },
  };
  assert.equal(hitPreview.excerpt.at(-1), "x");
  // A non-zero delivered offset ends the disclosed interval at
  // offset + excerpt.length, not at the end of the full unit. A full-length
  // window at a non-zero offset is still partial: the contract requires
  // complete windows to start at zero and verify the full digest.
  const hitOffset = {
    sourceId: "g10",
    line: 9,
    excerpt: at241,
    preview: { kind: "fts-match", offset: 40, length: 600 },
  };
  const hitNonZeroFullSpan = {
    sourceId: "g11",
    line: 9,
    excerpt: at240,
    preview: { kind: "fts-match", offset: 100, length: 340 },
  };
  // 120 surrogate pairs (240 UTF-16 units) plus 120 ASCII units: a 360-unit
  // delivered window that stays a short hit because it is only 240 code points.
  const hitShortWindow = {
    sourceId: "g12",
    line: 9,
    excerpt: emoji240,
    preview: { kind: "fts-match", offset: 0, length: 400 },
  };
  const hitEllipsis = { sourceId: "g13", line: 1, excerpt: "a".repeat(239) + "…" };
  return { hitPreview, hitOffset, hitNonZeroFullSpan, hitShortWindow, hitEllipsis };
}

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
  const hitPreview = boundaryPreviewHit(emoji241, emoji240, at240, at241);
  const hits = [
    { sourceId: "g01", line: 1, excerpt: at240 },
    { sourceId: "g02", line: 1, excerpt: at241 },
    hit4,
    { sourceId: "g02b", line: 2, excerpt: multiline },
    { sourceId: "g01b", line: 2, excerpt: at240.replace("a", "b") },
    hit1258,
    hitEmoji240,
    hitEmoji241,
    hitPreview.hitPreview,
    hitPreview.hitOffset,
    hitPreview.hitNonZeroFullSpan,
    hitPreview.hitShortWindow,
    hitPreview.hitEllipsis,
  ];
  const { modal, calls } = setup(async () => hits);
  modal.input.value = "x";
  await modal.search();
  const rows = modal.results.children;
  assert.equal(rows.length, hits.length);
  assert.equal(rows[0].children.length, 1);
  assert.equal(rows[0].children[0].textContent, "g01.md:1 — " + at240);
  assert.equal(rows[1].children.length, 2);
  assert.equal(rows[1].children[0].textContent, "g02.md:1 — " + at240 + "…");
  assert.equal(rows[1].children[1].attr["aria-expanded"], "false");
  assert.equal(rows[2].children.length, 1);
  assert.equal(rows[2].children[0].textContent, "g04.md:1 — " + hit4.excerpt);
  assert.equal(rows[2].children[0].textContent.match(/line \d/g).length, 4);
  assert.equal(rows[2].children[0].attr["aria-expanded"], undefined);
  assert.equal(rows[2].children[0].attr["aria-controls"], undefined);
  assert.equal(rows[3].children.length, 2);
  assert.equal(rows[3].children[0].textContent, "g02b.md:2 — " + fourLines + "…");
  assert.equal(rows[3].children[0].textContent.match(/line \d/g).length, 4);
  assert.equal(rows[3].children[1].attr["aria-expanded"], "false");
  await rows[3].children[1].handlers.click();
  assert.equal(rows[3].children[0].textContent, "g02b.md:2 — " + multiline);
  assert.equal(rows[3].children[1].attr["aria-expanded"], "true");
  await rows[3].children[1].handlers.click();
  assert.equal(rows[3].children[0].textContent, "g02b.md:2 — " + fourLines + "…");
  assert.equal(rows[3].children[1].attr["aria-expanded"], "false");
  assert.equal(rows[3].children[1].textContent, "Show more");
  assert.equal(rows[4].children.length, 1);
  assert.equal(rows[5].children.length, 2);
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
  const previewMeta = "g07.md:7 — FTS match [3, 364) of 400 UTF-16 units — ";
  const previewClip = [...emoji241].slice(0, 240).join("") + "…";
  // The clipped excerpt uses the separated metadata form in both states so
  // the presentation ellipsis is never mistaken for delivered excerpt text.
  const previewRow = rows[8];
  assert.equal(previewRow.children.length, 2);
  assert.equal(previewRow.children[0].textContent, previewMeta + previewClip);
  await previewRow.children[1].handlers.click();
  assert.equal(previewRow.children[0].textContent, previewMeta + emoji241);
  assert.equal(previewRow.children[1].attr["aria-expanded"], "true");
  await previewRow.children[1].handlers.click();
  assert.equal(previewRow.children[0].textContent, previewMeta + previewClip);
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
  assert.equal(modal.results.children.length, 13);
  await oldToggle.handlers.click();
  assert.equal(oldButton.textContent, previewMeta + emoji241);
  assert.equal(oldToggle.attr["aria-expanded"], "true");
  assert.equal(modal.results.children[8].children[0].textContent, previewMeta + previewClip);
  // Non-zero offset: the disclosed interval ends at offset + excerpt.length,
  // the partial window keeps a toggle, and expansion restores the exact
  // delivered excerpt with the same delivered interval. Because the excerpt
  // is clipped, the separated disclosure form is used in both states so the
  // clipping ellipsis is never presented as delivered excerpt text.
  const offsetRow = modal.results.children[9];
  const offsetMeta = "g10.md:9 — FTS match [40, 281) of 600 UTF-16 units — ";
  const offsetCollapsed = offsetMeta + at240 + "…";
  assert.equal(offsetRow.children.length, 2);
  assert.equal(offsetRow.children[0].textContent, offsetCollapsed);
  await offsetRow.children[1].handlers.click();
  assert.equal(offsetRow.children[0].textContent, offsetMeta + at241);
  assert.equal(offsetRow.children[1].attr["aria-expanded"], "true");
  await offsetRow.children[1].handlers.click();
  assert.equal(offsetRow.children[0].textContent, offsetCollapsed);
  // A full-length window at a non-zero offset is not a complete window: the
  // contract requires complete windows to start at zero. It stays an unclipped
  // single control that discloses its exact delivered interval and full span.
  const nonZeroFullSpanRow = modal.results.children[10];
  assert.equal(nonZeroFullSpanRow.children.length, 1);
  assert.equal(
    nonZeroFullSpanRow.children[0].textContent,
    "g11.md:9 — FTS match [100, 340) of 340 UTF-16 units: " + at240,
  );
  // A partial 360-unit window inside a larger unit discloses its exact run in
  // UTF-16 units; it stays a single control because the excerpt is only 240
  // code points.
  const shortWindowRow = modal.results.children[11];
  const shortWindowPrefix = "g12.md:9 — FTS match [0, 360) of 400 UTF-16 units: ";
  assert.equal(shortWindowRow.children.length, 1);
  assert.equal(shortWindowRow.children[0].textContent, shortWindowPrefix + emoji240);
  // An excerpt that literally ends with the ellipsis is still a short hit.
  const ellipsisRow = modal.results.children[12];
  assert.equal(ellipsisRow.children.length, 1);
  assert.equal(ellipsisRow.children[0].textContent, "g13.md:1 — " + "a".repeat(239) + "…");
});

test("preview disclosure stays outside the bounded excerpt even with long metadata", async () => {
  // A 512-unit delivered window inside a much larger full unit. The disclosure
  // states the delivered interval [offset, offset + excerpt.length) and the
  // full unit length; the excerpt is clipped to 240 code points, never the
  // metadata. Previously the whole disclosure was clipped, hiding the window
  // kind and [offset, end) of length UTF-16 units label in the collapsed row.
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
    "g08.md:7 — First window (FTS preview resource limit) [0, 512) of 1000000 UTF-16 units — ";
  const clipped = [...excerpt].slice(0, 240).join("") + "…";
  assert.equal(row.children[0].textContent, prefix + clipped);
  assert(row.children[0].textContent.includes("[0, 512) of 1000000 UTF-16 units"));
  assert(row.children[0].textContent.includes("First window (FTS preview resource limit)"));
  assert.equal(row.children[0].textContent.endsWith(clipped), true);
  assert.equal(row.children[1].attr["aria-expanded"], "false");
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
  // Contract: complete windows start at zero and verify the full digest. A
  // digest-bound complete practical window therefore keeps the short kind
  // label; a zero-offset full-length row without a digest keeps the legacy
  // short label too, while a non-zero offset or a digest mismatch discloses its
  // exact interval.
  const digestBound = {
    sourceId: "g15",
    line: 4,
    excerpt: "mnopqr",
    preview: { kind: "fts-match", offset: 0, length: 6, digest: sourceDigest("mnopqr") },
  };
  const { modal: digestModal } = setup(async () => [digestBound]);
  digestModal.input.value = "mno";
  await digestModal.search();
  const digestRow = digestModal.results.children[0];
  assert.equal(digestRow.children.length, 1);
  assert.equal(digestRow.children[0].textContent, "g15.md:4 — FTS match — mnopqr");
  const mismatch = {
    ...digestBound,
    sourceId: "g16",
    preview: { ...digestBound.preview, digest: sourceDigest("other!") },
  };
  const { modal: mismatchModal } = setup(async () => [mismatch]);
  mismatchModal.input.value = "mno";
  await mismatchModal.search();
  const mismatchRow = mismatchModal.results.children[0];
  assert.equal(mismatchRow.children.length, 1);
  assert.equal(
    mismatchRow.children[0].textContent,
    "g16.md:4 — FTS match [0, 6) of 6 UTF-16 units: mnopqr",
  );
  const nonZero = {
    ...digestBound,
    sourceId: "g17",
    preview: { ...digestBound.preview, offset: 2, length: 8 },
  };
  const { modal: nonZeroModal } = setup(async () => [nonZero]);
  nonZeroModal.input.value = "mno";
  await nonZeroModal.search();
  const nonZeroRow = nonZeroModal.results.children[0];
  assert.equal(nonZeroRow.children.length, 1);
  assert.equal(
    nonZeroRow.children[0].textContent,
    "g17.md:4 — FTS match [2, 8) of 8 UTF-16 units: mnopqr",
  );
});

test("a long delivered preview window clips only its excerpt and expands to the exact excerpt", async () => {
  // 303 code points over five source lines in a 400-unit full unit: the
  // clipped state uses the separated disclosure form so the clipping
  // ellipsis is not presented as part of the delivered excerpt, and
  // expansion restores the exact delivered excerpt after the same metadata.
  const excerpt = ["y".repeat(120), "second", "third", "fourth", "fifth", "z".repeat(156)].join(
    "\n",
  );
  const points = [...excerpt].length;
  assert.equal(points, 303);
  const hit = {
    sourceId: "g14",
    line: 20,
    excerpt,
    preview: { kind: "fts-match", offset: 10, length: 400 },
  };
  const { modal, calls } = setup(async () => [hit]);
  modal.input.value = "y";
  await modal.search();
  const row = modal.results.children[0];
  assert.equal(row.children.length, 2);
  const collapsedMeta = "g14.md:20 — FTS match [10, 313) of 400 UTF-16 units — ";
  const expandedMeta = "g14.md:20 — FTS match [10, 313) of 400 UTF-16 units — ";
  // Four source lines bound the collapsed excerpt below the 240-point cap
  // (120 + 6 + 5 + 6 = 137 code points, plus 3 newlines); the clipping ellipsis
  // is presentation, not delivered text.
  const collapsedExcerpt = ["y".repeat(120), "second", "third", "fourth"].join("\n");
  assert.equal([...collapsedExcerpt].length, 140);
  const collapsedText = collapsedMeta + collapsedExcerpt + "…";
  assert.equal((collapsedText.match(/\n/g) ?? []).length, 3);
  assert.equal(row.children[0].textContent, collapsedText);
  assert.equal(row.children[1].attr["aria-expanded"], "false");
  await row.children[1].handlers.click();
  assert.equal(row.children[0].textContent, expandedMeta + excerpt);
  assert.equal(row.children[1].attr["aria-expanded"], "true");
  assert.equal(row.children[1].textContent, "Show less");
  await row.children[1].handlers.click();
  assert.equal(row.children[0].textContent, collapsedText);
  assert.equal(row.children[1].attr["aria-expanded"], "false");
  await row.children[0].handlers.click();
  assert.deepEqual(
    calls.filter(([name]) => name === "open"),
    [["open", hit]],
  );
});

test("synthetic 1024x799 layout: wrapped result and control bounds stay inside the viewport", async () => {
  const at240 = "a".repeat(240);
  const at241 = "a".repeat(241);
  const multiline = ["line 1", "line 2", "line 3", "line 4", "line 5"].join("\n");
  const word = "word ".repeat(40).trimEnd();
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
    {
      sourceId: "g07",
      line: 8,
      excerpt: "x".repeat(512),
      preview: { kind: "span-too-wide", offset: 0, length: 1_000_000 },
    },
    {
      sourceId: "g08",
      line: 9,
      excerpt: "x".repeat(512),
      preview: { kind: "fts-match", offset: 250, length: 900 },
    },
  ];
  const { modal } = setup(async () => hits);
  modal.input.value = "x";
  await modal.search();
  const rows = modal.results.children;
  assert.equal(rows.length, hits.length);
  assert.equal(rows[0].children.length, 1);
  assert.equal(rows[0].children[0].tag, "button");
  // The synthetic model rejects a toggle that drops the bounded control contract.
  const broken = rows[0].children[0].createEl("button", {
    text: "Show more",
    attr: { type: "button", style: "white-space: nowrap;" },
  });
  assert.throws(
    () => assertRowFits({ children: [rows[0].children[0], broken] }),
    /CONTROL_STYLE_CONTRACT/u,
  );
  const measured = rows.map((row) => assertRowFits(row, VIEWPORT));
  assert.equal(measured.length, hits.length);
  // Short rows have one control and no toggle; long rows stay within the reduced viewport.
  assert.equal(rows[4].children.length, 1);
  assert.equal(measured[4].toggle.lines, 0);
  // The disclosure toggle is itself a bounded, wrapping native button. Rows 0
  // (exact 240), 3 (word line under the 240 cap), 4 ("short") and 5 (240 code
  // points with preview metadata; the disclosure is not part of the excerpt
  // budget) stay single-control; rows 1, 2, 6, 7 and 8 are clipped and expose
  // the native toggle.
  for (const index of [0, 3, 4, 5])
    assert.equal(rows[index].children.length, 1, "single-control row " + index);
  for (const index of [1, 2, 6, 7, 8]) {
    const toggle = rows[index].children[1];
    assert.equal(toggle.tag, "button");
    assert.equal(toggle.attr.type, "button");
    assert.equal(toggle.attr["aria-expanded"], "false");
    assert(toggle.attr.style.includes("max-width: 100%"));
    assert(toggle.attr.style.includes("height: auto"));
    assert(toggle.attr.style.includes("white-space: normal"));
  }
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
  // The 1230-character hit is clipped to 240 code points and no embedded line break.
  const long = rows[6];
  assert.equal(long.children[0].textContent, "g06.md:1 — " + "x".repeat(240) + "…");
  assert.equal(long.children[0].textContent.split("\n").length, 1);
  assert.equal(rows[6].children.length, 2);
  // The wrapped box still contains the long clipped line inside bounds; the
  // navigation button stays a single logical control (no extra <br>/elements).
  assert.equal(long.children.length, 2);
  const perLine = Math.floor((VIEWPORT.width - 32) / 9);
  assert.equal(measured[6].content.units, perLine);
  assert.equal(measured[6].content.lines, wrapCount(long.children[0].textContent, perLine));
  assert.equal(wrapCount("y".repeat(perLine), perLine), 1);
  assert.equal(wrapCount("y".repeat(perLine + 1), perLine), 2);
  assert.equal(wrapCount("a\nb\nc\nd\ne", perLine), 5);
  assert.equal(measured[6].content.overViewport, false);
  assert.ok(measured[6].content.width <= measured[6].contentWidth);
  // A 240-code-point excerpt with preview metadata stays unclipped: the
  // disclosure is outside the excerpt budget, so it keeps its single control
  // and the legacy partial-window disclosure wording (metadata and exact
  // excerpt joined by a colon, like the other unclipped partial windows),
  // all within bounds.
  const previewText = rows[5].children[0].textContent;
  assert.equal(
    previewText,
    "g05.md:7 — FTS match [3, 243) of 400 UTF-16 units: " + "x".repeat(240),
  );
  // A very long disclosure stays verbatim and the excerpt remains bounded to
  // the 240-point clipping window; its collapsed row still fits the viewport.
  const longDisclosure = rows[7].children[0].textContent;
  assert(
    longDisclosure.startsWith(
      "g07.md:8 — First window (FTS span exceeds window) [0, 512) of 1000000 UTF-16 units — ",
    ),
  );
  assert.equal(longDisclosure.endsWith("…"), true);
  assert.equal((longDisclosure.match(/\n/g) ?? []).length, 0);
  assert.equal(rows[7].children.length, 2);
  assert.equal(rows[7].children[1].attr["aria-expanded"], "false");
  const offsetDisclosure = rows[8].children[0].textContent;
  assert(offsetDisclosure.startsWith("g08.md:9 — FTS match [250, 762) of 900 UTF-16 units — "));
  assert(offsetDisclosure.endsWith("…"));
  assert.equal(measured[8].content.overViewport, false);
  assert.ok(measured[8].content.width <= measured[8].contentWidth);
});

test("synthetic 1024x799 layout: the model rejects clipped or unbounded controls", () => {
  assert.equal(VIEWPORT.width, 1024);
  assert.equal(VIEWPORT.height, 799);
  assert.throws(
    () =>
      measureWrapped("text", {
        style: "white-space: normal; overflow-wrap: anywhere; height: 40px; max-width: 100%;",
        width: 992,
        height: 559,
      }),
    /FIXED_HEIGHT/u,
  );
  assert.throws(
    () =>
      measureWrapped("text", {
        style: "white-space: nowrap; overflow-wrap: anywhere; height: auto; max-width: 100%;",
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

test("native button keyboard activation drives expansion, navigation and aria-expanded", async () => {
  const longText = "k".repeat(241);
  const hit = { sourceId: "k01", line: 2, excerpt: longText };
  const { modal, calls } = setup(async () => [hit]);
  modal.input.value = "k";
  await modal.search();
  const row = modal.results.children[0];
  const button = row.children[0];
  const toggle = row.children[1];
  assert.equal(toggle.tag, "button");
  assert.equal(toggle.attr.type, "button");
  assert.equal(toggle.attr["aria-expanded"], "false");
  // Both controls are native buttons with a click handler and no duplicate
  // key handler; the host supplies Enter/Space activation as click.
  assert.equal(toggle.handlers.click instanceof Function, true);
  assert.equal(toggle.handlers.keydown, undefined);
  // Enter toggles the excerpt and reflects the state.
  toggle.activate("Enter");
  assert.equal(button.textContent, "k01.md:2 — " + longText);
  assert.equal(toggle.attr["aria-expanded"], "true");
  assert.equal(toggle.textContent, "Show less");
  // Space toggles back.
  toggle.activate(" ");
  assert.equal(button.textContent, "k01.md:2 — " + "k".repeat(240) + "…");
  assert.equal(toggle.attr["aria-expanded"], "false");
  assert.equal(toggle.textContent, "Show more");
  // Other keys do not activate.
  toggle.activate("a");
  assert.equal(toggle.attr["aria-expanded"], "false");
  // Enter on the navigation button opens the result.
  button.activate("Enter");
  await Promise.resolve();
  assert.deepEqual(
    calls.filter(([name]) => name === "open"),
    [["open", hit]],
  );
  assert.equal(calls.find(([name]) => name === "open")[1], hit);
  // A fresh modal: Space on the navigation button also opens the result once.
  const second = setup(async () => [hit]);
  second.modal.input.value = "k";
  await second.modal.search();
  second.modal.results.children[0].children[0].activate(" ");
  await Promise.resolve();
  assert.deepEqual(
    second.calls.filter(([name]) => name === "open"),
    [["open", hit]],
  );
});

test("explicit invalidate and close make stale row controls inert", async () => {
  const longText = "m".repeat(241);
  const hit = { sourceId: "i01", line: 1, excerpt: longText };
  const { modal, calls } = setup(async () => [hit]);
  modal.input.value = "m";
  await modal.search();
  const row = modal.results.children[0];
  const button = row.children[0];
  const toggle = row.children[1];
  // Invalidate: the modal clears results and invalidates the generation.
  modal.invalidate();
  assert.equal(modal.status.textContent, "Sources or access changed. Search again.");
  assert.deepEqual(modal.results.children, []);
  assert.deepEqual(modal.hits, []);
  // Stale toggle and row controls are inert after invalidation.
  toggle.activate("Enter");
  button.activate("Enter");
  assert.equal(calls.filter(([name]) => name === "open").length, 0);
  assert.equal(toggle.attr["aria-expanded"], "false");
  assert.equal(button.textContent, "i01.md:1 — " + "m".repeat(240) + "…");
  // A fresh search re-renders new controls; the stale ones remain inert.
  await modal.search();
  assert.equal(modal.results.children.length, 1);
  toggle.activate("Enter");
  assert.equal(toggle.attr["aria-expanded"], "false");
  assert.equal(
    modal.results.children[0].children[0].textContent,
    "i01.md:1 — " + "m".repeat(240) + "…",
  );
  // Close then stale-click: the closed modal rejects the controls.
  const freshRow = modal.results.children[0];
  const freshButton = freshRow.children[0];
  const freshToggle = freshRow.children[1];
  modal.close();
  freshToggle.activate("Enter");
  freshButton.activate("Enter");
  assert.equal(calls.filter(([name]) => name === "open").length, 0);
  assert.equal(freshToggle.attr["aria-expanded"], "false");
  assert.equal(freshButton.textContent, "i01.md:1 — " + "m".repeat(240) + "…");
});
