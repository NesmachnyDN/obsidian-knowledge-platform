import assert from "node:assert/strict";
import test from "node:test";

import { setup } from "./support/search-modal-setup.mjs";

test("fixed oracle: 240 code points and four-line boundaries keep the 1258 case", async () => {
  const ascii240 = "a".repeat(240);
  const ascii241 = "a".repeat(241);
  const emoji240 = "😀".repeat(120) + "y".repeat(120);
  const emoji241 = "😀".repeat(120) + "y".repeat(121);
  const fourLines = ["alpha", "beta", "gamma", "delta"].join("\n");
  const fiveLines = ["alpha", "beta", "gamma", "delta", "epsilon"].join("\n");
  const multiline1258 = {
    sourceId: "g03",
    line: 1,
    excerpt: ["x".repeat(1230), "line 2", "line 3", "line 4", "line 5"].join("\n"),
  };
  assert.equal(multiline1258.excerpt.length, 1258);

  const { modal } = setup(async () => [
    { sourceId: "g01", line: 1, excerpt: ascii240 },
    { sourceId: "g02", line: 1, excerpt: ascii241 },
    { sourceId: "g04", line: 1, excerpt: fourLines },
    { sourceId: "g05", line: 1, excerpt: fiveLines },
    { sourceId: "g06", line: 1, excerpt: emoji240 },
    { sourceId: "g07", line: 1, excerpt: emoji241 },
    multiline1258,
  ]);
  modal.input.value = "fixed";
  await modal.search();
  const rows = modal.results.children;

  const rowText = (index) => rows[index].children[0].textContent;
  const expected = [
    ["g01.md:1 — ", ascii240],
    ["g02.md:1 — ", "a".repeat(239) + "…", ascii241],
    ["g04.md:1 — ", fourLines],
    ["g05.md:1 — ", fourLines + "…", fiveLines],
    ["g06.md:1 — ", emoji240],
    ["g07.md:1 — ", "😀".repeat(120) + "y".repeat(119) + "…", emoji241],
    ["g03.md:1 — ", "x".repeat(239) + "…", multiline1258.excerpt],
  ];
  assert.equal(rows.length, expected.length);
  for (const [index, [prefix, compact, full]] of expected.entries()) {
    const [button, toggle] = rows[index].children;
    assert.equal(rows[index].children.length, full === undefined ? 1 : 2);
    assert.equal(rowText(index), prefix + compact);
    const displayedExcerpt = button.textContent.slice(prefix.length);
    assert.ok(Array.from(displayedExcerpt).length <= 240);
    assert.equal(button.attr["aria-expanded"], undefined);
    assert.equal(button.attr["aria-controls"], undefined);
    if (full === undefined) continue;
    assert.equal(toggle.attr["aria-expanded"], "false");
    await toggle.handlers.click();
    assert.equal(rowText(index), prefix + full);
    assert.equal(toggle.attr["aria-expanded"], "true");
    if (index === 6) assert.equal(rowText(index).split("\n").length, 5);
    await toggle.handlers.click();
    assert.equal(rowText(index), prefix + compact);
    assert.equal(toggle.attr["aria-expanded"], "false");
    assert.equal(toggle.textContent, "Show more");
  }
  assert.equal(rowText(6).split("\n").length, 1);
});

test("fixed oracle: line clipping reserves the marker and preserves CRLF pairs", async () => {
  const four = "a\nb\nc\n" + "z".repeat(234);
  const cases = [
    [four + "\ne", "a\nb\nc\n" + "z".repeat(233) + "…"],
    ["a".repeat(238) + "\r\nb", "a".repeat(238) + "…"],
    ["a".repeat(238) + "😀bc", "a".repeat(238) + "😀…"],
  ];
  const { modal } = setup(async () =>
    cases.map(([excerpt]) => ({ sourceId: "edge", line: 1, excerpt })),
  );
  modal.input.value = "fixed";
  await modal.search();
  for (const [index, [full, compact]] of cases.entries()) {
    const [button, toggle] = modal.results.children[index].children;
    assert.equal(button.textContent, "edge.md:1 — " + compact);
    await toggle.handlers.click();
    assert.equal(button.textContent, "edge.md:1 — " + full);
    await toggle.handlers.click();
    assert.equal(button.textContent, "edge.md:1 — " + compact);
  }
});

test("fixed oracle: logical line separators preserve exact delivered text", async () => {
  const separators = ["\r\n", "\r", "\n", "\u0085", "\u2028", "\u2029"];
  const cases = separators.map((separator, index) => ({
    sourceId: `separator${index}`,
    line: 1,
    excerpt: ["a", "b", "c", "d", "e", "f", "g"].join(separator),
  }));
  const { modal } = setup(async () => cases);
  modal.input.value = "fixed";
  await modal.search();
  for (const [index, separator] of separators.entries()) {
    const [button, toggle] = modal.results.children[index].children;
    const prefix = `separator${index}.md:1 — `;
    const compact = prefix + ["a", "b", "c", "d"].join(separator) + "…";
    assert.equal(button.textContent, compact);
    await toggle.handlers.click();
    assert.equal(button.textContent, prefix + cases[index].excerpt);
    await toggle.handlers.click();
    assert.equal(button.textContent, compact);
  }
});

test("old controls stay inert when search reuses the same response array", async () => {
  const hit = { sourceId: "same", line: 1, excerpt: "x".repeat(241) };
  const hits = [hit];
  const { modal, calls } = setup(async () => hits);
  modal.input.value = "first";
  await modal.search();
  const [oldButton, oldToggle] = modal.results.children[0].children;
  await modal.search();
  await oldToggle.handlers.click();
  await oldButton.handlers.click();
  assert.equal(oldToggle.attr["aria-expanded"], "false");
  assert.equal(calls.filter(([name]) => name === "open").length, 0);
  const [freshButton, freshToggle] = modal.results.children[0].children;
  modal.input.value = "second";
  modal.input.handlers.input();
  await modal.search();
  await freshToggle.handlers.click();
  await freshButton.handlers.click();
  assert.equal(freshToggle.attr["aria-expanded"], "false");
  assert.equal(calls.filter(([name]) => name === "open").length, 0);
});
