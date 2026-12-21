# Product roadmap

| Phase                    | Result                                       | Exit                                                                                                        |
| ------------------------ | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| P0 Discovery             | Technology, reuse and architecture decisions | Bounded SQLite/Electron, document processing, KMM compatibility and resource PoCs; reviewed acceptance      |
| P1 Basic Search          | CAP-01/02/08                                 | Usable offline Markdown/PDF/DOCX + Properties, UI/CLI, navigation, incremental index, resource measurements |
| P2 Document-to-Knowledge | CAP-03/05                                    | A document becomes a validated, reviewed, published and searchable card                                     |
| P3 Semantic Core         | CAP-04                                       | Shared compatible vectors, hybrid retrieval, reranking and grounded AI answers                              |
| P4 Evolution             | CAP-06/07                                    | Scoped maturity, selective deepening and safe updates                                                       |
| P5 Adoption              | CAP-08                                       | Representative operational acceptance, migration and recovery                                               |
| P6 Release               | Public distribution                          | Reproducible install, synthetic examples and documentation                                                  |

P0 discovery is complete (see [accepted ADR](../adr/0001-embedded-lexical-core.md)); P1 is the current delivery phase. The original qualification sequence remains applicable: first qualify SQLite/FTS5 inside the actual Obsidian runtime with a representative bounded corpus and CLI parity; compare quality and resources, not just speed. Qualify structural document extraction and chunking separately. Coordinate exact KMM package contract without making offline search dependent on it. Use first sufficient existing technology; no speculative infrastructure. Early operational use after P1/P2. No permanent parallel index. Issues/PRs are execution history.

## Immediate delivery sequence

[Owner-approved reset](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7646389185):
the primary near-term outcome is a working Markdown/Properties search with
original navigation in desktop Obsidian on ZenBook. KMM is independent and
does not block this slice. Deliver in observable steps:

1. Run the existing lexical/lifecycle oracle on a supported patched portable runtime.
2. Bind that runtime through the existing child admission and prove CLI/worker parity.
3. Run real Obsidian interactive search/navigation on an isolated synthetic Vault;
   package a reproducible local pilot and qualify install/remove/rollback.
   [Source payload preparation](../implementation/obsidian-pilot.md#standalone-synthetic-pilot-payload-preparation)
   may precede host qualification; it does not authorize activation.
4. Proceed to explicitly scoped user-Vault pilot only after applicable host,
   privacy, security, lifecycle and resource checks.
5. Add one qualified extraction route per PDF/DOCX format. Use new predeclared
   reproducible public fixtures when old bytes are unavailable. Preserve the
   historic evidence, and never label a replacement as a reproduction.

These are interim deliverables, not revised P1 exit criteria. Complete all
remaining representative corpus, extraction, UI, recovery, resource and IAC
checks before phase close. Pause nonblocking KMM expansions until the basic
OKP pilot is usable; preserve independent repositories and the P2 prerequisites.

The [owner-approved DOCX navigation contract](../contracts/p1-basic-search.md#native-docx-handoff)
defines P1 opening of the canonical original in a compatible Obsidian viewer
with its exact structural address and excerpt visible. Arbitrary visual
paragraph/cell positioning is deferred to P2. XLSX viewer compatibility
does not expand P1 search scope.

The [owner-approved #130 acceptance amendment](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/130#issuecomment-7900171211)
prospectively separates default installed verified mixed search and equivalent
operational CLI search from the mandatory independent strict mixed audit.
Follow the [P1 contract](../contracts/p1-basic-search.md#operational-verified-mixed-search-and-mandatory-strict-audit).
The [owner-approved #130 resource amendment (2026-12-21)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/130#issuecomment-7902586500)
and [phase #7 confirmation](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7902586878)
retain the 300 ms warm-p95 ceiling and set a prospective first-version maximum
of 60 CPU-s for the complete ordinary 10k operational cycle, including 100
actual interactive UI warm searches and the equivalent 100 genuine
same-process CLI warm searches. The 30 CPU-s target remains an explicit
follow-up product optimization goal. Follow the
[P1 resource contract](../contracts/p1-basic-search.md#proposed-resource-budgets-on-zenbook)
for accounting and all other resource and repetition requirements. Strict
full-corpus correctness, freshness, coverage, negative cases and navigation
remain mandatory with separately reported raw resource costs, without the
operational warm-p95 or CPU ceilings. Earlier failures and diagnostics retain
their original status and historical qualification retains its scope.
Acceptance of an exact candidate under the revised budget remains pending;
complete exact-candidate review and impact-based installed acceptance before
phase close.

## Native Obsidian status and platform sidebar

Owner-directed UX increment (2026-12-17), aligned with CAP/AC-01/02/08
and the [P1 coverage and freshness contract](../contracts/p1-basic-search.md).
Schedule alongside P1 usability work, after the required canonical state
is available; preserve the immediate delivery sequence and existing phase
exit criteria. No additional PHASE_CLOSE gate is introduced.

| Phase | Increment                                                                                                                                                                                                                                                                 |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1    | [UX-STATUS-01 (#108)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/108): one compact native status-bar item for index state, available admitted-scope counts and exceptional conditions.                                                             |
| P1    | [UX-STATUS-02 (#109)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/109): click reveals a single native right-sidebar view for statistics, freshness, diagnostics and existing authorized actions; no automatic reveal or separate statistics window. |
| P2–P4 | Extend the same view as accepted capabilities provide extraction/knowledge/evidence, semantic coverage and scoped maturity/quality information. No speculative providers or future-phase implementation in P1.                                                            |

Use the public Obsidian plugin/workspace APIs and native styles. Keep the
persistent indicator compact as capabilities grow. Reuse one canonical
state/read surface; display unknown, pending, partial, stale and failed
states truthfully and expose only authorized aggregates. No additional
Vault scan, permanent store/index, recurring database polling, mandatory
service or KMM dependency for lexical search. Do not modify native status
items or other plugins. Exact implementation and verification belong to the
linked issues under SDD/CAD, including authorized synthetic-host UI evidence.

## Canonical evidence and search quality follow-ups

Owner-directed 2026-12-21; see
[architecture principles](../architecture/ARCHITECTURE.md#canonical-evidence-retention-and-retrieval).
Schedule after usable PHASE_CLOSE P1; do not interrupt current P1 delivery,
change accepted resource/correctness/security budgets or authorize real Vault
access. Retain the existing [P1 storage contract](../contracts/p1-basic-search.md#proposed-resource-budgets-on-zenbook),
strict audit and post-P1 CPU target ([#130](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/130),
[#133](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/133)).
Before each implementation/PoC, freeze representative public/synthetic
inputs, supported bounds, independent oracle and measurable exit under
CAD/SDD. Actual-data admission remains separate ([#104](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/104)).

| Sequence                                              | Scheduled increment and observable exit                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Post-P1, before representative authorized deployment  | [PERF-STORAGE-01 (#134)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/134): characterize original/text/locator/FTS bytes, closed DB and WAL/SHM/temporary footprint by format, page and source (p50/p95/max and weighted totals), and build/update/rebuild CPU, RSS and query latency; assess recoverable local-cache/sync/backup policy, reuse available authorized aggregates from #109; P3 measures vector bytes separately. No new P1 gate or polling. |
| Post-P1 usability, alongside storage characterization | [PDF-SCALE-01 (#135)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/135): qualify practical-size native PDF extraction/navigation with explicit supported profile and coverage, measured limits and safe failure/cancellation. The current bounded adapter is limited to 64 KiB, two pages and 128 units; recheck exact base before work.                                                                                                                   |
| Post-P1 usability                                     | [LEX-PHRASE-01 (#136)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/136): qualify evidence-preserving phrases across supported line/structural boundaries, false-join negatives, locators, ranking and resource cost without duplicate corpus.                                                                                                                                                                                                             |
| Post-P1 lexical quality                               | [LEX-MODES-01 (#137)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/137): independently evaluate optional literal substring and RU/EN morphology modes; preserve default P1 whole-token/phrase and exact technical-identifier semantics and compare quality/resources before adoption.                                                                                                                                                                      |
| P2 then P3                                            | [CANON-REUSE-01 (#138)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/138): after applicable KMM IAC prerequisites, qualify P2 sections/evidence/chunk references and publication lifecycle; in P3 qualify shared compatible embeddings/hybrid retrieval and incremental re-embedding against unchanged evidence; measure vector footprint and protect rebuild-independent history. No premature engine selection or physical store decision.               |
| P2, optional after practical native PDF profile       | [OCR-01 (#139)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/139): evidence-led assessment of scanned/mixed-layer document extraction, provenance/coverage, OCR quality and bounded resources; reuse assessment #125, no mandatory OCR or model/service for P1.                                                                                                                                                                                            |

These are open backlog items, not implementation or operational permissions.

## Coordinated delivery with KMM

Follow [the pinned KMM integration contract](../contracts/kmm-integration.md). P1 aligns source identity, revisions, original locators and evidence interfaces without a KMM runtime dependency. Before P2 semantic implementation, consume the actual minimal KMM P1/P2 package, qualify local structure/graph validation and supported Markdown mapping, and prove a bounded read-only compatibility/migration preview (IAC-03/04/05). KMM P4 qualification semantics precede OKP P4 evolution. Full migration apply/recovery remains P5. Do not defer integration to release or maintain a parallel normative schema.
