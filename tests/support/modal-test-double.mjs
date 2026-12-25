class Element {
  children = [];
  handlers = {};
  value = "";
  textContent = "";
  attr = {};
  disabled = false;

  setAttribute(name, value) {
    this.attr[name] = String(value);
  }

  // Obsidian exposes element styles as a CSSStyleDeclaration; tests inspect
  // the inline string contract through `attr.style` and the deterministic
  // synthetic layout model instead of loading a browser engine.
  createEl(tag, options = {}) {
    const child = new Element();
    child.tag = tag;
    child.textContent = options.text ?? "";
    for (const [name, value] of Object.entries(options.attr ?? {})) child.setAttribute(name, value);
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
