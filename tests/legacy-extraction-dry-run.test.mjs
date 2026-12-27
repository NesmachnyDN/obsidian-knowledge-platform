import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { inspectLegacyDryRun } from "../tools/internal/legacy-extraction-dry-run.mjs";
import { DOCX_SCALE_PROFILE } from "../core/docx-scale-evidence.mjs";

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
  const input = {
    manifest: manifest(items),
    rootId,
    key,
    observe,
    readEntry(name, length) {
      calls.push(length);
      return data.get(name);
    },
  };
  return { input, calls };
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
  const report = disposition(entry(), "identityMatchUnqualified");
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
  for (const path of ["../a.docx", "/a.docx", ".obsidian/a.docx", "a\\b.docx"])
    disposition(entry(path), "outOfScope", () => assert.fail("not an admitted coordinate"));
  disposition(entry("a.xlsx"), "unsupported", () => assert.fail("unsupported"));
  disposition(entry(), "outOfScope", () => null);
  disposition(entry(), "observationUnavailable", () => undefined);
  disposition(entry(), "observationUnavailable", () => {
    throw Error("private detail");
  });
});

test("partial, failed, malformed binding and unknown coverage remain incomplete", () => {
  for (const status of ["partial", "failed", "unsupported", "unknown"])
    disposition(entry("a.docx", { status }), "incomplete");
  for (const source of [
    { sha256: sha("other") },
    { sourceId: "other.docx" },
    { scopeId: sha("foreign") },
    { diagnostics: ["partial"] },
    { blocks: [] },
    { extractionStatus: "partial" },
    { sourceType: "pdf" },
  ])
    disposition(entry("a.docx", { source }), "incomplete");
  disposition(entry("a.docx", { status: "empty" }), "incomplete");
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
  const { input } = fixture([value], () => assert.fail("no observation of corrupt source"));
  for (const raw of [null, Buffer.alloc(value.bytes.length), value.bytes.subarray(1)])
    assert.equal(inspectLegacyDryRun({ ...input, readEntry: () => raw }).counts.corrupt, 1);
  const bytes = envelope({ schema, rootId: sha("foreign"), entry: entry() });
  const foreign = {
    bytes,
    metadata: {
      key: value.metadata.key,
      file: "entry-" + value.metadata.key + "-" + sha(bytes),
      bytes: bytes.length,
    },
  };
  const bad = fixture([foreign]);
  assert.equal(inspectLegacyDryRun(bad.input).counts.corrupt, 1);
  const wrongKey = sign("source\0different.docx");
  const mismatch = {
    bytes: value.bytes,
    metadata: {
      key: wrongKey,
      file: "entry-" + wrongKey + "-" + sha(value.bytes),
      bytes: value.bytes.length,
    },
  };
  assert.equal(inspectLegacyDryRun(fixture([mismatch]).input).counts.corrupt, 1);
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
  const bytes = Buffer.from(value.bytes.toString().replace(/"mac":"./u, '"mac":"z'));
  const forged = {
    bytes,
    metadata: {
      key: value.metadata.key,
      file: "entry-" + value.metadata.key + "-" + sha(bytes),
      bytes: bytes.length,
    },
  };
  const denied = fixture([forged], () => assert.fail("not authenticated"));
  assert.equal(inspectLegacyDryRun(denied.input).counts.corrupt, 1);
});

test("representative one MiB synthetic evidence remains bounded and aggregate-only", () => {
  const evidence = { blocks: [{ kind: "synthetic", text: "Ж".repeat(512 * 1024) }] };
  const report = disposition(entry("large.docx", { source: evidence }), "identityMatchUnqualified");
  assert(report.attemptedBytes > 1024 ** 2 && report.attemptedBytes < 2 * 1024 ** 2);
  assert(JSON.stringify(report).length < 1000);
});
