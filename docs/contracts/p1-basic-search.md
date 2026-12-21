# P1 Basic Search — accepted execution and acceptance contract

Status: **Accepted; P1 implementation authorized within this contract.** [Owner decision D-01–D-11](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/2#issuecomment-7538479507); [P0 complete](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/2#issuecomment-7538523216). Proposed wording below records the original reviewed decision basis; approved scope and ceilings are unchanged except for the prospective resource-budget exception below. Scope: SPEC CAP-01/02/08 and AC-01/02/08, ROADMAP P1; CAP-05 boundary independence only. P0 execution history: [Issue #1](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/1); [ADR-0001](../adr/0001-embedded-lexical-core.md). The original requirement for owner approval of this contract and ADR was satisfied by the linked P0 decision. The measurable budgets below retain their reviewed scope; this does not amend SPEC or grant a new host/install authorization.

## Bounded delivery

| Slice    | User-visible value                                                                                                                      | Non-goals                                                                           |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| P1a      | Offline Markdown and typed Properties search, addressable hits in Obsidian and CLI, one derived local index, safe incremental lifecycle | No binary parsing, AI, KMM, publication, embeddings, custom service or second index |
| P1b      | Add PDF/DOCX text and supported structural evidence to the same search and extraction authority, explicit outcomes and navigation       | No mandatory OCR, layout model, semantic profile, or duplicate extraction           |
| P1 close | Integrated offline search across MD/PDF/DOCX and Properties with resource/recovery evidence and independent acceptance                  | No P2+ features or main release                                                     |

P1a does not satisfy all CAP-01/02. P1 closure requires P1b. Select the smallest useful feature branch from current develop with a frozen execution contract and reviewed reuse. No hidden mandatory service or installed model for basic Markdown. Before P1a implementation, owner must approve the supported ZenBook execution/install profile: tested local Node child for representative background work (existing compatible local Node required for this profile, no daemon), or a different proven route meeting the same gates. Do not equate the installed Node PoC with a bundled runtime or general standalone support. Fail closed if capability missing; no silent unbounded renderer fallback. One shared core and index in every route.

## Functional and evidence gates

- One lexical engine and ordered API contract (query, scope, typed predicates, bounded limit, ordered source ID/revision/locator, original excerpt, coverage/freshness); normalize deterministically. Compare Obsidian actual host vs Node CLI on identical fixture and query inputs: 100% ordered golden parity, stable tie-break, no stale hits or scope leak. Startup feature probe and exact supported runtime/SQLite matrix; re-run parity, lifecycle, integrity after runtime/Obsidian upgrade. Unicode61 case folding, default Latin diacritic handling, quoted whole-token/phrase semantics with '-_.' token characters; not arbitrary substring or case-sensitive byte equality. Preserve original spelling; any required case-sensitive identity comparison is explicit on canonical data. No arbitrary SQL from UI/CLI. Parameterize query, bound query length/terms/result limits, reject malformed FTS and invalid predicates safely.
- Frozen synthetic corpora 100/1,000/10,000 sources, realistic varied lengths and sections, RU/EN, identifiers including punctuation/case and lookalikes, lists, duplicate phrases, Properties (typed scalar/list, tags, invalid YAML). Reuse [P0 frozen 39-judgment oracle](../discovery/p0-search-reproducer.md) and pinned OKS Properties fixtures. Independently define actual file bytes and expected typed parsing/locators before implementation, include at least 30 positive/negative/boundary search judgments; 100% exact-identifier and scope oracle hits; lexical ranking quality separately (recall@10 and MRR with per-query misses; proposed recall@10 >=0.90 on bounded judged text subset). No benchmark text in query oracle generation by engine. P0 typed JSON projections are not proof of actual Properties parsing.
- Actual UI: open source and select the correct Markdown location or provide the format-specific binary handoff below; bounded result list, no private paths/text in logs; show outcomes, current coverage and freshness per matrix below. Test rename, edit, delete, restart, interrupted indexing, stale source revision and index rebuild. CLI and UI agree on fresh state. Do not serve stale hits as current or claim full coverage from a partial build.
- One canonical extraction identity binds source revision, extractor/profile/version and relevant options. Coordinate admission before expensive extraction across host and CLI, not just serialized writes. Deterministic barrier/counter test: two concurrent same-key requests produce exactly one compatible successful extraction and one committed canonical evidence set (explicit interrupted retry allowed only with recorded invalidation); concurrent readers see committed snapshot. If source revision or authorized scope changes before commit, discard stale output, do not overwrite fresh data; rename preserves stable identity or explicitly reconciles identity/cache; delete invalidates outstanding work and stale hits. Test writer contention, process interruption, restart/rebuild, FTS external-content integrity-check and database integrity, no loss/change of authoritative Vault files. No duplicate permanent index or speculative scheduler. Future workflow/audit state must survive rebuilding derived indexes; test durable state when introduced P2.
- P1b: at least 12 independently labeled synthetic MD/PDF/DOCX fixtures including native text, multiple pages/columns, lists, headings, tables, merged cells, RU/EN and scan/invalid/unsupported/blank inputs. Reuse [P0 predeclared extraction oracle and locator evidence](../discovery/p0-extraction-evidence.md), extend for chosen route before execution, never select supported subset after seeing misses. 100% addressable gold evidence for supported text subset; >=90% expected structure only for explicitly predeclared supported structural subset, report per-format numerator/denominator and errors; 100% correct explicit outcomes. PDF text page locator verified in actual UI; DOCX exact structural path/paragraph/cell locator without invented pagination; MD original UTF-8 byte/line mapping. No OCR guarantee for image-only input. Compare actual reuse, lightweight alternatives and pinned model-free extraction before selecting one per compatible source/profile.
- Offline and authorization: real network-denied Obsidian and CLI, no unapproved egress, no KMM/AI dependency, no runtime model download. Test absent, invalid and incompatible synthetic profile configuration without changes to lexical golden results. Actual KMM package conformance/migration preview is an explicit prerequisite before P2 semantic implementation under the [pinned integration contract](kmm-integration.md), contingent on owner-approved deferral at P0. P1 must meet shared IAC-01/02 identity, revision, original-locator, evidence reuse and lexical-isolation cases without a KMM runtime. Use the canonical shared oracle, not a copied normative schema. Scope checks precede source admission/read, retrieval disclosure and publication and are independent of semantic profile; recheck current authority before returning hit/locator. Single-owner local scope threat model, not multi-tenant confidentiality: SQL scope predicates alone prove no out-of-scope returned hits in tested queries, not protection of filesystem or global BM25 document-frequency/timing statistics. Exclude prohibited sources from admitted corpus, do not expose unauthorized paths/content or raw global statistics. If stronger isolation needed, review policy/architecture first; no second index by default.
- Background execution: use bounded local-only IPC with validated message size/schema/IDs, owner/vault binding, scope and deadlines, one coordinated writer, progress and cancellation, no shell interpolation or arbitrary file access. Test child start/stop/crash, no orphan writer, not-ready during rebuild, no stale results, fallback denied on unsupported runtime. No long synchronous rebuild/integrity-check on renderer; if child unavailable, only admit a measured cooperative route that passes every UI gate. P0 exact query IPC smoke is not product IPC acceptance.

## Native PDF handoff

The [owner-approved responsibility decision, issue #7 (2026-12-18)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7826222219)
supersedes only loaded-byte identity and post-dispatch viewer retirement
requirements for ordinary, explicitly user-initiated native PDF opening.
OKP validates the canonical current hit, authorized source revision, profile,
locator and exact file/page resolution before one native workspace request
per action. Recheck observed authority, cancellation and generation at the
synchronous dispatch boundary; observed A → B → A invalidates the old action.
The last canonical original read is asynchronous: an external change not yet
observed after that read cannot be inferred from path equality. No atomic
filesystem snapshot or synchronous full-document renderer read is promised.

Once dispatched, the host owns opening, rendering and its ordinary user tab.
Distinguish requested, accepted by the workspace Promise, failed and revoked
before dispatch. Bound OKP-side waiting, observe late errors, never replay a
stale request or claim that cancellation after dispatch cancels the host.
Promise settlement is not evidence of displayed page, loaded-byte digest or
exact visual selection. Actual supported-host file/page navigation, tab
ownership/footprint and independent oracle verification remain mandatory.
Strict verified Markdown navigation and binary leases retain their existing
contracts; no change to maintenance, native/child retirement, resource,
security, scope, KMM or Quality Gates. This decision does not authorize actual host activation,
real Vault use, merge or phase close.

## Native DOCX handoff

The [owner's P1 DOCX decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/117#issuecomment-7855226776)
requires one user action to open the canonical original DOCX inside Obsidian
with a compatible viewer and keep its exact structural address (part,
paragraph path and cell range where applicable) and original excerpt visible.
Automatic visual positioning to arbitrary paragraphs and cells is deferred
to P2. All canonical extraction, locator and revision fidelity requirements
remain in force.

Reuse the native PDF handoff's canonical hit and original verification,
exact path and metadata resolution in empty source context, synchronous
authority/generation/cancellation check, one-second cooperative wait, and
distinct requested, accepted, failed and pre-dispatch revoked outcomes.
Use one ordinary public workspace open request for the original DOCX path
without a fragment. A compatible viewer is an optional separate plugin.
Promise settlement alone establishes request acceptance; actual file display
and viewer availability require observed installed-host evidence. Retain the
canonical structural address and excerpt in current UI, with invalidation
on observed source/access change and unload. No invented visual position,
private viewer API, synthetic DOM click, second index or parser in OKP.

[Final viewer selection and dispatch](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/117#issuecomment-7855240482):
Office Lite Viewer 0.3.6, MIT, source
`d1d8448286f4230e1c4aa776ca3c3461d73b5539`, selected for qualification
after static source review. It offers bounded read-only plain-text DOCX
preview, with limited formatting/table layout/image fidelity, and cached
XLSX values. XLSX compatibility is viewer-only; P1 search scope remains
MD/PDF/DOCX and Properties. No bundle, direct dependency, installation or
viewer activation is authorized by this decision. The actual integrated
mixed-host witness, original file display, visible structural address
and excerpt, CLI parity, retirement, resource/recovery, security, and
independent acceptance remain required.

## Coverage, outcome and freshness semantics

| Outcome     | Meaning / permissible claim                                                                                                                         | Negative or positive oracle                                                                           |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| pending     | Awaiting admitted processing or rebuild; no ready coverage claim                                                                                    | Queued, interrupted/restarted, revision changed                                                       |
| complete    | All evidence within the explicitly declared supported profile and exact source revision verified; never imply all document semantics                | Frozen supported fixture and all gold evidence                                                        |
| partial     | Some expected content/structure unavailable or unverifiable; show reason and known coverage, including zero extracted text if source content exists | Image-only scan without OCR; text-only PDF layout/table/order not inferred; incomplete DOCX furniture |
| empty       | Positive evidence of valid source with no content in declared profile, not merely converter returned no text                                        | Verified genuinely blank MD/PDF; scan must not map to empty                                           |
| failed      | Supported route could not safely complete; typed failure reason; no successful coverage claim                                                       | Malformed PDF, invalid encoding, interrupted conversion/resource limit                                |
| unsupported | No supported route/profile for format or required capability; no invented text/locator                                                              | Unknown extension or unavailable format capability                                                    |

Freshness is orthogonal: an outcome binds exact source revision and extraction profile; stale evidence cannot be presented as a current hit, and invalidated coverage is pending/stale until new extraction commits. Deleted/revoked sources yield no hits. Strict UI/CLI audit uses the same outcome/freshness oracle; operational verified candidates use the explicit disclosure contract below. Converter SUCCESS is not a completeness or emptiness proof. Report unsupported and excluded content explicitly in strict coverage even when no hits. Supported text/structure subsets and original-source locators are predeclared, not retrospective.

## Operational verified mixed search and mandatory strict audit

The [owner decision for #130](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/130#issuecomment-7900171211)
(2026-12-21) prospectively approves separate operational and strict mixed
search acceptance under AC-01/02/08. The default admitted installed mixed
interactive search and explicit `--search-mixed-verified` CLI rank bounded
candidates in the canonical index. Each disclosed hit must match the exact
admitted UUID/path, revision, extraction profile, original SHA-256 and canonical
locator/evidence through the current original resolver. Preserve Properties,
ordering, outcome eligibility, scope, generation, revocation and one-click
original navigation. Withhold selected candidates whose originals changed or
are missing; unsafe coordinates or revoked authority refuse disclosure.
The reply and UI must explicitly disclose verified candidates only, the
withheld count, unverified corpus freshness and completeness, and
non-exhaustive empty results. Unmapped files are outside candidate discovery.

The existing strict `--search-mixed` CLI and strict named-mixed session remain
mandatory independent full-corpus byte/revision observation and coverage
surfaces. Perform the exact 66-case initial and rebuilt correctness audit,
including currentness, Properties, negative cases, outcome/freshness and
coverage, and verify original navigation. Record the independent audit and
raw strict resource costs separately. The operational warm-p95 and aggregate
CPU ceilings in the [resource contract below](#proposed-resource-budgets-on-zenbook)
do not apply to the independent audit.

For the complete ordinary operational scenario apply the approved prospective
resource-budget exception below. Measure genuine default installed interactive
verified mixed search and equivalent genuine same-process operational CLI
search as specified there.
Preserve every other metric, size, phase boundary, warmup and at least three
comparable trials per size, including cold launch, build, update/delete,
rebuild/integrity, cleanup, actual UI input, RSS, swap and storage. Account
for actual maintenance and delivery. A strict audit or a mock query cannot
supply operational metric credit. The previous evidence retains its original
scope. This decision provides no retrospective acceptance, host activation,
real Vault admission or PHASE_CLOSE.

## Proposed resource budgets on ZenBook

Use identical fixture manifests, host/runtime versions, warmups, >=3 trials per corpus size, baseline and aggregate process-tree delta, raw per-run values and variability. Distinguish cold launch, index opening, first search, warm queries, extraction, active UI input and recovery. [P0 resource measurements](../discovery/p0-search-results.md) inform these proposed ceilings; they do not prove product compliance.

The ordinary note update target is one UTF-8 Markdown note of 1–4 KiB, up to three evidence units, typed Properties, changed revision, including refresh/disclosure of current results. Test larger and adverse sources separately with preapproved bounds. For 10k benchmark use the P0 ~29.9 MB serialized synthetic record manifest plus predeclared actual-file fixture equivalent. Cold means fresh application/CLI process with existing index and no loaded query state; do not claim cold OS page cache unless measured. Record separately fresh index creation/build and opening existing index.

| Metric                                                            | Proposed target or gate                                                                                                                                                                                             |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Warm p95 end-to-end search, 10k sources                           | <=300 ms including host/CLI request, result delivery and rendering                                                                                                                                                  |
| Incremental normal-note update p95                                | <=1 s until current results visible                                                                                                                                                                                 |
| Additional idle RSS                                               | <=150 MiB across relevant process tree                                                                                                                                                                              |
| Additional peak RSS during lexical search/index/rebuild activity  | <=300 MiB across relevant process tree                                                                                                                                                                              |
| Optional isolated extraction peak                                 | <=2 GiB; no new attributable swap, one bounded worker                                                                                                                                                               |
| Cold launch to plugin/CLI ready with existing index; first search | <=10 s cold launch to ready; <=1 s open existing DB and first query, record each separately                                                                                                                         |
| Initial build and rebuild, 10k frozen synthetic corpus            | <=60 s each, responsive/cancellable; no stale results; do not hide maintenance latency                                                                                                                              |
| CPU on 10k frozen scenario                                        | <=60 CPU-s maximum aggregate process-tree for the complete ordinary operational cycle (see approved exception below); <=30 CPU-s follow-up optimization target                                                      |
| Derived DB/WAL/SHM footprint                                      | <=100 MiB peak for same 10k frozen corpus; report closed DB bytes, sidecars and temporary footprint                                                                                                                 |
| Additional temporary workspace                                    | <=150 MiB peak delta above fresh profile baseline for same corpus; no persistent second index                                                                                                                       |
| Cleanup                                                           | <=5 s database/sidecar/temp cleanup after safe close; zero residual derived/test artifacts when cleanup requested; vault originals unchanged                                                                        |
| UI responsiveness while indexing/searching/rebuilding             | baseline and active real input/long-task/10 ms event-loop delay: active lag p95 <=25 ms; fail any reproducible or unexplained attributable >100 ms stall; bounded query/transaction/IPC work, no unbounded fallback |

Except where explicitly approved below, these are proposed ceilings, not accepted until owner explicitly approves them **before corresponding implementation**, with exact corpus, phase boundaries, sampling and environment. For P1b pin supported subset and per-format input/page/expanded-byte bounds, deadline, CPU and scratch-storage limits before implementation; any unresolved non-gated metric must have explicit owner-approved bounded measurement-only disposition before that slice, never retrofitted at acceptance. Additional corpus sizes may use separately preapproved measurement-only characterization; no retrospective threshold change, gate modification or waiver.

**Owner-approved prospective exception (2026-12-21).** The
[decision for #130](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/130#issuecomment-7902586500)
and [phase #7 confirmation](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7902586878)
set the first-version ceiling at 60 CPU-s per complete ordinary 10k
operational cycle, retaining 30 CPU-s as the follow-up product optimization
target. Conservatively aggregate actual installed interactive UI activity
(100 ordinary warm searches) and the equivalent 100 genuine same-process CLI
searches, including every warmup and phase (cold launch, index opening, first
search, build, extraction, update/delete, rebuild/integrity and cleanup).
Count all actual ordinary-cycle operations, including ordinary restart and
rebuild. Standalone failure-injection/recovery exercises remain mandatory
separate safety checks outside the ordinary cycle and provide no ordinary
resource credit. Exclude only the authorized test driver and the separately
measured strict audit. Report raw phase CPU, UI and CLI CPU, aggregate CPU and
unrelated baseline separately, without subtracting unrelated baseline CPU
from the operational total.

Under the [prior owner decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/130#issuecomment-7900171211),
measure and report the raw costs of the mandatory independent strict
full-corpus audit of bytes/revisions, correctness and coverage separately.
The operational CPU and 300 ms warm-p95 ceilings do not apply to the audit.
The ordinary operational 300 ms warm-p95 ceiling, all other original
thresholds, at least three fresh comparable trials at each of 100, 1,000 and
10,000 sources, and every correctness, freshness, safety, coverage, recovery
and independent acceptance requirement remain in force.
Earlier failures and diagnostic results retain their original status;
revised acceptance requires new evidence against the exact candidate.

Measure all relevant descendants (Obsidian root, renderer, approved local child and any extraction subprocess; exclude Xvfb/test driver, state exclusions). Prefer cgroup/process-tree accounting including exited children; if RSS sum, disclose shared-page double counting and sampling interval, baseline median in quiescent open app with no active OKP work, idle median after operation and peak delta relative to baseline; fresh process per trial, record absolute values and no negative delta as freed application memory claim. Sample per-process swap and system-wide swap/memory pressure before/during/after; system changes alone are not attributable; investigate pressure and stop if worker or attributable swap increases. Record DB/WAL/SHM and scratch baseline/peak/end, cleanup time; include temporary/unlinked files where measurable, state limitations.

P0 prior 247 ms lag and representative synchronous rebuild ~1 s were reproduced as a class of long tasks; smaller streaming transactions improved memory but still had >100 ms stalls. Three local-child host runs showed renderer timer p95 below 0.1 ms and max 16.34 ms, same oracle and IPC queries. This supports a candidate, not actual UI-input or production installation acceptance. P1a must pass the gate with real user interaction and all indexing/rebuild phases; no removal of maintenance from the gate. If insufficient, fix bounded work or qualify one supported execution alternative, same core/index; no mandatory new service.

## Quality, closure and approvals

- Follow AGENTS, SDD, CODE_QUALITY_STANDARDS, reuse/license review and existing gates; use public/synthetic fixtures. No unapproved exclusions, gate modifications, dependency changes or product work in this documentation proposal.
- For each slice run `make setup` once per clone, `make quick`, `make accept`, relevant runtime/negative/recovery tests and GitHub-hosted CI; distinct reviewer checks complete exact base/head diff and evidence. Record exact commands, failures and unrun checks. Merge only with explicit authorization and green required CI; verify merged develop push CI and Product Alignment Review.
- P0 close requires independent exact-HEAD re-review and maintainer acceptance of ADR and this contract, including explicit KMM and optional model/OCR deferrals, supported runtime/install profile, extraction scope and frozen pre-implementation budgets. A synthetic schema fixture is not actual KMM qualification. Existing P0 results are not P1 acceptance. No main release authorized. Implementation authority follows the recorded owner decision and bounded slice contracts.
