// Test-only exact 100/1,000/10,000-source witness. Adapters are supplied by the caller;
// no native execution is reachable from this helper by default.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  renameSync,
  writeFileSync,
  statfsSync,
} from "node:fs";
import { join } from "node:path";
import { persistentNamedMixedView } from "../../core/fixture-lifecycle.mjs";
import { DOCX_PROFILE, PDF_PROFILE } from "../../core/extraction-profile.mjs";
import { evidenceReference } from "../../core/original-resolver.mjs";
import { MIXED_COORDINATES } from "../../core/source-coordinates.mjs";
import { loadCatalog, saveCatalog } from "../../tools/internal/markdown-catalog.mjs";
import {
  refreshNamedMixedPilot,
  refreshChangedNamedMixed,
  resolveNamedMixedPilot,
  searchNamedMixedPilot,
} from "../../tools/markdown-pilot.mjs";
import { collectExpected, checkQueries } from "./named-mixed-representative.mjs";
import { resourceId } from "./named-mixed-resource.mjs";
import { measure } from "./p1-resource-measure.mjs";
import { observeNamedMixed } from "../../tools/markdown-inventory.mjs";
import { currentPlan } from "../../tools/internal/named-pilot-reconcile.mjs";

const digest = (raw) => createHash("sha256").update(raw).digest("hex");
function frozen(name, pin) {
  const raw = readFileSync(new URL("../fixtures/p1b-binary-load/" + name, import.meta.url));
  assert.equal(digest(raw), pin);
  return JSON.parse(raw);
}
export function binaryAuthority(size = 100) {
  const pins = {
    100: "fbc0c9e01fda94ea4a478871980874f585af6818e696f287f3c4ea19c4c3e83c",
    1000: "e15a6b8334c6416b54aba3eb7746d0695f3bddb263170ad4b6a4611ef285ed1e",
    10000: "483e274877fc14ee345331d8a07a538ed209940037de698ca1d42f4321544986",
  };
  assert([100, 1000, 10000].includes(size));
  return frozen(`native${size}.json`, pins[size]);
}

function expectedSummary(size) {
  const partial = 4 + size / 20;
  return {
    basis: "trusted-named-mixed-plan",
    planned: size,
    excluded: 0,
    unplanned: 0,
    outcomes: {
      pending: 0,
      complete: size - partial - 1,
      partial,
      empty: 1,
      failed: 0,
      unsupported: 0,
    },
    freshness: { current: size, stale: 0, unverified: 0 },
    completeWithinPlan: false,
  };
}

function materialize(sources, size) {
  execFileSync(
    "/usr/bin/python3",
    [
      "-B",
      "-c",
      "import os,sys; from pathlib import Path; from tests.p1b_binary_load_fixtures import materialize_load; os.umask(0o077); materialize_load(Path(sys.argv[1]),int(sys.argv[2]))",
      sources,
      String(size),
    ],
    { timeout: 30000, maxBuffer: 65536 },
  );
}

function verifyInputs(sources, admitted, size) {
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
  assert.deepEqual(
    { sha256: hash.digest("hex"), bytes, ...counts },
    authority.corpora[String(size)],
  );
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

function checkBinaryDescription(view, hit, spec, term) {
  const desc = view.describe(hit.sourceId);
  assert.equal(desc.revision, spec.sha256);
  assert.equal(desc.profile, hit.profile);
  assert.equal(desc.outcome, hit.profile === PDF_PROFILE ? "partial" : "complete");
  if (hit.profile === PDF_PROFILE) assert.equal(desc.reason, "native-text-only");
  assert.deepEqual(desc.properties, []);
  assert.equal(desc.units.filter((u) => u.excerpt === term).length, 1);
}

// Frozen before the 10k activation. Both formats exercise all four structure
// variants across the range, including the first and last admitted bytes.
export function scaledBinarySample() {
  const positive = Array.from({ length: 50 }, (_, i) => (i === 49 ? 499 : 10 * i + (i % 4)));
  const controls = [0, 5, 10, 15, 20, 25, 30, 35, 40, 49].map((i) => positive[i]);
  return { positive, controls };
}

function coreQuery(view, request) {
  return view.search(request.term, request.predicate, request.limit);
}

function strictQuery(root, request, summary, rawMs) {
  const started = performance.now();
  const result = searchNamedMixedPilot(root, request);
  if (rawMs) rawMs.push(performance.now() - started);
  assert.deepEqual(result.summary, summary);
  return result;
}

function checkBinaryControls(root, view, term, summary, observed, strict) {
  for (const control of [
    query(term + "0"),
    query(term, { key: "kind", type: "string", value: "adr" }),
  ]) {
    if (observed) assert.deepEqual(coreQuery(view, control), []);
    if (strict) assert.deepEqual(searchNamedMixedPilot(root, control), { summary, hits: [] });
  }
}

function checkBinaryEntry(root, view, mapping, [name, spec], options) {
  const { summary, observed, sample, cli, rawMs, counts } = options;
  const term = name.slice(0, name.lastIndexOf(".")).toUpperCase();
  const request = query(term);
  const index = Number(term.split("-").at(-1));
  const strict = !sample || sample.positive.includes(index);
  const controls = !sample || sample.controls.includes(index);
  const direct = observed ? coreQuery(view, request) : undefined;
  const result = strict ? strictQuery(root, request, summary, rawMs) : { summary, hits: direct };
  if (observed) {
    assert.deepEqual(result.hits, direct);
    counts.coreBinaryMarkers++;
  }
  assert.equal(result.hits.length, 1, term);
  const [hit] = result.hits;
  checkBinaryHit(hit, name, spec.sha256, mapping.get(name));
  checkBinaryDescription(view, hit, spec, term);
  const reference = evidenceReference(hit);
  const original = { path: name, profile: hit.profile, locator: hit.locator };
  if (observed) {
    assert.deepEqual(view.resolve(reference, observed.read), hit);
    counts.coreBinaryOriginals++;
  }
  if (controls) {
    assert.deepEqual(resolveNamedMixedPilot(root, reference), { hit, original });
    counts.strictBinaryOriginals++;
  }
  checkBinaryControls(root, view, term, summary, observed, controls);
  if (observed) counts.coreNegativeBinaryQueries += 2;
  if (controls) counts.strictNegativeBinaryQueries += 2;
  if (cli && (summary.planned === 100 || index === 0 || index === summary.planned / 20 - 1)) {
    assert(strict && controls);
    assert.deepEqual(cli(root, "--search-mixed", request), result);
    assert.deepEqual(cli(root, "--resolve-mixed", reference), { hit, target: original });
    counts.binaryCliPairs++;
  }
}

function checkBinary(root, mapping, admitted, cli, summary) {
  const rawMs = [];
  const sample = summary.planned === 10000 ? scaledBinarySample() : null;
  const counts = {
    coreBinaryMarkers: 0,
    coreBinaryOriginals: 0,
    coreNegativeBinaryQueries: 0,
    strictBinaryOriginals: 0,
    strictNegativeBinaryQueries: 0,
    binaryCliPairs: 0,
  };
  const view = persistentNamedMixedView(join(root, "index.sqlite"), "public");
  try {
    assert(view.integrity());
    // Test-only quiescent complete-corpus audit, not an alternative product
    // search. All physical revisions/IDs must be current before core queries.
    const observed = sample ? observeNamedMixed(join(root, "sources")) : null;
    if (observed) {
      const catalogue = loadCatalog(join(root, "identity.json"), MIXED_COORDINATES);
      assert.deepEqual(new Map(catalogue.map(({ pathKey, id }) => [pathKey, id])), mapping);
      const plan = currentPlan(catalogue, observed, MIXED_COORDINATES);
      assert.deepEqual(view.current(plan).summary, summary);
    }
    const options = { summary, observed, sample, cli, rawMs, counts };
    for (const entry of Object.entries(admitted))
      checkBinaryEntry(root, view, mapping, entry, options);
    observed?.verify();
  } finally {
    view.close();
  }
  const sorted = [...rawMs].sort((a, b) => a - b);
  if (sample) {
    assert.equal(rawMs.length, 100);
    assert.deepEqual(counts, {
      coreBinaryMarkers: 1000,
      coreBinaryOriginals: 1000,
      coreNegativeBinaryQueries: 2000,
      strictBinaryOriginals: 20,
      strictNegativeBinaryQueries: 40,
      binaryCliPairs: cli ? 4 : 0,
    });
  }
  return {
    rawMs,
    p50Ms: sorted[Math.ceil(sorted.length * 0.5) - 1],
    p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
    ...(sample ? { strictBinaryMarkers: rawMs.length, ...counts, sample } : {}),
  };
}

export function phaseRunner(group, db, phases, checkpoint) {
  return (name, task) => {
    checkpoint?.({ event: "phaseStart", phase: name });
    if (!group) {
      const result = task();
      checkpoint?.({ event: "phaseComplete", phase: name });
      return result;
    }
    const result = measure(group, db, phases, name, task);
    const scratch = ["/scratch", "/tmp"].map((path) => {
      const s = statfsSync(path);
      return (s.blocks - s.bfree) * s.bsize;
    });
    phases[name].scratchUsedBytes = scratch.reduce((a, b) => a + b, 0);
    checkpoint?.({
      event: "phaseComplete",
      phase: name,
      metrics: phases[name],
      ...(name === "strictAttribution" ? { strictCost: result } : {}),
    });
    return result;
  };
}

function checkLifecycle(root, wrapped, mapping, summary, timing) {
  const sources = join(root, "sources"),
    catalog = join(root, "identity.json");
  const md = "b000042.md",
    file = join(sources, md),
    raw = readFileSync(file);
  const old = "BG-000042",
    next = "UPD-BG-000042";
  assert.equal(raw.toString().split(old).length, 2);
  const initial = searchNamedMixedPilot(root, query(old)).hits;
  assert.equal(initial.length, 1);
  timing("editAndRestore", () => {
    writeFileSync(file, raw.toString().replace(old, next));
    assert.deepEqual(searchNamedMixedPilot(root, query(old)).hits, []);
    assert.deepEqual(refreshChangedNamedMixed(root, { paths: [md] }, wrapped).changes, {
      processed: 1,
      unchanged: 0,
    });
    const result = searchNamedMixedPilot(root, query(next));
    assert.deepEqual(result.summary, summary);
    assert.equal(result.hits.length, 1);
    assert.equal(result.hits[0].sourceId, mapping.get(md));
    assert.equal(result.hits[0].revision, digest(readFileSync(file)));
    writeFileSync(file, raw);
    assert.deepEqual(refreshChangedNamedMixed(root, { paths: [md] }, wrapped).changes, {
      processed: 1,
      unchanged: 0,
    });
    assert.deepEqual(searchNamedMixedPilot(root, query(old)).hits, initial);
    assert.deepEqual(searchNamedMixedPilot(root, query(next)).hits, []);
  });
  const pdf = "load-pdf-000000.pdf",
    moved = "moved-load-pdf.pdf",
    term = "LOAD-PDF-000000";
  const pdfHit = searchNamedMixedPilot(root, query(term)).hits[0];
  assert(pdfHit);
  timing("renameAndRestore", () => {
    renameSync(join(sources, pdf), join(sources, moved));
    assert.deepEqual(searchNamedMixedPilot(root, query(term)), {
      hits: [],
      summary: {
        ...summary,
        excluded: 1,
        outcomes: { ...summary.outcomes, pending: 1, partial: summary.outcomes.partial - 1 },
        freshness: { ...summary.freshness, current: summary.planned - 1, unverified: 1 },
      },
    });
    assert.throws(
      () => resolveNamedMixedPilot(root, evidenceReference(pdfHit)),
      /evidence-unavailable/u,
    );
    assert.deepEqual(refreshNamedMixedPilot(root, wrapped, { from: pdf, to: moved }), {
      changes: { processed: 0, unchanged: summary.planned - 1, removed: 0, moved: 1 },
      summary,
    });
    assert.deepEqual(searchNamedMixedPilot(root, query(term)).hits, [
      { ...pdfHit, sourcePath: moved },
    ]);
    renameSync(join(sources, moved), join(sources, pdf));
    assert.deepEqual(refreshNamedMixedPilot(root, wrapped, { from: moved, to: pdf }), {
      changes: { processed: 0, unchanged: summary.planned - 1, removed: 0, moved: 1 },
      summary,
    });
    assert.deepEqual(searchNamedMixedPilot(root, query(term)).hits, [pdfHit]);
    if (summary.planned === 10000) {
      const extra = join(sources, "overflow.md");
      writeFileSync(extra, "OVERFLOW", { flag: "wx", mode: 0o600 });
      try {
        assert.throws(() => searchNamedMixedPilot(root, query(term)), /source-count-limit/u);
        assert.throws(() => refreshNamedMixedPilot(root, wrapped), /source-count-limit/u);
      } finally {
        rmSync(extra);
      }
    }
  });
  const docx = "load-docx-000000.docx",
    path = join(sources, docx),
    bytes = readFileSync(path);
  const docTerm = "LOAD-DOCX-000000";
  const docHit = searchNamedMixedPilot(root, query(docTerm)).hits[0];
  assert(docHit);
  timing("deleteAndRestore", () => {
    rmSync(path);
    assert.deepEqual(searchNamedMixedPilot(root, query(docTerm)).hits, []);
    assert.deepEqual(refreshNamedMixedPilot(root, wrapped).changes, {
      processed: 0,
      unchanged: summary.planned - 1,
      removed: 1,
      moved: 0,
    });
    assert.throws(() => resolveNamedMixedPilot(root, evidenceReference(docHit)));
    writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
    assert.deepEqual(refreshNamedMixedPilot(root, wrapped), {
      changes: { processed: 1, unchanged: summary.planned - 1, removed: 0, moved: 0 },
      summary,
    });
    const row = loadCatalog(catalog, MIXED_COORDINATES).find((r) => r.pathKey === docx);
    assert(row);
    assert.notEqual(row.id, docHit.sourceId);
    mapping.set(docx, row.id);
    assert.deepEqual(searchNamedMixedPilot(root, query(docTerm)).hits, [
      { ...docHit, sourceId: row.id },
    ]);
    assert.throws(() => resolveNamedMixedPilot(root, evidenceReference(docHit)));
  });
}

export function checkNamedBinaryLoad(
  adapters,
  cli,
  { size = 100, group, attributeStrict, checkpoint } = {},
) {
  const admitted = binaryAuthority(size),
    summary = expectedSummary(size);
  const root = mkdtempSync("/tmp/okp-markdown-pilot-");
  const db = join(root, "index.sqlite"),
    phases = {},
    timing = phaseRunner(group, db, phases, checkpoint);
  try {
    const sources = join(root, "sources"),
      catalog = join(root, "identity.json");
    checkpoint?.({ event: "phaseStart", phase: "prepare" });
    materialize(sources, size);
    const names = verifyInputs(sources, admitted, size);
    const mapping = new Map(names.map((name, i) => [name, resourceId(i)]));
    saveCatalog(
      catalog,
      [...mapping].map(([pathKey, id]) => ({ id, pathKey })),
      MIXED_COORDINATES,
    );
    checkpoint?.({ event: "phaseComplete", phase: "prepare" });
    const calls = { pdf: 0, docx: 0 },
      count = size / 20;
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
    timing("build", () =>
      assert.deepEqual(refreshNamedMixedPilot(root, wrapped), {
        changes: { processed: size, unchanged: 0, removed: 0, moved: 0 },
        summary,
      }),
    );
    const buildMs = performance.now() - start,
      usage = process.cpuUsage(cpu);
    assert.deepEqual(calls, { pdf: count, docx: count });
    timing("unchanged", () =>
      assert.deepEqual(refreshNamedMixedPilot(root, wrapped), {
        changes: { processed: 0, unchanged: size, removed: 0, moved: 0 },
        summary,
      }),
    );
    assert.deepEqual(calls, { pdf: count, docx: count });
    if (size !== 100) {
      checkLifecycle(root, wrapped, mapping, summary, timing);
      assert.deepEqual(calls, { pdf: count, docx: count + 1 });
    }
    const before = { catalogue: digest(readFileSync(catalog)), index: digest(readFileSync(db)) };
    const strictCost = attributeStrict
      ? timing("strictAttribution", () => attributeStrict(root, summary))
      : undefined;
    const mdMapping = new Map(
      names.filter((n) => n.endsWith(".md")).map((n) => [n.slice(0, -3), mapping.get(n)]),
    );
    const md = timing("markdownGold", () =>
      checkQueries(root, collectExpected(sources, mdMapping, db), summary),
    );
    const search = timing("binaryGoldAndCli", () =>
      checkBinary(root, mapping, admitted, cli, summary),
    );
    if (cli) {
      const q = query("ERR-42", { key: "kind", type: "string", value: "adr" });
      assert.deepEqual(cli(root, "--search-mixed", q), searchNamedMixedPilot(root, q));
    }
    assert.deepEqual(calls, { pdf: count, docx: count + (size !== 100 ? 1 : 0) });
    assert.deepEqual(verifyInputs(sources, admitted, size), names);
    assert.deepEqual(
      { catalogue: digest(readFileSync(catalog)), index: digest(readFileSync(db)) },
      before,
    );
    return {
      sources: size,
      binaryMarkers: size / 10,
      negativeBinaryQueries: size / 5,
      cli: Boolean(cli),
      ...md,
      calls,
      buildMs,
      buildParentCpuUs: usage.user + usage.system,
      indexBytes: lstatSync(db).size,
      ...before,
      ...(strictCost ? { strictCost } : {}),
      ...(size !== 100 ? { search, phases } : {}),
    };
  } finally {
    timing("cleanup", () => rmSync(root, { recursive: true, force: true }));
  }
}
