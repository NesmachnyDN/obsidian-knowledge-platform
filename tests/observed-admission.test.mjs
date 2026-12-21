import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { sourceDigest } from "../core/lexical.mjs";
import { MIXED_COORDINATES } from "../core/source-coordinates.mjs";
import { registerManagedNamedMixedPilot } from "../plugin/synthetic/observed-pilot.cjs";
import { bindObservedSession } from "../tools/internal/observed-session.mjs";
import { bindSerializedPortablePilot } from "../tools/internal/portable-markdown-pilot.mjs";
import { initial } from "./support/markdown-pilot.mjs";
import { pdf, pdfPath, pdfResult } from "./support/named-mixed-pilot.mjs";
import { connectDesktop, hostHarness, maintenance } from "./support/pilot-host-harness.mjs";

const root = "/tmp/okp-markdown-pilot-AdmissionABA";
const sources = root + "/sources";
const text = "REQ-17";

function evidence(mixed) {
  const { revision, profile, units } = pdfResult(pdf);
  const hit = {
    sourceId: "00000000-0000-4000-8000-000000000001",
    ...(mixed
      ? { ...units[0], revision, profile, sourcePath: pdfPath }
      : {
          sourcePath: initial,
          revision: sourceDigest(text),
          id: "h1",
          start: 0,
          end: text.length,
          line: 1,
          excerpt: text,
        }),
  };
  const reply = mixed
    ? {
        summary: {
          basis: MIXED_COORDINATES.basis,
          planned: 1,
          excluded: 0,
          unplanned: 0,
          outcomes: { pending: 0, complete: 0, partial: 1, empty: 0, failed: 0, unsupported: 0 },
          freshness: { current: 1, stale: 0, unverified: 0 },
          completeWithinPlan: false,
        },
      }
    : {
        basis: "verified-index-candidates",
        corpusFreshness: "unverified",
        completeWithinPlan: false,
        withheld: 0,
      };
  const original = mixed
    ? { path: pdfPath, profile, locator: hit.locator }
    : { path: initial, text, from: { line: 0, ch: 0 }, to: { line: 0, ch: text.length } };
  return { reply: { ...reply, hits: [hit] }, original };
}

function navigationPilot(mixed) {
  const { reply, original } = evidence(mixed);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const revoked = Promise.withResolvers();
  const exit = Promise.withResolvers();
  const reads = [];
  let originals = 0,
    starts = 0,
    closes = 0,
    revokes = 0;
  const reader = bindObservedSession(
    {
      ready: Promise.resolve(),
      exited: exit.promise,
      async search() {
        reads.push("search");
        return reply;
      },
      revoke() {
        revokes++;
        revoked.resolve();
      },
    },
    {
      async verifyAsync() {
        // Hold the final original's post-read authority check, after exact-hit requery.
        if (originals === 2) {
          entered.resolve();
          await release.promise;
        }
      },
    },
    sources,
    "public",
    async () => {
      reads.push("original");
      originals++;
      return original;
    },
    true,
    true,
  );
  const pilot = bindSerializedPortablePilot(
    {
      ...maintenance(sources),
      mixed,
      async close() {
        closes++;
      },
    },
    () => {
      starts++;
      return { ...reader, mixed, searchMode: mixed ? "named-mixed" : "verified" };
    },
  );
  return {
    pilot,
    hit: reply.hits[0],
    original,
    entered: entered.promise,
    release: release.resolve,
    revoked: revoked.promise,
    exit: exit.resolve,
    reads,
    counts: () => [starts, revokes, closes],
  };
}

async function observeRootLoss(host) {
  const adapter = host.plugin.app.vault.adapter;
  const basePath = adapter.getBasePath;
  let observed = 0;
  adapter.getBasePath = () => {
    const path = basePath();
    if (path === "/unadmitted") observed++;
    return path;
  };
  host.root = "/unadmitted";
  try {
    await host.commands[0].callback();
    assert.ok(observed > 0);
  } finally {
    host.root = sources;
    adapter.getBasePath = basePath;
  }
}

function mockNavigation(app, host, mixed) {
  const requests = [];
  if (mixed) {
    const file = { path: pdfPath, extension: "pdf" };
    app.vault.getFileByPath = () => file;
    app.metadataCache = { getFirstLinkpathDest: () => file };
    app.workspace.openLinkText = async (...args) => requests.push(args);
  } else {
    host.leaf.setViewState = async (state) => {
      host.leaf.view.file = { path: state.state.file };
      host.editorText = text;
    };
  }
  return mixed ? requests : host.selected;
}

for (const [mixed, statusAvailable, action] of [
  [true, false, "command ABA"],
  [false, false, "command ABA"],
  [true, true, "command ABA"],
  [true, false, "source invalidation"],
  [true, false, "authorized"],
  [false, false, "authorized"],
]) {
  test(`observed admission: ${mixed ? "PDF" : "Markdown"}, status=${statusAvailable}, ${action}`, async (t) => {
    const f = navigationPilot(mixed);
    const { h, host, open, dispose } = connectDesktop(t, root, f.pilot, mixed, statusAvailable);
    const dispatched = mockNavigation(h.plugin.app, host, mixed);
    try {
      await open("REQ-17");
      const modal = host.modal;
      assert.deepEqual(modal.hits, [f.hit]);
      const click = modal.results.children[0].children[0].handlers.click;
      const pending = click();
      try {
        await f.entered;
        assert.deepEqual(f.reads, ["search", "search", "original", "search", "original"]);
        if (action === "command ABA") await observeRootLoss(host);
        if (action === "source invalidation") host.handlers.get("modify")({ path: pdfPath });
      } finally {
        f.release();
        await pending;
      }
      assert.equal(dispatched.length, action === "authorized" ? 1 : 0);
      assert.equal(modal.closed, action === "authorized");
      assert.deepEqual(modal.hits, []);
      if (action === "authorized") {
        const { path, locator, from, to } = f.original;
        assert.deepEqual(
          dispatched,
          mixed ? [[path + "#page=" + locator.page, "", true]] : [{ from, to }],
        );
      } else assert.deepEqual(modal.results.children, []);
      const before = [...f.reads];
      await click();
      assert.deepEqual(f.reads, before);
      assert.equal(dispatched.length, action === "authorized" ? 1 : 0);
      const disposing = dispose();
      await f.revoked;
      await turn();
      assert.deepEqual(f.counts(), [1, 1, 0]);
      await host.commands[0].callback();
      assert.equal(host.modal, modal);
      f.exit();
      await disposing;
      assert.deepEqual(f.counts(), [1, 1, 1]);
    } finally {
      f.exit();
    }
  });
}

for (const acknowledged of [true, false]) {
  test(`observed admission retires a reentrant binary lease, acknowledged=${acknowledged}`, async () => {
    const f = navigationPilot(true);
    const host = hostHarness({ sources });
    let retires = 0,
      selections = 0,
      reentry;
    const registration = registerManagedNamedMixedPilot(
      host.CaptureModal,
      host.plugin,
      root,
      f.pilot.start,
      f.pilot.operations,
      () => ({
        ready: Promise.resolve({
          ...f.original,
          revision: f.hit.revision,
          select: () => selections++,
        }),
        retire() {
          retires++;
          reentry = host.commands[0].callback();
          return acknowledged;
        },
      }),
    );
    try {
      await host.commands[0].callback();
      host.modal.input.value = text;
      await host.modal.search();
      const click = host.modal.results.children[0].children[0].handlers.click;
      const pending = click();
      try {
        await f.entered;
        await observeRootLoss(host);
        await reentry;
      } finally {
        f.release();
        await pending;
      }
      assert.equal(selections, 0);
      assert.equal(retires, 1);
      assert(reentry instanceof Promise);
      assert.equal(host.modal.closed, !acknowledged);
      await click();
      assert.equal(selections, 0);
      assert.equal(retires, 1);
      if (!acknowledged) {
        await host.commands[0].callback();
        assert.equal(f.counts()[0], 1);
      }
      const disposing = registration.dispose();
      const retired = acknowledged ? disposing : assert.rejects(disposing, /UNRETIRED/u);
      await f.revoked;
      assert.deepEqual(f.counts(), [1, 1, 0]);
      f.exit();
      await retired;
      assert.deepEqual(f.counts(), [1, 1, acknowledged ? 1 : 0]);
      await host.commands[0].callback();
      assert.equal(f.counts()[0], 1);
    } finally {
      f.exit();
      await registration.dispose().catch(() => {});
    }
  });
}
