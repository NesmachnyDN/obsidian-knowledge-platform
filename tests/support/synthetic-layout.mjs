// Deterministic synthetic text-layout model for issue #128 checks.
//
// This is NOT host rendering evidence: it does not load fonts or observe
// Obsidian. It computes wrapped box geometry from the modal's exact inline
// style contract and a fixed, documented monospace cell metric so overflow,
// clipping and control bounds are reproducible on any runner and fail when
// the contract regresses. Real 1024x799 host evidence remains a separate,
// still-missing obligation recorded in the issue.

export const VIEWPORT = Object.freeze({ width: 1024, height: 799 });
// Conservative cell/line estimates for the modality's monospace UI font.
export const METRICS = Object.freeze({ cellWidth: 9, lineHeight: 22 });
// Conservative modal padding/chrome allowance for a reduced viewport. This is
// not Obsidian's exact CSS; it only bounds the reduced content box.
export const MODAL_CHROME = Object.freeze({ horizontal: 32, vertical: 240 });

export function inlineStyle(style) {
  return Object.fromEntries(
    style
      .split(";")
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => {
        const at = entry.indexOf(":");
        return [entry.slice(0, at).trim(), entry.slice(at + 1).trim()];
      }),
  );
}

// Estimate fixed cells after normal whitespace collapse. This omits font
// shaping, word boundaries and host CSS. It cannot establish rendered bounds.
function cellCount(text) {
  const collapsed = text.replace(/[ \t\r\n]+/gu, " ").replace(/^ | $/gu, "");
  return [...collapsed].length;
}

export function wrapCount(text, unitsPerLine) {
  return Math.max(1, Math.ceil(cellCount(text) / unitsPerLine));
}

// Compute a deterministic content box for `text`. `max-width: 100%` and
// `height: auto` are the required contract; a fixed height or unbounded width
// throws so a clipped or overflowed control is never silently modeled as OK.
export function measureWrapped(text, { style, width, height }) {
  const declared = inlineStyle(style);
  if (declared["white-space"] !== "normal") throw Error("UNWRAPPABLE");
  if (declared["overflow-wrap"] !== undefined && declared["overflow-wrap"] !== "anywhere")
    throw Error("UNBREAKABLE_TOKEN");
  if (declared.height && declared.height !== "auto") throw Error("FIXED_HEIGHT");
  if (declared["max-width"] !== undefined && declared["max-width"] !== "100%")
    throw Error("UNBOUNDED_WIDTH");
  const units = Math.max(1, Math.floor(width / METRICS.cellWidth));
  const cells = cellCount(text);
  const lines = Math.max(1, Math.ceil(cells / units));
  const boxHeight = lines * METRICS.lineHeight;
  const boxWidth = Math.min(cells, units) * METRICS.cellWidth;
  return {
    units,
    lines,
    height: boxHeight,
    width: boxWidth,
    overViewport: boxWidth > width || (height !== undefined && boxHeight > height),
  };
}

// Return the inline declarations issue #128 requires on navigation controls.
export function buttonStyleContract(button) {
  const declared = inlineStyle(button.attr.style ?? "");
  return {
    maxWidth: declared["max-width"],
    height: declared.height,
    whiteSpace: declared["white-space"],
    overflowWrap: declared["overflow-wrap"],
  };
}

export function assertStyleContract(button) {
  const contract = buttonStyleContract(button);
  if (
    contract.maxWidth !== "100%" ||
    contract.height !== "auto" ||
    contract.whiteSpace !== "normal" ||
    contract.overflowWrap !== "anywhere"
  )
    throw Error("STYLE_CONTRACT");
}

// The disclosure toggle is a separate bounded native button. Issue #128
// requires max-width: 100%, height: auto and white-space: normal; it carries
// no navigation overflow-wrap requirement and keeps its own contract.
export function assertToggleStyleContract(button) {
  const contract = buttonStyleContract(button);
  if (
    contract.maxWidth !== "100%" ||
    contract.height !== "auto" ||
    contract.whiteSpace !== "normal"
  )
    throw Error("CONTROL_STYLE_CONTRACT");
}

// Measure one modal result row in a 1024x799 viewport. `row` is the list item
// from the modal test-double; its first child is the navigation button and an
// optional second child is the disclosure toggle.
export function measureRow(row, { viewport = VIEWPORT } = {}) {
  const contentWidth = viewport.width - MODAL_CHROME.horizontal;
  const contentHeight = viewport.height - MODAL_CHROME.vertical;
  const buttons = row.children.filter((child) => child.tag === "button");
  if (!buttons.length) throw Error("MISSING_BUTTON");
  const [navigation, toggle] = buttons;
  // Navigation is always the first child and a native button; a separate
  // toggle, when present, is a second child and a native button. No row may
  // hide an extra button after the toggle.
  if (row.children[0]?.tag !== "button") throw Error("NAVIGATION_NOT_BUTTON");
  if (row.children.length > 2) throw Error("UNEXPECTED_ROW_CHILD");
  if (row.children[1] && row.children[1].tag !== "button") throw Error("TOGGLE_NOT_BUTTON");
  assertStyleContract(navigation);
  const content = measureWrapped(navigation.textContent, {
    style: navigation.attr.style,
    width: contentWidth,
    height: contentHeight,
  });
  let toggleBox = { width: 0, height: 0, lines: 0, overViewport: false };
  if (toggle) {
    assertToggleStyleContract(toggle);
    const measured = measureWrapped(toggle.textContent, {
      style: toggle.attr.style,
      width: contentWidth,
      height: contentHeight,
    });
    toggleBox = {
      width: measured.width,
      height: measured.height,
      lines: measured.lines,
      overViewport: measured.overViewport,
    };
  }
  const width = Math.max(content.width, toggleBox.width);
  const height = content.height + toggleBox.height;
  return {
    contentWidth,
    contentHeight,
    content,
    toggle: toggleBox,
    width,
    height,
    fitsViewport: width <= contentWidth && height <= contentHeight,
    controlBoundsInsideViewport: content.width <= contentWidth && toggleBox.width <= contentWidth,
  };
}

export function assertRowFits(row, viewport = VIEWPORT) {
  const measured = measureRow(row, { viewport });
  if (!measured.fitsViewport) throw Error("OVERFLOW_HEIGHT_OR_WIDTH");
  if (!measured.controlBoundsInsideViewport) throw Error("CONTROL_OUTSIDE_VIEWPORT");
  return measured;
}
