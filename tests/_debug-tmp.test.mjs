import assert from "node:assert/strict";
import test from "node:test";

import { setup } from "./support/search-modal-setup.mjs";

// Scratch guard retained after shell removal was denied. Keeps a green,
// non-duplicative check that compact rows expose native controls only.
test("scratch: compact row exposes two native buttons, navigation first", async () => {
  const hit = { sourceId: "k01", line: 2, excerpt: "k".repeat(241) };
  const { modal } = setup(async () => [hit]);
  modal.input.value = "k";
  await modal.search();
  const row = modal.results.children[0];
  assert.equal(row.children.length, 2);
  assert.equal(row.children[0].tag, "button");
  assert.equal(row.children[1].tag, "button");
  assert.equal(row.children[1].attr["aria-expanded"], "false");
});
