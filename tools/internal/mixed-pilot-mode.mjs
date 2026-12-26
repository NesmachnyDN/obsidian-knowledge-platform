import { PERF_STORAGE_ENVELOPE } from "../../core/source-coordinates.mjs";

export const RESTRICTED_PRACTICAL_MODE = "ordinary-practical-markdown-verified";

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
    mode === RESTRICTED_PRACTICAL_MODE ||
    Boolean(searchEnvelope(mode)) ||
    mode === "practical-mixed" ||
    mode === "practical-mixed-verified"
  );
}
export function isNamedMixedSearchMode(mode) {
  return (
    mode === "named-mixed" ||
    mode === "named-mixed-verified" ||
    (isPracticalSearchMode(mode) && mode !== RESTRICTED_PRACTICAL_MODE) ||
    isCandidateMixedSearchMode(mode)
  );
}
export function isCandidateMixedSearchMode(mode) {
  return mode === "candidate-mixed" || mode === "candidate-mixed-verified";
}
export function isVerifiedSearchMode(mode) {
  return (
    mode === RESTRICTED_PRACTICAL_MODE ||
    mode === PERF_STORAGE_ENVELOPE + "-verified" ||
    mode === "verified" ||
    mode === "practical-mixed-verified" ||
    mode === "named-mixed-verified" ||
    mode === "candidate-mixed-verified"
  );
}
