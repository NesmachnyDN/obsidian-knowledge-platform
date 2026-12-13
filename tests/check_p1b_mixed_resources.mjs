// Fixed public hosted mixed corpus, never an actual Vault or UI acceptance.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";

import { DOCX_PROFILE, MD_PROFILE, PDF_PROFILE } from "../core/extraction-profile.mjs";
import { persistentFixtureView } from "../core/fixture-lifecycle.mjs";
import { checkedRead, isFixtureId, sourceDigest } from "../core/lexical.mjs";
import { supportedRuntime } from "../tools/fixture-child-protocol.mjs";
import { fixtureReader } from "../tools/fixture-search.mjs";
import { gold } from "./support/p1a-oracle.mjs";
import {
  startResourceTrial,
  checkGold,
  warmQueries,
  coldCli,
  updateAndDelete,
} from "./support/p1-resource-measure.mjs";
import { nativePdfExtractor, checkPdfAnchors } from "./support-pdf-mixed.mjs";
import { docxExtractor, checkDocxFixture } from "./support-docx-mixed.mjs";

function pinned(path, digest) {
  const raw = readFileSync(path);
  assert.equal(sourceDigest(raw), digest);
  return JSON.parse(raw);
}
const authority = pinned(
  "tests/fixtures/p1b-mixed/authority.json",
  "8ffa82bff13b77a2d5ba8bd93790148109225bb19297e96f8abebf7cffb50079",
);
const pdf = pinned(
  "tests/fixtures/p1b-pdf/authority.json",
  "d5a633858b5c03e4f607c165e36a43e53a36863a58d7af278e5ddce8bba41bb1",
).documents;
const cases = pinned("tests/fixtures/p1a/oracle.json", authority.md_oracle_sha256).cases.filter(
  (row) => row[1] === "public",
);
assert.deepEqual(
  cases,
  gold("oracle").cases.filter((row) => row[1] === "public"),
);
const binary = new Map(authority.binary.map((entry) => [entry.id, entry]));
const scope = "public";
const noRead = () => assert.fail("unexpected source read");

function profileOf(id) {
  const name = binary.get(id)?.name;
  return name ? (name.endsWith(".pdf") ? PDF_PROFILE : DOCX_PROFILE) : MD_PROFILE;
}

function bindInputs(root, mdIds, size) {
  const md = fixtureReader(root);
  const mdSet = new Set(mdIds);
  assert.equal(mdIds.length, size - binary.size);
  assert.equal(new Set([...mdIds, ...binary.keys()]).size, size);
  const ids = [...mdIds, ...binary.keys()];
  assert(ids.every(isFixtureId));
  function read(id, maxBytes) {
    const entry = binary.get(id);
    if (!entry) {
      assert(mdSet.has(id));
      return md(id, maxBytes);
    }
    const file = join("/scratch/fixtures", entry.name);
    assert.equal(statSync(file).size, entry.bytes);
    assert(entry.bytes <= maxBytes);
    const raw = readFileSync(file);
    assert.equal(raw.length, entry.bytes);
    assert.equal(sourceDigest(raw), entry.sha256);
    return raw;
  }
  function verify() {
    const digest = createHash("sha256");
    let bytes = 0;
    const sources = [];
    for (const id of ids) {
      const ext = binary.get(id)?.name.split(".").at(-1) ?? "md";
      const raw = checkedRead(read, id);
      const revision = sourceDigest(raw);
      digest.update(id + "." + ext + "\0public\0" + revision + "\n");
      bytes += raw.length;
      sources.push({ id, pathKey: id, revision, profile: profileOf(id) });
    }
    assert.deepEqual(
      { sha256: digest.digest("hex"), bytes, markdown: mdIds.length },
      authority.corpora[size],
    );
    return { sources, excluded: 0 };
  }
  return { ids, read, verify };
}

function checkNative(view) {
  for (const entry of authority.binary) {
    if (entry.name.endsWith(".docx")) {
      checkDocxFixture(view, entry.id, entry.name);
    } else {
      const spec = pdf[entry.name];
      checkPdfAnchors(view, entry.id, spec);
      const desc = view.describe(entry.id);
      assert.equal(desc.outcome, entry.name === "blank-v2.pdf" ? "partial" : spec.outcome);
      if (entry.name === "blank-v2.pdf") assert.equal(desc.reason, "no-native-text-unverified");
      if (entry.name === "scan.pdf") assert.equal(desc.reason, "image-without-native-text");
      if (entry.name === "malformed.pdf") assert.equal(desc.reason, "native-extraction-failed");
    }
  }
  assert.deepEqual(
    view
      .search("REQ-EX-101")
      .map((hit) => hit.sourceId)
      .sort(),
    ["g90", "g95"],
  );
  assert.deepEqual(view.search("REQ-EX-101", { key: "kind", type: "string", value: "adr" }), []);
  assert.deepEqual(view.search("REQ-EX-1010"), []);
  assert.equal(view.describe("g03"), null);
  assert.equal(view.describe("b000043"), null);
}

function build(db, inputs, counts) {
  const pdfExtractor = (raw) => {
    counts.pdf++;
    return nativePdfExtractor(raw);
  };
  const docx = (raw) => {
    counts.docx++;
    return docxExtractor(raw);
  };
  const view = persistentFixtureView(db, scope, {
    create: true,
    pdfExtractor,
    docxExtractor: docx,
  });
  try {
    for (const id of inputs.ids) {
      const raw = checkedRead(inputs.read, id);
      const stage = view.stage(id, sourceDigest(raw), profileOf(id));
      assert.equal(
        view.replace(id, stage.generation, () => raw),
        true,
      );
      assert.equal(view.replace(id, stage.generation, noRead), false);
    }
    return view;
  } catch (e) {
    view.close();
    throw e;
  }
}
function damage(db) {
  const sql = new DatabaseSync(db);
  try {
    sql.exec("INSERT INTO lexical(lexical) VALUES('delete-all')");
  } finally {
    sql.close();
  }
}
function trial(root, ids, size, number) {
  const inputs = bindInputs(root, ids, size);
  const currentPlan = inputs.verify();
  const scratch = mkdtempSync(join(tmpdir(), "okp-mixed-resource-"));
  const db = join(scratch, "fixture.sqlite");
  const { timing, finish } = startResourceTrial(db);
  const counts = { pdf: 0, docx: 0 };
  let view;
  try {
    view = timing("build", () => build(db, inputs, counts));
    timing("gold", () => {
      checkGold(view, cases);
      checkNative(view);
    });
    const warmCases = [
      ...cases,
      ["COLUMN-LEFT-1", "public", "any", ["g91:p1l1"]],
      ["REQ-DOC-43", "public", "any", ["g96:word/document.xml:0.2"]],
      ["REQ-EX-1010", "public", "any", []],
    ];
    const warm = timing("warm", () => warmQueries(view, warmCases));
    timing("currentCoverage", () => {
      const report = view.current(currentPlan);
      assert.equal(report.summary.planned, size);
      assert.equal(report.summary.freshness.current, size);
      assert.equal(report.summary.unplanned, 0);
      assert.equal(report.summary.completeWithinPlan, false);
      for (const entry of authority.binary) {
        const status = report.sources.find((source) => source.id === entry.id);
        const desc = view.describe(entry.id);
        assert.equal(status.outcome, desc.outcome);
        if (desc.outcome === "complete") {
          assert.deepEqual(desc.reasons, []);
          assert(!Object.hasOwn(status, "reason") && !Object.hasOwn(status, "reasons"));
        } else {
          assert.deepEqual(status.reason ?? status.reasons, desc.reason ?? desc.reasons);
        }
      }
    });
    const currentWarm = timing("currentWarm", () =>
      warmQueries(
        {
          search(term, predicate) {
            const result = view.current(currentPlan, {
              term,
              predicate: predicate ?? null,
              limit: 20,
            });
            assert.equal(result.summary.freshness.current, size);
            return result.hits;
          },
        },
        warmCases,
      ),
    );
    view.close();
    view = undefined;
    timing("coldCliFirstQuery", () => coldCli(db, scope, cases[0]));
    timing("coldCurrentCli", () => coldCli(db, scope, cases[0], currentPlan));
    view = timing("open", () => persistentFixtureView(db, scope));
    const nativeBefore = authority.binary.map((e) => view.describe(e.id));
    updateAndDelete(view, root, scope, inputs.read, timing);
    timing("restore", () => {
      const id = "b000042";
      const raw = checkedRead(inputs.read, id);
      const stage = view.stage(id, sourceDigest(raw));
      assert.equal(view.replace(id, stage.generation, inputs.read), true);
    });
    timing("integrity", () => assert.equal(view.integrity(), true));
    timing("damage", () => damage(db));
    assert.deepEqual(view.search("REQ-DOC-43"), []);
    assert.throws(() => view.integrity());
    timing("repair", () => assert.equal(view.repair(), true));
    timing("repairedGold", () => {
      checkGold(view, cases);
      checkNative(view);
    });
    assert.deepEqual(
      authority.binary.map((e) => view.describe(e.id)),
      nativeBefore,
    );
    assert.deepEqual(counts, { pdf: 5, docx: 2 });
    assert.equal(view.integrity(), true);
    const sql = new DatabaseSync(db, { readOnly: true });
    try {
      assert.equal(sql.prepare("SELECT count(*) AS n FROM source").get().n, size);
      assert.equal(
        sql
          .prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='lexical' AND type='table'")
          .get().n,
        1,
      );
    } finally {
      sql.close();
    }
    view.close();
    view = undefined;
    const receipt = finish(inputs.verify);
    console.log(
      "MIXED_RESOURCE_TRIAL",
      JSON.stringify({
        size,
        number,
        admitted: size,
        markdown: size - 7,
        conversions: counts,
        judgments: cases.length,
        ...receipt,
        warm,
        currentWarm,
      }),
    );
  } finally {
    view?.close();
    rmSync(scratch, { recursive: true, force: true });
  }
}

const [root, plan, sizeText, numberText] = process.argv.slice(2);
assert(supportedRuntime());
assert.equal(process.cwd(), "/src");
assert.equal(process.getuid(), 65532);
const size = Number(sizeText),
  number = Number(numberText);
assert([100, 1000, 10000].includes(size));
assert([1, 2, 3].includes(number));
trial(root, JSON.parse(readFileSync(plan)), size, number);
