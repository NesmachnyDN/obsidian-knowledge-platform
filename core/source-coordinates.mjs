// Coordinate shape only; the owning application supplies admission and exact paths.
const FIXTURE_ID = /^(?:g\d{2}|b\d{6})$/u;
const SOURCE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export function isFixtureId(id) {
  return typeof id === "string" && FIXTURE_ID.test(id);
}

function isSourceId(id) {
  return typeof id === "string" && SOURCE_ID.test(id);
}

function isMarkdownPath(path) {
  return (
    typeof path === "string" &&
    path.length <= 1024 &&
    path.isWellFormed() &&
    path.endsWith(".md") &&
    Buffer.byteLength(path) <= 1024 &&
    !/[\\:\p{Cc}]/u.test(path) &&
    path.split("/").every((part) => part && !part.startsWith(".") && Buffer.byteLength(part) <= 255)
  );
}

export const MAX_MARKDOWN_BATCH = 16;

export const FIXTURE_COORDINATES = Object.freeze({
  id: isFixtureId,
  path: isFixtureId,
  basis: "trusted-synthetic-plan",
});
export const MARKDOWN_COORDINATES = Object.freeze({
  id: isSourceId,
  path: isMarkdownPath,
  basis: "trusted-markdown-plan",
});
