import { createSearchModal } from "../../tools/synthetic-plugin-fixture/search-modal.cjs";
import { Modal } from "./modal-test-double.mjs";
export function setup(search, open = async () => {}) {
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
