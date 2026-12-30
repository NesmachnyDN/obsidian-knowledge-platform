import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import {
  readFileSync,
  writeFileSync,
  renameSync,
  unlinkSync,
  symlinkSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fixture, initial, discardDerived, identities, q } from "./support/markdown-pilot.mjs";
import { pdfAuthority, pdfUnits, publishWire } from "./support/practical-pdf.mjs";
import { frozen } from "./check_docx_scale_peer.mjs";
import {
  checkedDocxScaleFrame,
  DOCX_SCALE_PROFILE,
  DOCX_STORAGE_BYTES,
} from "../core/docx-scale-evidence.mjs";
import { DOCX_PARTIAL_REASONS } from "../core/docx-evidence.mjs";
import {
  readAdmittedNamedCandidates,
  readPracticalView,
  persistentPracticalView,
} from "../core/fixture-lifecycle.mjs";
import { bindSelectedNamedReads, observeNamed } from "../tools/markdown-inventory.mjs";
import {
  evidenceReference,
  checkedReference,
  markdownReference,
} from "../core/original-reference.mjs";
import { sourceDigest } from "../core/source-primitives.mjs";
import {
  BATCHED_PDF_PROFILE,
  DOCX_PROFILE,
  MD_SCALE_PROFILE,
} from "../core/extraction-profile.mjs";
import {
  openPracticalNamedReader,
  refreshPracticalNamedMixed,
  refreshSelectedPracticalMixed,
} from "../tools/internal/candidate-named-mixed.mjs";
import { executePracticalMixedMaintenance } from "../tools/internal/markdown-maintenance-operation.mjs";
import {
  bindNamedPilotAuthority,
  bindNamedPilotAuthorityAsync,
} from "../tools/internal/named-pilot-authority.mjs";
import {
  CANDIDATE_MIXED_COORDINATES,
  PRACTICAL_COORDINATES,
  PERF_STORAGE_ENVELOPE,
  bindPracticalEnvelope,
  corpusByteLimit,
} from "../core/source-coordinates.mjs";

import { saveCatalog } from "../tools/internal/markdown-catalog.mjs";

function generateBinaryGold(pdf, doc, frame) {
  execFileSync(
    "/usr/bin/python3",
    [
      "-B",
      "-c",
      `
from pathlib import Path
import json, sys
from tests.p1b_pdf_fixtures import fixtures
from tests.docx_scale_fixtures import fixture
from tests.check_docx_scale import check_gold
from worker.docx_scale import extract_scale
pdf, doc, frame = map(Path, sys.argv[1:])
pdf.write_bytes(fixtures()["columns-v2.pdf"])
raw = fixture("small")
doc.write_bytes(raw)
result = extract_scale(raw)
check_gold(raw, "small", result)
frame.write_text(json.dumps(result,ensure_ascii=False,separators=(",",":")))
`,
      pdf,
      doc,
      frame,
    ],
    { stdio: "inherit" },
  );
}

test("named v8 owner publishes and resolves exact late lines, page and structural originals", async (t) => {
  const f = fixture(t);
  const pdf = join(f.sources, "columns.pdf"),
    doc = join(f.sources, "small.docx");
  const prefix = "---\nflag: true\n---\n" + ("x".repeat(75) + "\n").repeat(1100);
  const late = "Late REQ-17";
  writeFileSync(join(f.sources, initial), prefix + late + "\n" + late);
  const frame = join(f.root, "small-frame.json");
  generateBinaryGold(pdf, doc, frame);
  let conversions = 0;
  const adapters = {
    async batchedPdfExtractor(path, revision, sink) {
      assert.equal(path, pdf);
      assert.equal(revision, pdfAuthority.sha256);
      assert.equal(sourceDigest(readFileSync(path)), revision);
      await assert.rejects(refreshPracticalNamedMixed(f.root, adapters), /busy/);
      conversions++;
      return publishWire(revision, sink, pdfUnits);
    },
    docxExtractor(path, revision) {
      assert.equal(path, doc);
      assert.equal(revision, frozen.small.sha256);
      conversions++;
      assert.equal(sourceDigest(readFileSync(path)), revision);
      return checkedDocxScaleFrame(readFileSync(frame), revision);
    },
  };
  const refresh = (move) => refreshPracticalNamedMixed(f.root, adapters, move);
  await assert.rejects(refresh(), /unrecognized-index/);
  discardDerived(f);
  assert.equal((await refresh()).changes.processed, 3);
  assert.equal((await refresh()).changes.unchanged, 3);
  assert.equal(conversions, 2);
  const authority = bindNamedPilotAuthority(f.root, undefined, PRACTICAL_COORDINATES);
  const reader = openPracticalNamedReader(f.root, authority.token);
  t.after(reader.close);
  const request = q("Late", { key: "flag", type: "boolean", value: true });
  const strict = reader.search(request);
  assert.equal(strict.summary.freshness.current, 3);
  assert.equal(strict.summary.outcomes.partial, 2);
  const [a, b] = strict.hits;
  assert.deepEqual(
    [a.id, a.line, a.start, a.end, a.profile],
    ["h1101", 1104, prefix.length, prefix.length + late.length, MD_SCALE_PROFILE],
  );
  assert.equal(b.id, "h1102");
  const refs = strict.hits.map(evidenceReference);
  assert.deepEqual(reader.resolve(refs[1]).original.from, { line: 1104, ch: 0 });
  assert.deepEqual(reader.search(request, "verified"), {
    basis: "verified-index-candidates",
    corpusFreshness: "unverified",
    completeWithinPlan: false,
    hits: strict.hits,
    withheld: 0,
  });
  const [page] = reader.search(q("PAGE-TWO-42"), "verified").hits;
  assert.equal(reader.resolve(evidenceReference(page)).original.locator.page, 2);
  const [struct] = reader.search(q("REPEAT-DOCX-142"), "verified").hits;
  const original = reader.resolve(evidenceReference(struct)).original;
  assert.deepEqual(original, {
    path: "small.docx",
    profile: struct.profile,
    label: struct.label,
    locator: struct.locator,
    excerpt: struct.excerpt,
  });
  const gold = JSON.parse(readFileSync(frame)).units.find((unit) => unit.id === struct.id);
  assert.deepEqual(
    [original.locator, original.label, original.excerpt],
    [gold.locator, gold.label, gold.excerpt],
  );
  const wrong = openPracticalNamedReader(f.root);
  assert.throws(
    () =>
      wrong.resolve({ ...evidenceReference(struct), excerpt: "z".repeat(struct.locator.endChar) }),
    /invalid-evidence-reference/,
  );
  const candidates = readAdmittedNamedCandidates(
    f.db,
    "public",
    PRACTICAL_COORDINATES,
    authority.sources,
  );
  const selected = bindSelectedNamedReads(f.sources, PRACTICAL_COORDINATES);
  let digests = 0;
  const binaryRead = () => assert.fail("binary selected read must stream the digest");
  binaryRead.digest = (key) => {
    assert.equal(key, "small.docx");
    digests++;
    return selected.read.digest(key);
  };
  try {
    assert.equal(
      candidates.search(q("REPEAT-DOCX-142"), binaryRead, selected.verify).hits.length,
      3,
    );
    assert.equal(digests, 1);
  } finally {
    candidates.close();
  }
  writeFileSync(join(f.sources, initial), "changed");
  assert.equal(reader.search(request, "verified").withheld, 2);
  assert.equal(reader.search(request).summary.freshness.stale, 1);
  assert.throws(() => reader.resolve(refs[0]), /evidence-unavailable/);
  assert.equal(
    (
      await executePracticalMixedMaintenance(
        f.root,
        { op: "selected", paths: [initial], token: authority.token },
        adapters,
      )
    ).result.changes.processed,
    1,
  );
  const retained = openPracticalNamedReader(f.root);
  renameSync(pdf, join(f.sources, "renamed.pdf"));
  assert.equal(retained.search(q("PAGE-TWO-42"), "verified").withheld, 1);
  assert.equal((await refresh({ from: "columns.pdf", to: "renamed.pdf" })).changes.moved, 1);
  assert.throws(() => retained.resolve(evidenceReference(page)), /REVOKED|evidence-unavailable/);
  assert.throws(() => openPracticalNamedReader(f.root, authority.token), /REVOKED/);
  authority.close();
  const moved = openPracticalNamedReader(f.root);
  t.after(moved.close);
  assert.equal(moved.resolve(evidenceReference(page)).original.path, "renamed.pdf");
  unlinkSync(doc);
  assert.equal(moved.search(q("REPEAT-DOCX-142"), "verified").withheld, 3);
  assert.equal((await refresh()).changes.removed, 1);
  assert.equal(conversions, 2);

  // A peer can corrupt an unrelated binary row after the reader bound its proof.
  const peer = new DatabaseSync(f.db);
  try {
    peer.exec("UPDATE evidence SET locator=locator||char(0) WHERE unit='p1l1'");
    assert.throws(() => moved.search(q("changed"), "verified"));
    assert.throws(() => openPracticalNamedReader(f.root));
  } finally {
    peer.close();
  }
});

test("named v8 frontmatter and unchanged-original disclosure agree on physical lines", async (t) => {
  const flag = { key: "flag", type: "boolean", value: true };
  const control = "---\nflag: true\n---";
  const cases = [
    ["LF control", control + "\n", "Search marker", 4, [flag]],
    ["true EOF", control, "", 0, [flag]],
    ["empty header", "---\n---\r", "Body marker", 3, []],
    [
      "CR and Unicode body",
      "\uFEFF---\r\nflag: true\r\n# comment\r---\r",
      "Body 😀\u2028---\u2029marker",
      5,
      [flag],
    ],
    ["malformed header", "---\nflag: [\n---\r\n", "Body marker", 4, [], "malformed-frontmatter"],
  ];
  for (const [first, second, name] of [
    ["\u2028", "\u2029", "LS"],
    ["\u2029", "\u2028", "PS"],
  ]) {
    cases.push([
      name + " false EOF",
      control + first + "Search marker",
      "",
      0,
      [],
      "unclosed-frontmatter",
    ]);
    const value = `a${first}---${second}Search marker\n`;
    cases.push([
      name + " inside scalar",
      `---\nnote: |\n  ${value}flag: true\n---\n`,
      "Body marker",
      6,
      [{ key: "note", type: "string", value }, flag],
    ]);
  }
  for (const [name, prefix, excerpt, line, properties, reason] of cases) {
    await t.test(name, async (t) => {
      const f = fixture(t);
      discardDerived(f);
      const path = join(f.sources, initial);
      const raw = Buffer.from(prefix + excerpt);
      writeFileSync(path, raw);
      assert.equal((await refreshPracticalNamedMixed(f.root)).changes.processed, 1);
      assert.equal((await refreshPracticalNamedMixed(f.root)).changes.unchanged, 1);
      const sourceId = identities(f).get(initial);
      const revision = sourceDigest(raw);
      const outcome = reason ? "partial" : "complete";
      const unit = excerpt
        ? { id: "h1", start: Buffer.byteLength(prefix), end: raw.length, line, excerpt }
        : null;
      const view = readPracticalView(f.db, "public");
      try {
        const detail = view.describe(sourceId);
        assert.equal(detail.revision, revision);
        assert.equal(detail.outcome, outcome);
        assert.equal(detail.reason, reason);
        assert.deepEqual(detail.properties, properties);
        assert.deepEqual(detail.units, unit ? [unit] : []);
      } finally {
        view.close();
      }

      const reader = openPracticalNamedReader(f.root);
      t.after(reader.close);
      const hit = unit && {
        sourceId,
        sourcePath: initial,
        revision,
        profile: MD_SCALE_PROFILE,
        ...unit,
      };
      const references = [];
      for (const term of ["Search", "Body", "flag"]) {
        for (const predicate of [null, flag, { ...flag, value: false }]) {
          const eligible =
            excerpt.startsWith(term) && (!predicate || properties.includes(predicate));
          const expected = eligible ? [hit] : [];
          const request = q(term, predicate);
          const strict = reader.search(request);
          assert.equal(strict.summary.freshness.current, 1);
          assert.equal(strict.summary.outcomes[outcome], 1);
          assert.equal(strict.summary.completeWithinPlan, !reason);
          assert.deepEqual(strict.hits, expected);
          const verified = reader.search(request, "verified");
          assert.deepEqual(verified.hits, expected);
          assert.equal(verified.withheld, 0);
          references.push(...verified.hits.map(evidenceReference));
        }
      }
      reader.close();
      const fresh = openPracticalNamedReader(f.root);
      t.after(fresh.close);
      for (const ref of references) {
        const resolved = fresh.resolve(ref);
        assert.deepEqual(resolved.hit, hit);
        assert.equal(raw.subarray(ref.start, ref.end).toString(), excerpt);
        assert.deepEqual(resolved.original, {
          path: initial,
          profile: MD_SCALE_PROFILE,
          text: raw.toString().replace(/\r\n|\r/gu, "\n"),
          from: { line: line - 1, ch: 0 },
          to: { line: line - 1, ch: excerpt.length },
        });
      }
      assert.deepEqual(readFileSync(path), raw);
    });
  }
});

test("maximum-shape DOCX references stay compact and a fresh owner resolves canonical text", async (t) => {
  const f = fixture(t);
  discardDerived(f);
  const original = join(f.sources, "maximum.docx");
  const raw = Buffer.from("synthetic original for controlled DOCX adapter");
  writeFileSync(original, raw);
  const revision = sourceDigest(raw);
  const excerpt = "anchor " + " ".repeat(DOCX_STORAGE_BYTES.body - 7);
  const locator = {
    kind: "docx-structure",
    part: '"'.repeat(251) + ".xml",
    path: Array(61).fill(99999),
    startChar: 0,
    endChar: excerpt.length,
    cellRange: [99999, 100000, 127, 128],
  };
  const id = locator.part + ":" + locator.path.join(".");
  const unit = { id, locator, label: "furniture", excerpt };
  await refreshPracticalNamedMixed(f.root, {
    docxExtractor(path, digest) {
      assert.deepEqual([path, digest], [original, revision]);
      return {
        profile: DOCX_SCALE_PROFILE,
        revision,
        outcome: "partial",
        reasons: DOCX_PARTIAL_REASONS.filter(
          (reason) => reason !== "empty-content-unverified",
        ).sort(),
        properties: [],
        units: [unit],
      };
    },
  });
  const reader = openPracticalNamedReader(f.root);
  const [hit] = reader.search(q("anchor"), "verified").hits;
  reader.close();
  assert.equal(Buffer.byteLength(hit.excerpt), DOCX_STORAGE_BYTES.body);
  assert.equal(hit.excerpt, excerpt);
  const ref = evidenceReference(hit);
  assert.deepEqual(ref, {
    sourceId: hit.sourceId,
    revision,
    id,
    profile: DOCX_SCALE_PROFILE,
    locator,
  });
  assert.deepEqual(evidenceReference({ ...hit, excerpt: "short", label: "changed" }), ref);
  assert.notEqual(ref.locator.path, hit.locator.path);
  assert.notEqual(ref.locator.cellRange, hit.locator.cellRange);
  assert(Buffer.byteLength(JSON.stringify(ref)) < 3072);
  assert.deepEqual(checkedReference(ref, PRACTICAL_COORDINATES), ref);
  assert.throws(
    () => checkedReference(ref, CANDIDATE_MIXED_COORDINATES),
    /invalid-evidence-reference/,
  );

  let accesses = 0;
  const unexpectedAccess = () => {
    accesses++;
    throw Error("unexpected-access");
  };
  assert.deepEqual(
    evidenceReference(
      Object.defineProperties(
        { ...hit },
        {
          label: { get: unexpectedAccess },
          excerpt: { get: unexpectedAccess },
        },
      ),
    ),
    ref,
  );
  const sparse = [...locator.path];
  delete sparse[1];
  for (const bad of [
    { ...ref, label: unit.label, excerpt },
    { ...ref, label: unit.label },
    { sourceId: ref.sourceId, revision, id, profile: ref.profile },
    { ...ref, sourceId: "bad" },
    { ...ref, id: "x".repeat(DOCX_STORAGE_BYTES.unit + 1) },
    { ...ref, profile: DOCX_PROFILE },
    { ...ref, revision: "bad" },
    { ...ref, locator: { ...locator, path: sparse } },
    { ...ref, locator: { ...locator, path: [99998, ...locator.path.slice(1)] } },
    { ...ref, locator: { ...locator, cellRange: [99999, 100000, 128, 128] } },
    { ...ref, locator: Object.assign(Object.create(null), locator) },
    { ...ref, locator: { ...locator, toJSON: unexpectedAccess } },
    { ...ref, toJSON: unexpectedAccess },
    { ...ref, [Symbol("extra")]: true },
    Object.defineProperty({ ...ref }, "hidden", { value: true }),
    Object.defineProperty({ ...ref }, "id", { get: unexpectedAccess }),
    Object.defineProperty({ ...ref }, "profile", { get: unexpectedAccess }),
    Object.assign(Object.create(null), ref),
    Object.create(ref),
  ]) {
    assert.throws(() => checkedReference(bad, PRACTICAL_COORDINATES), /invalid-evidence-reference/);
  }
  assert.equal(accesses, 0);

  const fresh = openPracticalNamedReader(f.root);
  try {
    const resolved = fresh.resolve(ref);
    assert.deepEqual(resolved.hit, hit);
    assert.deepEqual(resolved.original, {
      path: "maximum.docx",
      profile: DOCX_SCALE_PROFILE,
      locator,
      label: unit.label,
      excerpt,
    });
  } finally {
    fresh.close();
  }
  for (const bad of [
    { ...ref, revision: "b".repeat(64) },
    { ...ref, sourceId: "00000000-0000-4000-8000-000000000000" },
    { ...ref, locator: { ...locator, endChar: locator.endChar - 1 } },
    {
      ...ref,
      id: locator.part + ":" + [99998, ...locator.path.slice(1)].join("."),
      locator: { ...locator, path: [99998, ...locator.path.slice(1)] },
    },
  ]) {
    const fresh = openPracticalNamedReader(f.root);
    assert.throws(() => fresh.resolve(bad), /evidence-unavailable/);
    fresh.close();
  }
  const peer = new DatabaseSync(f.db);
  try {
    peer.prepare("UPDATE source SET detail='{}' WHERE path_key=?").run(initial);
    assert.throws(() => openPracticalNamedReader(f.root));
  } finally {
    peer.close();
  }
});

test("cancelled PDF releases the claim, selected retry publishes deterministic failure", async (t) => {
  const f = fixture(t);
  discardDerived(f);
  await refreshPracticalNamedMixed(f.root);
  writeFileSync(join(f.sources, "test.pdf"), "synthetic");
  const abort = new AbortController();
  const adapter = {
    batchedPdfExtractor(_path, rev, sink) {
      const receipt = publishWire(rev, sink, pdfUnits);
      abort.abort();
      return receipt;
    },
  };
  await assert.rejects(
    refreshPracticalNamedMixed(f.root, adapter, undefined, abort.signal),
    /abort/i,
  );
  const refreshed = await refreshSelectedPracticalMixed(f.root, ["test.pdf"], {
    batchedPdfExtractor: (_path, rev, sink) => publishWire(rev, sink, pdfUnits, "failed"),
  });
  assert.equal(refreshed.changes.processed, 1);
  const reader = openPracticalNamedReader(f.root);
  const result = reader.search(q("PAGE-TWO-42"));
  assert.equal(result.summary.outcomes.failed, 1);
  assert.deepEqual(result.hits, []);
  const peer = new DatabaseSync(f.db);
  peer.exec("UPDATE source SET scope='restricted'");
  peer.close();
  assert.throws(() => reader.search(q("foo"), "verified"), /REVOKED|evidence-unavailable/);
});

test("practical owner publication fence rolls back prepared Markdown evidence and permits retry", async (t) => {
  const f = fixture(t);
  discardDerived(f);
  const bytes = Buffer.from("late publication marker");
  const id = "11111111-1111-4111-8111-111111111111";
  let reject = true;
  const prepared = [];
  const view = persistentPracticalView(f.db, "restricted", {
    create: true,
    verifyWrite(paths) {
      if (paths === undefined) return;
      prepared.push(paths);
      if (reject) throw Error("synthetic-publication-revoked");
    },
  });
  try {
    const { generation } = view.stage(id, sourceDigest(bytes), MD_SCALE_PROFILE, initial);
    const read = (key) => {
      assert.equal(key, initial);
      return bytes;
    };
    await assert.rejects(view.replace(id, generation, read), /synthetic-publication-revoked/);
    const peer = new DatabaseSync(f.db, { readOnly: true });
    try {
      assert.equal(peer.prepare("SELECT count(*) AS total FROM evidence").get().total, 0);
      assert.deepEqual(
        { ...peer.prepare("SELECT outcome, detail FROM source WHERE id=?").get(id) },
        { outcome: "pending", detail: "{}" },
      );
      reject = false;
      assert.equal(await view.replace(id, generation, read), true);
      assert.equal(peer.prepare("SELECT count(*) AS total FROM evidence").get().total, 1);
      assert.deepEqual(prepared, [[initial], [initial]]);
    } finally {
      peer.close();
    }
  } finally {
    view.close();
  }
});

test("guarded candidate ranking verifies repeated Markdown once and refuses peer changes before disclosure", async (t) => {
  const f = fixture(t);
  discardDerived(f);
  const bytes = Buffer.from("one hit\none hit");
  writeFileSync(join(f.sources, initial), bytes);
  await refreshPracticalNamedMixed(f.root);
  const authority = bindNamedPilotAuthority(f.root, undefined, PRACTICAL_COORDINATES);
  const view = readAdmittedNamedCandidates(
    f.db,
    "public",
    PRACTICAL_COORDINATES,
    authority.sources,
  );
  const selected = bindSelectedNamedReads(f.sources, PRACTICAL_COORDINATES);
  let count = 0;
  const read = (key, max) => {
    count++;
    assert.equal(key, initial);
    return selected.read(key, max);
  };
  const { hits } = view.search(q("hit"), read, selected.verify);
  assert.equal(count, 1);
  assert.equal(hits.length, 2);
  const ref = evidenceReference(hits[0]);
  assert.throws(
    () => checkedReference(ref, CANDIDATE_MIXED_COORDINATES),
    /invalid-evidence-reference/,
  );
  const legacy = markdownReference(hits[0]);
  assert.deepEqual(checkedReference(legacy, CANDIDATE_MIXED_COORDINATES), legacy);
  assert.throws(
    () => checkedReference(legacy, PRACTICAL_COORDINATES),
    /invalid-evidence-reference/,
  );
  for (const bad of [
    { ...ref, id: "h16385" },
    { ...ref, line: 0 },
    { ...ref, end: 1048577 },
  ])
    assert.throws(() => checkedReference(bad, PRACTICAL_COORDINATES), /invalid-evidence-reference/);
  const peer = new DatabaseSync(f.db);
  try {
    assert.throws(
      () => view.search(q("hit"), read, () => peer.exec("PRAGMA user_version=7")),
      /evidence-unavailable/,
    );
    assert.throws(() => openPracticalNamedReader(f.root), /unrecognized-index/);
  } finally {
    peer.close();
    view.close();
    authority.close();
  }
});

test("replaced binary original during adapter retirement cannot publish under the captured revision", async (t) => {
  const f = fixture(t);
  discardDerived(f);
  const path = join(f.sources, "race.pdf");
  writeFileSync(path, "before");
  await assert.rejects(
    refreshPracticalNamedMixed(f.root, {
      batchedPdfExtractor(admitted, revision, sink) {
        assert.equal(admitted, path);
        const receipt = publishWire(revision, sink, pdfUnits);
        writeFileSync(path, "after!");
        return receipt;
      },
    }),
    /fixture-inventory-changed/,
  );
  const reader = openPracticalNamedReader(f.root);
  assert.deepEqual(reader.search(q("PAGE-TWO-42"), "verified").hits, []);
  reader.close();
  assert.equal(
    (
      await refreshPracticalNamedMixed(f.root, {
        batchedPdfExtractor: (_path, rev, sink) => publishWire(rev, sink, pdfUnits),
      })
    ).changes.processed,
    2,
  );
});

test("the measurement owner binds its marked catalogue, token and both maintenance paths", async (t) => {
  const f = fixture(t),
    mode = PERF_STORAGE_ENVELOPE;
  const coordinates = PRACTICAL_COORDINATES;
  const bind = (expected, selector = mode) =>
    bindNamedPilotAuthority(f.root, expected, coordinates, selector);
  const refresh = (expected) =>
    refreshPracticalNamedMixed(f.root, undefined, undefined, undefined, mode, expected);
  const selected = (expected) =>
    refreshSelectedPracticalMixed(f.root, [initial], undefined, undefined, mode, expected);
  const read = (expected) => openPracticalNamedReader(f.root, expected, mode);
  assert.throws(() => bind(undefined), /invalid-markdown-catalog/);
  assert.equal(observeNamed(f.sources, coordinates).corpusBytes, 256 * 1024 ** 2);
  discardDerived(f);
  saveCatalog(f.catalog, [], coordinates, mode);
  await assert.rejects(refreshPracticalNamedMixed(f.root), /invalid-markdown-catalog/);
  assert.equal((await refresh()).changes.processed, 1);
  const authority = bind();
  t.after(authority.close);
  const { token } = authority;
  const asyncAuthority = await bindNamedPilotAuthorityAsync(f.root, token, coordinates, mode);
  asyncAuthority.close();
  assert.throws(() => observeNamed(f.sources, coordinates, mode), /invalid-corpus-envelope/);
  assert.throws(
    () => observeNamed(f.sources, coordinates, bindPracticalEnvelope(f.db, "public", mode)),
    /invalid-corpus-envelope/,
  );
  assert.throws(() => bind(token, "unknown"), /invalid-corpus-envelope/);
  assert.throws(() => bind("f".repeat(64)), /REVOKED/);
  assert.throws(
    () => bindNamedPilotAuthority(f.root, token, CANDIDATE_MIXED_COORDINATES, mode),
    /invalid-corpus-envelope/,
  );
  assert.throws(() => openPracticalNamedReader(f.root, token), /invalid-markdown-catalog/);
  assert.throws(() => read(undefined), /REVOKED/);
  await assert.rejects(refresh(undefined), /REVOKED/);
  await assert.rejects(selected("f".repeat(64)), /REVOKED/);
  const reader = read(token);
  t.after(reader.close);
  const verifyAccounting = () => {
    const observed = observeNamed(
      f.sources,
      coordinates,
      bindPracticalEnvelope(f.sources, "public", mode),
    );
    const total = [...observed.files.values()].reduce(
      (sum, { stat }) => sum + Number(stat.size),
      0,
    );
    assert.equal(observed.corpusBytes, 2304 * 1024 ** 2);
    assert.equal(observed.bytes, total);
    const db = new DatabaseSync(f.db, { readOnly: true });
    try {
      assert.equal(db.prepare("SELECT sum(bytes) AS total FROM source").get().total, total);
    } finally {
      db.close();
    }
  };
  verifyAccounting();
  const strict = reader.search(q("REQ-17"));
  assert.equal(strict.hits.length, 1);
  assert.deepEqual(reader.resolve(evidenceReference(strict.hits[0])).hit, strict.hits[0]);
  const unsafe = join(f.sources, "unselected.md");
  symlinkSync(join(f.sources, initial), unsafe);
  assert.deepEqual(reader.search(q("REQ-17"), "verified").hits, strict.hits);
  await assert.rejects(selected(token), /invalid-markdown-entry/);
  assert.throws(() => reader.search(q("REQ-17")), /invalid-markdown-entry/);
  unlinkSync(unsafe);
  writeFileSync(join(f.sources, initial), "updated synthetic text");
  assert.equal((await selected(token)).status, "updated");
  verifyAccounting();
  const nextPath = join(f.sources, "added.md");
  writeFileSync(nextPath, "new synthetic evidence");
  assert.equal((await refresh(token)).changes.processed, 1);
  assert.throws(() => read(token), /REVOKED/);
  verifyAccounting();
  const next = bind();
  try {
    const current = read(next.token);
    try {
      assert.equal(current.search(q("synthetic")).hits.length, 2);
    } finally {
      current.close();
    }
  } finally {
    next.close();
  }
});

test("restricted practical core retains 32 MiB and denies binary adapters and persisted binary rows", (t) => {
  const f = fixture(t);
  const file = join(f.root, "restricted.sqlite");
  const id = "11111111-1111-4111-8111-111111111111";
  const revision = sourceDigest(Buffer.from("synthetic bytes"));
  const reject = () => assert.fail("binary adapter must not execute");
  assert.equal(corpusByteLimit(PRACTICAL_COORDINATES, "restricted"), 32 * 1024 ** 2);
  assert.equal(corpusByteLimit(PRACTICAL_COORDINATES, "public"), 256 * 1024 ** 2);
  for (const adapters of [{ pdfExtractor: reject }, { docxExtractor: reject }]) {
    assert.throws(
      () => persistentPracticalView(file, "restricted", { create: true, ...adapters }),
      /unavailable-extraction-profile/,
    );
    assert.equal(existsSync(file), false);
  }
  const writer = persistentPracticalView(file, "public", { create: true, pdfExtractor: reject });
  try {
    assert.equal(
      writer.stage(id, revision, BATCHED_PDF_PROFILE, "admitted.pdf").outcome,
      "pending",
    );
  } finally {
    writer.close();
  }
  const peer = new DatabaseSync(file);
  try {
    peer.exec("UPDATE source SET scope='restricted'");
  } finally {
    peer.close();
  }
  assert.throws(() => readPracticalView(file, "restricted"), /invalid-markdown-index/);
  assert.throws(() => persistentPracticalView(file, "restricted"), /invalid-markdown-index/);
});

test("the fixed measurement grant rejects unknown selectors, foreign paths and scope", (t) => {
  const f = fixture(t);
  const file = join(f.root, "selected.sqlite");
  for (const bad of ["unknown", 2304, null])
    assert.throws(() => bindPracticalEnvelope(file, "public", bad), /invalid-corpus-envelope/);
  assert.throws(
    () => bindPracticalEnvelope(file, "restricted", PERF_STORAGE_ENVELOPE),
    /invalid-corpus-envelope/,
  );
  assert.throws(
    () => corpusByteLimit(CANDIDATE_MIXED_COORDINATES, "public", PERF_STORAGE_ENVELOPE),
    /invalid-corpus-envelope/,
  );
  const envelope = bindPracticalEnvelope(file, "public", PERF_STORAGE_ENVELOPE);
  assert.throws(
    () => persistentPracticalView(file, "public", { create: true, envelope: {} }),
    /invalid-corpus-envelope/,
  );
  assert.throws(
    () => persistentPracticalView(file, "restricted", { create: true, envelope }),
    /invalid-corpus-envelope/,
  );
  assert.throws(
    () => readPracticalView(file + ".sqlite", "public", envelope),
    /invalid-corpus-envelope/,
  );
  assert.equal(existsSync(file), false);
});
