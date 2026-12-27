import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import {
  inspectLegacyDryRun,
  inspectLegacyDryRunWindow,
} from "../tools/internal/legacy-extraction-dry-run.mjs";
import { DOCX_SCALE_PROFILE } from "../core/docx-scale-evidence.mjs";
import { BATCHED_PDF_PROFILE, MD_SCALE_DESCRIPTOR } from "../core/extraction-profile.mjs";

const key = Buffer.alloc(32, 7);
const sha = (data) => createHash("sha256").update(data).digest("hex");
const sign = (data) => createHmac("sha256", key).update(data).digest("hex");
const rootId = sha("synthetic donor root");
const revision = sha("synthetic original");
const schema = "oks-p1-attachment-cache-storage-v2";
const identity = {
  schema: "oks-p1-attachment-cache-v1",
  profileId: DOCX_SCALE_PROFILE,
  optionsDigest: sha("options"),
  buildId: sha("build"),
  runtimeId: sha("runtime"),
};

// Fixture encoder independently sorts the (ASCII) field names. It does
// not import or call any production serialization/authentication function.
function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, sorted(value[k])]),
    );
  return value;
}
function envelope(body) {
  const serialized = JSON.stringify(sorted(body));
  return Buffer.from(JSON.stringify({ body: sorted(body), mac: sign(serialized) }));
}

function entry(path = "docs/a.docx", overrides = {}) {
  const producer = { ...identity, ...overrides.identity };
  const status = overrides.status ?? "ok";
  const evidence = {
    sourceId: path,
    vaultRelativePath: path,
    sha256: revision,
    sourceType: "docx",
    scopeId: rootId,
    profileId: producer.profileId,
    extractionStatus: status,
    properties: [],
    wikiLinks: [],
    diagnostics: [],
    pageCount: null,
    blocks: [{ kind: "synthetic", text: "exclusive marker" }],
    ...overrides.source,
  };
  return {
    sourceId: path,
    sha256: revision,
    identity: producer,
    reply: {
      protocolVersion: 5,
      requestId: "a".repeat(48),
      operation: "extract",
      status,
      source: evidence,
      error: null,
    },
  };
}

function item(value, changes = {}) {
  const sourceKey = sign("source\0" + value.sourceId);
  const bytes = envelope({ schema, rootId, entry: value });
  return {
    bytes,
    metadata: {
      key: sourceKey,
      file: "entry-" + sourceKey + "-" + sha(bytes),
      bytes: bytes.length,
      ...changes,
    },
  };
}
function manifest(items, overrides = {}) {
  const entries = items.map(({ metadata }) => metadata);
  return envelope({
    schema,
    rootId,
    totalBytes: entries.reduce((n, i) => n + i.bytes, 0),
    entries,
    ...overrides,
  });
}
function fixture(items, observe = () => ({ revision, identity })) {
  const data = new Map(items.map(({ metadata, bytes }) => [metadata.file, bytes]));
  const calls = [];
  const memberNames = [];
  const input = {
    manifest: manifest(items),
    rootId,
    key,
    observe,
    readEntry(name, length) {
      memberNames.push(name);
      calls.push(length);
      return data.get(name);
    },
  };
  return { input, calls, memberNames };
}
function assertCorrupt(input) {
  const observations = [];
  const report = inspectLegacyDryRun({
    ...input,
    observe(path) {
      observations.push(path);
      return { revision, identity };
    },
  });
  assert.deepEqual(observations, []);
  assert.equal(report.counts.corrupt, 1);
}

function disposition(value, expected, observe) {
  const { input, calls } = fixture([item(value)], observe);
  const report = inspectLegacyDryRun(input);
  assert.equal(report.entries, 1);
  assert.equal(report.counts[expected], 1);
  assert.equal(
    Object.values(report.counts).reduce((a, b) => a + b),
    1,
  );
  assert.equal(report.attemptedBytes, calls[0]);
  return report;
}

test("authenticated exact identity is only an unqualified candidate, not an import", () => {
  const report = disposition(entry(), "incomplete");
  const encoded = JSON.stringify(report);
  for (const secret of ["exclusive marker", "docs/a.docx", revision, rootId])
    assert(!encoded.includes(secret));
  const { input } = fixture([item(entry())]);
  assert.deepEqual(inspectLegacyDryRun(input), inspectLegacyDryRun(input));
  disposition(
    entry("docs/empty.docx", { status: "empty", source: { blocks: [] } }),
    "identityMatchUnqualified",
  );
});

test("authentic Docling or changed producer identity must not be relabeled", () => {
  disposition(
    entry("a.docx", { identity: { profileId: "docling-docx-2.151.1" } }),
    "identityMismatch",
  );
  for (const field of ["optionsDigest", "buildId", "runtimeId"])
    disposition(entry("a.docx", { identity: { [field]: sha("different") } }), "identityMismatch");
  disposition(entry(), "stale", () => ({ revision: sha("changed"), identity }));
  disposition(entry(), "observationUnavailable", () => ({
    revision,
    identity: { ...identity, profileId: "unknown" },
  }));
});

test("no path escape, unsupported format, absent observation or unverified authority", () => {
  const observations = [];
  function observe(path) {
    observations.push(path);
    return { revision, identity };
  }
  for (const path of ["../a.docx", "/a.docx", ".obsidian/a.docx", "a\\b.docx"]) {
    disposition(entry(path), "outOfScope", observe);
    assert.deepEqual(observations, [], path);
  }
  disposition(entry("a.xlsx"), "unsupported", observe);
  assert.deepEqual(observations, [], "a.xlsx");
  disposition(entry(), "outOfScope", () => null);
  disposition(entry(), "observationUnavailable", () => undefined);
  disposition(entry(), "observationUnavailable", () => {
    throw Error("private detail");
  });
});

test("signed malformed and unverified collection elements cannot establish coverage", () => {
  for (const field of ["blocks", "properties", "wikiLinks"]) {
    for (const element of [null, 42, {}, { unknown: true }]) {
      const source = { [field]: [element] };
      disposition(entry("a.docx", { source }), "incomplete");
      disposition(
        entry("a.docx", { status: "empty", source: { blocks: [], ...source } }),
        "incomplete",
      );
    }
  }
});

test("partial, failed, malformed binding and unknown coverage remain incomplete", () => {
  for (const status of ["partial", "failed", "unsupported", "unknown"])
    disposition(entry("a.docx", { status }), "incomplete");
  for (const source of [
    { sha256: sha("other") },
    { sourceId: "other.docx" },
    { vaultRelativePath: "other.docx" },
    { scopeId: sha("foreign") },
    { profileId: "other" },
    { diagnostics: ["partial"] },
    { extractionStatus: "partial" },
    { sourceType: "pdf" },
    { pageCount: 1 },
  ]) {
    disposition(entry("a.docx", { source }), "incomplete");
    disposition(
      entry("a.docx", { status: "empty", source: { blocks: [], ...source } }),
      "incomplete",
    );
  }
  disposition(entry("a.docx", { source: { blocks: [] } }), "incomplete");
  disposition(entry("a.docx", { status: "empty" }), "incomplete");
});

test("signed empty replies require format-specific page metadata", () => {
  for (const [path, sourceType, profileId, validCount, invalidCounts] of [
    ["a.docx", "docx", DOCX_SCALE_PROFILE, null, [1]],
    ["a.md", "markdown", MD_SCALE_DESCRIPTOR.profile, null, [1]],
    ["a.pdf", "pdf", BATCHED_PDF_PROFILE, 1, [null, 0, -1, 1.5, "1"]],
  ]) {
    const producer = { ...identity, profileId };
    const observe = () => ({ revision, identity: producer });
    function empty(pageCount) {
      return entry(path, {
        identity: producer,
        status: "empty",
        source: { sourceType, pageCount, blocks: [] },
      });
    }
    disposition(empty(validCount), "identityMatchUnqualified", observe);
    for (const count of invalidCounts) disposition(empty(count), "incomplete", observe);
  }
});

test("invalid manifest authentication, canonical encoding, foreign root, duplicate member and traversal denied before any entry read", () => {
  const value = item(entry());
  const { input } = fixture([value]);
  const never = () => assert.fail("manifest must fail before reading");
  const invalid = [
    Buffer.from(input.manifest.toString().replace(/"mac":"./u, '"mac":"z')),
    Buffer.from(input.manifest.toString() + "\n"),
    Buffer.from(input.manifest.toString().replace('"totalBytes":', '"totalBytes":0,"totalBytes":')),
    manifest([value], { rootId: sha("other") }),
    manifest([value, value]),
    manifest([{ ...value, metadata: { ...value.metadata, file: "../a" } }]),
    manifest([value], { totalBytes: 0 }),
    manifest([value], { totalBytes: 4 * 1024 ** 3 + 1 }),
  ];
  for (const raw of invalid)
    assert.throws(
      () => inspectLegacyDryRun({ ...input, manifest: raw, readEntry: never }),
      /^Error: legacy-manifest-invalid$/u,
    );
  assert.throws(
    () => inspectLegacyDryRun({ ...input, key: Buffer.alloc(32, 8), readEntry: never }),
    /legacy-manifest-invalid/u,
  );
  assert.throws(
    () => inspectLegacyDryRun({ ...input, rootId: sha("other"), readEntry: never }),
    /legacy-manifest-invalid/u,
  );
});

test("entry missing, byte/digest tampering, foreign signed root and mismatched source key fail closed", () => {
  const value = item(entry());
  const { input } = fixture([value]);
  for (const raw of [null, Buffer.alloc(value.bytes.length), value.bytes.subarray(1)])
    assertCorrupt({ ...input, readEntry: () => raw });
  const bytes = envelope({ schema, rootId: sha("foreign"), entry: entry() });
  const foreign = {
    bytes,
    metadata: {
      key: value.metadata.key,
      file: "entry-" + value.metadata.key + "-" + sha(bytes),
      bytes: bytes.length,
    },
  };
  assertCorrupt(fixture([foreign]).input);
  const wrongKey = sign("source\0different.docx");
  const mismatch = {
    bytes: value.bytes,
    metadata: {
      key: wrongKey,
      file: "entry-" + wrongKey + "-" + sha(value.bytes),
      bytes: value.bytes.length,
    },
  };
  assertCorrupt(fixture([mismatch]).input);
});

test("bounded declared bytes defer large entries and all work beyond 32 MiB", () => {
  const sizes = [8 * 1024 ** 2 + 1, ...Array(5).fill(8 * 1024 ** 2)];
  const items = sizes.map((bytes, i) => item(entry("doc-" + i + ".docx"), { bytes }));
  const { input, calls } = fixture(items);
  const report = inspectLegacyDryRun(input);
  assert.equal(report.counts.budgetDeferred, 2);
  assert.equal(report.counts.corrupt, 4);
  assert.equal(report.attemptedBytes, 32 * 1024 ** 2);
  assert.deepEqual(calls, Array(4).fill(8 * 1024 ** 2));
});

test("empty manifest and manifest limit have deterministic outcomes", () => {
  const { input } = fixture([]);
  assert.equal(inspectLegacyDryRun(input).entries, 0);
  assert.throws(
    () => inspectLegacyDryRun({ ...input, manifest: Buffer.alloc(4 * 1024 ** 2 + 1) }),
    /legacy-manifest-invalid/u,
  );
});

test("signed filename rejects suffixes and a rehashed invalid entry MAC is still corrupt", () => {
  const value = item(entry());
  const badName = { ...value, metadata: { ...value.metadata, file: value.metadata.file + "\n" } };
  const { input } = fixture([badName]);
  assert.throws(() => inspectLegacyDryRun(input), /legacy-manifest-invalid/u);
  const original = value.bytes.toString();
  for (const replacement of [
    () => '"mac":"z',
    (_match, digit) => '"mac":"' + (digit === "0" ? "1" : "0"),
  ]) {
    const bytes = Buffer.from(original.replace(/"mac":"([0-9a-f])/u, replacement));
    assert.notDeepEqual(bytes, value.bytes);
    const forged = {
      bytes,
      metadata: {
        key: value.metadata.key,
        file: "entry-" + value.metadata.key + "-" + sha(bytes),
        bytes: bytes.length,
      },
    };
    assertCorrupt(fixture([forged]).input);
  }
});

// Handwritten wire bytes follow the supplied v2 envelope and protocol 5
// fields. Sign the literal body, never a reserialized parsed object.
function wireMember(blocks) {
  const path = "docs/a.docx";
  const sourceKey = sign(Buffer.from("source\0docs/a.docx", "utf8"));
  const producer =
    `{"buildId":"${identity.buildId}","optionsDigest":"${identity.optionsDigest}",` +
    `"profileId":"${DOCX_SCALE_PROFILE}","runtimeId":"${identity.runtimeId}",` +
    '"schema":"oks-p1-attachment-cache-v1"}';
  const source =
    `{"blocks":${blocks},"diagnostics":[],"extractionStatus":"ok","pageCount":null,` +
    `"profileId":"${DOCX_SCALE_PROFILE}","properties":[],"scopeId":"${rootId}",` +
    `"sha256":"${revision}","sourceId":"${path}","sourceType":"docx",` +
    `"vaultRelativePath":"${path}","wikiLinks":[]}`;
  const reply =
    `{"error":null,"operation":"extract","protocolVersion":5,"requestId":"${"a".repeat(48)}",` +
    `"source":${source},"status":"ok"}`;
  const body =
    `{"entry":{"identity":${producer},"reply":${reply},"sha256":"${revision}",` +
    `"sourceId":"${path}"},"rootId":"${rootId}","schema":"${schema}"}`;
  const bytes = Buffer.from(`{"body":${body},"mac":"${sign(body)}"}`);
  const file = `entry-${sourceKey}-${sha(bytes)}`;
  const header =
    `{"entries":[{"bytes":${bytes.length},"file":"${file}","key":"${sourceKey}"}],` +
    `"rootId":"${rootId}","schema":"${schema}","totalBytes":${bytes.length}}`;
  const { input } = fixture([{ bytes, metadata: { file, key: sourceKey, bytes: bytes.length } }]);
  input.manifest = Buffer.from(`{"body":${header},"mac":"${sign(header)}"}`);
  return input;
}

// Fixed reference vector independently calculated using Python 3.12
// json.dumps(sort_keys=True, ensure_ascii=False, separators=(",", ":")),
// hashlib.sha256 and hmac.sha256 from the pinned donor wire specification.
test("legacy Docling wire reference vector agrees with independently fixed bytes", () => {
  const vector = item(
    entry("docs/a.docx", {
      identity: { profileId: "docling-docx-2.151.1" },
      status: "empty",
      source: { blocks: [] },
    }),
  );
  const header = manifest([vector]);
  assert.equal(
    vector.metadata.key,
    "e92c302bda5369305504e8252c659fc295db7436b26f2185d0976aa4f6e44bff",
  );
  assert.equal(
    JSON.parse(vector.bytes.toString()).mac,
    "10eef68b0137d993c11a09338c1d94122fa9f2610b529edad813f865c008279c",
  );
  assert.equal(
    sha(vector.bytes),
    "fd90bad88a2e1e286ee66b275c9308b630b56f73d5a6f2161c3a050d05c7b065",
  );
  assert.equal(vector.bytes.length, 1168);
  assert.equal(
    JSON.parse(header.toString()).mac,
    "5660b5449897ea76aa136565d32b41a1024d7a6676369631a8eeff9cdee85805",
  );
  assert.equal(sha(header), "b195a83aa2fbaf560aa6bdf0266f305eda024707b4c039f50d745733a815b3c6");
  assert.equal(header.length, 468);
  assert.equal(inspectLegacyDryRun(fixture([vector]).input).counts.identityMismatch, 1);
  assert.equal(
    sign('{"10":0,"2":1,"\ue000":2,"𐀀":3}'),
    "7e7d8269d18570bb57bf48895ac1bebdb1c7d9b696860e95d5462453c731b500",
  );
});

test("signed wire bytes require scalar key order, including integer-looking keys", () => {
  const ordered = wireMember('[{"10":0,"2":1,"\ue000":2,"𐀀":3}]');
  assert.equal(inspectLegacyDryRun(ordered).counts.incomplete, 1);
  assertCorrupt(wireMember('[{"2":1,"10":0,"\ue000":2,"𐀀":3}]'));
  assertCorrupt(wireMember('[{"10":0,"2":1,"𐀀":3,"\ue000":2}]'));
});

test("dense and deeply nested frames fail before observation or manifest reads", () => {
  const dense = "[" + "{},".repeat(70000) + "{}]";
  const deep = "[".repeat(25) + "0" + "]".repeat(25);
  for (const shape of [dense, deep]) {
    assertCorrupt(wireMember(shape));
    const { input, calls } = fixture([]);
    input.manifest = Buffer.from(`{"body":${shape},"mac":"${sign(shape)}"}`);
    assert.throws(() => inspectLegacyDryRun(input), /legacy-manifest-invalid/u);
    assert.deepEqual(calls, []);
  }
});

test("quoted punctuation and escaped quotes do not consume structural tokens", () => {
  const text = '"\\{}[],:'.repeat(20000);
  const input = wireMember(`[${JSON.stringify(text)}]`);
  assert.equal(inspectLegacyDryRun(input).counts.incomplete, 1);
});

test("representative one MiB synthetic evidence remains bounded and aggregate-only", () => {
  const evidence = { blocks: [{ kind: "synthetic", text: "Ж".repeat(512 * 1024) }] };
  const report = disposition(entry("large.docx", { source: evidence }), "incomplete");
  assert(report.attemptedBytes > 1024 ** 2 && report.attemptedBytes < 2 * 1024 ** 2);
  assert(JSON.stringify(report).length < 1000);
});

test("legacy windows resume at the next member, bind the manifest, and replay deterministically", () => {
  const items = Array.from({ length: 65 }, (_, i) => item(entry(`docs/${i}.docx`)));
  const { input, calls, memberNames } = fixture(items);
  const expectedNames = items.map(({ metadata }) => metadata.file);
  const first = inspectLegacyDryRunWindow(input);
  assert.equal(first.processed, 64);
  assert.equal(first.counts.incomplete, 64);
  assert.deepEqual(memberNames, expectedNames.slice(0, 64));
  const last = inspectLegacyDryRunWindow(input, first.continuation);
  assert.equal(last.processed, 1);
  assert.equal(last.counts.incomplete, 1);
  assert.equal(last.continuation, null);
  assert.deepEqual(memberNames, expectedNames);
  const replayStart = memberNames.length;
  assert.deepEqual(inspectLegacyDryRunWindow(input, first.continuation), last);
  assert.deepEqual(memberNames.slice(replayStart), expectedNames.slice(64));
  const changed = { ...input, manifest: manifest(items.toReversed()) };
  for (const [candidate, token] of [
    [changed, first.continuation],
    [input, first.continuation.replace(/^64/, "63")],
    [input, "invalid"],
    [input, "0." + "0".repeat(64)],
  ]) {
    const before = calls.length;
    assert.throws(
      () => inspectLegacyDryRunWindow(candidate, token),
      /legacy-continuation-invalid/u,
    );
    assert.equal(calls.length, before);
  }
});

test("legacy windows defer oversized members but resume budget-limited work without skipping", () => {
  const mb = 1024 ** 2;
  const items = Array.from({ length: 6 }, (_, i) =>
    item(entry(`docs/${i}.docx`), { bytes: i === 0 ? 9 * mb : 8 * mb }),
  );
  const { input, memberNames } = fixture(items);
  const expectedNames = items.slice(1).map(({ metadata }) => metadata.file);
  const first = inspectLegacyDryRunWindow(input);
  assert.equal(first.processed, 5);
  assert.equal(first.attemptedBytes, 32 * mb);
  assert.equal(first.counts.budgetDeferred, 1);
  assert.equal(first.counts.corrupt, 4);
  assert.deepEqual(memberNames, expectedNames.slice(0, 4));
  const next = inspectLegacyDryRunWindow(input, first.continuation);
  assert.equal(next.processed, 1);
  assert.equal(next.attemptedBytes, 8 * mb);
  assert.equal(next.counts.corrupt, 1);
  assert.equal(next.continuation, null);
  assert.deepEqual(memberNames, expectedNames);
  const empty = fixture([]);
  assert.equal(inspectLegacyDryRunWindow(empty.input).continuation, null);
});
