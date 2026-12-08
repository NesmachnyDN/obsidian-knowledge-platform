# ADR-0001: Embedded lexical core and shared evidence pipeline

Status: **Proposed — P0 discovery candidate; not accepted.**

## Context

SPEC CAP-01, CAP-02, CAP-05, CAP-08; AC-01, AC-02, AC-05, AC-08. ROADMAP P0. The baseline is the simplest local-first search useful in Obsidian on ZenBook, with a matching CLI. The vault is authoritative; no duplicate knowledge store, mandatory AI, network, KMM, Python worker or search server for Markdown search.

Discovery evidence and execution history: [Issue #1](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/1). Base: `ad4eba14be4fadcfdd1d633f3e2ba0531b72b5b7`.

## Evidence

- [D1 CLI/actual host parity](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/1#issuecomment-7534512880): Obsidian 1.15.1, Electron 43.8.9, Node 24.22.1, SQLite 3.53.4; CLI Node 22.23.2, SQLite 3.51.3. Identical seven ordered golden outputs with 10,000 synthetic sources, p95 18.761/18.735 ms, identical 16,502,784-byte DBs. Node 22 SQLite remains experimental in the tested CLI.
- [D2 reuse assessment](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/1#issuecomment-7534642725): public OKS (MIT) at `85fdb98a391375dbeef1c2086bae039fae1fb923`, especially Properties, source identity, provenance, structural chunking and extraction cache. Adapt only after exact-path license/provenance and regression review. Prior private ingestion donor is reference only pending rights. Open Connections, Omnisearch and CFR Find GPL-3.0 reference only; Crucible and Local Second Brain MIT reference only. No code imported.
- [D3 extraction/chunking](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/1#issuecomment-7534677234): offline Docling Slim 2.151.1 with explicit format extras and Docling Core 2.110.0, 12 synthetic documents, 11/12 identifier hits, 4/4 DOCX and 4/4 Markdown headings/tables, 21/21 extracted native PDF text item page references, no PDF structural inference or scanned text. 246.5 MiB peak process RSS, 334 MiB temporary environment including fixture tooling. Hierarchical and synthetic-tokenizer Hybrid chunking preserve item references. Fresh offline Unstructured 0.27.39 attempts spaCy provisioning and fails; not a mandatory P1 dependency. Full CPU Docling/OCR evidence from OKS is donor evidence, not OKP qualification. No full model weights installed.
- [D4/D5 lifecycle, responsiveness and KMM](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/1#issuecomment-7534729131): single external-content FTS5 index with canonical evidence, transactional revision invalidation, WAL reader isolation, writer contention, real child SIGKILL rollback and rebuild tests passed. Actual renderer Node worker threads unavailable; bundled Electron child process timed out. Three cooperative runs p95 search 18.50–18.60 ms, indexing 692–910 ms; one 247 ms event-loop outlier remains. KMM has no normative release; test-only schema boundary passed six offline negative/positive cases without changing lexical results.

## Proposed decision

1. Use desktop `node:sqlite` and FTS5 as first sufficient candidate, one shared TypeScript/JavaScript core and one retrieval contract for Obsidian and CLI. Pin supported runtime versions and verify at startup; unsupported hosts fail explicitly rather than creating a second engine. Cross-platform/mobile support is not established.
2. Keep canonical extraction/evidence with source identity, source revision digest, extractor/profile and options identity, coverage status, exact locator and original representation. A compatible source revision is processed once; no mandatory dual extraction. Use one transactional SQLite authority for derived lexical search, with external-content FTS5 as candidate. Physical workflow/audit persistence is a later lifecycle decision; rebuilding search must not erase accepted review/publication state.
3. Separate evidence units, lexical units and semantic chunks. Lexical retrieval needs no embedding tokenizer or semantic model. Adapt existing tested parsing and evidence validation where sufficient; prefer lighter Markdown parsing and a single selected binary extraction route per format. Docling Core and model-free Slim are qualified candidates for structural work, not mandatory Python dependencies for P1a. Compare reuse and lighter binary routes before pinning actual P1b dependencies. Mark text-only PDF coverage partial, scan no-text explicit, no fabricated semantic structure or native byte offsets. No silent fallbacks, model downloads or unapproved data egress.
4. Keep synchronous DB operations bounded and yield between cooperative batches; do not require a separate service. Renderer responsiveness is a measurable P1a gate, not established by the smoke. If the gate fails, qualify one supported background option and keep the same core/index authority. Never rely on unsupported worker threads or silently fall back to unbounded synchronous work.
5. Keep KMM integration optional and local: distinct consumer contract version, model/profile version and identity, artifact digest and compatibility declaration; explicit migration preview, no implicit latest. No semantic operations without a valid compatible artifact. Authorization independent of model. Actual KMM artifact conformance and migration remain blocked by its lack of release; propose deferral to P2, subject to owner approval before P0 closure. No KMM dependency in the lexical runtime.

## Alternatives and consequences

- Native addon, WASM, separate daemon, mandatory worker, permanent parallel indexes: no demonstrated need; do not introduce them unless the measured target runtime/latency gate fails.
- Full model-backed Docling/OCR: opt-in later if a real evidence need justifies packaging, memory and accuracy; keep model-free/partial profiles honest.
- Unstructured: reconsider only with explicit local asset pinning, network-denial and compared benefits. No mandatory use.
- sqlite-vec and semantic retrieval: defer to P3; no preemptive vector store.
- Reuse does not mean importing legacy limitations, separate runtimes or unreviewed code. Review dependency SBOM, notices, hashes, advisories and distribution rights before adoption.

## Acceptance and unresolved decisions

See [P1 proposed execution contract](../../contracts/p1-basic-search.md). No source or gate changes in this ADR. The 10k corpus was repetitive and synthetic; no end-to-end file discovery/UI/real-locator qualification, full app cold-start or whole-process-tree memory bound is claimed. Exact timings, failure modes and unrun tests are in Issue #1. P0 technical candidate selection is ready for independent review, not approved closure. Owner must approve the decision, budgets and explicit deferral of normative KMM/advanced profiles. P1 implementation may not start until that approval; P1 cannot pass if the responsiveness, scope, freshness, binary-format or recovery gates fail.
