// Project already verified Markdown byte evidence to normalized editor positions.
const normalized = (text) => text.replace(/\r\n|\r/gu, "\n");

export function markdownEditorTarget(path, bytes, hit) {
  const prefix = normalized(bytes.subarray(0, hit.start).toString("utf8")).split("\n");
  const from = { line: prefix.length - 1, ch: prefix.at(-1).length };
  const to = { line: from.line, ch: from.ch + hit.excerpt.length };
  return { path, text: normalized(bytes.toString("utf8")), from, to };
}
