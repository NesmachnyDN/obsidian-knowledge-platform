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

## Canonical evidence retention and retrieval

Owner-directed clarification (2026-12-21), CAP-01/02/03/04/08; elaborates
[ADR-0001](../adr/0001-embedded-lexical-core.md), not a new P1 gate.

- Authoritative originals and authorized published cards remain in the Vault.
  Retain canonical extracted text/evidence once per compatible source
  identity, revision and extractor/profile/version/options. This deliberate
  derived representation avoids decoding unchanged PDF/DOCX on each query
  and makes offline retrieval, excerpts and original navigation independent
  of AI, KMM runtime or card creation. Preserve exact locators, original
  spelling, provenance, scope, coverage, freshness and invalidation.
- Reuse the current SQLite source/evidence and external-content FTS5 design:
  one canonical text representation plus inverted index, one coordinated
  writer and shared retrieval API. No redundant permanent full-text
  Markdown/JSON export, complete parallel corpus or separate permanent
  search authority by default. Published knowledge is not an extraction copy.
- Structural sections, evidence and lexical units and semantic chunks serve
  different granularities. In P2/P3 prefer references/ranges into retained
  canonical evidence instead of persisting duplicate section/chunk text
  wherever the representation preserves fidelity and recoverability.
  Contextualized embedding inputs are distinct from source evidence.
  Qualify additional extraction/profile only on demonstrated need;
  re-embedding should reuse unchanged compatible evidence where sufficient.
  P3 shares compatible embeddings across retrieval and ingestion, identified
  by model/version/profile/dimension and source evidence; physical vector
  technology remains deferred.
- Rebuildable derived search cache is local by default. Exclude it from
  automatic synchronization or routine backup only after proof of
  recoverability, private scope and lifecycle handling; no implied change to
  current sync/backup settings, deletion or shared-cloud authority. Protect
  unique extraction/evidence, originals, accepted knowledge and durable
  review/publication/audit state independently of index rebuild.
- Measure disk bytes for canonical text, row/locator overhead, FTS, closed
  DB and WAL/SHM, temporary space and eventually vectors, alongside latency,
  CPU and RAM, on frozen representative corpora. Compare benefits before
  compression/deduplication or changing engines. A text-fixture storage ratio
  is not a prediction for PDF. See [PERF-STORAGE-01 (#134)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/134)
  and the [scheduled follow-ups](../product/ROADMAP.md#canonical-evidence-and-search-quality-follow-ups).

## Format-independent extraction boundary

Owner-approved direction (2026-12-21):
[ADR-0002](../adr/0002-format-independent-document-extraction.md).
Use explicit registered, versioned format adapters and typed locator/
navigation capabilities over a common canonical extraction/evidence
contract. The shared lifecycle, storage and retrieval core must remain
independent of concrete file formats. Preserve ordinary and bounded batched
processing, provenance, authority, coverage, resource controls and one
coordinated writer; retain lexical independence from KMM/AI.

[ADAPTER-EXTENSIBILITY-01 (#153)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/153)
is the implementation and qualification prerequisite for XLSX in #144,
not a new P1 gate. Follow the ADR and ROADMAP; format registration is not
automatic product or host activation.
