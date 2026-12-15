# Reuse catalog

Status: reference candidates, not dependency or code-import approval. Record exact revision, license/provenance, inspected paths, compatibility, resource results and Adopt/Adapt/Reference/Reject/Defer in the execution contract.

| Reference                                        | Investigate                                                          |
| ------------------------------------------------ | -------------------------------------------------------------------- |
| SQLite / FTS5                                    | Embedded transactional search, BM25, trigram, rowid/external content |
| sqlite-vec                                       | Embedded vectors and packaging                                       |
| Docling / docling-core                           | Structured model, provenance, HierarchicalChunker, HybridChunker     |
| Unstructured                                     | Alternative document routes and by-title chunking                    |
| Docling Graph                                    | Schema-driven extraction candidates                                  |
| Crucible                                         | Document transactions and incremental search                         |
| Local Second Brain                               | Shared retrieval for ingestion and search                            |
| Open Connections                                 | Native SQLite integration in Obsidian                                |
| Synapse / Copilot / Omnisearch / CFR Find        | Existing values, provider adapters, chunking, background search      |
| Obsidian Tools / Soma Search / Smart Environment | Shared retrieval and thin interface patterns                         |

Use official APIs and mature libraries; compare actual code and licenses before reuse. Existing owner-controlled implementations and tests may be studied for evidence, workflow, publication, search and maturity; no private data, repository history or third-party code may be imported without review. AGPL/GPL or special-license code is reference-only unless license compatibility and authorization are established. Prefer standard library and official SDKs over unnecessary frameworks.
