// Mirrors the conservative subset of unicode61 tokenchars '-_.'.
// Do not guess normalized/stemmed/diacritic or punctuation-split matches.
const QUERY = /^[\p{L}\p{M}\p{N}_.-]+(?: +[\p{L}\p{M}\p{N}_.-]+)*$/u;
const TOKEN = /[\p{L}\p{M}\p{N}_.-]/u;
// The installed host can omit --text-highlight-bg outside the Markdown view.
// Preserve a theme's highlight token when present, otherwise tint its yellow
// on the current surface so the native text foreground stays readable.
const STYLE =
  "background:var(--text-highlight-bg, rgba(var(--color-yellow-rgb, 224, 172, 0), 0.32)); color:var(--text-normal); padding:0;";

function rightBoundary(text, end, right, plainWord) {
  if (end === text.length) return right;
  const after = String.fromCodePoint(text.codePointAt(end));
  if (!TOKEN.test(after)) return true;
  if (after !== "." || !plainWord) return false;
  return end + 1 === text.length
    ? right
    : !TOKEN.test(String.fromCodePoint(text.codePointAt(end + 1)));
}

function leftBoundary(text, start, left) {
  if (!start) return left;
  const previous = text.charCodeAt(start - 1);
  const position = previous >= 0xdc00 && previous <= 0xdfff && start > 1 ? start - 2 : start - 1;
  return !TOKEN.test(String.fromCodePoint(text.codePointAt(position)));
}

function ranges(text, term, { left = true, right = true } = {}) {
  if (
    typeof term !== "string" ||
    term.length > 256 ||
    !QUERY.test(term) ||
    !/[\p{L}\p{N}]/u.test(term) ||
    text.length > 1024
  )
    return [];
  const pattern = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "giu");
  const result = [];
  for (const match of text.matchAll(pattern)) {
    const start = match.index,
      end = start + match[0].length;
    if (
      !leftBoundary(text, start, left) ||
      !rightBoundary(text, end, right, /^\p{L}[\p{L}\p{M}]*$/u.test(term))
    )
      continue;
    result.push([start, end]);
  }
  return result;
}

function markText(element, text, term, options) {
  const matches = ranges(text, term, options);
  element.textContent = matches.length ? "" : text;
  if (!matches.length) return;
  let offset = 0;
  for (const [start, end] of matches) {
    if (start > offset) element.createEl("span", { text: text.slice(offset, start) });
    element.createEl("mark", { text: text.slice(start, end), attr: { style: STYLE } });
    offset = end;
  }
  if (offset < text.length) element.createEl("span", { text: text.slice(offset) });
}

module.exports = { ranges, markText };
