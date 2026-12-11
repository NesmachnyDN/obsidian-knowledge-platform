const { validSearch } = require("../fixture-child-protocol.mjs");

function createSearchModal(Modal, plugin, dismissed) {
  return new (class extends Modal {
    onOpen() {
      this.closed = false;
      this.busy = false;
      this.setTitle("OKP synthetic search");
      const form = this.contentEl.createEl("form");
      const label = form.createEl("label", { text: "Search Markdown fixtures" });
      this.input = label.createEl("input", { attr: { type: "text", maxlength: "256" } });
      this.submit = form.createEl("button", { text: "Search", attr: { type: "submit" } });
      this.status = this.contentEl.createEl("p", { attr: { role: "status" } });
      this.results = this.contentEl.createEl("ol");
      this.input.addEventListener("input", () => {
        this.clear();
        this.status.textContent = "";
      });
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        return this.search();
      });
      this.input.focus();
    }

    clear() {
      this.hits = [];
      this.results.empty();
    }

    setBusy(value) {
      this.busy = value;
      this.input.disabled = value;
      this.submit.disabled = value;
    }

    async search() {
      if (this.closed || this.busy) return;
      this.clear();
      const query = { term: this.input.value, predicate: null, limit: 5 };
      if (!validSearch(query) || /\p{Cc}/u.test(query.term)) {
        this.status.textContent = "Enter a valid search term (1–256 characters).";
        return;
      }
      this.setBusy(true);
      this.status.textContent = "Searching…";
      plugin.query = query;
      try {
        const hits = await plugin.search();
        if (this.closed || this.input.value !== query.term) return;
        this.hits = hits;
        this.status.textContent = hits.length ? "Select a result." : "No results.";
        for (const hit of hits) {
          const row = this.results.createEl("li");
          const button = row.createEl("button", {
            text: hit.sourceId + ".md:" + hit.line + " — " + hit.excerpt,
            attr: { type: "button" },
          });
          button.addEventListener("click", () => {
            if (this.hits === hits) return this.select(hit);
          });
        }
      } catch {
        if (!this.closed) this.status.textContent = "Search unavailable.";
      } finally {
        if (!this.closed) this.setBusy(false);
      }
    }

    async select(hit) {
      if (this.closed || this.busy || !this.hits.includes(hit)) return;
      this.setBusy(true);
      this.status.textContent = "Opening…";
      try {
        await plugin.open(hit);
        if (!this.closed) this.close();
      } catch {
        if (!this.closed) {
          this.clear();
          this.status.textContent = "Result unavailable. Search again.";
        }
      } finally {
        if (!this.closed) this.setBusy(false);
      }
    }

    onClose() {
      if (this.closed) return;
      this.closed = true;
      this.hits = [];
      this.contentEl.empty();
      // Keep the command occupied until the owned worker has retired.
      void plugin.stopFixture().then(dismissed, () => {});
    }
  })(plugin.app);
}

function registerInteractiveSearch(Modal, plugin) {
  plugin.addCommand({
    id: "interactive-search-fixture",
    name: "Interactive OKP synthetic search",
    callback: () => {
      if (plugin.interactive || plugin.busy) return;
      plugin.interactive = createSearchModal(Modal, plugin, () => {
        plugin.interactive = undefined;
      });
      plugin.interactive.open();
    },
  });
}

module.exports = { createSearchModal, registerInteractiveSearch };
