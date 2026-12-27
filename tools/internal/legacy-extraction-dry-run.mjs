// Temporary offline migration qualification, not an extraction or search authority.
import { createHmac, timingSafeEqual } from "node:crypto";
import { exact } from "../../core/evidence-shape.mjs";
import { PRACTICAL_COORDINATES } from "../../core/source-coordinates.mjs";
import { sourceDigest, MAX_CORPUS_BYTES } from "../../core/source-primitives.mjs";

const STORAGE = "oks-p1-attachment-cache-storage-v2";
const IDENTITY = "oks-p1-attachment-cache-v1";
const MANIFEST_BYTES = 4 * 1024 ** 2;
const LEGACY_ENTRY_BYTES = 66 * 1024 ** 2;
const LEGACY_TOTAL_BYTES = 4 * 1024 ** 3;
const LEGACY_ENTRIES = 8192;
const ENTRY_BYTES = 8 * 1024 ** 2;
const FILE = /^entry-([a-f0-9]{64})-([a-f0-9]{64})$/u;
const digest = (v) => typeof v === "string" && v.length === 64 && /^[a-f0-9]{64}$/u.test(v);
const outcomes = [
  "corrupt",
  "unsupported",
  "outOfScope",
  "observationUnavailable",
  "stale",
  "identityMismatch",
  "incomplete",
  "identityMatchUnqualified",
  "budgetDeferred",
];

function invalid() {
  throw Error("legacy-integrity-invalid");
}

// The donor canonical wire format orders Unicode scalar keys, including
// integer-looking keys; ordinary JSON.stringify(object) cannot do that.
function scalarOrder(a, b) {
  let offset = 0;
  while (offset < a.length && offset < b.length) {
    const left = a.codePointAt(offset);
    const right = b.codePointAt(offset);
    if (left !== right) return left - right;
    offset += left > 0xffff ? 2 : 1;
  }
  return a.length - b.length;
}

function canonical(value, depth = 0) {
  if (depth > 24) invalid();
  if (Array.isArray(value)) return "[" + value.map((v) => canonical(v, depth + 1)).join(",") + "]";
  if (value !== null && typeof value === "object") {
    const pairs = [];
    for (const k of Object.keys(value).sort(scalarOrder)) {
      if (!k.isWellFormed()) invalid();
      pairs.push(JSON.stringify(k) + ":" + canonical(value[k], depth + 1));
    }
    return "{" + pairs.join(",") + "}";
  }
  if (
    (typeof value === "string" && !value.isWellFormed()) ||
    (typeof value === "number" && !Number.isFinite(value))
  )
    invalid();
  return JSON.stringify(value);
}

function mac(key, input) {
  return createHmac("sha256", key).update(input).digest("hex");
}

// Each manifest record uses two braces, three colons, two internal commas
// and at most one separator. Reserve 32 tokens for the envelope and header.
const MANIFEST_TOKENS = LEGACY_ENTRIES * 8 + 32;
const MEMBER_TOKENS = 131072;

// Adapt the pre-parse guard in core/docx-scale-evidence.mjs. JSON.parse
// still checks the grammar. Ignore quoted punctuation and escaped quotes.
function checkJsonShape(text, limit) {
  let depth = 0;
  let tokens = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      quoted = !quoted;
      continue;
    }
    if (quoted) {
      if (char === "\\") i++;
      continue;
    }
    if (!"{}[],:".includes(char)) continue;
    tokens++;
    if (tokens > limit) invalid();
    if (char === "{" || char === "[") depth++;
    if (char === "}" || char === "]") depth--;
    if (depth > 24 || depth < 0) invalid();
  }
  if (depth || quoted) invalid();
}

function unwrap(raw, max, key) {
  if (!Buffer.isBuffer(raw) || !raw.length || raw.length > max) invalid();
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw);
  checkJsonShape(text, max === MANIFEST_BYTES ? MANIFEST_TOKENS : MEMBER_TOKENS);
  const envelope = JSON.parse(text);
  if (!exact(envelope, ["body", "mac"]) || !digest(envelope.mac)) invalid();
  const body = canonical(envelope.body, 1);
  if (text !== '{"body":' + body + ',"mac":"' + envelope.mac + '"}') invalid();
  const expected = mac(key, body);
  if (!timingSafeEqual(Buffer.from(envelope.mac, "hex"), Buffer.from(expected, "hex"))) invalid();
  return envelope.body;
}

function validManifestHeader(body, rootId) {
  return (
    exact(body, ["schema", "rootId", "totalBytes", "entries"]) &&
    body.schema === STORAGE &&
    body.rootId === rootId &&
    Array.isArray(body.entries) &&
    body.entries.length <= LEGACY_ENTRIES &&
    Number.isSafeInteger(body.totalBytes) &&
    body.totalBytes >= 0 &&
    body.totalBytes <= LEGACY_TOTAL_BYTES
  );
}

function validMember(item) {
  return (
    exact(item, ["key", "file", "bytes"]) &&
    digest(item.key) &&
    typeof item.file === "string" &&
    item.file.length === 135 &&
    FILE.exec(item.file)?.[1] === item.key &&
    Number.isSafeInteger(item.bytes) &&
    item.bytes > 0 &&
    item.bytes <= LEGACY_ENTRY_BYTES
  );
}

function manifestItems(raw, key, rootId) {
  const body = unwrap(raw, MANIFEST_BYTES, key);
  if (!validManifestHeader(body, rootId)) invalid();
  let total = 0;
  const seen = new Set();
  for (const item of body.entries) {
    if (!validMember(item) || seen.has(item.key)) invalid();
    seen.add(item.key);
    total += item.bytes;
  }
  if (total !== body.totalBytes) invalid();
  return body.entries;
}

function validIdentity(value) {
  return (
    exact(value, ["schema", "profileId", "optionsDigest", "buildId", "runtimeId"]) &&
    value.schema === IDENTITY &&
    typeof value.profileId === "string" &&
    value.profileId.length > 0 &&
    value.profileId.length <= 160 &&
    [value.optionsDigest, value.buildId, value.runtimeId].every(digest)
  );
}

function authenticateEntry(raw, item, key, rootId) {
  if (
    !Buffer.isBuffer(raw) ||
    raw.length !== item.bytes ||
    sourceDigest(raw) !== FILE.exec(item.file)[2]
  )
    invalid();
  const body = unwrap(raw, ENTRY_BYTES, key);
  if (
    !exact(body, ["schema", "rootId", "entry"]) ||
    body.schema !== STORAGE ||
    body.rootId !== rootId
  )
    invalid();
  const entry = body.entry;
  if (!validEntry(entry) || mac(key, "source\0" + entry.sourceId) !== item.key) invalid();
  return entry;
}

function validEntry(entry) {
  return (
    Boolean(entry) &&
    exact(
      entry,
      Object.hasOwn(entry, "retry")
        ? ["sourceId", "sha256", "identity", "reply", "retry"]
        : ["sourceId", "sha256", "identity", "reply"],
    ) &&
    typeof entry.sourceId === "string" &&
    entry.sourceId.isWellFormed() &&
    entry.sourceId.length <= 1024 &&
    digest(entry.sha256) &&
    validIdentity(entry.identity)
  );
}

function sourceBinding(s, entry, rootId) {
  const suffix = entry.sourceId.slice(entry.sourceId.lastIndexOf("."));
  return (
    exact(s, [
      "sourceId",
      "vaultRelativePath",
      "sha256",
      "sourceType",
      "scopeId",
      "profileId",
      "extractionStatus",
      "properties",
      "wikiLinks",
      "diagnostics",
      "pageCount",
      "blocks",
    ]) &&
    s.sourceId === entry.sourceId &&
    s.vaultRelativePath === entry.sourceId &&
    s.sha256 === entry.sha256 &&
    s.scopeId === rootId &&
    s.profileId === entry.identity.profileId &&
    s.sourceType === { ".md": "markdown", ".pdf": "pdf", ".docx": "docx" }[suffix] &&
    s.extractionStatus === entry.reply.status
  );
}

// Until the pinned element schemas are verified, only an empty reply
// can establish coverage without interpreting an unknown collection item.
function reportedComplete(s, status) {
  return (
    status === "empty" &&
    [s.blocks, s.properties, s.wikiLinks, s.diagnostics].every(
      (collection) => Array.isArray(collection) && collection.length === 0,
    ) &&
    (s.sourceType === "pdf"
      ? Number.isSafeInteger(s.pageCount) && s.pageCount > 0
      : s.pageCount === null)
  );
}

function coverage(entry, rootId) {
  const r = entry.reply;
  return (
    exact(r, ["protocolVersion", "requestId", "operation", "status", "source", "error"]) &&
    r.protocolVersion === 5 &&
    r.operation === "extract" &&
    typeof r.requestId === "string" &&
    r.requestId.length === 48 &&
    /^[a-f0-9]{48}$/u.test(r.requestId) &&
    ["ok", "empty"].includes(r.status) &&
    r.error === null &&
    !Object.hasOwn(entry, "retry") &&
    sourceBinding(r.source, entry, rootId) &&
    reportedComplete(r.source, r.status)
  );
}

function classify(entry, observe, rootId) {
  const path = entry.sourceId;
  const profile = PRACTICAL_COORDINATES.profile(path);
  if (!profile) return "unsupported";
  if (!PRACTICAL_COORDINATES.path(path)) return "outOfScope";
  let current;
  try {
    current = observe(path);
  } catch {
    return "observationUnavailable";
  }
  if (current === null) return "outOfScope";
  if (
    !exact(current, ["revision", "identity"]) ||
    !digest(current.revision) ||
    !validIdentity(current.identity) ||
    current.identity.profileId !== profile
  )
    return "observationUnavailable";
  if (current.revision !== entry.sha256) return "stale";
  if (canonical(current.identity) !== canonical(entry.identity)) return "identityMismatch";
  return coverage(entry, rootId) ? "identityMatchUnqualified" : "incomplete";
}

// readEntry(name, declaredBytes) is a trusted bounded read of the authenticated
// archive member. observe(path) resolves only a previously admitted current
// source; null means denied/absent. Neither callback may grant new authority.
// No source identifiers, key, excerpts, digests or file names are returned.
function verifiedItems({ manifest, key, rootId, readEntry, observe }) {
  let items;
  try {
    if (
      !Buffer.isBuffer(key) ||
      key.length !== 32 ||
      !digest(rootId) ||
      typeof readEntry !== "function" ||
      typeof observe !== "function"
    )
      invalid();
    items = manifestItems(manifest, key, rootId);
  } catch {
    throw Error("legacy-manifest-invalid");
  }
  return items;
}

function inspectItems(items, { key, rootId, readEntry, observe }, start, windowed) {
  const counts = Object.fromEntries(outcomes.map((outcome) => [outcome, 0]));
  let attemptedBytes = 0;
  let next = start;
  const end = windowed ? Math.min(items.length, start + 64) : items.length;
  for (; next < end; next++) {
    const item = items[next];
    if (windowed && item.bytes <= ENTRY_BYTES && attemptedBytes + item.bytes > MAX_CORPUS_BYTES)
      break;
    if (item.bytes > ENTRY_BYTES || attemptedBytes + item.bytes > MAX_CORPUS_BYTES) {
      counts.budgetDeferred++;
      continue;
    }
    attemptedBytes += item.bytes;
    let entry;
    try {
      entry = authenticateEntry(readEntry(item.file, item.bytes), item, key, rootId);
    } catch {
      counts.corrupt++;
      continue;
    }
    counts[classify(entry, observe, rootId)]++;
  }
  return { entries: items.length, attemptedBytes, counts, next };
}

export function inspectLegacyDryRun(input) {
  const { entries, attemptedBytes, counts } = inspectItems(verifiedItems(input), input, 0, false);
  return { entries, attemptedBytes, counts };
}

function cursorMac(input, index) {
  return mac(input.key, "legacy-window-v1\0" + sourceDigest(input.manifest) + "\0" + index);
}

function cursorIndex(input, continuation, length) {
  if (continuation === null) return 0;
  if (typeof continuation !== "string" || continuation.length > 69)
    throw Error("legacy-continuation-invalid");
  const fields = /^(0|[1-9][0-9]{0,3})\.([a-f0-9]{64})$/u.exec(continuation);
  if (!fields || Number(fields[1]) >= length || fields[0] !== continuation)
    throw Error("legacy-continuation-invalid");
  if (
    !timingSafeEqual(Buffer.from(fields[2], "hex"), Buffer.from(cursorMac(input, fields[1]), "hex"))
  )
    throw Error("legacy-continuation-invalid");
  return Number(fields[1]);
}

// The trusted caller persists the report and continuation together in private
// migration state. No continuation authorizes source reads or publication.
export function inspectLegacyDryRunWindow(input, continuation = null) {
  const items = verifiedItems(input);
  const start = cursorIndex(input, continuation, items.length);
  const { entries, attemptedBytes, counts, next } = inspectItems(items, input, start, true);
  return {
    entries,
    attemptedBytes,
    counts,
    processed: next - start,
    continuation: next === entries ? null : `${next}.${cursorMac(input, next)}`,
  };
}
