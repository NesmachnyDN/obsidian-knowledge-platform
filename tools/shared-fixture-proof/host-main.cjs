const { Plugin } = require("obsidian");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const assert = require("node:assert/strict");
const read = (file) => JSON.parse(fs.readFileSync("/work/" + file + ".json"));
const selector = (q) => ({ term: q.term, predicate: q.predicate ?? null, limit: 5 });
const id = "okp-p1a7-synth";

module.exports = class SharedFixtureProof extends Plugin {
  onload() {
    this.app.workspace.onLayoutReady(() => void this.prove());
  }
  async prove() {
    try {
      assert.equal(this.app.vault.adapter.getBasePath(), "/work/vault");
      const cutoff = Date.now() + 2000;
      let candidate;
      while (!(candidate = this.app.plugins.getPlugin(id)) && Date.now() < cutoff)
        await new Promise((resolve) => setTimeout(resolve, 25));
      assert.ok(candidate);
      const plans = read("plans");
      const expected = read("expected");
      const controls = read("controls");
      const notes = () =>
        [...plans.public.sources.map((row) => row.id), "fixture"].map((id) =>
          createHash("sha256")
            .update(fs.readFileSync("/work/vault/" + id + ".md"))
            .digest("hex"),
        );
      const sourceHashes = () =>
        plans.public.sources.map(({ id }) =>
          createHash("sha256")
            .update(fs.readFileSync("/work/fixtures/" + id + ".md"))
            .digest("hex"),
        );
      for (const root of ["/work/fixtures", "/work/vault"]) {
        for (const { id } of plans.public.sources)
          assert.throws(() => fs.closeSync(fs.openSync(root + "/" + id + ".md", "r+")), {
            code: "EROFS",
          });
      }
      const sourcesBefore = sourceHashes();
      const before = notes();
      const run = (command) => {
        assert.equal(this.app.commands.executeCommandById(id + ":" + command), true);
        return candidate.last;
      };
      const publicResult = [];
      for (const q of plans.public.queries) {
        candidate.query = selector(q);
        const host = await run("search-fixture");
        const cli = JSON.parse(
          execFileSync("/work/node-bin", ["/work/tools/fixture-shared-cli.mjs", "public"], {
            input: JSON.stringify(candidate.query),
            timeout: 2000,
            stdio: ["pipe", "pipe", "pipe"],
          }),
        );
        assert.deepEqual(host, cli);
        publicResult.push(host);
      }
      assert.deepEqual(publicResult, expected.public);
      candidate.query = selector(plans.public.queries[3]);
      candidate.current = publicResult[3];
      const selected = await run("open-first-fixture");
      assert.deepEqual(selected, controls.cases.find((entry) => entry.id === "H02").expect);
      const owned = candidate.owned;
      await owned.ready;
      const leaf = this.app.workspace.getLeaf(false);
      await leaf.setViewState({
        type: "markdown",
        state: { file: "fixture.md", mode: "source" },
        active: true,
      });
      const retained = () => [leaf.view.file.path, leaf.view.editor.getCursor()];
      const anchor = retained();
      fs.closeSync(fs.openSync("/work/revoke-control", "wx"));
      const deadline = Date.now() + 1500;
      while (!fs.existsSync("/work/revoke-ack") && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 25));
      assert.ok(fs.existsSync("/work/revoke-ack"));
      await assert.rejects(run("open-first-fixture"), /BAD_REQUEST|REVOKED/u);
      assert.deepEqual(retained(), anchor);
      await assert.rejects(run("search-fixture"), /BAD_REQUEST|REVOKED/u);
      assert.throws(() =>
        execFileSync("/work/node-bin", ["/work/tools/fixture-shared-cli.mjs", "public"], {
          input: JSON.stringify(candidate.query),
          timeout: 2000,
          stdio: ["pipe", "pipe", "pipe"],
        }),
      );
      await this.app.plugins.disablePlugin(id);
      await owned.exited;
      assert.equal(candidate.owned, undefined);
      assert.equal(candidate.current, undefined);
      assert.equal(this.app.plugins.getPlugin(id), null);
      assert.deepEqual(notes(), before);
      assert.deepEqual(sourceHashes(), sourcesBefore);
      fs.writeFileSync(
        "/work/result.json",
        JSON.stringify({
          results: { public: publicResult },
          selected,
          liveUnload: true,
          revokedBeforeOpen: true,
          revokedBothReaders: true,
          readOnlyHashMatch: true,
          renderer: { node: process.versions.node, electron: process.versions.electron },
        }),
      );
    } catch (e) {
      fs.writeFileSync("/work/result.json", JSON.stringify({ error: String(e), stack: e.stack }));
    }
  }
};
