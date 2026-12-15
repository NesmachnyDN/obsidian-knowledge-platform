import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Modal } from "./modal-test-double.mjs";

export function hostHarness(f) {
  const handlers = new Map(),
    commands = [],
    opened = [],
    selected = [];
  let modal,
    root = f.sources,
    editorText,
    afterOpen = async () => {};
  class CaptureModal extends Modal {
    open() {
      modal = this;
      super.open();
    }
  }
  const editor = {
    getValue: () => editorText,
    getRange(from, to) {
      return editorText.split("\n")[from.line].slice(from.ch, to.ch);
    },
    setSelection(from, to) {
      selected.push({ from, to });
    },
  };
  const leaf = {
    view: { editor },
    async setViewState(state) {
      opened.push(state);
      this.view.file = { path: state.state.file };
      editorText = readFileSync(join(f.sources, state.state.file), "utf8").replace(
        /\r\n|\r/gu,
        "\n",
      );
      await afterOpen();
    },
  };
  const plugin = {
    app: {
      vault: {
        adapter: { getBasePath: () => root },
        on(name, fn) {
          handlers.set(name, fn);
          return name;
        },
      },
      workspace: { getLeaf: () => leaf },
    },
    addCommand: (command) => commands.push(command),
    registerEvent: (ref) => assert(handlers.has(ref)),
  };
  return {
    CaptureModal,
    plugin,
    handlers,
    commands,
    opened,
    selected,
    get modal() {
      return modal;
    },
    set root(value) {
      root = value;
    },
    set afterOpen(value) {
      afterOpen = value;
    },
    set editorText(value) {
      editorText = value;
    },
    leaf,
  };
}
