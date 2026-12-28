import assert from "node:assert/strict";
import { test } from "node:test";
import viewApi from "../plugin/desktop/copied-search-view.cjs";
import { ItemView, statusHost } from "./support/pilot-host-harness.mjs";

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
