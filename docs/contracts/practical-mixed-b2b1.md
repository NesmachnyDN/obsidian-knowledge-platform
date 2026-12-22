# Practical mixed named owner B2b1

CAP/AC-01/02/08, #142/#143. The owner dispatched this inactive integration
against develop `c3b06e03f71e8a6030dfb155477f8c927bc75a21` after B2a
R3. Only trusted source-tree callers select the new entry points.
[Owner dispatch](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/143#issuecomment-7934416349)

## Selection and lifetime

`refreshPracticalNamedMixed(root, adapters, move?, signal?)` and
`refreshSelectedPracticalMixed(root, paths, adapters, signal?)` share the
named synthetic pilot root, UUID catalogue, reconciliation and selected-hint
rules with v6. The owner supplies a separate v8 index or a clean create
destination. Incompatible versions refuse open. The scope is public.
The calling supervisor still owns exclusive cross-process maintenance and
adapter retirement. A second in-process v8 refresh of the same root refuses
while the first awaits an adapter.

The catalogue determines paths. The B2a registry determines the profile and
the per-source ceiling. Markdown uses MD_SCALE, PDF uses the batched native
line profile and DOCX uses DOCX_SCALE. The 10,000-source and 256 MiB aggregate
bounds apply. Full reconciliation streams original digests. Selected refresh
observes only admitted hints and returns reconciliation-required for missing
or unbound paths. A digest and byte count belong to one observed file stamp.
Before passing an absolute path and revision to an adapter, the owner checks
the captured file and ancestor identities. Publication rechecks that
observation, catalogue coordinates and the core claim. Adapters retain the
B2a exact-revision input and terminal contracts. Each pending replacement
is awaited on the sole practical writer, including PDF. Recovery reuses
the named pending-generation retirement procedure.

`executePracticalMixedMaintenance(root, request, adapters, signal?)` selects
v8 in trusted code. The existing maintenance envelope carries the authority
token and operation. The v8 token binds root, physical coordinates, catalogue,
scope and version. The worker and renderer have no v8 selector.

## Disclosure and original references

`openPracticalNamedReader(root, expectedToken?)` retains one guarded
read-only connection until close or refusal. Opening validates the B2a
layout, source/evidence budgets and canonical evidence. A retained reader
checks the catalogue and physical index/sidecar stamps around each operation.
A changed binding requires a fresh reader. Core snapshots retain the
SQLite peer-version fence.

- `search(query, "strict")` hashes the admitted physical tree, classifies
  the plan against scoped committed rows and ranks eligible evidence through
  the existing Properties/FTS reader. Partial and failed rows retain their
  diagnostics in source coverage. Strict search returns the summary and hits.
- `search(query, "verified")` ranks catalogue-matched committed rows, groups
  the bounded candidates by source and reads or streams one selected original
  per group. It verifies Markdown byte intervals and preserves the canonical
  ranking when withholding stale or missing candidates. Results include
  `basis: "verified-index-candidates"`, `corpusFreshness: "unverified"`,
  `completeWithinPlan: false`, hits and the withheld count.
- `resolve(evidenceReference(hit))` binds source UUID, revision, profile and
  unit to the current catalogue path. It reads one committed unit before and
  after verifying the original and compares the generation. Markdown also
  binds start/end bytes and line and returns a normalized editor selection.
  PDF binds the batched page/line locator. DOCX uses a compact plain record of
  `sourceId`, `revision`, `id`, `profile` and `locator` only. It binds the
  exact part, structural path, character and cell ranges. The canonical
  committed unit supplies the returned label and excerpt; a reference
  containing either field is refused. Its result identifies the original
  and structural address. Viewer positioning and any expected-hit comparison
  at navigation handoff belong to B2b2.
  Binary selection streams a digest of the original. The initial committed
  proof has a cold-open cost even when the first operation is a selection.

## Markdown physical-line correction (R2)

Scale Markdown publication and coverage use the shared [slice A span](md-scale-slice-a.md#extraction-contract)
with physical CR/LF boundaries and true EOF, matching original verification.
This corrects the intended semantics of the inactive v7/v8 candidates;
their existing profile and contract identities remain in use. Any pre-fix
derived candidate affected by the delimiter defect requires a separately
owner-authorized rebuild from the retained original revisions and catalogue
into a new owned file under the existing rebuild policy. No in-place migration
or product activation is authorized by this correction.

## Evidence and limits

The named SQLite tests use the frozen two-page PDF anchors, a controlled
certified PDF wire, the small generated DOCX checked against the B1 XML
oracle, and Markdown beyond 64 KiB with repeated hits at h1101/h1102.
They exercise typed Properties, strict and verified results, physical-file
replacement during extraction, cancellation, retry, selected refresh,
rename, deletion, stale tokens, peer changes and legacy refusal.
Instrumentation counts one Markdown original read for two hits and one
DOCX digest for three hits. The B2a resource/format and v7 committed-read
tests cover the underlying proof and its warm-query reuse.
The named owner also exercises a controlled DOCX adapter with a maximum
255-character escaped part, 61-step structural path and 4 MiB excerpt. Its
reference stays below 3 KiB, independent of excerpt size. A fresh query-only
owner resolves the canonical label and excerpt and refuses altered references
and invalid committed evidence elsewhere in the index.

The implementation adapts the repository's Apache-2.0 named authority,
maintenance, admission, SQLite/FTS reader and resolver. The existing pinned
YAML dependency retains its ISC license. Dependencies and creation DDL in
the installed payload are unchanged. Installed host/worker/UI/CLI parity
belongs to B2b2, the aggregate ≥2 GiB witness to #134, and real Vault
permission to #104.
[Practical profiles, limits and producer contracts](practical-mixed-b2a.md)

## PERF-STORAGE-01 synthetic measurement envelope (#134)

The explicitly selected `perf-storage-01` envelope admits 2,304 MiB of
original bytes for a disposable public v8 measurement fixture. Trusted
owners supply opaque grants bound to the exact database or physical source
coordinate and public scope. The named owner provisions its existing UUID catalogue with the
additional `envelope: "perf-storage-01"` field before first index creation.
Catalogue validation requires the exact selected envelope and refuses a
measurement catalogue on ordinary routes. The named authority token binds
that selection alongside the existing root, catalogue, scope and physical
index identities. Reopened named readers and maintenance require the matching
token; full reconciliation preserves the field when the catalogue changes.
Only trusted code may provision and select the envelope. The installed selector and CLI contract are described in the
[B2b2 installed route](practical-mixed-b2b2.md#perf-storage-01-installed-source-route-134).

Publication, committed and peer proofs, and full physical observation use
the fixed envelope limit. Measurement-owner selected refresh also observes
and rechecks the full tree, using that observation for selected originals.
Ordinary selected refresh and verified queries retain their existing selected
original reads. Strict audit retains full observation. Failed committed
results consume original-byte capacity; pending or cancelled claims do not.
The ordinary v8 256 MiB budget, 10,000 logical source bound, profile and
native authority limits, v8 SQLite format, and existing deadlines carry
forward. These boundary tests exercise controlled observations; physical installed trials and measured performance remain open under #134.
