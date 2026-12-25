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
  assert.equal(rowText(0), "g01.md:1 — " + ascii240);
  assert.equal(rows[0].children.length, 1);
  assert.equal(rowText(1), "g02.md:1 — " + ascii240 + "…");
  assert.equal(rows[1].children[1].attr["aria-expanded"], "false");
  assert.equal(rowText(2), "g04.md:1 — " + fourLines);
  assert.equal(rows[2].children.length, 1);
  assert.equal(rowText(3), "g05.md:1 — " + fourLines + "…");
  assert.equal(rows[3].children.length, 2);
  assert.equal(rowText(4), "g06.md:1 — " + emoji240);
  assert.equal(rows[4].children.length, 1);
  assert.equal(rowText(5), "g07.md:1 — " + emoji240 + "…");
  assert.equal(rows[5].children.length, 2);
  assert.equal(rowText(6), "g03.md:1 — " + "x".repeat(240) + "…");
  assert.equal(rows[6].children.length, 2);
  assert.equal(rows[6].children[0].textContent.split("\n").length, 1);

  await rows[1].children[1].handlers.click();
  assert.equal(rowText(1), "g02.md:1 — " + ascii241);
  await rows[1].children[1].handlers.click();
  assert.equal(rowText(1), "g02.md:1 — " + ascii240 + "…");

  await rows[3].children[1].handlers.click();
  assert.equal(rowText(3), "g05.md:1 — " + fiveLines);
  await rows[3].children[1].handlers.click();
  assert.equal(rowText(3), "g05.md:1 — " + fourLines + "…");

  await rows[5].children[1].handlers.click();
  assert.equal(rowText(5), "g07.md:1 — " + emoji241);
  await rows[5].children[1].handlers.click();
  assert.equal(rowText(5), "g07.md:1 — " + emoji240 + "…");

  await rows[6].children[1].handlers.click();
  assert.equal(rowText(6), "g03.md:1 — " + multiline1258.excerpt);
  assert.equal(rowText(6).split("\n").length, 5);
  await rows[6].children[1].handlers.click();
  assert.equal(rowText(6), "g03.md:1 — " + "x".repeat(240) + "…");
  assert.equal(rowText(6).split("\n").length, 1);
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
