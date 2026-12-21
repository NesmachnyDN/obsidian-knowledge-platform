# Acceptance

CI passes prove only the checks actually executed. Discovery requires synthetic tests and explicit evidence of host runtime compatibility. For P1 measure p50/p95 search, cold start, peak/idle RAM/CPU, storage, incremental update and cleanup on comparable corpora; initial warm p95 target 300 ms is a hypothesis, not a guaranteed threshold. Pin budgets before implementation. Preserve coverage, Russian/technical exact identifiers, Properties, evidence locators and scope; test offline failure paths. No full-source coverage claims from partial evidence. Evaluate crashes, restart, stale sources, delete/rename and recovery. P2 additionally tests authorized, conflict-safe publication with previous accepted knowledge retained. P3 tests API failure and no repeated compatible embedding. P4 tests exact-scope independent review and unaffected aspects. Public CI uses only synthetic inputs; private operational qualification remains local. See quality standards and SDD.

Apply the [approved P1 resource-budget exception and strict-audit requirements](../contracts/p1-basic-search.md#proposed-resource-budgets-on-zenbook)
for prospective ordinary operational acceptance.

Cross-project acceptance follows [the pinned shared IAC-01–06 contract](../contracts/kmm-integration.md): P1 identity/evidence interface and lexical isolation, actual pinned KMM artifact conformance and read-only migration preview before P2 semantic implementation, authorized publication at P2 close and exact-scope qualification before/at P4 evolution. P0 synthetic schema evidence is not actual integration proof.
