const { Modal, Plugin, apiVersion } = require("obsidian");
const { fixtureReader } = require("/work/tools/fixture-search.mjs");
const { createHash } = require("node:crypto");
const { startSyntheticPluginWorker } = require("/work/tools/fixture-synthetic-launcher.mjs");
const { FIXTURES } = require("/work/tools/fixture-child-protocol.mjs");

const {
  registerInteractiveSearch,
} = require("/work/tools/synthetic-plugin-fixture/search-modal.cjs");

const syntheticRoot = "/work/vault";
const baseQuery = Object.freeze({ term: "UTF8-ANCHOR", predicate: null, limit: 5 });

module.exports = class DisposableOkpFixture extends Plugin {
  onload() {
    if (
      this.app.vault.adapter.getBasePath() !== syntheticRoot ||
      apiVersion !== "1.15.1" ||
      process.versions.electron !== "43.8.9" ||
      process.versions.node !== "24.22.1"
    )
      return;
    this.scope = "public";
    this.query = baseQuery;
    registerInteractiveSearch(Modal, this);
    this.addCommand({
      id: "search-fixture",
      name: "Search disposable OKP fixture",
      callback: () => {
        if (this.interactive) return;
        this.last = this.search();
        this.last.catch(() => {});
      },
    });
    this.addCommand({
      id: "open-first-fixture",
      name: "Open first disposable OKP hit",
      callback: () => {
        if (this.interactive || this.busy) return;
        this.busy = true;
        this.last = this.open(this.current?.[0]).finally(() => {
          this.busy = false;
        });
        this.last.catch(() => {});
      },
    });
  }

  async search() {
    if (this.busy) throw Error("BUSY");
    this.busy = true;
    const generation = this.epoch;
    try {
      if (!this.owned) {
        this.starting = startSyntheticPluginWorker(this.scope);
        try {
          const owned = await this.starting;
          if (generation !== this.epoch) {
            owned.revoke();
            await owned.exited;
            throw Error("REVOKED");
          }
          this.owned = owned;
        } finally {
          this.starting = undefined;
        }
      }
      await this.owned.ready;
      if (generation !== this.epoch) throw Error("REVOKED");
      const hits = await this.owned.search(this.query);
      if (generation !== this.epoch) throw Error("REVOKED");
      this.current = hits;
      return hits;
    } finally {
      this.busy = false;
    }
  }

  async open(hit) {
    const binding = hit && Object.hasOwn(FIXTURES, hit.sourceId) && FIXTURES[hit.sourceId];
    if (!binding || binding.scope !== this.scope) throw Error("SCOPE");
    if (binding.revision !== hit.revision) throw Error("MISMATCH");
    const generation = this.epoch;
    const filename = hit.sourceId + ".md";
    const raw = fixtureReader(syntheticRoot)(hit.sourceId, 4096);
    if (
      generation !== this.epoch ||
      createHash("sha256").update(raw).digest("hex") !== hit.revision ||
      raw.subarray(hit.start, hit.end).toString("utf8") !== hit.excerpt
    )
      throw Error("MISMATCH");
    const prefix = raw.subarray(0, hit.start).toString("utf8").split(/\r?\n/u);
    const from = { line: prefix.length - 1, ch: prefix.at(-1).length };
    const to = { line: from.line, ch: from.ch + hit.excerpt.length };
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.setViewState({
      type: "markdown",
      state: { file: filename, mode: "source" },
      active: true,
    });
    if (generation !== this.epoch) throw Error("REVOKED");
    const editor = leaf.view.editor;
    if (editor.getRange(from, to) !== hit.excerpt) throw Error("MISMATCH");
    editor.setSelection(from, to);
    return {
      id: hit.sourceId,
      revision: hit.revision,
      byteStart: hit.start,
      byteEnd: hit.end,
      line: hit.line,
      from: editor.getCursor("from"),
      to: editor.getCursor("to"),
      excerpt: editor.getSelection(),
    };
  }

  async stopFixture() {
    this.epoch = Symbol("revoked");
    this.current = undefined;
    const existing = this.owned;
    this.owned = undefined;
    const owned = existing ?? (await this.starting?.catch(() => undefined));
    if (owned) {
      owned.revoke();
      await owned.exited;
    }
  }

  onunload() {
    if (this.interactive) this.interactive.close();
    else void this.stopFixture();
  }
};
