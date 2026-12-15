# Target architecture — discovery baseline and accepted boundaries

Accepted boundaries are recorded in [ADR-0001](../adr/0001-embedded-lexical-core.md); remaining technology and packaging candidates are not approved merely by appearing here.

A modular product with an Obsidian interface and common CLI; a lightweight interactive runtime, optional isolated worker for heavy extraction/OCR/AI. Modules are not mandatory services. Logical boundaries: Ingestion, Search, Assistant, Evolution, Review and Publication. Shared source identity/versioning, document processing, evidence, retrieval, embeddings, metamodel validation, provider management, workflow/audit, storage and resource policy. One retrieval API for search, matching, deduplication and RAG. One coordinated publication writer.

```mermaid
flowchart TD
    V[Vault] --> P[Source identity and structured extraction]
    P --> E[Canonical document and evidence]
    E --> R[Shared retrieval]
    R --> I[Ingestion and evolution]
    R --> S[Search UI / CLI / Assistant]
    I --> Q[Review]
    K[Versioned KMM profile] --> Q
    Q --> W[Authorized publication]
    W --> V
```

Source revision, extractor identity/profile, provenance, coverage and exact locators are distinct from semantic claims. Evidence units, lexical search units and semantic chunks have different granularities. Prefer DoclingDocument/docling-core and native structural/token-aware chunkers if qualified; use Unstructured or lighter specialized parsers only where useful. No mandatory dual extraction. Retain original text and distinguish contextualized embedding inputs.

Candidate storage: embedded SQLite FTS5, one canonical extraction/evidence/search authority, optional vector extension. Workflow/audit state must survive rebuilding derived indexes. One or two physical SQLite files only after lifecycle/crash-consistency proof. Node SQLite in the actual Obsidian Electron host, background execution, Python worker and vector extension packaging require PoC. No custom database, file-generation protocol, separate permanent index, server or global scheduler by default. AI API roles and security/egress are explicit, local search offline. No runtime stack choice is final until reviewed discovery evidence.

The current derived index's [versioned SQLite schema and rebuild policy](../../core/storage/schema/README.md) is maintained beside its executable storage code. This does not decide the future physical workflow/audit persistence contract.

The [pinned KMM integration contract](../contracts/kmm-integration.md) defines the producer/consumer boundary. KMM owns semantic contracts; OKP owns extraction/locators, storage, workflow and authorization. The lexical runtime remains independent of KMM. No duplicate semantic schema or mandatory graph service.
