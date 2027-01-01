const { Plugin } = require("obsidian");
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { spawn } = require("node:child_process");
const assert = require("node:assert/strict");
const { bindFramedFixtureChild } = require("/work/tools/internal/fixture-stdio-session.mjs");

const json = (file) => JSON.parse(fs.readFileSync("/work/" + file + ".json"));
const selector = (q) => ({ term: q.term, predicate: q.predicate ?? null, limit: 5 });
const root = "/tmp/okp-child-fixture-HostProof";
const profile = "okp-p1a7-synth";

async function waitFor(check, label) {
  const cutoff = performance.now() + 5000;
  while (!check()) {
    assert.ok(performance.now() < cutoff, "Interactive proof timeout: " + label);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

module.exports = class IsolatedSyntheticWitness extends Plugin {
  onload() {
    this.app.workspace.onLayoutReady(() => void this.prove());
  }

  openInteractive(candidate) {
    assert.equal(candidate.interactive, undefined);
    assert.equal(
      this.app.commands.executeCommandById(profile + ":interactive-search-fixture"),
      true,
    );
    const modal = candidate.interactive;
    assert.ok(modal?.contentEl.isConnected);
    assert.equal(modal.contentEl.querySelectorAll("ol button").length, 0);
    const inputs = [...modal.contentEl.querySelectorAll("input")];
    assert.equal(inputs.length, 3);
    assert.ok(inputs.every((input) => input.value === ""));
    assert.equal(modal.contentEl.querySelector("select").value, "none");
    return modal;
  }

  fillInteractive(modal, term, predicate) {
    const inputs = [...modal.contentEl.querySelectorAll("input")];
    assert.equal(inputs.length, 3);
    const [input, key, value] = inputs;
    const type = modal.contentEl.querySelector("select");
    for (const [field, text, event] of [
      [input, term, "input"],
      [key, predicate?.key ?? "", "input"],
      [type, predicate?.type ?? "none", "change"],
      [value, predicate === null ? "" : String(predicate.value), "input"],
    ]) {
      field.value = text;
      field.dispatchEvent(new Event(event, { bubbles: true }));
    }
    assert.equal(modal.contentEl.querySelectorAll("ol button").length, 0);
  }

  refusePartialFilter(candidate, modal) {
    const before = candidate.query;
    assert.equal(candidate.owned, undefined);
    this.fillInteractive(modal, "ERR-42", { key: "version", type: "none", value: "" });
    modal.contentEl.querySelector("form").requestSubmit();
    assert.equal(modal.busy, false);
    assert.equal(candidate.busy, false);
    assert.equal(candidate.query, before);
    assert.equal(candidate.owned, undefined);
    assert.deepEqual(modal.hits, []);
    assert.equal(
      modal.contentEl.querySelector('[role="status"]').textContent,
      "Fill in the property key and value and select a type, or clear the filter.",
    );
  }

  async submitInteractive(candidate, modal, term, expected, predicate = null) {
    this.fillInteractive(modal, term, predicate);
    modal.contentEl.querySelector("form").requestSubmit();
    assert.equal(modal.busy, true);
    await waitFor(() => !modal.busy, term);
    assert.deepEqual(candidate.query, { term, predicate, limit: 5 });
    assert.deepEqual(modal.hits, expected);
    assert.ok(modal.hits.every((hit) => hit.sourceId !== "g03"));
    const labels = [...modal.contentEl.querySelectorAll("ol button")].map((el) => el.textContent);
    assert.deepEqual(
      labels,
      expected.map((hit) => hit.sourceId + ".md:" + hit.line + " — " + hit.excerpt),
    );
    assert.equal(
      modal.contentEl.querySelector('[role="status"]').textContent,
      expected.length ? "Select a result." : "No results.",
    );
    assert.ok(candidate.owned);
    return { term, predicate, hits: modal.hits, labels };
  }

  async retireInteractive(candidate, modal, worker, action) {
    let exited = false;
    let failure;
    const retirement = worker.exited.then(
      () => {
        exited = true;
      },
      (error) => {
        failure = error;
        exited = true;
      },
    );
    action();
    await waitFor(
      () =>
        exited && (failure || (candidate.interactive === undefined && !modal.modalEl.isConnected)),
      "modal retirement",
    );
    await retirement;
    assert.ifError(failure);
    assert.equal(candidate.owned, undefined);
    assert.equal(candidate.current, undefined);
    assert.equal(candidate.busy, false);
    assert.equal(modal.closed, true);
    assert.equal(modal.modalEl.isConnected, false);
    assert.equal(modal.contentEl.childElementCount, 0);
    assert.deepEqual(modal.hits, []);
  }

  async proveInteractive(candidate, plans, expected, controls) {
    candidate.scope = "public";
    const modal = this.openInteractive(candidate);
    this.refusePartialFilter(candidate, modal);
    const queries = [];
    let staleButton;
    for (const [term, index] of [
      ["ERR-42", 0],
      ["ERR-420", 1],
      ["not-present", 6],
    ]) {
      queries.push(await this.submitInteractive(candidate, modal, term, expected.public[index]));
      staleButton ??= modal.contentEl.querySelector("ol button");
    }
    for (const [index, q] of plans.public.queries.slice(0, 3).entries()) {
      queries.push(
        await this.submitInteractive(candidate, modal, q.term, expected.public[index], q.predicate),
      );
    }
    assert.equal(queries.length, 6);
    await this.retireInteractive(candidate, modal, candidate.owned, () =>
      modal.modalEl.querySelector(".modal-close-button").click(),
    );
    const fresh = this.openInteractive(candidate);
    assert.notEqual(fresh, modal);
    const beforeStale = this.app.workspace.getLeaf(false).view.file.path;
    staleButton.click();
    assert.equal(this.app.workspace.getLeaf(false).view.file.path, beforeStale);
    assert.equal(candidate.owned, undefined);
    assert.equal(candidate.busy, false);
    assert.equal(fresh.busy, false);
    queries.push(await this.submitInteractive(candidate, fresh, "UTF8-ANCHOR", expected.public[3]));
    const button = fresh.contentEl.querySelector("ol button");
    await this.retireInteractive(candidate, fresh, candidate.owned, () => button.click());
    const leaf = this.app.workspace.getLeaf(false);
    const editor = leaf.view.editor;
    const h02 = controls.cases.find((entry) => entry.id === "H02").expect;
    assert.equal(leaf.view.file.path, h02.id + ".md");
    const hit = queries.at(-1).hits[0];
    const selectedPosition = {
      id: hit.sourceId,
      revision: hit.revision,
      byteStart: hit.start,
      byteEnd: hit.end,
      line: hit.line,
      from: editor.getCursor("from"),
      to: editor.getCursor("to"),
      excerpt: editor.getSelection(),
    };
    assert.deepEqual(selectedPosition, h02);
    button.click();
    assert.equal(candidate.owned, undefined);
    assert.equal(candidate.interactive, undefined);
    assert.equal(candidate.busy, false);
    return {
      queries,
      selectedPosition,
      partialFilterRefused: true,
      closeAndSelectionRetired: true,
      noStaleModal: true,
    };
  }

  async prove() {
    let candidate;
    try {
      assert.equal(this.app.vault.adapter.getBasePath(), "/work/vault");
      const cutoff = Date.now() + 2000;
      while (!(candidate = this.app.plugins.getPlugin(profile)) && Date.now() < cutoff)
        await new Promise((resolve) => setTimeout(resolve, 25));
      assert.ok(candidate);
      const plans = json("plans");
      const expected = json("expected");
      const controls = json("controls");
      const fileNames = [...plans.public.sources.map((row) => row.id), "fixture"];
      const noteHashes = () =>
        fileNames.map((id) =>
          createHash("sha256")
            .update(fs.readFileSync("/work/vault/" + id + ".md"))
            .digest("hex"),
        );
      const prior = noteHashes();
      const mounts = fs
        .readFileSync("/proc/self/mountinfo", "utf8")
        .split("\n")
        .map((line) => line.split(" "));
      for (const target of [
        "/work/vault/g18.md",
        "/work/node-bin",
        "/work/tools",
        "/tmp/okp-child-fixture-HostProof",
      ])
        assert.ok(
          mounts.some((parts) => parts[4] === target && parts[5].split(",").includes("ro")),
        );
      assert.throws(() => fs.closeSync(fs.openSync("/work/vault/g18.md", "r+")), { code: "EROFS" });
      const workerSessions = [];
      const results = {};
      const run = (id) => {
        assert.equal(this.app.commands.executeCommandById(profile + ":" + id), true);
        return candidate.last;
      };
      for (const scope of ["public", "restricted"]) {
        candidate.scope = scope;
        results[scope] = [];
        for (const q of plans[scope].queries) {
          candidate.query = selector(q);
          results[scope].push(await run("search-fixture"));
        }
        workerSessions.push(candidate.owned);
        assert.deepEqual(results[scope], expected[scope]);
        assert.deepEqual(results[scope], json("cli-" + scope).queries);
        await candidate.stopFixture();
      }

      candidate.scope = "public";
      candidate.current = results.public[3];
      const selected = await run("open-first-fixture");
      assert.deepEqual(selected, controls.cases.find((entry) => entry.id === "H02").expect);
      const leaf = this.app.workspace.getLeaf(false);
      const active = () => ({ path: leaf.view.file.path, cursor: leaf.view.editor.getCursor() });
      const current = active();

      candidate.query = selector(plans.public.queries[0]);
      const starting = run("search-fixture");
      const stopped = candidate.stopFixture();
      await assert.rejects(starting, /^Error: REVOKED$/u);
      await stopped;
      assert.deepEqual(active(), current);

      const incompatible = spawn(
        "/work/node-bin",
        [
          "--import",
          "/work/incompatible.mjs",
          "/work/tools/fixture-stdio-worker.mjs",
          root,
          "public",
        ],
        { cwd: root, env: { LANG: "C.UTF-8" }, stdio: ["pipe", "pipe", "ignore"], shell: false },
      );
      const invalid = bindFramedFixtureChild(incompatible, "public");
      await assert.rejects(invalid.ready, /^Error: INCOMPATIBLE$/u);
      await invalid.exited;
      assert.deepEqual(active(), current);

      assert.deepEqual(
        results.public[0].map((hit) => hit.sourceId),
        ["g01"],
      );
      await assert.rejects(candidate.open(results.restricted[0][0]), /^Error: SCOPE$/u);
      assert.deepEqual(active(), current);

      await leaf.setViewState({
        type: "markdown",
        state: { file: "fixture.md", mode: "source" },
        active: true,
      });
      const anchor = active();
      await assert.rejects(
        candidate.open({ ...results.public[3][0], revision: "f".repeat(64) }),
        /^Error: MISMATCH$/u,
      );
      assert.deepEqual(active(), anchor);
      await Promise.all(workerSessions.map((entry) => entry.exited));

      const interactive = await this.proveInteractive(candidate, plans, expected, controls);
      candidate.scope = "public";
      candidate.query = selector(plans.public.queries[0]);
      assert.deepEqual(await run("search-fixture"), expected.public[0]);
      const liveAtDisable = candidate.owned;
      assert.ok(liveAtDisable);
      let reaped = false;
      const reapedOnUnload = liveAtDisable.exited.then(() => {
        reaped = true;
      });
      await Promise.resolve();
      assert.equal(reaped, false);
      await this.app.plugins.disablePlugin(profile);
      await reapedOnUnload;
      assert.equal(reaped, true);
      assert.equal(candidate.owned, undefined);
      assert.equal(candidate.current, undefined);
      assert.equal(this.app.plugins.getPlugin(profile), null);
      assert.deepEqual(noteHashes(), prior);
      const report = {
        actualInstalledArtifact: true,
        synthetic: true,
        assertions: 9,
        controls: ["H01", "H02", "H03", "H04", "H05", "H06", "H07"],
        startupOutcome: "CANCELLED",
        staleControl: "injected stale revision descriptor against read-only source",
        liveWorkerReapedByUnload: true,
        unrelatedSentinelAndNotesUnchanged: true,
        selectedPosition: selected,
        results,
        interactive,
      };
      fs.writeFileSync("/work/result.tmp", JSON.stringify(report));
      fs.renameSync("/work/result.tmp", "/work/result.json");
    } catch (error) {
      fs.writeFileSync("/work/result.json", JSON.stringify({ error: error.message }));
    } finally {
      await candidate?.stopFixture();
    }
  }
};
