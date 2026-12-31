const {
  isNamedMixedSearchMode,
  isVerifiedSearchMode,
} = require("../../tools/internal/mixed-pilot-mode.mjs");
const { isDeepStrictEqual } = require("node:util");
const { COPIED_CORPUS_PROFILE } = require("../../core/source-coordinates.mjs");
const { CURRENT_OUTCOMES, CURRENT_FRESHNESS } = require("../../core/coverage-contract.mjs");
const { searchLocale, translate } = require("../../tools/internal/search-locale.cjs");
const { createSearchModal } = require("../../tools/synthetic-plugin-fixture/search-modal.cjs");

function counts(keys, values) {
  return keys.map((key) => key + ": " + values[key]).join(", ");
}

function coverageText(summary) {
  return [
    "Observed synthetic plan at search time — " +
      (summary.completeWithinPlan ? "complete within plan." : "incomplete within plan."),
    "Planned: " +
      summary.planned +
      "; excluded: " +
      summary.excluded +
      "; unplanned: " +
      summary.unplanned +
      ".",
    "Outcomes — " + counts(CURRENT_OUTCOMES, summary.outcomes) + ".",
    "Freshness — " + counts(CURRENT_FRESHNESS, summary.freshness) + ".",
  ].join(" ");
}

// One dismissible, plain-text receipt, owned by the registration. It can
// outlive the search modal but is cleared on observed invalidation or unload.
function createDocxNotice(Notice) {
  let notice, messageEl;
  let generation = 0,
    showing = false,
    clearing = false,
    constructionFailed = false,
    possiblyVisibleEvidence = false;
  function neutralize() {
    for (const clear of [
      () => (messageEl.textContent = ""),
      () => notice.setMessage(""),
      () => messageEl.replaceChildren(),
    ]) {
      try {
        clear();
        possiblyVisibleEvidence = false;
        return;
      } catch {
        // Try the next public API once, even if the previous call threw.
      }
    }
    // A throwing operation can still have cleared the DOM before failing.
    try {
      if (messageEl?.textContent === "") possiblyVisibleEvidence = false;
    } catch {
      // Without a successful operation or readable empty message, retain evidence risk.
    }
  }
  function retire(hide = true) {
    if (!notice || clearing) return;
    clearing = true;
    try {
      // Neutralize the public message element before calling into the host.
      // Keep ownership if hide throws so subsequent cleanup can retry.
      neutralize();
      if (hide) {
        notice.hide();
        notice = messageEl = undefined;
        possiblyVisibleEvidence = false;
      }
    } catch {
      console.error(
        possiblyVisibleEvidence
          ? "OKP DOCX receipt cleanup unresolved"
          : "OKP DOCX receipt hide failed",
      );
    } finally {
      clearing = false;
    }
  }
  function clear() {
    generation++;
    // A reentrant invalidation clears any text immediately. The publisher
    // still owns retirement until its synchronous host call has returned.
    retire(!showing);
  }
  return {
    clear,
    async retirement(workerRetirement) {
      try {
        await workerRetirement;
      } catch (error) {
        if (possiblyVisibleEvidence)
          throw new AggregateError(
            [error, Error("DOCX_UI_CLEANUP_UNRESOLVED")],
            "UNRETIRED: DOCX_UI_CLEANUP_UNRESOLVED",
          );
        throw error;
      }
      if (possiblyVisibleEvidence) throw Error("DOCX_UI_CLEANUP_UNRESOLVED");
    },
    show(text, current) {
      if (showing || clearing) return false;
      showing = true;
      const at = generation;
      const check = () => {
        if (!current() || generation !== at) throw Error("REVOKED");
      };
      let created = false,
        published = false;
      try {
        check();
        retire();
        check();
        if (notice || constructionFailed) return false;
        try {
          // A throwing or reentrant constructor must never receive evidence.
          notice = new Notice("", 0);
          created = true;
          messageEl = notice.messageEl;
        } catch {
          // Construction may have left a blank host notice without a handle.
          if (!created) constructionFailed = true;
          check();
          return false;
        }
        check();
        try {
          possiblyVisibleEvidence = true;
          messageEl.textContent = text;
        } catch {
          check();
          return false;
        } finally {
          // A reentrant clear may run before the host finishes assigning text.
          possiblyVisibleEvidence = true;
        }
        check();
        published = true;
        return true;
      } finally {
        if (!published && (created || generation !== at)) retire();
        showing = false;
      }
    },
  };
}

// Both dispatch and receipt publication are fenced by the same modal and
// owner authority. The navigation implementation is supplied by the owner.
function createOwnedSearchModal(
  Modal,
  app,
  session,
  navigateOriginal,
  dismissed,
  admitted,
  binary,
  quarantine,
) {
  const permitted = (current) => () => admitted() && current() && !session.failed?.();
  const navigate = (hit, current, recheck, signal) =>
    navigateOriginal(
      hit,
      permitted(current),
      recheck,
      binary && { ...binary, signal, quarantine, persistent: Modal.persistent === true },
    );
  const present = (text, current) => binary.notice.show(text, permitted(current));
  return createObservedSearchModal(
    Modal,
    app,
    session,
    navigate,
    dismissed,
    present,
    () => admitted() && !session.failed?.(),
    binary?.locale ?? Modal.locale,
  );
}

// Headless-ready adapter only: the trusted caller supplies the existing
// validated observed session and an original-verifying navigation callback.
// No Obsidian host/runtime or watcher is admitted by this module.
function createObservedSearchModal(
  Modal,
  app,
  session,
  navigate,
  dismissed,
  presentDocx,
  authorizeDisclosure,
  hostLocale = Modal.locale,
) {
  const copied =
    session.profile === COPIED_CORPUS_PROFILE &&
    session.searchMode === COPIED_CORPUS_PROFILE &&
    session.scope === "restricted";
  const locale = copied ? searchLocale(hostLocale) : "en";
  const tr = (label) => translate(locale, label);
  const plugin = {
    app,
    locale,
    copied,
    trial: copied ? session.trial : undefined,
    mixed: copied || session.mixed === true,
    namedMixed: copied || isNamedMixedSearchMode(session.searchMode),
    verified: isVerifiedSearchMode(session.searchMode),
    waitForIdle: session.waitForIdle === true,
    presentDocx,
    authorizeDisclosure: copied ? authorizeDisclosure : undefined,
    pinDisclosure: copied ? session.pinFile : undefined,
    coverageText(response) {
      if (this.verified) {
        if (
          response.basis !== "verified-index-candidates" ||
          response.corpusFreshness !== "unverified" ||
          response.completeWithinPlan !== false ||
          !Number.isSafeInteger(response.withheld) ||
          response.withheld < 0
        )
          throw Error("MISMATCH");
        if (copied && response.window)
          return (
            tr(
              "Copied index · coverage may be partial · freshness unverified · withheld on page: ",
            ) +
            response.withheld +
            (response.hits.length ? "" : tr(". Empty results are not exhaustive."))
          );
        return (
          (copied
            ? tr(
                "Copied corpus. Unsupported, oversized or partially extracted content may be missing. ",
              )
            : session.scope === "restricted"
              ? "Selected subtree only. Unsupported files and partial notes may be missing. "
              : "") +
          tr(
            "Verified candidates only — corpus freshness and completeness unverified. Withheld: ",
          ) +
          response.withheld +
          tr(". Empty results are not exhaustive.")
        );
      }
      return coverageText(response.summary);
    },
    async search(current) {
      const query = this.query;
      this.trial?.begin("readyWait");
      await session.ready;
      this.trial?.end("readyWait");
      if (!current()) throw Error("REVOKED");
      return session.search(query, current);
    },
    async open(hit, current, signal) {
      const recheck = async () => {
        if (!current()) throw Error("REVOKED");
        const fresh = await this.search(current);
        if (!current() || !fresh.hits.some((row) => isDeepStrictEqual(row, hit)))
          throw Error("REVOKED");
      };
      await recheck();
      return navigate(hit, current, recheck, signal);
    },
    async stopFixture() {
      session.revoke();
      await session.exited;
    },
  };
  return createSearchModal(Modal, plugin, dismissed, true);
}

module.exports = { createObservedSearchModal, createDocxNotice, createOwnedSearchModal };
