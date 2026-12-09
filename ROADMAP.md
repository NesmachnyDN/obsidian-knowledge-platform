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

Start at P0. First qualify SQLite/FTS5 inside the actual Obsidian runtime with a representative bounded corpus and CLI parity; compare quality and resources, not just speed. Qualify structural document extraction and chunking separately. Coordinate exact KMM package contract without making offline search dependent on it. Use first sufficient existing technology; no speculative infrastructure. Early operational use after P1/P2. No permanent parallel index. Issues/PRs are execution history.

## Coordinated delivery with KMM

Follow [the pinned KMM integration contract](contracts/kmm-integration.md). P1 aligns source identity, revisions, original locators and evidence interfaces without a KMM runtime dependency. Before P2 semantic implementation, consume the actual minimal KMM P1/P2 package, qualify local structure/graph validation and supported Markdown mapping, and prove a bounded read-only compatibility/migration preview (IAC-03/04/05). KMM P4 qualification semantics precede OKP P4 evolution. Full migration apply/recovery remains P5. Do not defer integration to release or maintain a parallel normative schema.
