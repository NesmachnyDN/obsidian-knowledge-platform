import assert from "node:assert/strict";
import test from "node:test";
import { Modal } from "./support/modal-test-double.mjs";
import { renderGroupingControls } from "../tools/internal/search-presentation.cjs";

for (const [locale, back, forward, caption] of [
  ["en", "Previous", "Next", "Results per page"],
  ["ru", "Назад", "Далее", "Результатов на странице"],
]) {
  test(`compact native pagination (${locale})`, () => {
    const groupControls = new Modal().contentEl;
    const modal = { locale, groupControls, pageSize: 5, shown: true };
    renderGroupingControls(modal, { kind: "sources", offset: 0 }, {}, (current) => current());
    const { previous, next, size } = modal.pageControls;
    for (const [button, arrow, name] of [
      [previous, "←", back],
      [next, "→", forward],
    ]) {
      assert.equal(button.tag, "button");
      assert.equal(button.attr.type, "button");
      assert.equal(button.textContent, arrow);
      assert.equal(button.attr.title, name);
      assert.equal(button.attr["aria-label"], name);
      assert.match(button.attr.style, /padding: 2px 6px/u);
      assert.equal(button.disabled, true);
    }
    const label = groupControls.children.find((el) => el.tag === "label");
    assert.equal(label.children[0], size);
    assert.ok(label.textContent.startsWith(caption));
    assert.equal(size.tag, "select");
    assert.match(size.attr.style, /width: auto/u);
    assert.match(size.attr.style, /justify-self: start/u);
    assert.deepEqual(
      size.children.map((el) => el.attr.value),
      ["5", "10", "20"],
    );
    assert.equal(size.value, "5");
    size.value = "15";
    size.handlers.change();
    assert.equal(modal.pageSize, 5);
  });
}
