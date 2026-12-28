const { translate, searchFailure } = require("../internal/search-locale.cjs");
const { validSearch } = require("../fixture-child-protocol.mjs");
const {
  MD_SCALE_PROFILE,
  BATCHED_PDF_PROFILE,
  PDF_PROFILE,
  DOCX_PROFILE,
} = require("../../core/extraction-profile.mjs");

const {
  searchForm,
  propertyPredicate,
  updateFilterSummary,
  createStatus,
  createResults,
  resultButton,
  markExcerpt,
  displayedExcerpt,
  copiedResultDetails,
  expansionButton,
  sourceMatchesButton,
  copiedResultStatus,
  renderGroupingControls,
  styleModal,
  SECONDARY,
} = require("../internal/search-presentation.cjs");

const EXCERPT_POINTS = 240;
const EXCERPT_LINES = 4;
const LINE_BREAK = /(\r\n|[\r\n\u0085\u2028\u2029])/u;

const { DOCX_SCALE_PROFILE } = require("../../core/docx-scale-evidence.mjs");
// Clip only the excerpt body to 240 code points and four lines. The clipping
// ellipsis is presentation, not part of the delivered excerpt, so an excerpt
// that itself ends with the ellipsis can never be mistaken for a clipped one.
function automaticFilter(plugin, query) {
  return plugin.copied && query.predicate?.type === "auto";
}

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

// One legacy final line, same wording for complete and partial windows. The
// DOCX handoff receipt appends the full delivered excerpt after this prefix.
function legacyExcerpt(hit, locale) {
  const { disclosure, excerpt } = displayedExcerpt(hit, locale);
  return disclosure + excerpt;
}

function mixedLocation(hit, named, locale = "en") {
  const path = hit.sourcePath ?? hit.sourceId;
  if ([PDF_PROFILE, BATCHED_PDF_PROFILE].includes(hit.profile))
    return (
      path +
      (named ? ": " : ".pdf: ") +
      translate(locale, "page ") +
      hit.locator.page +
      translate(locale, ", line ") +
      hit.locator.line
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
        ? translate(locale, " chars [") + hit.locator.startChar + "," + hit.locator.endChar + ")"
        : "") +
      (cellRange ? translate(locale, " cell [") + cellRange.join(",") + ")" : "")
    );
  }
  return path + (named ? ":" : ".md:") + hit.line;
}

function resultLocation(hit, plugin, observed, response) {
  if (plugin.mixed) return mixedLocation(hit, plugin.namedMixed, plugin.locale);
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
  for (const field of [modal.filter.key, modal.filter.type, modal.filter.value, modal.filter.reset])
    if (field) field.disabled = value;
}

function closeModal(modal, plugin, dismissed) {
  if (modal.closed) return;
  modal.closed = true;
  modal.navigation?.abort();
  modal.hits = [];
  modal.pins = undefined;
  modal.contentEl.empty();
  const stopped = plugin.stopFixture();
  void (plugin.waitForIdle ? stopped.then(() => modal.idle) : stopped).then(dismissed, () => {});
}

function completeDocxHandoff(modal, outcome, hit, present, current) {
  if (![DOCX_PROFILE, DOCX_SCALE_PROFILE].includes(hit.profile)) throw Error("MISMATCH");
  if (outcome.status === "failed") {
    modal.clear();
    modal.status.textContent = translate(
      modal.locale,
      "DOCX opening request failed. Check that a compatible viewer is available. Search again.",
    );
    return;
  }
  if (outcome.status !== "requested" && outcome.status !== "accepted") throw Error("MISMATCH");
  const status =
    outcome.status === "accepted"
      ? translate(modal.locale, "DOCX opening request accepted.")
      : translate(modal.locale, "DOCX opening requested.");
  const text =
    status +
    translate(modal.locale, " Compatible viewer required; display unverified.\n") +
    mixedLocation(hit, true, modal.locale) +
    "\n" +
    legacyExcerpt(hit, modal.locale);
  const presented = present(text, current);
  if (!current()) return;
  if (presented) finishNavigation(modal, status);
  else {
    modal.clear();
    modal.status.textContent = text;
  }
}

function finishNavigation(surface, status) {
  if (surface.persistent) surface.status.textContent = status;
  else surface.close();
}

function completePdfHandoff(modal, outcome) {
  if (outcome.status === "failed") {
    modal.clear();
    modal.status.textContent = translate(modal.locale, "PDF opening request failed. Search again.");
  } else if (outcome.status === "requested" || outcome.status === "accepted") {
    // The native tab is host-owned. A settled request is not display proof.
    finishNavigation(
      modal,
      outcome.status === "accepted"
        ? translate(modal.locale, "PDF opening request accepted. Display unverified.")
        : translate(modal.locale, "PDF opening requested. Display unverified."),
    );
  } else throw Error("MISMATCH");
}

function completeNavigation(modal, outcome, observed, hit, presentDocx, current) {
  if (!observed) {
    modal.close();
    return;
  }
  if (outcome?.kind === "native-pdf-handoff") {
    completePdfHandoff(modal, outcome);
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
    finishNavigation(
      modal,
      translate(modal.locale, "Original opened. Markdown selection verified."),
    );
  } else if (outcome === undefined)
    finishNavigation(modal, translate(modal.locale, "Opening request completed."));
  else throw Error("MISMATCH");
}

// Reuse the copied owner's admission check before disclosing retained evidence.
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
  const { disclosure, trailing, excerpt } = displayedExcerpt(hit, modal.locale);
  const location = resultLocation(hit, plugin, observed, response);
  const clipped = clippedExcerpt(excerpt);
  const metadata = plugin.copied
    ? copiedResultDetails(hit, response)
    : clipped.clipped
      ? trailing
      : disclosure;
  const range = modal.generation;
  const current = () =>
    Boolean(modal.shown) && !modal.closed && modal.hits === hits && modal.generation === range;
  const term = plugin.copied ? plugin.query?.term : undefined;
  const { button, body } = resultButton(row, location, metadata, clipped.text, {
    locale: modal.locale,
    term,
    clipped: clipped.clipped,
  });
  button.addEventListener("click", () => {
    if (canDisclose(modal, plugin, current, verify)) return modal.select(hit);
  });
  if (clipped.clipped) {
    let open = false;
    const toggle = expansionButton(row, modal.locale, plugin.copied);
    toggle.addEventListener("click", () => {
      if (!canDisclose(modal, plugin, current, verify)) return;
      open = !open;
      const text = open ? excerpt : clipped.text;
      markExcerpt(body, hit, text, term, !open);
      toggle.textContent = translate(modal.locale, open ? "Show less" : "Show more");
      toggle.setAttribute("aria-expanded", String(open));
    });
  }
  if (plugin.copied && plugin.query?.selection?.kind === "sources")
    sourceMatchesButton(row, modal, hit, () => canDisclose(modal, plugin, current, verify));
}

function searchTitle(plugin) {
  if (plugin.copied) return translate(plugin.locale, "OKP Search");
  return plugin.verified ? "OKP synthetic verified-candidate search" : "OKP synthetic search";
}

function searchLabel(plugin) {
  if (plugin.copied) return translate(plugin.locale, "Search Markdown, PDF and DOCX");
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
  modal.status.textContent = translate(modal.locale, "Opening…");
  try {
    const outcome = await plugin.open(hit, current, modal.navigation?.signal);
    if (permitted())
      completeNavigation(modal, outcome, observed, hit, plugin.presentDocx, permitted);
  } catch {
    if (current()) {
      modal.clear();
      modal.status.textContent = translate(modal.locale, "Result unavailable. Search again.");
    }
  } finally {
    modal.navigation = undefined;
    modal.setBusy(false);
  }
}

function renderSearchResults(modal, plugin, observed, response) {
  const hits = observed ? response.hits : response;
  // Check every selected original before publishing any part of the reply.
  // Keep the same pins for later disclosure from the rendered rows.
  const pins =
    plugin.pinDisclosure &&
    hits.map((hit, index) =>
      plugin.pinDisclosure(hit.sourcePath, response.originalStamps?.[index] ?? null),
    );
  if (modal.closed) return;
  if (observed) modal.coverage.textContent = plugin.coverageText(response);
  modal.hits = hits;
  modal.pins = pins;
  modal.shown = true;
  modal.status.textContent = plugin.copied
    ? copiedResultStatus(response, plugin.query.selection, modal.locale)
    : hits.length
      ? translate(modal.locale, "Select a result.")
      : plugin.verified
        ? translate(modal.locale, "No verified candidates. Corpus not exhaustively searched.")
        : observed
          ? translate(modal.locale, "No current matches.")
          : translate(modal.locale, "No results.");
  for (const [index, hit] of hits.entries()) {
    const row = modal.results.createEl("li");
    renderResultRow(modal, row, hit, plugin, observed, response, hits, pins?.[index]);
  }
  if (plugin.copied)
    renderGroupingControls(modal, plugin.query.selection, response, (current) =>
      canDisclose(modal, plugin, current),
    );
  pins?.forEach((verify) => verify());
}

function createSearchModal(Modal, plugin, dismissed, observed = false) {
  const tr = (label) => translate(plugin.locale, label);
  return new (class extends Modal {
    constructor() {
      super(plugin.app);
      this.locale = plugin.locale;
    }

    onOpen() {
      this.closed = false;
      this.shown = false;
      this.busy = false;
      if (plugin.waitForIdle) this.idle = Promise.resolve();
      this.generation = 0;
      this.setTitle(searchTitle(plugin));
      styleModal(this);
      if (plugin.verified)
        this.contentEl.createEl("p", {
          text:
            (plugin.copied ? tr("Pilot copy · originals read-only. ") : "") +
            tr("Verified candidates only. Corpus freshness and completeness unverified."),
          attr: { style: SECONDARY + " margin: 0 0 14px;" },
        });
      const { form, input, submit, filter } = searchForm(
        this.contentEl,
        searchLabel(plugin),
        this.locale,
        plugin.copied,
      );
      Object.assign(this, { input, submit, filter });
      this.status = createStatus(this.contentEl);
      if (observed) this.coverage = createStatus(this.contentEl, true);
      this.results = createResults(this.contentEl, this.locale);
      if (plugin.copied)
        this.groupControls = this.contentEl.createEl("div", {
          attr: { style: "display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; min-width:0;" },
        });
      const edited = () => {
        updateFilterSummary(this.filter, this.locale);
        this.generation++;
        this.clear();
        this.status.textContent = "";
      };
      for (const field of [this.input, this.filter.key, this.filter.value])
        field.addEventListener("input", edited);
      this.filter.type?.addEventListener("change", edited);
      this.filter.reset.addEventListener("click", () => {
        if (this.closed || this.busy) return;
        this.filter.key.value = this.filter.value.value = "";
        if (this.filter.type) this.filter.type.value = "none";
        edited();
        this.filter.key.focus();
      });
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
      this.groupControls?.empty();
      if (observed) this.coverage.textContent = "";
    }

    invalidate() {
      if (this.closed) return;
      this.generation++;
      this.clear();
      this.status.textContent = tr("Sources or access changed. Search again.");
    }

    setBusy(value) {
      setModalBusy(this, plugin.waitForIdle, value);
    }

    fields() {
      return [
        this.input.value,
        this.filter.key.value,
        this.filter.type?.value ?? "auto",
        this.filter.value.value,
      ];
    }

    async search(selection = { kind: "sources", offset: 0 }) {
      if (this.closed || this.busy) return;
      this.generation++;
      this.clear();
      const term = this.input.value;
      if (!validSearch({ term, predicate: null, limit: 5 }) || /\p{Cc}/u.test(term)) {
        this.status.textContent = tr("Enter a valid search term (1–256 characters).");
        return;
      }
      const snapshot = this.fields();
      const query = {
        term,
        predicate: propertyPredicate(...snapshot.slice(1)),
        limit: 5,
        ...(plugin.copied && selection ? { selection } : {}),
      };
      if (!validSearch(query, Boolean(plugin.copied))) {
        this.status.textContent = tr(
          plugin.copied
            ? "Enter a valid property key and value, or leave both empty."
            : "Enter a valid property key, type and value, or leave the filter empty.",
        );
        return;
      }
      const generation = this.generation;
      const current = () =>
        !this.closed &&
        this.generation === generation &&
        this.fields().every((value, i) => value === snapshot[i]);
      this.setBusy(true);
      this.status.textContent = tr("Searching…");
      plugin.query = query;
      try {
        const response = await plugin.search(current);
        if (!canDisclose(this, plugin, current)) return;
        this.render(response);
      } catch (error) {
        if (current()) {
          this.clear();
          this.status.textContent = searchFailure(
            this.locale,
            error?.message,
            automaticFilter(plugin, query),
            plugin.mixed,
          );
        }
      } finally {
        this.setBusy(false);
      }
    }

    render(response) {
      return renderSearchResults(this, plugin, observed, response);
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
