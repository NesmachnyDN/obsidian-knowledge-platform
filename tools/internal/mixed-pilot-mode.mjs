import { COPIED_CORPUS_PROFILE, PERF_STORAGE_ENVELOPE } from "../../core/source-coordinates.mjs";
import { MD_SCALE_PROFILE } from "../../core/extraction-profile.mjs";

export const RESTRICTED_PRACTICAL_MODE = "ordinary-practical-markdown-verified";

// Fixed restricted routes only. Neither is a synthetic mixed selection.
export function restrictedReadProfile(mode) {
  if (mode === RESTRICTED_PRACTICAL_MODE) return MD_SCALE_PROFILE;
  if (mode === COPIED_CORPUS_PROFILE) return COPIED_CORPUS_PROFILE;
}

// Values supplied only by the synthetic launcher. Retain the boolean v5/v6 API.
export function mixedWriterMode(selection) {
  if (selection === false) return null;
  if (selection === true) return "candidate-v6";
  if (selection === "candidate-v8" || selection === PERF_STORAGE_ENVELOPE) return selection;
  throw Error("INVALID_SYNTHETIC_MODE");
}

export function mixedReaderMode(selection, mode) {
  if (!["strict", "verified"].includes(mode)) throw Error("invalid-search-mode");
  const writer = mixedWriterMode(selection);
  const name =
    writer === PERF_STORAGE_ENVELOPE
      ? writer
      : writer === "candidate-v8"
        ? "practical-mixed"
        : writer
          ? "candidate-mixed"
          : "named-mixed";
  return mode === "verified" ? name + "-verified" : name;
}

export function searchEnvelope(mode) {
  if (mode === PERF_STORAGE_ENVELOPE || mode === PERF_STORAGE_ENVELOPE + "-verified")
    return PERF_STORAGE_ENVELOPE;
}
export function isPracticalSearchMode(mode) {
  return (
    Boolean(restrictedReadProfile(mode)) ||
    Boolean(searchEnvelope(mode)) ||
    mode === "practical-mixed" ||
    mode === "practical-mixed-verified"
  );
}
export function isNamedMixedSearchMode(mode) {
  return (
    mode === "named-mixed" ||
    mode === "named-mixed-verified" ||
    (isPracticalSearchMode(mode) && !restrictedReadProfile(mode)) ||
    isCandidateMixedSearchMode(mode)
  );
}
export function isCandidateMixedSearchMode(mode) {
  return mode === "candidate-mixed" || mode === "candidate-mixed-verified";
}
export function isVerifiedSearchMode(mode) {
  return (
    Boolean(restrictedReadProfile(mode)) ||
    mode === PERF_STORAGE_ENVELOPE + "-verified" ||
    mode === "verified" ||
    mode === "practical-mixed-verified" ||
    mode === "named-mixed-verified" ||
    mode === "candidate-mixed-verified"
  );
}
