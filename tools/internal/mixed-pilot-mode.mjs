// Values supplied only by the synthetic launcher. Retain the boolean v5/v6 API.
export function mixedWriterMode(selection) {
  if (selection === false) return null;
  if (selection === true) return "candidate-v6";
  if (selection === "candidate-v8") return selection;
  throw Error("INVALID_SYNTHETIC_MODE");
}

export function mixedReaderMode(selection, mode) {
  if (!["strict", "verified"].includes(mode)) throw Error("invalid-search-mode");
  const writer = mixedWriterMode(selection);
  const name =
    writer === "candidate-v8" ? "practical-mixed" : writer ? "candidate-mixed" : "named-mixed";
  return mode === "verified" ? name + "-verified" : name;
}

export function isPracticalSearchMode(mode) {
  return mode === "practical-mixed" || mode === "practical-mixed-verified";
}
export function isNamedMixedSearchMode(mode) {
  return (
    mode === "named-mixed" ||
    mode === "named-mixed-verified" ||
    isPracticalSearchMode(mode) ||
    isCandidateMixedSearchMode(mode)
  );
}
export function isCandidateMixedSearchMode(mode) {
  return mode === "candidate-mixed" || mode === "candidate-mixed-verified";
}
export function isVerifiedSearchMode(mode) {
  return (
    mode === "verified" ||
    mode === "practical-mixed-verified" ||
    mode === "named-mixed-verified" ||
    mode === "candidate-mixed-verified"
  );
}
