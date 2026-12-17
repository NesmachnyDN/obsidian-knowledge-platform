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

## Coordinated delivery with KMM

Follow [the pinned KMM integration contract](../contracts/kmm-integration.md). P1 aligns source identity, revisions, original locators and evidence interfaces without a KMM runtime dependency. Before P2 semantic implementation, consume the actual minimal KMM P1/P2 package, qualify local structure/graph validation and supported Markdown mapping, and prove a bounded read-only compatibility/migration preview (IAC-03/04/05). KMM P4 qualification semantics precede OKP P4 evolution. Full migration apply/recovery remains P5. Do not defer integration to release or maintain a parallel normative schema.
