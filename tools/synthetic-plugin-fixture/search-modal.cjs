const { validSearch } = require("../fixture-child-protocol.mjs");
const {
  MD_SCALE_PROFILE,
  BATCHED_PDF_PROFILE,
  PDF_PROFILE,
  DOCX_PROFILE,
} = require("../../core/extraction-profile.mjs");

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/u;
const EXCERPT_POINTS = 240;
const EXCERPT_LINES = 4;
const LINE_BREAK = /(\r\n|[\r\n\u0085\u2028\u2029])/u;
const RESULT_BUTTON_STYLE =
  "display: block; box-sizing: border-box; max-width: 100%; height: auto; white-space: normal; overflow-wrap: anywhere;";

function propertyValue(type, raw) {
  if (type === "string") return raw;
  if (type === "number" && NUMBER.test(raw)) return Number(raw);
  if (type === "boolean" && (raw === "true" || raw === "false")) return raw === "true";
  if (type === "null" && raw === "null") return null;
  if (type === "date" && /^\d{4}-\d{2}-\d{2}$/u.test(raw)) return raw;
  return undefined;
}

function propertyPredicate(key, type, raw) {
  if (type === "none") return key === "" && raw === "" ? null : undefined;
  if (!raw || raw.length > 256 || /\p{Cc}/u.test(raw)) return undefined;
  const list = type.startsWith("list-");
  const atomType = list ? type.slice(5) : type;
  if (list && !["string", "number", "boolean", "null"].includes(atomType)) return undefined;
  const value = propertyValue(atomType, raw);
  if (value === undefined) return undefined;
  return { key, type: list ? "list" : atomType, value };
}

function propertyInputs(form) {
  const key = form.createEl("label", { text: "Property key" }).createEl("input", {
    attr: { type: "text", maxlength: "64" },
  });
  const type = form.createEl("label", { text: "Property type" }).createEl("select");
  for (const [value, text] of [
    ["none", "No filter"],
    ["string", "Text"],
    ["number", "Number"],
    ["boolean", "Boolean (true/false)"],
    ["date", "Date (YYYY-MM-DD)"],
    ["null", "Null (enter null)"],
    ["list-string", "List contains text"],
    ["list-number", "List contains number"],
    ["list-boolean", "List contains boolean (true/false)"],
    ["list-null", "List contains null (enter null)"],
  ]) {
    type.createEl("option", { text, attr: { value } });
  }
  type.value = "none";
  const value = form.createEl("label", { text: "Property value" }).createEl("input", {
    attr: { type: "text", maxlength: "256" },
  });
  return { key, type, value };
}

const { DOCX_SCALE_PROFILE } = require("../../core/docx-scale-evidence.mjs");
// Clip only the excerpt body to 240 code points and four lines. The clipping
// ellipsis is presentation, not part of the delivered excerpt, so an excerpt
// that itself ends with the ellipsis can never be mistaken for a clipped one.
function clippedExcerpt(text) {
  const segments = text.split(LINE_BREAK);
  // A "line" is text between separators: exactly EXCERPT_LINES lines allow
  // EXCERPT_LINES - 1 breaks (2 * EXCERPT_LINES - 1 segments). One more break
  // starts a fifth line, and its separator is not part of the clipped text.
  let clipped = segments.length > EXCERPT_LINES * 2 - 1;
  if (clipped) segments.length = EXCERPT_LINES * 2 - 1;
  const points = [...segments.join("")];
  if (!clipped && points.length <= EXCERPT_POINTS) return { text, clipped: false };
  // Reserve one point for the marker even when only the line limit was exceeded.
  const prefix = points.slice(0, EXCERPT_POINTS - 1);
  if (prefix.at(-1) === "\r" && points[prefix.length] === "\n") prefix.pop();
  return { text: prefix.join("") + "…", clipped: true };
}

// The preview disclosure is presentation metadata, not part of the bounded
// excerpt: keep it separate so a long label/locator prefix can never truncate
// the disclosure that explains the excerpt window. The interval is the
// delivered window [offset, offset + excerpt.length) in the full UTF-16 unit
// of preview.length units; a complete window keeps the short kind label.
// `disclosure` is the legacy metadata prefix ("meta: " / "FTS match — ") used
// for an unclipped collapsed excerpt; `trailing` joins the exact delivered
// excerpt after the same metadata ("meta — " / "FTS match — "), matching the
// existing complete-window wording and the clipped/expanded forms.
function previewDisclosure(hit) {
  const p = hit.preview;
  const label = {
    "fts-match": "FTS match",
    "span-too-wide": "First window (FTS span exceeds window)",
    "span-resource-limit": "First window (FTS preview resource limit)",
    "span-unavailable": "First window (FTS span unverified)",
  }[p.kind];
  // Only a window starting at zero can cover the entire UTF-16 unit.
  if (p.offset === 0 && hit.excerpt.length === p.length)
    return { disclosure: label + " — ", trailing: label + " — " };
  const meta =
    label +
    " [" +
    p.offset +
    ", " +
    (p.offset + hit.excerpt.length) +
    ") of " +
    p.length +
    " UTF-16 units";
  return { disclosure: meta + ": ", trailing: meta + " — " };
}

function displayedExcerpt(hit) {
  return hit.preview
    ? { ...previewDisclosure(hit), excerpt: hit.excerpt }
    : { disclosure: "", trailing: "", excerpt: hit.excerpt };
}

// One legacy final line, same wording for complete and partial windows. The
// DOCX handoff receipt appends the full delivered excerpt after this prefix.
function legacyExcerpt(hit) {
  const { disclosure, excerpt } = displayedExcerpt(hit);
  return disclosure + excerpt;
}

function mixedLocation(hit, named) {
  const path = hit.sourcePath ?? hit.sourceId;
  if ([PDF_PROFILE, BATCHED_PDF_PROFILE].includes(hit.profile))
    return (
      path + (named ? ": page " : ".pdf: page ") + hit.locator.page + ", line " + hit.locator.line
    );
  if ([DOCX_PROFILE, DOCX_SCALE_PROFILE].includes(hit.profile)) {
    const { part, path: elements, cellRange } = hit.locator;
    return (
      path +
      (named ? ": " : ".docx: ") +
      part +
      " [" +
      elements.join(".") +
      "]" +
      (hit.profile === DOCX_SCALE_PROFILE
        ? " chars [" + hit.locator.startChar + "," + hit.locator.endChar + ")"
        : "") +
      (cellRange ? " cell [" + cellRange.join(",") + ")" : "")
    );
  }
  return path + (named ? ":" : ".md:") + hit.line;
}

function resultLocation(hit, plugin, observed, response) {
  if (plugin.mixed) return mixedLocation(hit, plugin.namedMixed);
  const path =
    observed && (plugin.verified || response.summary.basis === "trusted-markdown-plan")
      ? hit.sourcePath
      : (observed ? (hit.sourcePath ?? hit.sourceId) : hit.sourceId) + ".md";
  return path + ":" + hit.line;
}

function setModalBusy(modal, waitForIdle, value) {
  modal.busy = value;
  if (waitForIdle) {
    if (value) {
      const idle = Promise.withResolvers();
      modal.idle = idle.promise;
      modal.finishOperation = idle.resolve;
    } else {
      modal.finishOperation?.();
      modal.finishOperation = undefined;
    }
  }
  if (modal.closed) return;
  modal.input.disabled = value;
  modal.submit.disabled = value;
  for (const field of Object.values(modal.filter)) field.disabled = value;
}

function closeModal(modal, plugin, dismissed) {
  if (modal.closed) return;
  modal.closed = true;
  modal.navigation?.abort();
  modal.hits = [];
  modal.pins = undefined;
  modal.contentEl.empty();
  // Keep the command occupied until the owned worker and operation have retired.
  const stopped = plugin.stopFixture();
  void (plugin.waitForIdle ? stopped.then(() => modal.idle) : stopped).then(dismissed, () => {});
}

function completeDocxHandoff(modal, outcome, hit, present, current) {
  if (![DOCX_PROFILE, DOCX_SCALE_PROFILE].includes(hit.profile)) throw Error("MISMATCH");
  if (outcome.status === "failed") {
    modal.clear();
    modal.status.textContent =
      "DOCX opening request failed. Check that a compatible viewer is available. Search again.";
    return;
  }
  if (outcome.status !== "requested" && outcome.status !== "accepted") throw Error("MISMATCH");
  const status =
    outcome.status === "accepted" ? "DOCX opening request accepted." : "DOCX opening requested.";
  const text =
    status +
    " Compatible viewer required; display unverified.\n" +
    mixedLocation(hit, true) +
    "\n" +
    legacyExcerpt(hit);
  const presented = present(text, current);
  if (!current()) return;
  if (presented) modal.close();
  else {
    modal.clear();
    modal.status.textContent = text;
  }
}

function completeNavigation(modal, outcome, observed, hit, presentDocx, current) {
  if (!observed) {
    modal.close();
    return;
  }
  if (outcome?.kind === "native-pdf-handoff") {
    if (outcome.status === "failed") {
      modal.clear();
      modal.status.textContent = "PDF opening request failed. Search again.";
    } else if (outcome.status === "requested" || outcome.status === "accepted") {
      // The native tab is host-owned. A settled request is not display proof.
      modal.close();
    } else throw Error("MISMATCH");
  } else if (outcome?.kind === "native-docx-handoff") {
    completeDocxHandoff(modal, outcome, hit, presentDocx, current);
  } else if (
    outcome?.kind === "markdown-selection" &&
    (!hit.profile || hit.profile === MD_SCALE_PROFILE)
  ) {
    outcome.verifySelection();
    if (!current()) return;
    // Closing normally restores the selection saved when the modal opened.
    // Preserve only the successfully verified Markdown selection.
    modal.shouldRestoreSelection = false;
    modal.close();
  } else if (outcome === undefined) modal.close();
  else throw Error("MISMATCH");
}

// Local generation checks alone cannot authorize disclosure of previously
// delivered evidence. Reuse the copied owner's existing admission check.
function canDisclose(modal, plugin, current, verify) {
  if (!current()) return false;
  try {
    if (plugin.authorizeDisclosure && !plugin.authorizeDisclosure()) throw Error("REVOKED");
    verify?.();
    return current();
  } catch {
    if (!modal.closed) modal.close();
    return false;
  }
}

function renderResultRow(modal, row, hit, plugin, observed, response, hits, verify) {
  const { disclosure, trailing, excerpt } = displayedExcerpt(hit);
  const location = resultLocation(hit, plugin, observed, response);
  // A preview disclosure explains the delivered window and is never clipped.
  // An unclipped excerpt keeps the legacy "<meta>: excerpt" wording; a clipped
  // excerpt uses the separated form so the clipping ellipsis is presentation
  // only and never reads as delivered excerpt text. Expansion always restores
  // the exact delivered excerpt after the same metadata with an em dash.
  const clipped = clippedExcerpt(excerpt);
  const prefix = location + " — " + (clipped.clipped ? trailing : disclosure);
  const range = modal.generation;
  const current = () =>
    Boolean(modal.shown) && !modal.closed && modal.hits === hits && modal.generation === range;
  const button = row.createEl("button", {
    text: prefix + clipped.text,
    attr: { type: "button", style: RESULT_BUTTON_STYLE },
  });
  // Both controls are native `button` elements, so Enter/Space keyboard
  // activation is provided by the host; the handler only guards staleness.
  button.addEventListener("click", () => {
    if (canDisclose(modal, plugin, current, verify)) return modal.select(hit);
  });
  if (!clipped.clipped) return;
  let open = false;
  const toggle = row.createEl("button", {
    text: "Show more",
    attr: { type: "button", "aria-expanded": "false", style: RESULT_BUTTON_STYLE },
  });
  toggle.addEventListener("click", () => {
    if (!canDisclose(modal, plugin, current, verify)) return;
    open = !open;
    button.textContent = prefix + (open ? excerpt : clipped.text);
    toggle.textContent = open ? "Show less" : "Show more";
    toggle.setAttribute("aria-expanded", String(open));
  });
}

function searchTitle(plugin) {
  if (plugin.copied) return "OKP copied corpus search (read-only)";
  return plugin.verified ? "OKP synthetic verified-candidate search" : "OKP synthetic search";
}

function searchLabel(plugin) {
  if (plugin.copied) return "Search Markdown, PDF and DOCX";
  return plugin.mixed ? "Search mixed fixtures" : "Search Markdown fixtures";
}

async function selectResult(modal, plugin, observed, hit) {
  if (modal.closed || modal.busy || !modal.hits.includes(hit)) return;
  const generation = modal.generation;
  const current = () =>
    !modal.closed && modal.generation === generation && modal.hits.includes(hit);
  // Retain the rendered row's original pin across the asynchronous host
  // request, including synchronous Notice publication and modal fallback.
  const verify = modal.pins?.[modal.hits.indexOf(hit)];
  const permitted = () => canDisclose(modal, plugin, current, verify);
  if (!permitted()) return;
  modal.setBusy(true);
  if (plugin.namedMixed) modal.navigation = new AbortController();
  modal.status.textContent = "Opening…";
  try {
    const outcome = await plugin.open(hit, current, modal.navigation?.signal);
    if (permitted())
      completeNavigation(modal, outcome, observed, hit, plugin.presentDocx, permitted);
  } catch {
    if (current()) {
      modal.clear();
      modal.status.textContent = "Result unavailable. Search again.";
    }
  } finally {
    modal.navigation = undefined;
    modal.setBusy(false);
  }
}

function createSearchModal(Modal, plugin, dismissed, observed = false) {
  return new (class extends Modal {
    constructor() {
      super(plugin.app);
    }

    onOpen() {
      this.closed = false;
      this.shown = false;
      this.busy = false;
      if (plugin.waitForIdle) this.idle = Promise.resolve();
      this.generation = 0;
      this.setTitle(searchTitle(plugin));
      if (plugin.verified)
        this.contentEl.createEl("p", {
          text: "Verified candidates only. Corpus freshness and completeness unverified.",
        });
      const form = this.contentEl.createEl("form");
      const label = form.createEl("label", {
        text: searchLabel(plugin),
      });
      this.input = label.createEl("input", { attr: { type: "text", maxlength: "256" } });
      this.filter = propertyInputs(form);
      this.submit = form.createEl("button", { text: "Search", attr: { type: "submit" } });
      this.status = this.contentEl.createEl("p", { attr: { role: "status" } });
      if (observed) this.coverage = this.contentEl.createEl("p", { attr: { role: "status" } });
      this.results = this.contentEl.createEl("ol");
      const edited = () => {
        this.generation++;
        this.clear();
        this.status.textContent = "";
      };
      for (const field of [this.input, this.filter.key, this.filter.value])
        field.addEventListener("input", edited);
      this.filter.type.addEventListener("change", edited);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        return this.search();
      });
      this.input.focus();
    }

    clear() {
      this.navigation?.abort();
      this.shown = false;
      this.hits = [];
      this.pins = undefined;
      this.results.empty();
      if (observed) this.coverage.textContent = "";
    }

    invalidate() {
      if (this.closed) return;
      this.generation++;
      this.clear();
      this.status.textContent = "Sources or access changed. Search again.";
    }

    setBusy(value) {
      setModalBusy(this, plugin.waitForIdle, value);
    }

    fields() {
      return [
        this.input.value,
        this.filter.key.value,
        this.filter.type.value,
        this.filter.value.value,
      ];
    }

    async search() {
      if (this.closed || this.busy) return;
      this.generation++;
      this.clear();
      const term = this.input.value;
      if (!validSearch({ term, predicate: null, limit: 5 }) || /\p{Cc}/u.test(term)) {
        this.status.textContent = "Enter a valid search term (1–256 characters).";
        return;
      }
      const snapshot = this.fields();
      const query = { term, predicate: propertyPredicate(...snapshot.slice(1)), limit: 5 };
      if (!validSearch(query)) {
        this.status.textContent =
          "Enter a valid property key, type and value, or leave the filter empty.";
        return;
      }
      const generation = this.generation;
      const current = () =>
        !this.closed &&
        this.generation === generation &&
        this.fields().every((value, i) => value === snapshot[i]);
      this.setBusy(true);
      this.status.textContent = "Searching…";
      plugin.query = query;
      try {
        const response = await plugin.search(current);
        if (!canDisclose(this, plugin, current)) return;
        this.render(response);
      } catch (error) {
        if (current()) {
          this.clear();
          this.status.textContent =
            plugin.mixed && error?.message === "RESULT_LIMIT"
              ? "Result exceeds bounded delivery. Refine the query."
              : "Search unavailable.";
        }
      } finally {
        this.setBusy(false);
      }
    }

    render(response) {
      const hits = observed ? response.hits : response;
      // Check every selected original before publishing any part of the reply.
      // Keep the same pins for later disclosure from the rendered rows.
      const pins =
        plugin.pinDisclosure &&
        hits.map((hit, index) =>
          plugin.pinDisclosure(hit.sourcePath, response.originalStamps?.[index] ?? null),
        );
      if (this.closed) return;
      if (observed) this.coverage.textContent = plugin.coverageText(response);
      this.hits = hits;
      this.pins = pins;
      this.shown = true;
      this.status.textContent = hits.length
        ? "Select a result."
        : plugin.verified
          ? "No verified candidates. Corpus not exhaustively searched."
          : observed
            ? "No current matches."
            : "No results.";
      for (const [index, hit] of hits.entries()) {
        const row = this.results.createEl("li");
        renderResultRow(this, row, hit, plugin, observed, response, hits, pins?.[index]);
      }
      pins?.forEach((verify) => verify());
    }

    select(hit) {
      return selectResult(this, plugin, observed, hit);
    }

    onClose() {
      closeModal(this, plugin, dismissed);
    }
  })(plugin.app);
}

function registerInteractiveSearch(Modal, plugin) {
  plugin.addCommand({
    id: "interactive-search-fixture",
    name: "Interactive OKP synthetic search",
    callback: () => {
      if (plugin.interactive || plugin.busy) return;
      plugin.interactive = createSearchModal(Modal, plugin, () => {
        plugin.interactive = undefined;
      });
      plugin.interactive.open();
    },
  });
}

module.exports = { createSearchModal, registerInteractiveSearch };
