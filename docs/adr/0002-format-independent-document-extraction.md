# ADR-0002: Format-independent document extraction boundary

Status: **Accepted architecture direction, 2026-12-21; implementation and
qualification pending.** Owner decision and execution history:
[ADAPTER-EXTENSIBILITY-01 (#153)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/153).
Elaborates [ADR-0001](0001-embedded-lexical-core.md) without superseding its
shared evidence, lexical isolation or resource decisions.

## Context and alternatives

CAP/AC-01/02/03/04/05/08. At reviewed develop
`874101c6ebff3127d9ada717e4933d6aa33ca8bc`, MD/PDF/DOCX share canonical
source/evidence storage and FTS5, but profile/format-specific branches remain
in extraction selection, lifecycle, evidence read/write and locator checks,
IPC, native execution and original navigation. The source schema enumerates
profiles; #135's batched PDF candidate adds a versioned schema and publication
route. This is acceptable bounded P1 history, not the desired extension
boundary. Reassess the exact merged base when implementing.

Continuing per-format branches is initially simple but repeats cross-layer
edits and qualification as formats grow. A dynamic third-party plugin API,
one service/index per format, or mandatory universal extraction engine adds
unproven complexity, resource and security costs. Prefer the smallest
explicit, trusted registry and shared adapter/capability contract (Adapter,
Strategy and Registry patterns), reusing current native/Markdown routes,
validators and worker/storage mechanisms. Evaluate shared OOXML package
handling and existing libraries only with actual provenance/license,
format-specific safety, fidelity and resource evidence; DOCX-specific rules
are not general OOXML rules.

## Decision and invariants

- Define a versioned canonical extraction contract and explicit, trusted
  registration of supported format/profile/version, capabilities, accepted
  source recognition, bounds and validators. No dynamic loading of
  arbitrary code or acceptance of unregistered or incompatible profiles.
  Resolve ambiguity and missing capability fail-closed with explicit
  coverage/outcome.
- Each format adapter provides source recognition, bounded extraction,
  profile-specific result validation, typed locator codec/validation and
  format-specific metadata as supported. The common envelope binds source
  identity, revision/digest, extractor/profile/version/options, outcomes,
  reasons, coverage, provenance and ordered evidence units containing
  original excerpts and exact typed locators. Do not invent structure or
  flatten away provenance. Treat evidence, lexical units and semantic chunks
  as distinct granularities.
- Register format-specific original-navigation capabilities separately from
  extraction. Shared resolution checks identity, revision, generation and
  authority; the host-specific handoff uses public APIs and reports verified
  positioning only where qualified (e.g. MD offsets, PDF page/geometry,
  DOCX structural path, XLSX sheet/range, PPTX slide/object or VSDX page/shape).
  No parsing or heavy writes in the renderer; no invented positioning.
- Common admission, authorization, source lifecycle, revision/generation
  fencing, cancellation, canonical commit and retrieval do not branch on
  concrete formats. Support bounded ordinary and batched/streamed extraction
  through shared lifecycle and atomic publication, reusing the qualified
  #135 route. Keep one coordinated writer, one canonical evidence store
  and one retrieval authority; preserve recovery and no duplicate extraction
  for compatible evidence. No new daemon or permanent parallel index.
- Separate registered profile compatibility from the physical schema where
  the common envelope supports the data. A compatible new format/profile
  should require only its adapter, registration, packaging/qualification
  and format-specific tests, not changes to core algorithms, SQL DDL or
  common IPC envelope. A genuinely new envelope capability or incompatible
  schema requires a separately reviewed version and migration/rebuild
  policy, not disabled validation. Preserve old stores/sidecars and source
  identity according to the existing ownership/recovery contract.
- KMM owns semantic contracts; OKP owns physical source extraction,
  evidence/locators, storage, lifecycle and authorization. Keep lexical
  search independent of KMM and AI. Semantic implementation follows the
  pinned IAC prerequisites; do not introduce a parallel metamodel.
- Prefer resource-efficient reuse and measured, explicit per-profile
  limits (including expanded container bytes, processing time, memory,
  temporary space and cancellation). Keep existing scope, security,
  offline operation, freshness, accuracy and resource budgets; no implied
  real-Vault access or format activation.

## Consequences and acceptance

Early P2: complete and independently accept #153 **before** XLSX product
implementation in [FORMAT-COVERAGE-01 (#144)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/144).
Do not reopen P1 or interrupt practical PDF work (#135). Implement in
bounded slices after reassessing current accepted code; keep existing
MD, PDF and DOCX behavior and qualification. Before #144, prove the extension
contract end-to-end with a bounded synthetic fourth-format adapter and
distinct typed locator added by registration/packaging and adapter code
alone. It is not a supported product format. Prove canonical search and
locator round-trip, invalid/unknown-profile denial, strict and verified
mixed UI/CLI parity, freshness, lifecycle, cancellation, one extraction
and atomic publication/recovery, and resource regression against frozen
representative baselines. Repeat the extension-only proof with qualified
XLSX fixtures in #144; prioritize XLSX, then assess TXT/PPTX and VSDX by
measured product value. The exact contract/schema and implementation slices
are to be reviewed under CAD/SDD and current Quality Gates; this ADR does
not choose an XLSX library or authorize operational use, migration or release.
