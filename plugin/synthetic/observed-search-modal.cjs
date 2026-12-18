const { isDeepStrictEqual } = require("node:util");
const { CURRENT_OUTCOMES, CURRENT_FRESHNESS } = require("../../core/coverage-contract.mjs");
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
  let notice;
  function clear() {
    const previous = notice;
    notice = undefined;
    try {
      previous?.hide();
    } catch {
      console.error("OKP DOCX receipt cleanup failed");
    }
  }
  return {
    clear,
    show(text, current) {
      if (!current()) throw Error("REVOKED");
      clear();
      if (!current()) throw Error("REVOKED");
      try {
        notice = new Notice(text, 0);
      } catch {
        if (!current()) throw Error("REVOKED");
        return false;
      }
      if (!current()) {
        clear();
        throw Error("REVOKED");
      }
      return true;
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
    navigateOriginal(hit, permitted(current), recheck, binary && { ...binary, signal, quarantine });
  const present = (text, current) => binary.notice.show(text, permitted(current));
  return createObservedSearchModal(Modal, app, session, navigate, dismissed, present);
}

// Headless-ready adapter only: the trusted caller supplies the existing
// validated observed session and an original-verifying navigation callback.
// No Obsidian host/runtime or watcher is admitted by this module.
function createObservedSearchModal(Modal, app, session, navigate, dismissed, presentDocx) {
  const plugin = {
    app,
    mixed: session.mixed === true,
    namedMixed: session.searchMode === "named-mixed",
    verified: session.searchMode === "verified",
    waitForIdle: session.waitForIdle === true,
    presentDocx,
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
        return (
          "Verified candidates only — corpus freshness and completeness unverified. Withheld: " +
          response.withheld +
          ". Empty results are not exhaustive."
        );
      }
      return coverageText(response.summary);
    },
    async search(current) {
      const query = this.query;
      await session.ready;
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
