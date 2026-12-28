import assert from "node:assert/strict";
import { test } from "node:test";
import viewApi from "../plugin/desktop/copied-search-view.cjs";
import observedModal from "../plugin/synthetic/observed-search-modal.cjs";
import { BATCHED_PDF_PROFILE } from "../core/extraction-profile.mjs";
import { ItemView, statusHost } from "./support/pilot-host-harness.mjs";
import { fixture } from "./support/copied-desktop-fixture.mjs";

const { registerCopiedDesktopSearch, VIEW_TYPE } = viewApi;

function harness(t) {
  const h = statusHost(VIEW_TYPE);
  const { plugin } = h;
  const commands = [];
  let ribbon,
    starts = 0,
    closed = 0,
    disposed = 0,
    focus = 0,
    surface;
  plugin.app.workspace.getLeftLeaf = plugin.app.workspace.getRightLeaf;
  plugin.addCommand = (command) => commands.push(command);
  plugin.addRibbonIcon = (icon, label, callback) => {
    ribbon = {
      icon,
      label,
      callback,
      removed: false,
      remove() {
        this.removed = true;
      },
    };
    return ribbon;
  };
  const registration = registerCopiedDesktopSearch(ItemView, plugin, () => ({
    checkAdmission: () => true,
    async searchIn(Surface) {
      starts++;
      surface = new (class extends Surface {
        input = {
          focus() {
            focus++;
          },
        };
        onOpen() {
          this.contentEl.createEl("p", { text: "controller content" });
        }
        onClose() {
          closed++;
          this.contentEl.empty();
        }
      })();
      surface.open();
    },
    dispose() {
      disposed++;
      surface?.close();
    },
  }));
  t.after(registration.dispose);
  return { h, ribbon, commands, registration, counts: () => ({ starts, closed, disposed, focus }) };
}

test("command and search ribbon share one native leaf and focus existing controller", async (t) => {
  const { h, ribbon, commands, counts, registration } = harness(t);
  assert.equal(commands[0].id, "open-okp-search");
  assert.equal(ribbon.label, "OKP Search");
  assert.equal(ribbon.icon, "search");
  await Promise.all([commands[0].callback(), ribbon.callback(), commands[0].callback()]);
  assert.equal(h.plugin.app.workspace.getLeavesOfType(VIEW_TYPE).length, 1);
  assert.equal(counts().starts, 1);
  await ribbon.callback();
  assert.equal(counts().starts, 1);
  assert.equal(counts().focus, 2);
  const [leaf] = h.plugin.app.workspace.getLeavesOfType(VIEW_TYPE);
  assert.equal(leaf.view.getDisplayText(), "OKP Search");
  assert.equal(leaf.view.contentEl.children[0].textContent, "controller content");
  leaf.detach();
  assert.equal(counts().closed, 1);
  await commands[0].callback();
  assert.equal(counts().starts, 2);
  registration.dispose();
  assert.equal(counts().closed, 2);
  assert.equal(ribbon.removed, true);
  assert.equal(h.plugin.app.workspace.getLeavesOfType(VIEW_TYPE).length, 0);
  await commands[0].callback();
  assert.equal(counts().starts, 2);
});

for (const entry of ["command", "ribbon"]) {
  for (const timing of ["before reveal", "during reveal", "during rejected reveal"]) {
    test(`native ${entry} withdraws retained hits on silent access loss ${timing}`, async (t) => {
      const f = fixture(t);
      const { plugin, commands, CaptureModal } = f.host;
      const h = statusHost(VIEW_TYPE);
      const workspace = h.plugin.app.workspace;
      Object.assign(plugin.app.workspace, workspace, { getLeftLeaf: workspace.getRightLeaf });
      plugin.registerView = h.plugin.registerView;
      let ribbon;
      plugin.addRibbonIcon = (icon, label, callback) => {
        ribbon = callback;
        return { remove() {} };
      };
      class SearchItemView extends ItemView {
        contentEl = new CaptureModal().contentEl;
      }
      const desktop = registerCopiedDesktopSearch(SearchItemView, plugin, () => f.register());
      t.after(desktop.dispose);
      const command = commands.find(({ id }) => id === "open-okp-search").callback;
      await command();
      const { surface } = h.panel;
      surface.input.value = "copied";
      await surface.search();
      assert.equal(surface.hits.length, 1);
      assert.match(h.panel.contentEl.textContent, /Exact copied note/u);
      const focus = t.mock.method(surface.input, "focus");
      const loseAccess = () => {
        f.host.root = "/pilot/Copy/Notes";
        if (timing === "during rejected reveal") throw Error("Reveal failed");
      };
      if (timing === "before reveal") loseAccess();
      else h.beforeReveal = loseAccess;

      await (entry === "command" ? command : ribbon)();
      assert.equal(h.revealed, timing === "before reveal" ? 1 : 2);
      assert.equal(focus.mock.callCount(), 0);
      assert.equal(surface.closed, true);
      assert.deepEqual(surface.hits, []);
      assert.doesNotMatch(h.panel.contentEl.textContent, /Exact copied note/u);
      assert.equal(f.revoked(), 1);
      await f.session.exited;

      h.beforeReveal = async () => {};
      f.host.root = f.operations.vault;
      await command();
      await ribbon();
      assert.equal(f.starts(), 1);
      assert.equal(f.revoked(), 1);
      assert.equal(h.panel.surface, undefined);
    });
  }
}

for (const [status, message] of [
  ["requested", "PDF opening requested. Display unverified."],
  ["accepted", "PDF opening request accepted. Display unverified."],
]) {
  test(`copied PDF ${status} keeps sidebar results and closes the legacy modal`, async (t) => {
    for (const persistent of [true, false]) {
      const f = fixture(t, "Exact copied text", "Note.pdf");
      const { host, session, operations } = f;
      const search = session.search;
      const hit = {
        sourcePath: "Note.pdf",
        profile: BATCHED_PDF_PROFILE,
        locator: { page: 2, line: 1 },
        excerpt: "Exact copied text",
      };
      session.search = async () => ({ ...(await search()), hits: [hit] });
      session.pinFile = operations.pinFile;
      class Surface extends host.CaptureModal {
        persistent = persistent;
      }
      const modal = observedModal.createObservedSearchModal(
        Surface,
        host.plugin.app,
        session,
        async () => ({ kind: "native-pdf-handoff", status }),
        () => {},
        undefined,
        () => true,
      );
      modal.open();
      t.after(() => modal.close());
      modal.input.value = "copied";
      await modal.search();
      assert.deepEqual(modal.hits, [hit]);
      await modal.select(hit);
      assert.equal(modal.closed, !persistent);
      assert.equal(f.revoked(), persistent ? 0 : 1);
      if (persistent) {
        assert.equal(modal.status.textContent, message);
        assert.deepEqual(modal.hits, [hit]);
        assert.equal(modal.results.children.length, 1);
      } else {
        assert.deepEqual(modal.hits, []);
      }
    }
  });
}

test("unload during native leaf creation fences delayed activation and detaches owned leaf", async (t) => {
  const { h, commands, counts, registration } = harness(t);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  h.beforeState = async () => {
    entered.resolve();
    await release.promise;
  };
  const activation = commands[0].callback();
  await entered.promise;
  registration.dispose();
  release.resolve();
  await activation;
  assert.equal(counts().starts, 0);
  assert.equal(counts().disposed, 1);
  assert.equal(h.plugin.app.workspace.getLeavesOfType(VIEW_TYPE).length, 0);
});
