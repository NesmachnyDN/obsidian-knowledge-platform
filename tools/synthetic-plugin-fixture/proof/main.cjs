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

module.exports = class IsolatedSyntheticWitness extends Plugin {
  onload() {
    this.app.workspace.onLayoutReady(() => void this.prove());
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
