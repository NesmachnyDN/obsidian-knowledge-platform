class Element {
  children = [];
  handlers = {};
  value = "";
  #text = "";

  get textContent() {
    return this.#text + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value) {
    this.#text = String(value);
    this.children = [];
  }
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

  contains(element) {
    return this === element || this.children.some((child) => child.contains(element));
  }

  addEventListener(event, handler) {
    this.handlers[event] = handler;
  }

  removeEventListener(event, handler) {
    if (this.handlers[event] === handler) delete this.handlers[event];
  }

  // Native `button` activation, as a browser dispatches it: Enter and Space
  // fire a `click` on the focused control; other keys do not activate. The
  // keydown event is delivered first (and is a no-op here, since activation
  // stays native rather than duplicated in a key handler).
  activate(key = "Enter") {
    if (this.disabled || (key !== "Enter" && key !== " ")) return;
    this.handlers.keydown?.({ key, preventDefault() {} });
    return this.handlers.click?.();
  }

  focus() {
    this.focused = true;
  }

  empty() {
    this.textContent = "";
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
