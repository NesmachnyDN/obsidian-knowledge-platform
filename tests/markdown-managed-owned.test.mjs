import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { startObservedMarkdownFixture } from "../tools/fixture-current-client.mjs";
import { bindMarkdownMaintenance } from "../tools/internal/markdown-maintenance.mjs";
import { prepareMarkdownPilot } from "../tools/markdown-pilot.mjs";
import { registerManagedMarkdownPilot } from "../plugin/synthetic/observed-pilot.cjs";
import { hostHarness } from "./support/pilot-host-harness.mjs";
import { initial } from "./support/markdown-pilot.mjs";
import { registerResourceOwner, cleanupResourceTrial } from "./support/owned-resource-cleanup.mjs";

test(
  "pinned managed pilot composes actual reader and writer, navigates and drains before ownership transfer",
  { skip: !supportedRuntime(), timeout: 15000 },
  async () => {
    const f = prepareMarkdownPilot();
    const h = hostHarness(f),
      sessions = [];
    const release = Promise.withResolvers();
    let registration, failure;
    try {
      const operations = bindMarkdownMaintenance(f.root);
      registration = await registerResourceOwner(operations, () =>
        registerManagedMarkdownPilot(
          h.CaptureModal,
          h.plugin,
          f.root,
          () => {
            const session = startObservedMarkdownFixture(f.root, "verified");
            sessions.push(session);
            return session;
          },
          operations,
        ),
      );
      const run = h.commands[0].callback;
      await run();
      const modal = h.modal;
      modal.filter.key.value = "kind";
      modal.filter.type.value = "string";
      modal.filter.value.value = "adr";
      modal.input.value = "REQ-17";
      await modal.search();
      assert.equal(modal.hits.length, 1);
      const old = modal.hits[0];
      writeFileSync(join(f.sources, initial), "---\nkind: adr\n---\nEDIT-17\n");
      h.handlers.get("modify")({ path: initial });
      assert.deepEqual(modal.hits, []);
      modal.input.value = "EDIT-17";
      await modal.search();
      assert.equal(modal.hits.length, 1);
      const fresh = modal.hits[0];
      assert.equal(fresh.sourceId, old.sourceId);
      assert.notEqual(fresh.revision, old.revision);
      await modal.select(fresh);
      assert.deepEqual(h.selected, [{ from: { line: 3, ch: 0 }, to: { line: 3, ch: 7 } }]);
      await sessions[0].exited;
      await new Promise((resolve) => setImmediate(resolve));
      await run();
      assert.equal(sessions.length, 2);
      h.modal.input.value = "EDIT-17";
      await h.modal.search();
      assert.deepEqual(h.modal.hits, [fresh]);
      const entered = Promise.withResolvers();
      h.afterOpen = async () => {
        entered.resolve();
        await release.promise;
      };
      const selecting = h.modal.select(h.modal.hits[0]);
      try {
        await entered.promise;
        let disposed = false;
        const closing = registration.dispose();
        assert.equal(registration.dispose(), closing);
        const observed = closing.then(() => {
          disposed = true;
        });
        await sessions[1].exited;
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(disposed, false);
        assert.throws(() => bindMarkdownMaintenance(f.root), /BUSY/u);
        await run();
        assert.equal(sessions.length, 2);
        release.resolve();
        await selecting;
        await observed;
        assert.equal(h.selected.length, 1);
        const next = bindMarkdownMaintenance(f.root);
        await next.close();
      } finally {
        release.resolve();
        await selecting;
      }
    } catch (error) {
      failure = error;
    } finally {
      release.resolve();
      const owner = registration && {
        async dispose() {
          await registration.dispose();
          for (const session of sessions) {
            session.revoke();
            await session.exited;
          }
        },
      };
      await cleanupResourceTrial(f, owner, (_name, task) => task(), failure);
    }
  },
);
