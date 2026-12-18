import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DOCX_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { evidenceReference } from "../core/original-resolver.mjs";
import { MIXED_COORDINATES } from "../core/source-coordinates.mjs";
import { supportedRuntime, MAX_REQUEST_BYTES, VERSION } from "../tools/fixture-child-protocol.mjs";
import { startObservedNamedMixedFixture } from "../tools/fixture-current-client.mjs";
import {
  bindNamedMixedOriginal,
  namedMixedOriginalProtocol,
  markdownOriginalProtocol,
  mixedOriginalTarget,
} from "../tools/internal/markdown-original-protocol.mjs";
import { loadCatalog, saveCatalog } from "../tools/internal/markdown-catalog.mjs";
import { bindNamedMixedPilotAuthority, resolveNamedMixedPilot } from "../tools/markdown-pilot.mjs";
import { markdownFramedPeer } from "./support/markdown-framed-peer.mjs";
import { initial, q } from "./support/markdown-pilot.mjs";
import {
  setup,
  pdfPath,
  docxPath,
  pdfLocator,
  docxLocator,
  editedPdf,
  reference,
  readOnlyWitness,
} from "./support/named-mixed-pilot.mjs";

const query = q("REQ-17");
const message = (input) => ({ v: VERSION, id: 1, op: "original", input });
const targetReply = (target) => ({ v: VERSION, id: 1, ok: true, target });

async function checkTargets(session, f) {
  const { hits } = await session.search(query);
  assert.equal(hits.length, 3);
  for (const hit of hits) {
    const actual = await session.original(hit);
    assert.deepEqual(actual, resolveNamedMixedPilot(f.root, reference(hit)).original);
    if (hit.profile)
      assert.deepEqual(
        actual,
        hit.profile === PDF_PROFILE
          ? { path: pdfPath, profile: PDF_PROFILE, locator: pdfLocator }
          : { path: docxPath, profile: DOCX_PROFILE, locator: docxLocator },
      );
    else
      assert.deepEqual(actual, {
        path: initial,
        text: "---\nkind: adr\n---\nРешение REQ-17\n",
        from: { line: 3, ch: 0 },
        to: { line: 3, ch: "Решение REQ-17".length },
      });
  }
  return hits;
}

test("mixed owned original navigation resolves exact latest targets without extraction or writes", async (t) => {
  const f = setup(t);
  f.refresh();
  const unchanged = readOnlyWitness(f);
  const { session } = markdownFramedPeer(t, f, "named-mixed", "named-mixed");
  await session.ready;
  await assert.rejects(session.original(f.search("REQ-17").hits[0]), /MISMATCH/u);
  const hits = await checkTargets(session, f);
  for (const hit of hits)
    await assert.rejects(session.original({ ...hit, excerpt: "forged" }), /MISMATCH/u);
  await session.search(q("absent"));
  await assert.rejects(session.original(hits[0]), /MISMATCH/u);
  await session.close();
  await assert.rejects(session.original(hits[0]), /REVOKED/u);
  unchanged();
});

test("async mixed authority preserves exact targets and refuses cancelled or obsolete hits", async (t) => {
  const f = setup(t);
  f.refresh();
  const unchanged = readOnlyWitness(f);
  const { session } = markdownFramedPeer(t, f, "named-mixed", "named-mixed", true);
  await session.ready;
  await assert.rejects(
    session.search(query, () => false),
    /REVOKED/u,
  );
  const hits = await checkTargets(session, f);
  await assert.rejects(
    session.original(hits[0], () => false),
    /REVOKED/u,
  );
  await session.search(q("absent"));
  await assert.rejects(session.original(hits[0]), /MISMATCH/u);
  await session.close();
  unchanged();
});

for (const cause of ["error", "EOF"]) {
  for (const kind of ["search", "Markdown original", "PDF original"]) {
    test(`mixed reader refuses ${kind} after ${cause} while exit is held`, async (t) => {
      const f = setup(t);
      f.refresh();
      const unchanged = readOnlyWitness(f);
      const peer = markdownFramedPeer(t, f, "named-mixed", "named-mixed", true);
      await peer.session.ready;
      const original = kind !== "search";
      const hits = original ? (await peer.session.search(query)).hits : [];
      const hit = hits.find((row) =>
        kind === "PDF original" ? row.profile === PDF_PROFILE : !row.profile,
      );
      if (original) assert.ok(hit);
      const verifier = peer.holdVerification(2);
      const { killed, exit } = peer.holdExit();
      const pending = original ? peer.session.original(hit) : peer.session.search(query);
      try {
        await verifier.entered;
        if (cause === "EOF") await peer.endReplies();
        else peer.interrupt();
        verifier.release();
        await assert.rejects(pending, /REVOKED/u);
        assert(peer.session.failed());
        assert.equal(await killed, "SIGTERM");
      } finally {
        verifier.release();
        exit();
        await peer.session.exited;
      }
      unchanged();
    });
  }
}

test("typed compact requests and replies require exact fields, profile and accepted locator", (t) => {
  const f = setup(t);
  f.refresh();
  const hits = f.search("REQ-17").hits;
  const binding = bindNamedMixedPilotAuthority(f.root);
  t.after(binding.close);
  const worker = bindNamedMixedOriginal(binding);
  for (const hit of hits) {
    const ref = reference(hit);
    assert.deepEqual(evidenceReference(hit), ref);
    assert(namedMixedOriginalProtocol.validRequest(message(ref)));
    assert.equal(markdownOriginalProtocol.validRequest(message(ref)), !hit.profile);
    assert(!namedMixedOriginalProtocol.validRequest(message(hit)));
    assert(!namedMixedOriginalProtocol.validRequest(message({ ...ref, sourcePath: "../private" })));
    assert(!namedMixedOriginalProtocol.validRequest(message({ ...ref, revision: "x" })));
    assert.throws(() => worker.resolve(ref), /MISMATCH/u);
    worker.accept([hit]);
    const payload = worker.resolve(ref);
    const expected = resolveNamedMixedPilot(f.root, ref).original;
    assert.deepEqual(mixedOriginalTarget(payload, hit), expected);
    if (hit.profile) {
      const wrong = { ...ref, locator: { ...ref.locator, kind: "forged" } };
      assert(!namedMixedOriginalProtocol.validRequest(message(wrong)));
      assert(!markdownOriginalProtocol.validReply(targetReply(payload), 1));
      assert(namedMixedOriginalProtocol.validReply(targetReply(payload), 1));
      assert(
        !namedMixedOriginalProtocol.validReply(
          targetReply({ ...payload, path: "../private.pdf" }),
          1,
        ),
      );
      assert(!namedMixedOriginalProtocol.validReply(targetReply({ ...payload, text: "extra" }), 1));
      assert.throws(
        () =>
          mixedOriginalTarget({ ...payload, locator: { ...payload.locator, kind: "wrong" } }, hit),
        /BAD_RESPONSE/u,
      );
    }
    worker.clear();
    assert.throws(() => worker.resolve(ref), /MISMATCH/u);
  }
  assert(!namedMixedOriginalProtocol.validRequest(null));
  assert.deepEqual(f.calls(), [1, 1]);
});

test("mixed originals reject changed or missing bytes even after successful search", async (t) => {
  const f = setup(t);
  f.refresh();
  const { session } = markdownFramedPeer(t, f, "named-mixed", "named-mixed");
  await session.ready;
  let hits = (await session.search(query)).hits;
  const p = hits.find((hit) => hit.profile === PDF_PROFILE);
  writeFileSync(join(f.sources, pdfPath), editedPdf);
  await assert.rejects(session.original(p), /BAD_REQUEST/u);
  hits = (await session.search(query)).hits;
  assert.equal(hits.length, 2);
  const d = hits.find((hit) => hit.profile === DOCX_PROFILE);
  rmSync(join(f.sources, docxPath));
  await assert.rejects(session.original(d), /BAD_REQUEST/u);
  assert.deepEqual(f.calls(), [1, 1]);
  await session.close();
});

test("mixed original delivery rejects forged targets and retires the channel", async (t) => {
  for (const kind of ["path", "profile", "locator", "raw", "id"]) {
    const f = setup(t);
    f.refresh();
    const peer = markdownFramedPeer(t, f, "named-mixed", "named-mixed");
    const { session } = peer;
    await session.ready;
    const hit = (await session.search(query)).hits.find((h) => h.profile === PDF_PROFILE);
    peer.mapReply((reply) => {
      assert(reply.target);
      if (kind === "raw") return { v: reply.v, id: reply.id, ok: true, raw: "YQ==" };
      if (kind === "id") return { ...reply, id: reply.id + 1 };
      const target = { ...reply.target };
      if (kind === "path") target.path = "Other.pdf";
      if (kind === "profile") target.profile = DOCX_PROFILE;
      if (kind === "locator") target.locator = { ...target.locator, page: 2 };
      return { ...reply, target };
    });
    await assert.rejects(session.original(hit), /BAD_RESPONSE|REVOKED/u);
    await session.exited;
    assert.equal(session.failed(), true);
    await assert.rejects(session.original(hit), /REVOKED/u);
  }
});

test("mixed original delivery is invalidated on authority replacement, cancel and close", async (t) => {
  for (const action of ["authority", "cancel", "close"]) {
    const f = setup(t);
    f.refresh();
    const peer = markdownFramedPeer(t, f, "named-mixed", "named-mixed");
    const { session } = peer;
    await session.ready;
    const hit = (await session.search(query)).hits.find((h) => h.profile === DOCX_PROFILE);
    let closing;
    peer.onReply(() => {
      peer.onReply(() => {});
      if (action === "authority")
        saveCatalog(f.catalog, loadCatalog(f.catalog, MIXED_COORDINATES), MIXED_COORDINATES);
      else if (action === "cancel") assert(session.cancel());
      else closing = session.close();
    });
    await assert.rejects(session.original(hit), /REVOKED|CANCELLED|CHILD_EXIT/u);
    await closing;
    await session.exited;
    if (action !== "authority") assert.equal(session.failed(), false);
    await assert.rejects(session.original(hit), /REVOKED/u);
  }
});

test("mixed Markdown original retains bounded large UTF-8/CRLF proof and compact requests", async (t) => {
  const f = setup(t);
  const line = "REQ-17 " + 'Ж\\"'.repeat(1600);
  const prefix = "---\r\nkind: adr\r\n---\r\n" + line + "\r\n";
  const text = prefix + "x".repeat(65536 - Buffer.byteLength(prefix));
  writeFileSync(join(f.sources, initial), text);
  f.refresh();
  const { session } = markdownFramedPeer(t, f, "named-mixed", "named-mixed");
  await session.ready;
  const hit = (await session.search(query)).hits.find((h) => !h.profile);
  assert(Buffer.byteLength(JSON.stringify(hit)) > MAX_REQUEST_BYTES);
  const actual = await session.original(hit);
  assert.equal(actual.text, text.replaceAll("\r\n", "\n"));
  assert.deepEqual(actual.from, { line: 3, ch: 0 });
  assert.equal(actual.to.ch, line.length);
  await session.close();
});

test("pinned mixed child resolves originals on the existing index", async (t) => {
  const f = setup(t);
  f.refresh();
  if (!supportedRuntime()) {
    assert.throws(() => startObservedNamedMixedFixture(f.root), /INCOMPATIBLE/u);
    return;
  }
  const session = startObservedNamedMixedFixture(f.root);
  const unchanged = readOnlyWitness(f);
  try {
    await session.ready;
    await checkTargets(session, f);
    await session.close();
    unchanged();
  } finally {
    session.revoke();
    await session.exited;
  }
});
