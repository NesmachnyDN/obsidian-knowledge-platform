// Test-only exact 100-source witness. Adapters are supplied by the caller;
// no native execution is reachable from this helper by default.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { persistentNamedMixedView } from "../../core/fixture-lifecycle.mjs";
import { DOCX_PROFILE, PDF_PROFILE } from "../../core/extraction-profile.mjs";
import { evidenceReference } from "../../core/original-resolver.mjs";
import { MIXED_COORDINATES } from "../../core/source-coordinates.mjs";
import { saveCatalog } from "../../tools/internal/markdown-catalog.mjs";
import {
  refreshNamedMixedPilot,
  resolveNamedMixedPilot,
  searchNamedMixedPilot,
} from "../../tools/markdown-pilot.mjs";
import { collectExpected, checkQueries } from "./named-mixed-representative.mjs";
import { resourceId } from "./named-mixed-resource.mjs";

const digest = (raw) => createHash("sha256").update(raw).digest("hex");
function frozen(name, pin) {
  const raw = readFileSync(new URL("../fixtures/p1b-binary-load/" + name, import.meta.url));
  assert.equal(digest(raw), pin);
  return JSON.parse(raw);
}
export function binaryAuthority() {
  return frozen(
    "native100.json",
    "fbc0c9e01fda94ea4a478871980874f585af6818e696f287f3c4ea19c4c3e83c",
  );
}

const summary = {
  basis: "trusted-named-mixed-plan",
  planned: 100,
  excluded: 0,
  unplanned: 0,
  outcomes: { pending: 0, complete: 90, partial: 9, empty: 1, failed: 0, unsupported: 0 },
  freshness: { current: 100, stale: 0, unverified: 0 },
  completeWithinPlan: false,
};

function materialize(sources) {
  execFileSync(
    "/usr/bin/python3",
    [
      "-B",
      "-c",
      "import os,sys; from pathlib import Path; from tests.p1b_binary_load_fixtures import materialize_load; os.umask(0o077); materialize_load(Path(sys.argv[1]),100)",
      sources,
    ],
    { timeout: 30000, maxBuffer: 65536 },
  );
}

function verifyInputs(sources, admitted) {
  const authority = frozen(
    "authority.json",
    "e04f1d5fba2d6b70731d3bc7c600a2cbeb84d22f6ecb3ed68f3e0ad47bdcbb44",
  );
  const names = readdirSync(sources).sort();
  const hash = createHash("sha256"),
    counts = { md: 0, pdf: 0, docx: 0 };
  let bytes = 0;
  for (const name of names) {
    const file = join(sources, name),
      stat = lstatSync(file);
    assert(stat.isFile() && stat.nlink === 1);
    const raw = readFileSync(file),
      sha256 = digest(raw),
      kind = name.split(".").at(-1);
    assert(Object.hasOwn(counts, kind));
    if (kind !== "md") assert.deepEqual({ bytes: raw.length, sha256 }, admitted[name]);
    counts[kind]++;
    bytes += raw.length;
    hash.update(name + "\0public\0" + sha256 + "\n");
  }
  assert.deepEqual({ sha256: hash.digest("hex"), bytes, ...counts }, authority.corpora["100"]);
  return names;
}

function checkBinaryHit(hit, name, revision, sourceId) {
  const match = /^load-(pdf|docx)-(\d{6})\.(?:pdf|docx)$/u.exec(name);
  assert(match);
  const [, kind, digits] = match,
    index = Number(digits);
  const term = "LOAD-" + kind.toUpperCase() + "-" + digits;
  assert.equal(hit.sourceId, sourceId);
  assert.equal(hit.sourcePath, name);
  assert.equal(hit.revision, revision);
  assert.equal(hit.excerpt, term);
  const locator = hit.locator;
  if (kind === "pdf") {
    assert.equal(hit.profile, PDF_PROFILE);
    assert.equal(locator.kind, "pdf-page");
    assert.equal(locator.page, 1 + (index % 2));
    assert.equal(locator.startWord, 0);
    assert.equal(locator.endWord, 1);
    assert.equal(hit.id, `p${locator.page}l${locator.line}`);
  } else {
    assert.equal(hit.profile, DOCX_PROFILE);
    assert.equal(hit.label, "text");
    assert.deepEqual(locator, {
      kind: "docx-structure",
      part: "word/document.xml",
      path: [0, 3 + 3 * (index % 4), 1, 0, 1],
      startChar: 0,
      endChar: term.length,
      cellRange: [0, 1, 0, 2],
    });
    assert.equal(hit.id, `word/document.xml:${locator.path.join(".")}`);
  }
}

function query(term, predicate = null) {
  return { term, predicate, limit: 5 };
}

function checkBinary(root, mapping, admitted, cli) {
  const view = persistentNamedMixedView(join(root, "index.sqlite"), "public");
  try {
    assert(view.integrity());
    for (const [name, spec] of Object.entries(admitted)) {
      const term = name.slice(0, name.lastIndexOf(".")).toUpperCase();
      const request = query(term);
      const result = searchNamedMixedPilot(root, request);
      assert.deepEqual(result.summary, summary);
      assert.equal(result.hits.length, 1, term);
      const [hit] = result.hits;
      checkBinaryHit(hit, name, spec.sha256, mapping.get(name));
      const desc = view.describe(hit.sourceId);
      assert.equal(desc.revision, spec.sha256);
      assert.equal(desc.profile, hit.profile);
      assert.equal(desc.outcome, hit.profile === PDF_PROFILE ? "partial" : "complete");
      if (hit.profile === PDF_PROFILE) assert.equal(desc.reason, "native-text-only");
      assert.deepEqual(desc.properties, []);
      assert.equal(desc.units.filter((u) => u.excerpt === term).length, 1);
      const reference = evidenceReference(hit);
      const original = { path: name, profile: hit.profile, locator: hit.locator };
      assert.deepEqual(resolveNamedMixedPilot(root, reference), { hit, original });
      for (const control of [
        query(term + "0"),
        query(term, { key: "kind", type: "string", value: "adr" }),
      ])
        assert.deepEqual(searchNamedMixedPilot(root, control), { summary, hits: [] });
      if (cli) {
        assert.deepEqual(cli(root, "--search-mixed", request), result);
        assert.deepEqual(cli(root, "--resolve-mixed", reference), { hit, target: original });
      }
    }
  } finally {
    view.close();
  }
}

export function checkNamedBinaryLoad(adapters, cli) {
  const root = mkdtempSync("/tmp/okp-markdown-pilot-");
  try {
    const sources = join(root, "sources"),
      catalog = join(root, "identity.json"),
      db = join(root, "index.sqlite");
    const admitted = binaryAuthority();
    materialize(sources);
    const names = verifyInputs(sources, admitted);
    const mapping = new Map(names.map((name, i) => [name, resourceId(i)]));
    saveCatalog(
      catalog,
      [...mapping].map(([pathKey, id]) => ({ id, pathKey })),
      MIXED_COORDINATES,
    );
    const calls = { pdf: 0, docx: 0 };
    const wrapped = {
      pdfExtractor(raw) {
        calls.pdf++;
        return adapters.pdfExtractor(raw);
      },
      docxExtractor(raw) {
        calls.docx++;
        return adapters.docxExtractor(raw);
      },
    };
    const start = performance.now(),
      cpu = process.cpuUsage();
    assert.deepEqual(refreshNamedMixedPilot(root, wrapped), {
      changes: { processed: 100, unchanged: 0, removed: 0, moved: 0 },
      summary,
    });
    const buildMs = performance.now() - start,
      usage = process.cpuUsage(cpu);
    assert.deepEqual(calls, { pdf: 5, docx: 5 });
    assert.deepEqual(refreshNamedMixedPilot(root, wrapped), {
      changes: { processed: 0, unchanged: 100, removed: 0, moved: 0 },
      summary,
    });
    const before = { catalogue: digest(readFileSync(catalog)), index: digest(readFileSync(db)) };
    const mdMapping = new Map(
      names.filter((n) => n.endsWith(".md")).map((n) => [n.slice(0, -3), mapping.get(n)]),
    );
    const md = checkQueries(root, collectExpected(sources, mdMapping, db), summary);
    checkBinary(root, mapping, admitted, cli);
    if (cli) {
      const q = query("ERR-42", { key: "kind", type: "string", value: "adr" });
      assert.deepEqual(cli(root, "--search-mixed", q), searchNamedMixedPilot(root, q));
    }
    assert.deepEqual(calls, { pdf: 5, docx: 5 });
    assert.deepEqual(verifyInputs(sources, admitted), names);
    assert.deepEqual(
      { catalogue: digest(readFileSync(catalog)), index: digest(readFileSync(db)) },
      before,
    );
    return {
      sources: 100,
      binaryMarkers: 10,
      negativeBinaryQueries: 20,
      cli: Boolean(cli),
      ...md,
      calls,
      buildMs,
      buildParentCpuUs: usage.user + usage.system,
      indexBytes: lstatSync(db).size,
      ...before,
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
