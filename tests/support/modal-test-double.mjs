class Element {
  children = [];
  handlers = {};
  value = "";
  textContent = "";
  disabled = false;

  createEl(tag, options = {}) {
    const child = new Element();
    child.tag = tag;
    child.textContent = options.text ?? "";
    child.attr = options.attr;
    this.children.push(child);
    return child;
  }

  addEventListener(event, handler) {
    this.handlers[event] = handler;
  }

  focus() {
    this.focused = true;
  }

  empty() {
    this.children = [];
  }
}

export class Modal {
  contentEl = new Element();
  setTitle(title) {
    this.title = title;
  }

  open() {
    this.onOpen();
  }

  close() {
    this.onClose();
  }
}
