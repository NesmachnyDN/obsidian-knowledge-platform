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

P0 discovery is complete (see [accepted ADR](../adr/0001-embedded-lexical-core.md)); P1 Basic Search is complete within the accepted bounded synthetic scope; P2 Document-to-Knowledge is the next delivery phase. The original qualification sequence remains applicable: first qualify SQLite/FTS5 inside the actual Obsidian runtime with a representative bounded corpus and CLI parity; compare quality and resources, not just speed. Qualify structural document extraction and chunking separately. Coordinate exact KMM package contract without making offline search dependent on it. Use first sufficient existing technology; no speculative infrastructure. Early operational use after P1/P2. No permanent parallel index. Issues/PRs are execution history.

## P1 synthetic acceptance and next delivery

PHASE_CLOSE P1 (2026-12-21), [PR #131](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/131). The functional candidate
`6eaa90d` has accepted C2 evidence
([7905484375](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/131#issuecomment-7905484375),
[7905701280](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/131#issuecomment-7905701280)).
Independent exact carry-forward review accepted the documentation-only base sync
`b80a85c4785b234ea079df2ee7596972413404f5`
([review](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/131#issuecomment-7905783386)). Required CI passed, protected merge to
`develop` at `015db4e2ff111f764a41cce141f5821412d79107` preserved the exact reviewed tree, and
[post-merge CI](https://github.com/NesmachnyDN/obsidian-knowledge-platform/actions/runs/50757823154) succeeded.

The accepted scope is the bounded synthetic installed Basic Search pilot
on ZenBook: offline Markdown/Properties and supported native PDF/DOCX
search, original navigation, incremental index and operational UI/CLI
parity. The installed mixed default and equivalent operational CLI use
verified candidates with explicit incomplete-corpus disclosure.
The independent strict mixed audit retains its full correctness and coverage
obligations. PDF support retains the bounded native adapter profile
(64 KiB, two pages and 128 units).

- Operational acceptance: 9/9 trials across all prescribed corpus sizes.
  Worst 10k values: warm p95 42.24 ms, 51.948 CPU-s, additional idle RSS
  127.02 MiB, inclusive peak RSS 277.96 MiB, derived index 52.84 MiB,
  zero attributable swap and normal-note update 533.819 ms.
- The prior independent strict audit (66+66 cases) and prior recovery
  evidence remain applicable within the accepted scope, confirmed by exact
  impact review. No new installed active-writer interruption was performed.
- C3: 8/8. Pinned checks: 610 JS and 57 Python tests. The actual focused
  evidence is [7905586690](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/131#issuecomment-7905586690).

The acceptance uses the existing budgets, including the approved 60 CPU-s
maximum; the 30 CPU-s follow-up remains open
([#133](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/133)).
Public release, real Vault admission and production qualification remain
outside this acceptance.

P2 delivery requires the actual KMM package and IAC-03/04/05 prerequisites
below. Schedule the approved post-P1 minor usability work, retain separate
host, privacy and security gates for actual-data admission
([#104](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/104))
and qualify practical native PDF scale
([#135](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/135)).
Automatic DOCX positioning, XLSX search and OCR require separate scoped
decisions and qualification.

## Immediate delivery sequence

[Owner-approved Product Value First correction (2026-12-27)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/104#issuecomment-8125439104):
keep limited feedback and representative onboarding as distinct delivery tracks.
Do not wait for mixed-corpus qualification or legacy migration to offer the
already independently accepted Markdown/Properties search and original
navigation in a separate Obsidian instance on explicitly authorized copies.
Use the exact sealed accepted artifact, private profile/cache, no working Vault
mount or access, no egress, reversible stop and truthful scope disclosure.
Collect operator feedback before further optimization. The initial #187 scope is
14 authorized Markdown copies; expand only to the independently accepted #192
Markdown full-copy pilot scope after corresponding actual-copy/host validation,
with other formats explicitly unsupported or deferred.

The source-tree scopes of [#196](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/196#issuecomment-8132130002)
(restricted mixed copied-corpus owner) and [#195](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/195#issuecomment-8133138305)
(authenticated public synthetic current-profile replay) are independently
accepted in that order, including protected merge and post-merge CI.
Actual producer custody, native host enrollment, restricted copied-source
binary qualification, compatible migration and representative resource and
recovery checks remain due within the approved representative onboarding
scope. These do not block bounded feedback on already accepted functions.
Keep #104 production admission independent; neither pilot authorizes working
Vault activation. No new runtime service, second index, or paid fallback.

[Owner clarification (2026-12-26)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/104#issuecomment-8082863107): use the officially installed ZenBook host, not a hypothetical future version. Prioritize a limited, opt-in Markdown/Properties pilot in ordinary Obsidian, with read-only originals, one existing search authority, a private local cache and reversible disable/recovery. Reuse accepted P1 evidence and repeat only affected checks. Implement the ordinary local owner path before further bespoke synthetic infrastructure. A newer upstream patch alone is not evidence of an applicable security defect; assess concrete relevant advisories and the actual runtime. Preserve explicit actual-data scope, privacy, resource and correctness checks and independent acceptance. #134 remains required for representative deployment, not a prerequisite for implementing or qualifying this limited pilot. No real-data activation is implied.

[Owner-approved reset](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7646389185):
the primary near-term outcome is a working Markdown/Properties search with
original navigation in desktop Obsidian on ZenBook. KMM is independent and
does not block this slice. The historical P1 reset established these observable steps:

1. Run the existing lexical/lifecycle oracle on a supported patched portable runtime.
2. Bind that runtime through the existing child admission and prove CLI/worker parity.
3. Run real Obsidian interactive search/navigation on an isolated synthetic Vault;
   package a reproducible local pilot and qualify install/remove/rollback.
   [Source payload preparation](../implementation/obsidian-pilot.md#standalone-synthetic-pilot-payload-preparation)
   may precede host qualification; it does not authorize activation.
4. Separately, proceed to an explicitly scoped user-Vault pilot only after
   applicable host, privacy, security, lifecycle and resource checks.
   This operational pilot is outside synthetic P1 phase acceptance.
5. Add one qualified extraction route per PDF/DOCX format. Use new predeclared
   reproducible public fixtures when old bytes are unavailable. Preserve the
   historic evidence, and never label a replacement as a reproduction.

These were interim deliverables within the original P1 exit criteria.
The synthetic phase-close evidence above covers the applicable corpus,
extraction, UI, recovery, resource and IAC checks. The reset paused
nonblocking KMM expansions until the basic OKP pilot was usable; preserve
independent repositories and the P2 prerequisites.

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
The functional candidate acceptance under the revised budget, exact carry-forward and merge verification are recorded above.

## Legacy extraction reuse before representative onboarding

Owner-approved 2026-12-27: [LEGACY-MIGRATION-01 (#188)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/188).
Prioritize deterministic reuse of compatible retained extraction/evidence before
representative onboarding and bulk mixed-format indexing of the owner's knowledge
base. As clarified in [#188](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/188#issuecomment-8125439549), this does not block limited feedback on the already accepted separate-copy Markdown/Properties pilot. Inventory and verify source revision,
extractor/profile/version/options, coverage, provenance and locators; reject stale,
unknown, incomplete or unauthorized input. Import through the existing canonical
admission and coordinated evidence writer, rebuild FTS5 from accepted evidence,
and reconcile new/changed sources through the ordinary qualified route. No raw
SQL import, legacy runtime dependency, parallel permanent search authority or
unbounded resource profile. Preserve original and legacy artifacts; private
portable extraction receipts, if needed, are temporary and integrity-bound.

Qualify on synthetic fixtures and a separate Obsidian instance with a representative
copied Vault, private local cache and no egress. Measure reuse/reprocessing,
correctness, navigation, incremental changes, CPU/RSS/disk, idempotency, interruption
and rollback; keep private details local. After exact independent acceptance and
separate operational admission (#104), repeat the procedure with a fresh private
cache against current source revisions; never transplant the trial database or
its grant. Coordinate #134, #143, #135, #142, #153 and #144 as applicable.
No P1 reopening, working-Vault activation, new gate or semantic dependency is
implied.

### Resource-bounded full-copy onboarding

[Owner clarification (2026-12-27)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/143#issuecomment-8110410638):
an operational corpus is not limited by a fixed aggregate original-byte or
document-count ceiling. Historical synthetic fixture limits remain test bounds;
per-invocation dry-run limits remain work budgets. Do not substitute a larger
fixed corpus limit or admit private sources through a public/synthetic envelope.

- Reuse the canonical grant, source catalogue, coordinated writer and SQLite/FTS5.
  Bound per-source extraction, batch work, concurrency, CPU/RSS, expansion,
  duration and derived DB/WAL/scratch space; pause safely under resource pressure.
  Use durable checkpoint/resume and revision-aware incremental reconciliation.
  Preserve authorization, path confinement, format/locator/provenance checks,
  atomic publication and explicit source outcomes. Ordinary search must not
  reread all originals or materialize all evidence.
- Prioritize #143 resource-bounded restricted ingestion/read paths and #188
  authenticated compatible extraction reuse together; qualify PDF/DOCX and
  format extensions through #135/#142/#153/#144. Preserve strict synthetic tests
  and independently test beyond the former aggregate size and count ceilings.
- On the **complete separate copy**, run migration and normal indexing in the
  isolated Obsidian instance with a private cache and no egress. Report every
  source disposition, including unsupported, deferred and failed sources;
  qualify remaining formats or explicitly report the unresolved coverage gap.
  Measure reuse, indexing time, CPU/RSS/disk, search/locator correctness, change
  and delete refresh, interruption/restart and idempotency. A partial indexed
  subset is not full-copy completion. Preserve the donor and copied originals;
  keep the working Vault absent. Production admission remains separate #104.

### Autonomous operational index lifecycle in Obsidian

[Owner decision (2026-12-28), P1-OPS-INDEX-01 (#204)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/204): the operational product owns indexing, search and recovery. Windmill, RDC, Engineering Bridge, LiteLLM and OpenCode are engineering-only tools, not dependencies of the installed plugin. The historical bounded synthetic P1 phase-close remains valid; operational manual-acceptance readiness requires the following additional **pilot** qualification, not a retroactive change to that historical acceptance.

1. Finish explicitly scoped full-copy reconciliation and report final source dispositions and usable evidence; deliver and qualify read-only mixed search/navigation (#202). Record and prioritize genuine coverage defects (#203), without weakening the native security boundary or pretending partial/failed documents are fully searchable.
2. Reuse the same admitted copied-corpus grant, canonical catalogue, coordinated writer, SQLite/FTS index, durable maintenance/checkpoint and qualified local native adapters. Hand off the existing cache only after confirmed writer retirement. The installed plugin owns the operation through its local bounded worker; no new permanent index, mandatory service, network/model call or external engineering scheduler. Preserve exact root/profile/receipt and host/resource admission; fail closed if the qualified worker cannot run.
3. Expose Start/reconcile, progress and current outcomes, pause/cancel and resume through the existing native Obsidian status/sidebar and commands (#108/#109). No invented percentage when the plan is unknown. A pending pause is visibly acknowledged and cancellable until the current safe window completes; explicitly distinguish final durable handoff and completed reconciliation with incomplete coverage. Resume after app restart; preserve committed generations, exclusive writer ownership, safe reader coordination and explicit stale/partial/failed states. Reconcile authorized changes/deletions via existing revision-aware mechanics; test mutable inputs on separate synthetic fixtures, never edit the protected full-copy originals to simulate changes.
4. Verify exact accepted package in the actual separate Obsidian instance with no engineering services involved in runtime operation: UI start, progress, pause/resume, close/reopen, change/delete on authorized fixtures, search and original navigation; measure resource bounds and recovery. Keep the working Vault absent. Manual acceptance is ready only after this evidence and the full-copy coverage report are available; production admission remains separate #104. KMM is independent of basic offline indexing/search.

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

[UX-SEARCH-01 (#205)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/205): native search ribbon and stable command, one reusable sidebar using the existing guarded search owner and shared presentation, focus and original navigation with results retained. Keep the legacy command until actual pilot migration is qualified. A host startup/layout regression and actual PREPROD acceptance remain explicit; do not make a second index or reader.

Use the public Obsidian plugin/workspace APIs and native styles. Keep the
persistent indicator compact as capabilities grow. Reuse one canonical
state/read surface; display unknown, pending, partial, stale and failed
states truthfully and expose only authorized aggregates. No additional
Vault scan, permanent store/index, recurring database polling, mandatory
service or KMM dependency for lexical search. Do not modify native status
items or other plugins. Exact implementation and verification belong to the
linked issues under SDD/CAD, including authorized synthetic-host UI evidence.

## P1 practical search acceptance blocker

[SEARCH-GROUP-01 (#210)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/210),
owner-approved on 2026-12-28: rank distinct, admitted sources before the
visible limit, disclose one verified representative, and enable bounded
within-source fragment navigation with unchanged typed original locators.
Integrate with the shared #205 search surface; do not make a parallel index,
reader, or re-extraction route. Refine ranking by verified title/metadata
signals with measured quality and resource evidence; do not claim exact
corpus counts from bounded verified candidates. A core selection increment
alone does not remove this operational acceptance blocker. Preserve #204
lifecycle and the existing synthetic/strict audit contracts.

[#241](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/241) follows #240 in the P1 operational queue. Qualify admitted indexed counts, verified document and fragment pages, bounded page sizes and original navigation in the existing PREPROD host after protected delivery. Machine top-K shares retrieval and can omit counting and page state. Agent integration requires separate approval.

[PERF-DB-01 (#256)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256) remains open. The owner prioritized the [v8 storage and binary proof audit](../implementation/storage-performance-256.md) before actual #253 PREPROD acceptance. Both issues remain open. Retain the earlier #253 4/4 + 2/2 evidence and require actual unchanged reconciliation and search qualification on the existing PREPROD installation.

[Owner priority](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8228367838) and [installed observations](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8228695720) guide the following sequence.

[Actual #266 PREPROD](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8244391337) remains **HOST_TIMING_HOLD**. The [#267 writer screen](../implementation/discovery-handoff-256.md) and [phase audit](../implementation/phase-attribution-256.md) remain historical evidence. The diagnostic scope closed on HOLD.

- **P1** — Apply [ADR-0003](../adr/0003-generation-aware-reconciliation.md) under the [owner decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8248533184). Qualify the generation-aware desktop path on the existing pilot after protected delivery. Measure fresh reader initialization through the first verified counted query separately from readiness. Preserve full proof on unknown continuity and the write retirement barrier. A ten-second warm fallback requires evidence and a recorded owner decision.
- **P2** — Evaluate targeted Properties indexes and FTS5 changes against measured plans, selectivity and write costs.
- **P3** — Consider another engine only if causal measurements establish an engine bottleneck.

The [31 December 2026 decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8259308287)
replaces the [#273 caller](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8257448447)
with the [installed phase Notice](../implementation/obsidian-pilot.md#installed-phase-notice-256).
After independent review, protected merge and post-merge CI, qualify actual
TEST before existing PREPROD. Use measured costs to select a separate
bounded correction. #256 and #253 remain open through actual acceptance.
Require unchanged readiness ≤5 s warm / ≤10 s cold and responsive verified
search during reconciliation with all authority and freshness checks.

[#253](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/253) follows #243 and precedes #244, #246 and #133. Measure unchanged startup and native language restarts against #204, #193 and #247. Preserve live membership checks, reconciliation and search rebind. Require synthetic restart and mutation evidence and separate existing PREPROD acceptance.

[#243](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/243) and [#244](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/244) follow current #241 and dependent P1 operational/manual-acceptance blockers (#204/#205/#215), before #242: #243 covers compact right status statistics. #244 covers all plugin messages in Russian and English, including #254 recovery guidance and the search sidebar. Review visible, transient and accessible text against actual actions and search limitations. Preserve coverage and verification disclosures. Require synthetic state tests and existing PREPROD Obsidian acceptance before closure.

[#242](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/242#issuecomment-8176276163) queues the full-source quality audit and remediation after current P1 operational and manual-acceptance blockers and before substantial P2 feature development.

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

| Sequence                                              | Scheduled increment and observable exit                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Post-P1, before representative authorized deployment  | [PERF-STORAGE-01 (#134)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/134): characterize original/text/locator/FTS bytes, closed DB and WAL/SHM/temporary footprint by format, page and source (p50/p95/max and weighted totals), and build/update/rebuild CPU, RSS and query latency; assess recoverable local-cache/sync/backup policy, reuse available authorized aggregates from #109; P3 measures vector bytes separately. No new P1 gate or polling.        |
| Post-P1 usability, alongside storage characterization | [PDF-SCALE-01 (#135)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/135): qualify practical-size native PDF extraction/navigation with explicit supported profile and coverage, measured limits and safe failure/cancellation. The active v1 adapter remains limited to 64 KiB, two pages and 128 units. The inactive 64 MiB/1000-page candidate and remaining publication/activation work are tracked in the [scale contract](../contracts/pdf-scale-slice-a.md). |
| Post-P1 usability                                     | [LEX-PHRASE-01 (#136)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/136): qualify evidence-preserving phrases across supported line/structural boundaries, false-join negatives, locators, ranking and resource cost without duplicate corpus.                                                                                                                                                                                                                    |
| Post-P1 lexical quality                               | [LEX-MODES-01 (#137)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/137): independently evaluate optional literal substring and RU/EN morphology modes; preserve default P1 whole-token/phrase and exact technical-identifier semantics and compare quality/resources before adoption.                                                                                                                                                                             |
| P2 then P3                                            | [CANON-REUSE-01 (#138)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/138): after applicable KMM IAC prerequisites, qualify P2 sections/evidence/chunk references and publication lifecycle; in P3 qualify shared compatible embeddings/hybrid retrieval and incremental re-embedding against unchanged evidence; measure vector footprint and protect rebuild-independent history. No premature engine selection or physical store decision.                      |
| P2, optional after practical native PDF profile       | [OCR-01 (#139)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/139): evidence-led assessment of scanned/mixed-layer document extraction, provenance/coverage, OCR quality and bounded resources; reuse assessment #125, no mandatory OCR or model/service for P1.                                                                                                                                                                                                   |

The practical corpus follow-ups remain explicit open work, not P1 reopening:

- [DOCX-SCALE-01 (#142)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/142):
  candidate 32 MiB original, representative tables and embedded images, bounded
  ZIP/XML expansion, structural addresses and native original navigation.
- [MD-SCALE-01 (#143)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/143):
  candidate 1 MiB notes, properties and exact line evidence; qualify mixed-corpus
  source admission separately from derived index/WAL/scratch budgets. Replace
  fixed aggregate original-byte and document-count ceilings in the restricted
  operational path with bounded resumable work and resource backpressure, while
  retaining per-source and synthetic-test bounds. Do not reread the corpus for
  ordinary search.
- [ADAPTER-EXTENSIBILITY-01 (#153)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/153):
  early P2, mandatory prerequisite to XLSX product implementation in #144.
  Apply the [accepted adapter boundary](../adr/0002-format-independent-document-extraction.md);
  reuse MD/PDF/DOCX, shared admission, canonical evidence/FTS, typed locators
  and qualified ordinary/batched extraction. Prove extension-only registration
  with a synthetic fourth-format adapter, including lifecycle, denial, locator,
  UI/CLI and resource regression and independent acceptance. Do not interrupt
  practical PDF scale (#135) or reopen P1. Reassess the merged base before dispatch.
- [FORMAT-COVERAGE-01 (#144)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/144):
  after #153 is independently accepted, prioritize XLSX in P2 as the first
  actual extension-only product proof; then assess TXT/PPTX and candidate VSDX
  by measured value, provenance, locators, bounded processing and canonical
  search reuse. Not an activation decision.

These are open backlog items, not implementation or operational permissions.

## Archived architecture-assistant reference reconciliation

Owner-approved discovery (2026-12-29, [#234](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/234)); coordinate with
[KMM #41](https://github.com/NesmachnyDN/knowledge-metamodel/issues/41). The archived source is a private historical reference,
not a dependency, complete successor backfill, or adoption decision. The
existing P1 operational sequence, existing backlog and IAC prerequisites
remain authoritative. Use the private source revision and disposition
inventory when a linked eligible task is dispatched; no legacy application
code, data, schema, runtime or test acceptance is inherited.

| Eligible phase / existing owner | Reference patterns and bounded next evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P2 — #125/#138/#144/#153        | Evidence-first source revision, structural sections, tables/diagrams and token-aware chunk planning; compare deterministic profiles and optional semantic fallback against frozen independent source locators, including unsupported/partial/denied/failed/no-evidence distinctions. Reuse canonical extraction/evidence and one index; no mandatory Docling, OCR or separate ingest stack.                                                                                                                  |
| P2 — #138/#147, CAP-03/05       | Distinguish aliases/mentions, candidate claims, reviewed canonical knowledge and derived projections; preserve conflicting claims, source/revision, independent review and exact artifact binding. For meeting notes and project documents, distinguish recorded proposals/decisions/requirements from observed facts and approved publication. Verify negative, conflict, stale and authorized recovery cases against actual pinned KMM; no inferred fact publication or second canonical graph.            |
| P3 — #138/#123/#129             | Compare compatible lexical/dense/hybrid, rerank and source/graph context on independent RU/EN evidence-grounded tasks, including ambiguous/contradictory revisions, negative cases, citation validity and abstention. Freeze source/oracle, model/profile/config and admissible metrics; compare only compatible runs, preserve cost/latency and avoid self-certified gold. Graph/search/RAG projections consume reviewed evidence and do not become semantic authority.                                     |
| P3/P4 — #70/#129, CAP-04/07/08  | Assess independently configurable AI role selection and approved scope, bounded context/cost, fail-closed routing, no unapproved egress/fallback. Treat untrusted retrieved content as evidence, not instructions: validate typed action parameters and actual user authorization separately; use negative injection, stale/revoked scope and no-write tests before any permitted action. Do not introduce a mandatory agent framework or engineering scheduler in the plugin.                               |
| P4 — #147/#129                  | Conditional architecture-review, conformance, observed versus designed drift, ADR traceability and selective knowledge deepening. Compare one bounded review of a document/architecture artifact against current evidence, report gaps/uncertainty without invented facts, preserve accepted scope and separately authorize changes. Blueprint generation, architecture briefs and multi-project decision workbench remain discovery references only, subordinate to core value and separate scope approval. |
| P5/P6 — #6/#104/#134            | Defer enterprise identity, external modeling publication, GPU/remote providers and deployment interoperability until actual consumer requirements and privacy, portability, resource and recovery evidence justify them. No dependency on legacy PostgreSQL/ChromaDB, WebUI, CI runners, proxy or corporate configuration.                                                                                                                                                                                   |
| Engineering — #7/#121/#126/#145 | Reference immutable evaluation receipts, resumability and architecture fitness lessons through current CAD/SDD and existing gates; no parallel orchestrator or migration of legacy dependency fixes.                                                                                                                                                                                                                                                                                                         |

Disposition is by original requirement/theme, not one new issue per donor
item. Candidate and open PR history is not acceptance. Reassess license,
provenance, existing equivalents and actual source code at bounded intake;
select Adopt/Adapt/Reference/Reject/Defer and measure only the proposed
increment. This section does not introduce new phase gates, change scope or
authorize production use.

## Incremental agent engineering efficiency

[ENG-SCOPE-COST-01](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/248) coordinates with [the counterpart issue](https://github.com/NesmachnyDN/knowledge-metamodel/issues/50). Owner-approved 2026-12-29; not a new product phase or runtime dependency.

1. Adopt the [minimal sufficient change policy](../development/SDD.md#minimal-sufficient-change) in existing engineering documentation and PR scope receipts.
2. On eligible new tasks, pilot explicit non-goals, rollback and requirement/change/test/outcome trace with existing scoped role packets and independent review. Keep in-flight work and current priority unchanged.
3. Establish measured baseline and assess existing receipt/dashboard coverage before incremental improvements, with unknown metrics disclosed. Compare equivalent accepted results; no speculative architecture simplification.
4. Only after evidence, qualify necessary pipeline changes separately, using existing orchestration, tests and rollback; no new gate, service or persistent data store.

## Coordinated delivery with KMM

Follow [the pinned KMM integration contract](../contracts/kmm-integration.md). P1 aligns source identity, revisions, original locators and evidence interfaces without a KMM runtime dependency. Before P2 semantic implementation, consume the actual minimal KMM P1/P2 package, qualify local structure/graph validation and supported Markdown mapping, and prove a bounded read-only compatibility/migration preview (IAC-03/04/05). KMM P4 qualification semantics precede OKP P4 evolution. Full migration apply/recovery remains P5. Do not defer integration to release or maintain a parallel normative schema.

### P2 domain views in knowledge preview

[OKP #147](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/147) tracks
the user scenario and acceptance criteria (CAP/AC-02/03/05/08). Preserve
P1 scope and priorities. [KMM #61](https://github.com/NesmachnyDN/knowledge-metamodel/issues/61)
demonstrates synthetic selection. Wait for [KMM #3](https://github.com/NesmachnyDN/knowledge-metamodel/issues/3),
a supported versioned selection contract and the pre-P2 checks above
before semantic implementation.

1. Start with one supported Markdown document. Reuse [#138](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/138)
   to bind exact ranges to canonical evidence. Apply [#70](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/70)
   verification to typed candidates. Keep preview separate from accepted knowledge.
2. In [#124](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/124), let the reviewer
   select Business, Application and Technology by declared IDs. Show only
   explicit claims, their endpoints and supporting or contradicting evidence.
   Open the exact source revision or report an unavailable excerpt. Preserve
   scope checks regardless of selection.
3. In isolated TEST compare every nonempty selection with the
   [frozen KMM lists](https://github.com/NesmachnyDN/knowledge-metamodel/blob/20a18196aaa1a91216cd459960b47d43ed92d817/tests/domain-61.test.mjs#L180-L209).
   Require exact IDs, six resolvable excerpts when available and no historical
   substitution. Switching views must cause zero repeat extractions, duplicate
   text copies or accepted writes. Measure latency, CPU, peak RAM and retained
   bytes. Verify offline lexical parity on semantic failure.
4. At P2 close verify authorized publication and recovery through the existing
   writer (IAC-04-04). Evaluate optional P3 graph retrieval under [#123](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/123)
   and assistant use under #70. Keep scoped evolution in P4 under IAC-06.
   No separate index, graph service or AI dependency is needed for selection.

## Deferred architecture knowledge discovery (AACT)

Owner-directed product discovery ([#147](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/147))
for architects using knowledge in Obsidian, distinct from the engineering
architecture checks in #145. Revisit the
[pinned AACT source](https://github.com/Byndyusoft/aact/tree/850042085157273689cfefe7ddb2c2d47e2ba897)
at the following phases while preserving practical post-P1 usability,
PDF scale and other scheduled work.

- P2 (CAP/AC-02/03/05/08): after pinned KMM IAC-03/04/05 prerequisites,
  revisit actual format adapters and model code for evidence-grounded,
  reviewable typed architecture knowledge and exact original locators.
  Coordinate #125/#138/#123 and reuse canonical evidence and existing KMM
  semantic structures with KMM stable identity; a name-based C4 model is
  reference-only and cannot define the authoritative schema.
- P3 (CAP/AC-04/08): revisit actual graph query and analysis code for bounded,
  evidence-grounded entity and dependency-path retrieval with scope,
  freshness and locator navigation through the existing shared retrieval API.
  Coordinate #123/#124 and compare against existing lexical/hybrid retrieval.
- P4 (CAP/AC-06/07/08): revisit actual diff and rule code for stable-ID
  revision semantics, actionable change, impact and conformance candidates
  with old/new evidence, and scoped reviewed evolution preserving accepted
  history and unaffected aspects. Coordinate #129 and
  [KMM #37](https://github.com/NesmachnyDN/knowledge-metamodel/issues/37)
  under IAC-06.

At each phase, record the source pin and inspected code paths, fit and negative
cases, existing baseline comparison, quality and resource measurements, and
Adopt/Adapt/Reference/Reject/Defer disposition or justified deferral with a
revisit trigger in the open #147 tracking issue. AACT (GPL-3.0) is a source
reference only; no donor code, dependency or license change. Use only
public/synthetic inputs for discovery; any external PoC requires separate
approval and isolation.
This discovery creates no new requirements, phase gates, storage, index or
writer, and preserves offline lexical search without KMM or AI dependencies.
No implementation or adoption commitment is made here.
