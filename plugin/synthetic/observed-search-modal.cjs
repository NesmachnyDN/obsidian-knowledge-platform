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

// Headless-ready adapter only: the trusted caller supplies the existing
// validated observed session and an original-verifying navigation callback.
// No Obsidian host/runtime or watcher is admitted by this module.
function createObservedSearchModal(Modal, app, session, navigate, dismissed) {
  const plugin = {
    app,
    mixed: session.mixed === true,
    namedMixed: session.searchMode === "named-mixed",
    verified: session.searchMode === "verified",
    waitForIdle: session.waitForIdle === true,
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

module.exports = { createObservedSearchModal };
