import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { registerManagedNativeMixedPilot } from "../plugin/synthetic/observed-pilot.cjs";
import { MIXED_COORDINATES } from "../core/source-coordinates.mjs";
import { hostHarness, maintenance } from "./support/pilot-host-harness.mjs";
import { docx, docxResult } from "./support/named-mixed-pilot.mjs";

const a = "A/Same.docx";
const b = "B/Same.docx";

// Exercise the real managed registration, modal and handoff with an in-memory
// reader and host. Duplicate headings retain distinct canonical addresses.
function managed(t, { unresolved = false, closeFailure } = {}) {
  const root = "/tmp/okp-markdown-pilot-DocxReceipt";
  const sources = root + "/sources";
  const h = hostHarness({ sources });
  const { revision, profile, units } = docxResult(docx);
  const hits = [
    [a, 1],
    [a, 3],
    [b, 3],
  ].map(([path, paragraph]) => ({
    ...units[0],
    sourcePath: path,
    sourceId: path === a ? "source-a" : "source-b",
    id: `word/document.xml:0.${paragraph}`,
    locator: { ...units[0].locator, path: [0, paragraph] },
    profile,
    revision,
  }));
  const summary = {
    basis: MIXED_COORDINATES.basis,
    planned: 2,
    excluded: 0,
    unplanned: 0,
    outcomes: { pending: 0, complete: 2, partial: 0, empty: 0, failed: 0, unsupported: 0 },
    freshness: { current: 2, stale: 0, unverified: 0 },
    completeWithinPlan: true,
  };
  const readers = [],
    calls = [];
  let closes = 0;
  const start = () => {
    const exit = Promise.withResolvers();
    readers.push(exit.promise);
    return {
      sourceRoot: sources,
      scope: "public",
      mixed: true,
      searchMode: "named-mixed",
      ready: Promise.resolve(),
      exited: exit.promise,
      revoke: exit.resolve,
      async search() {
        return { hits, summary };
      },
      async original(hit) {
        assert(hits.includes(hit));
        return { path: hit.sourcePath, profile, locator: hit.locator };
      },
    };
  };
  const files = new Map([a, b].map((path) => [path, { path, extension: "docx" }]));
  const { app } = h.plugin;
  app.vault.getFileByPath = (path) => files.get(path);
  app.metadataCache = { getFirstLinkpathDest: (path) => files.get(path) };
  app.workspace.openLinkText = async (...args) => calls.push(args);
  const ops = {
    ...maintenance(sources),
    mixed: true,
    async selected() {
      return { status: "updated" };
    },
    async close() {
      await Promise.all(readers);
      closes++;
      if (closeFailure) throw closeFailure;
    },
  };
  const registration = registerManagedNativeMixedPilot(
    h.CaptureModal,
    h.plugin,
    root,
    start,
    ops,
    undefined,
    h.Notice,
  );
  t.after(() =>
    unresolved
      ? assert.rejects(registration.dispose(), /DOCX_UI_CLEANUP_UNRESOLVED/u)
      : registration.dispose(),
  );
  return {
    h,
    calls,
    registration,
    sources,
    get closes() {
      return closes;
    },
    modify: () => h.handlers.get("modify")({ path: a }),
    async select(index) {
      if (!h.modal || h.modal.closed) {
        await turn();
        await h.commands[0].callback();
      }
      h.modal.input.value = "REQ-17";
      await h.modal.search();
      assert.equal(h.modal.hits.length, 3);
      await h.modal.select(h.modal.hits[index]);
    },
  };
}

test("managed DOCX neutralizes an invalidated receipt despite failed hide, retries before replacement and unload", async (t) => {
  const m = managed(t);
  t.mock.method(console, "error", () => {});
  await m.select(1);
  const [old] = m.h.notices;
  assert.match(old.text, /A\/Same\.docx: word\/document\.xml \[0\.3\]\nREQ-17/u);
  let failures = true,
    hides = 0;
  const hide = old.hide.bind(old);
  old.hide = () => {
    hides++;
    assert.equal(old.text, "");
    if (failures) throw Error("transient host hide failure");
    hide();
  };
  m.modify();
  assert.equal(old.hidden, false);
  assert.equal(old.text, "");
  await m.select(2);
  assert.equal(m.h.notices.length, 1);
  assert.match(
    m.h.modal.status.textContent,
    /^Obsidian accepted the DOCX request\. Display unconfirmed\. A compatible viewer is required\./u,
  );
  assert.match(m.h.modal.status.textContent, /B\/Same\.docx: word\/document\.xml \[0\.3\]/u);
  assert.deepEqual(m.h.modal.hits, []);
  assert.equal(old.text, "");
  assert(hides >= 3);
  failures = false;
  await m.select(2);
  assert(old.hidden);
  const replacement = m.h.notices[1];
  assert.match(replacement.text, /B\/Same\.docx: word\/document\.xml \[0\.3\]/u);
  assert.deepEqual(m.calls, [
    [a, "", true],
    [b, "", true],
    [b, "", true],
  ]);
  await m.registration.dispose();
  assert(m.h.notices.every((n) => n.hidden && n.text === ""));
  assert.equal(m.closes, 1);
});

test("managed DOCX replacement recovers from one reentrant hide failure before opening the same basename", async (t) => {
  const m = managed(t);
  t.mock.method(console, "error", () => {});
  await m.select(1);
  const [old] = m.h.notices;
  const hide = old.hide.bind(old);
  old.hide = () => {
    old.hide = hide;
    m.modify();
    throw Error("transient host hide failure");
  };
  // Replacement itself must retry retirement even without an external event.
  await m.h.commands[0].callback();
  assert.equal(old.text, "");
  assert.equal(old.hidden, false);
  await m.select(2);
  assert(old.hidden);
  assert.match(m.h.notices[1].text, /B\/Same\.docx: word\/document\.xml \[0\.3\]/u);
  assert.deepEqual(m.calls, [
    [a, "", true],
    [b, "", true],
  ]);
  await m.registration.dispose();
  assert(m.h.notices.every((n) => n.hidden && n.text === ""));
  assert.equal(m.closes, 1);
});

test("managed DOCX access loss and unload retry the retained notice without stale evidence", async (t) => {
  const m = managed(t);
  t.mock.method(console, "error", () => {});
  await m.select(1);
  const [notice] = m.h.notices;
  const hide = notice.hide.bind(notice);
  notice.hide = () => {
    throw Error("hide unavailable");
  };
  m.h.root = "/tmp/revoked";
  assert.equal(m.registration.checkAdmission(), false);
  assert.equal(notice.text, "");
  assert.equal(notice.hidden, false);
  notice.hide = hide;
  await m.registration.dispose();
  assert(notice.hidden);
  assert.equal(m.closes, 1);
  assert.deepEqual(m.calls, [[a, "", true]]);
});

test("managed DOCX unload clears evidence even while hide repeatedly fails", async (t) => {
  const m = managed(t);
  t.mock.method(console, "error", () => {});
  await m.select(1);
  const [notice] = m.h.notices;
  const hide = notice.hide.bind(notice);
  notice.hide = () => {
    throw Error("persistent hide failure");
  };
  m.modify();
  const closing = m.registration.dispose();
  await closing;
  assert.equal(notice.text, "");
  assert.equal(m.h.notices.length, 1);
  notice.hide = hide;
  assert.equal(m.registration.dispose(), closing);
  assert(notice.hidden);
  assert.equal(m.closes, 1);
});

// Model independent public host operations failing before modifying the DOM,
// and publication optionally throwing after assigning evidence.
function faultNotice(notice, fallback, publicationFails = false) {
  let text = notice.text;
  const calls = [];
  const hide = notice.hide.bind(notice);
  Object.defineProperty(notice.messageEl, "textContent", {
    get: () => text,
    set(value) {
      if (!value) {
        calls.push("textContent");
        if (fallback === "throw-after-clear") text = value;
        throw Error("clear failed");
      }
      text = value;
      if (publicationFails) throw Error("publication failed after assignment");
    },
  });
  notice.setMessage = (value) => {
    calls.push("setMessage");
    if (fallback !== "setMessage") throw Error("setMessage failed");
    text = value;
  };
  notice.messageEl.replaceChildren = () => {
    calls.push("replaceChildren");
    if (fallback !== "replaceChildren") throw Error("replaceChildren failed");
    text = "";
  };
  notice.hide = () => {
    calls.push("hide");
    throw Error("hide failed");
  };
  return { calls, recover: () => (notice.hide = hide) };
}

test("managed DOCX combined clear and hide failure uses bounded public fallbacks", async (t) => {
  for (const fallback of ["setMessage", "replaceChildren", "throw-after-clear"]) {
    await t.test(fallback, async (t) => {
      const m = managed(t);
      t.mock.method(console, "error", () => {});
      await m.select(1);
      const [old] = m.h.notices;
      const { calls, recover } = faultNotice(old, fallback);
      m.modify();
      assert.deepEqual(calls, [
        "textContent",
        "setMessage",
        ...(fallback === "setMessage" ? [] : ["replaceChildren"]),
        "hide",
      ]);
      assert.equal(old.text, "");
      await m.select(2);
      assert.equal(m.h.notices.length, 1);
      assert.match(m.h.modal.status.textContent, /B\/Same\.docx/u);
      assert.equal(old.text, "");
      const closing = m.registration.dispose();
      await closing;
      assert.equal(old.text, "");
      assert.equal(old.hidden, false);
      recover();
      assert.equal(m.registration.dispose(), closing);
      assert(old.hidden);
      assert.equal(m.closes, 1);
      assert.deepEqual(m.calls, [
        [a, "", true],
        [b, "", true],
      ]);
    });
  }
});

test("managed DOCX unresolved cleanup remains owned and rejects retirement after draining readers", async (t) => {
  const m = managed(t, { unresolved: true });
  t.mock.method(console, "error", () => {});
  await m.select(1);
  const [old] = m.h.notices;
  const { calls, recover } = faultNotice(old);
  m.modify();
  assert.deepEqual(calls, ["textContent", "setMessage", "replaceChildren", "hide"]);
  assert.match(old.text, /A\/Same\.docx/u);
  await m.select(2);
  assert.equal(m.h.notices.length, 1);
  assert.match(m.h.modal.status.textContent, /B\/Same\.docx/u);
  assert.match(old.text, /A\/Same\.docx/u);
  const closing = m.registration.dispose();
  await assert.rejects(closing, /DOCX_UI_CLEANUP_UNRESOLVED/u);
  assert.equal(m.closes, 1);
  assert.equal(old.hidden, false);
  recover();
  assert.equal(m.registration.dispose(), closing);
  assert(old.hidden);
  assert.deepEqual(m.calls, [
    [a, "", true],
    [b, "", true],
  ]);
});

test("managed DOCX cleanup recovered before unload permits replacement and successful retirement", async (t) => {
  const m = managed(t);
  t.mock.method(console, "error", () => {});
  await m.select(1);
  const [old] = m.h.notices;
  const { recover } = faultNotice(old);
  m.modify();
  assert.match(old.text, /A\/Same\.docx/u);
  recover();
  await m.select(2);
  assert(old.hidden);
  assert.match(m.h.notices[1].text, /B\/Same\.docx/u);
  await m.registration.dispose();
  assert(m.h.notices[1].hidden);
  assert.equal(m.closes, 1);
});

test("managed DOCX partial publication uses the same cleanup and reports unresolved evidence", async (t) => {
  for (const fallback of ["replaceChildren", undefined]) {
    await t.test(fallback ?? "all fail", async (t) => {
      const m = managed(t, { unresolved: !fallback });
      t.mock.method(console, "error", () => {});
      m.h.Notice.afterShow = (notice) => faultNotice(notice, fallback, true);
      await m.select(1);
      const [old] = m.h.notices;
      assert.match(
        m.h.modal.status.textContent,
        /^Obsidian accepted the DOCX request\. Display unconfirmed\. A compatible viewer is required\./u,
      );
      assert.deepEqual(m.h.modal.hits, []);
      if (fallback) assert.equal(old.text, "");
      else assert.match(old.text, /A\/Same\.docx/u);
      await m.select(2);
      assert.equal(m.h.notices.length, 1);
      const closing = m.registration.dispose();
      if (fallback) await closing;
      else await assert.rejects(closing, /DOCX_UI_CLEANUP_UNRESOLVED/u);
      assert.equal(m.closes, 1);
    });
  }
});

test("managed DOCX retirement preserves both worker and unresolved UI failures", async (t) => {
  const closeFailure = Error("maintenance close failed");
  const m = managed(t, { unresolved: true, closeFailure });
  t.mock.method(console, "error", () => {});
  await m.select(1);
  faultNotice(m.h.notices[0]);
  await assert.rejects(m.registration.dispose(), (error) => {
    assert(error instanceof AggregateError);
    assert.equal(error.errors[0], closeFailure);
    assert.match(error.errors[1].message, /DOCX_UI_CLEANUP_UNRESOLVED/u);
    return true;
  });
  assert.equal(m.closes, 1);
});

test("managed DOCX constructor failure after host creation leaves only a blank notice and uses modal fallback", async (t) => {
  const m = managed(t);
  m.h.Notice.afterShow = (notice) => {
    assert.equal(notice.text, "");
    throw Error("construction failed after attachment");
  };
  await m.select(1);
  assert.match(m.h.modal.status.textContent, /A\/Same\.docx: word\/document\.xml \[0\.3\]/u);
  await m.select(2);
  assert.match(m.h.modal.status.textContent, /B\/Same\.docx: word\/document\.xml \[0\.3\]/u);
  assert.equal(m.h.notices.length, 1);
  assert.equal(m.h.notices[0].text, "");
  await m.registration.dispose();
  assert.deepEqual(m.calls, [
    [a, "", true],
    [b, "", true],
  ]);
  assert.equal(m.closes, 1);
});

test("managed DOCX publication failure clears partial evidence before falling back to the accepted request", async (t) => {
  const m = managed(t);
  m.h.Notice.afterShow = (notice) => {
    let text = "";
    Object.defineProperty(notice.messageEl, "textContent", {
      get: () => text,
      set(value) {
        text = value;
        if (value) throw Error("publication failed after assigning text");
      },
    });
  };
  await m.select(1);
  const [notice] = m.h.notices;
  assert(notice.hidden);
  assert.equal(notice.text, "");
  assert.match(
    m.h.modal.status.textContent,
    /^Obsidian accepted the DOCX request\. Display unconfirmed\. A compatible viewer is required\./u,
  );
  assert.match(m.h.modal.status.textContent, /A\/Same\.docx: word\/document\.xml \[0\.3\]/u);
  assert.deepEqual(m.calls, [[a, "", true]]);
});

test("managed DOCX reentrant invalidation during construction or publication retires the receipt", async (t) => {
  for (const phase of ["constructor", "publish", "publish-failure", "dispose"]) {
    await t.test(phase, async (t) => {
      const m = managed(t);
      let closing;
      m.h.Notice.afterShow = (notice) => {
        assert.equal(notice.text, "");
        if (phase === "constructor") m.modify();
        else {
          let text = "";
          Object.defineProperty(notice.messageEl, "textContent", {
            get: () => text,
            set(value) {
              if (value) {
                if (phase === "dispose") closing = m.registration.dispose();
                else m.modify();
              }
              // Simulate a host publication completing after reentrant revocation.
              text = value;
              if (value && phase === "publish-failure") throw Error("publish failed");
            },
          });
        }
      };
      await m.select(1);
      const [notice] = m.h.notices;
      assert(notice.hidden);
      assert.equal(notice.text, "");
      assert.deepEqual(m.h.modal.hits, []);
      if (closing) await closing;
      else assert.match(m.h.modal.status.textContent, /Sources or access changed/u);
      assert.deepEqual(m.calls, [[a, "", true]]);
      await m.registration.dispose();
      assert.equal(m.closes, 1);
    });
  }
});
