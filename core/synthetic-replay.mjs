import { createHmac, timingSafeEqual } from "node:crypto";
import { enumerableData, exactJsonRecord } from "./evidence-shape.mjs";
import { sourceDigest } from "./source-primitives.mjs";
import { PRACTICAL_COORDINATES } from "./source-coordinates.mjs";
import { BATCHED_PDF_PROFILE } from "./extraction-profile.mjs";
import { DOCX_SCALE_PROFILE, MAX_DOCX_SCALE_REPLY } from "./docx-scale-evidence.mjs";

const DOMAIN = "okp:public-synthetic:practical-replay:v1\0";
export const MAX_PDF_TRANSCRIPT = 128 * 1024 ** 2;
const PINS = ["producer", "build", "runtime", "options"];
const isPin = (value) =>
  typeof value === "string" && value.length === 64 && /^[0-9a-f]{64}$/u.test(value);

function requireReplay(condition) {
  if (!condition) throw Error("invalid-synthetic-replay");
}

export function bindReplayAuthority(scope, config) {
  requireReplay(scope === "public" && exactJsonRecord(config, ["key", "admit"]));
  const { key, admit } = config;
  requireReplay(Buffer.isBuffer(key) && key.length === 32 && typeof admit === "function");
  return { key: Buffer.from(key), admit };
}

function checkedCoverage(coverage) {
  requireReplay(
    exactJsonRecord(coverage, ["outcome", "reasons", "pages", "units", "excerptBytes"]),
  );
  const { outcome, reasons, pages, units, excerptBytes } = coverage;
  requireReplay(outcome === "partial" || outcome === "complete");
  requireReplay(Array.isArray(reasons) && reasons.length <= 8);
  const list = [];
  for (let i = 0; i < reasons.length; i++) {
    requireReplay(enumerableData(reasons, i));
    const reason = reasons[i];
    requireReplay(typeof reason === "string" && reason.length <= 64);
    list.push(reason);
  }
  requireReplay(pages === null || (Number.isSafeInteger(pages) && pages > 0));
  requireReplay(
    [units, excerptBytes].every((n) => Number.isSafeInteger(n) && n >= 0 && !Object.is(n, -0)),
  );
  return [outcome, list, pages, units, excerptBytes];
}

function digest(buffer, signal) {
  signal?.throwIfAborted();
  const digest = sourceDigest(buffer);
  signal?.throwIfAborted();
  return digest;
}

// Only the admitted observation supplies identity and producer pins. The retained
// record contributes bytes and a tag, never a choice of scope, profile or key.
export function verifiedReplay(authority, { claim, bytes }, signal) {
  const { scope, id, pathKey, revision, profile } = claim;
  const pdf = profile === BATCHED_PDF_PROFILE;
  requireReplay(scope === "public" && PRACTICAL_COORDINATES.id(id));
  requireReplay(
    PRACTICAL_COORDINATES.path(pathKey) && PRACTICAL_COORDINATES.profile(pathKey) === profile,
  );
  requireReplay((pdf || profile === DOCX_SCALE_PROFILE) && isPin(revision));
  signal?.throwIfAborted();
  const identity = Object.freeze({ scope, id, pathKey, revision, profile });
  const { admit } = authority;
  const admitted = admit(identity);
  requireReplay(
    exactJsonRecord(admitted, [...Object.keys(identity), ...PINS, "original", "retained"]),
  );
  requireReplay(Object.keys(identity).every((field) => admitted[field] === identity[field]));
  const pins = PINS.map((field) => admitted[field]);
  requireReplay(pins.every(isPin));
  const { original, retained } = admitted;
  requireReplay(Buffer.isBuffer(original) && original.length === bytes && bytes > 0);
  requireReplay(
    bytes <= PRACTICAL_COORDINATES.maxBytes(pathKey) && digest(original, signal) === revision,
  );
  requireReplay(exactJsonRecord(retained, ["transcript", "coverage", "mac"]));
  const { transcript, coverage, mac } = retained;
  requireReplay(Buffer.isBuffer(mac) && mac.length === 32);
  requireReplay(Buffer.isBuffer(transcript) && transcript.length > 0);
  requireReplay(transcript.length <= (pdf ? MAX_PDF_TRANSCRIPT : MAX_DOCX_SCALE_REPLY));
  const summary = checkedCoverage(coverage);
  // Parse only the authenticated snapshot, even if the caller changes its buffer.
  const frame = Buffer.from(transcript);
  const fields = [
    scope,
    id,
    pathKey,
    revision,
    bytes,
    profile,
    ...pins,
    summary,
    frame.length,
    digest(frame, signal),
  ];
  const tag = createHmac("sha256", authority.key)
    .update(DOMAIN)
    .update(JSON.stringify(fields))
    .digest();
  requireReplay(timingSafeEqual(tag, mac));
  return { frame, summary };
}

export function checkReplayCoverage(summary, outcome, reasons, pages, units, excerptBytes) {
  requireReplay(
    JSON.stringify(summary) === JSON.stringify([outcome, reasons, pages, units, excerptBytes]),
  );
}
