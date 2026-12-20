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

## Deferred agent-skill reference discovery

[Owner direction (2026-12-20)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/123#issuecomment-7883132935)
schedules reference discovery after PHASE_CLOSE P1. Preserve P1 delivery,
exit criteria and all IAC prerequisites. These references carry no adoption
approval or normative change.

- P2–P3 — [#123](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/123): Graphify and Understand Anything for evidence-grounded graph extraction in P2 and graph-assisted query/retrieval in P3 if useful. Coordinate semantic interpretation with [KMM #34](https://github.com/NesmachnyDN/knowledge-metamodel/issues/34) and respect the pre-P2 integration prerequisites.
- P2–P4 — [#124](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/124): scoped graph exploration as corresponding capabilities are admitted, and targeted Impeccable / UI/UX Pro Max audits of the existing native Obsidian UI.
- P2 — [#125](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/125): Anthropic document skills as extraction and publication quality-assurance references at ingestion/publication design.
- After PHASE_CLOSE P1 — [#126](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/126): selectively evaluate Matt Pocock, Ponytail, Karpathy, Osmani and related engineering practices at the first eligible process improvement, jointly with KMM and [ENG-TEST-01 (#121)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/121).

Preserve one canonical source-processing, evidence, retrieval and publication
path, offline lexical search and Vault protection. No paid inference, cloud
service or parallel store by default. Use synthetic/public inputs only;
before any PoC, qualify exact sources, artifacts, provenance, licenses and
execution/egress boundaries under CAD/SDD. Detailed scope and evidence
criteria belong to the linked issues.

## Coordinated delivery with KMM

Follow [the pinned KMM integration contract](../contracts/kmm-integration.md). P1 aligns source identity, revisions, original locators and evidence interfaces without a KMM runtime dependency. Before P2 semantic implementation, consume the actual minimal KMM P1/P2 package, qualify local structure/graph validation and supported Markdown mapping, and prove a bounded read-only compatibility/migration preview (IAC-03/04/05). KMM P4 qualification semantics precede OKP P4 evolution. Full migration apply/recovery remains P5. Do not defer integration to release or maintain a parallel normative schema.
