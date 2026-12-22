# MD-SCALE-01 slice A

Scope: [#143 dispatch 7916154591](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/143#issuecomment-7916154591), base `72c3eda0ca17a1df611797497631ce74b1626f04`.
CAP/AC-01, 02 and 08, post-P1 practical note sizes. P1 remains accepted
within its existing scope. This is an inactive extraction candidate under
[ADR-0001](../adr/0001-embedded-lexical-core.md) and
[ADR-0002](../adr/0002-format-independent-document-extraction.md).

## Extraction contract

`core/markdown.mjs` exports `parseMarkdownScale(raw)` and its fixed
`MD_SCALE_PROFILE` identity `markdown-yaml-2.9.1-lines-scale-v2`.
Input is a trusted immutable `Uint8Array` (including `Buffer`); the caller
owns source admission and revision identity. Results have `profile`,
`outcome`, `properties`, `units` and, on partial/failure, `reason`.

| Bound                                     |            Candidate | Existing `parseMarkdown(raw)` v1 |
| ----------------------------------------- | -------------------: | -------------------------------: |
| Source bytes, inclusive                   |            1,048,576 |                           65,536 |
| Nonempty line evidence units, inclusive   |               16,384 |                              128 |
| UTF-8 bytes inside frontmatter delimiters |                8,192 |                            8,192 |
| Properties and items per list             |                   64 |                               64 |
| Total UTF-8 excerpt bytes                 | At most source bytes |             At most source bytes |

Every evidence unit covers one non-whitespace-only body line with its
original spelling and spaces, sequential `h1` through `h16384` ID, zero-based
half-open UTF-8 byte range and one-based source line. Blank lines and CRLF,
CR or LF delimiters advance the original locator without emitting evidence.
Disjoint byte ranges exclude line delimiters and the consumed frontmatter,
so their summed excerpt bytes cannot exceed the input. A single line may
consume the full source allowance. No splitting, normalization or truncation
of excerpts. The candidate counts CRLF, CR and LF inside the consumed header
as well, including malformed headers; v1 retains its historical LF-only
header count for compatibility. The opener retains the existing optional BOM
and required LF or CRLF after `---`. The scale closing `---` must occupy an
entire physical line, preceded by CR or LF and followed by CRLF, CR, LF or
true end of input. U+2028 and U+2029 are content within physical lines.
The legacy v1 frontmatter recognition retains its historical behavior.

Input beyond either source/evidence bound fails with `source-limit` or
`unit-limit`, with empty Properties and evidence. Invalid UTF-8 fails with
`invalid-utf8`; input outside the candidate byte-array type fails with
`invalid-source-bytes`. Closed invalid/unsupported frontmatter produces
`partial`, its existing specific reason, zero Properties and surviving body
evidence within the bounds. Unclosed frontmatter is partial with zero
Properties and units. Valid input yields `complete` if evidence or Properties
exist, otherwise `empty`. All failure results discard accumulated evidence.

Reuse: adapt the existing `core/markdown.mjs` parser at the dispatch base
(repository Apache-2.0) and its pinned `yaml` 2.9.1 (ISC, existing lock and
package); retain the scalar/list, safe-integer, tag, anchor, duplicate-key,
directive and malformed-YAML checks. The two fixed entry points share
decoding, YAML and line extraction. No caller-supplied bound selector.
The candidate returns its own profile on every outcome; v1's returned
object and existing source-profile mapping retain their original contract.
The primitive operates synchronously over one in-memory note and result.
Source and unit limits are logical bounds; serialized metadata, heap, CPU,
SQLite/FTS, IPC and renderer costs need separate evidence. No Markdown scale
registration, dispatch or activation in the current product.

## Remaining integration at slice A and proposed next slice

The later [B1 contract](md-scale-slice-b1.md) records the bounded core-only registration and publication decision.

Observed at the dispatch base:

- **Admission:** `core/source-primitives.mjs` `checkedRead`,
  `core/source-coordinates.mjs`, `tools/markdown-inventory.mjs` and
  `core/named-sources.mjs` enforce the 64 KiB MD limit, including the PDF
  candidate mixed route. Ordinary corpus admission is 32 MiB; the PDF
  candidate uses 256 MiB separately. `core/fixture-lifecycle.mjs` claims
  the current generation before reading/parsing and fences publication.
  Its allowlist and dispatch currently use v1 MD. Preserve scope, revision,
  generation and one compatible extraction when admitting the new profile.
- **Canonical index:** `core/storage/schema/0005-index.sql` and
  `0006-index.sql` enumerate frozen profiles; neither accepts the candidate.
  The existing MD byte/line columns can represent these ranges, but
  `core/current-coverage.mjs`, `core/extraction-profile.mjs` and
  `core/lexical.mjs` assume the registered profiles and implicit v1 MD hit
  identity. Explicit profile compatibility and evidence validation need a
  reviewed schema/version and rebuild decision under ADR-0002; preserve
  old index ownership and original identities.
- **Search/reply:** `tools/internal/current-fixture-reply.mjs` and
  `tools/fixture-child-protocol.mjs` validate MD hits with a 64 KiB original
  range and at most three ID digits. The search reply is capped at 65,536
  serialized bytes; even one supported scale line may exceed it, before
  JSON escaping or other hit metadata. Review profile-aware locators and
  bounded complete evidence disclosure (or explicit refusal) before wiring
  both operational and strict mixed search.
- **Resolution/rendering:** `core/original-reference.mjs` has the v1 end
  and ID bounds; `core/original-resolver.mjs` describes all units except
  batched PDF and uses a v1-bounded read for MD. Reuse its selected-unit
  snapshot and current revision/generation checks. The raw MD proof in
  `tools/internal/markdown-original-protocol.mjs` is capped at base64 of
  64 KiB plus 128 bytes. `markdown-editor-target.mjs` normalizes the entire
  original, `plugin/synthetic/native-file-handoff.cjs` compares full editor
  text and exact selection, and `tools/synthetic-plugin-fixture/search-modal.cjs`
  renders full excerpts. Measure/qualify large lines, payloads, editor
  positions and bounded interactive rendering before activation.
- **Batch budget:** `MAX_MARKDOWN_BATCH` is 16. `bindExtraction` prepares an
  entire claimed batch before committing canonical evidence/FTS. At scale
  a batch could admit 16 MiB of original bytes and retain up to 16 MiB of
  excerpt bytes and 262,144 evidence rows, besides metadata and transaction
  costs. A count-only batch and
  source-corpus bound cannot establish memory, transaction or WAL budgets.

Proposed next slice (separate decision/dispatch): core-only synthetic
admission and fenced canonical publication of one scale note in a separate
explicit candidate index, using the existing ownership/claim/commit path.
Freeze profile compatibility, source/corpus policy, exact evidence validator
and byte/unit transaction budget first. Prove refusal, stale-generation
discard, atomic visibility/recovery and selected evidence round-trip.
Coordinate the profile decision with #153 before changing SQL; then qualify
bounded search and original-navigation contracts before activating UI/CLI.

[#134](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/134)
should measure original/excerpt bytes, row/locator and FTS overhead, DB/WAL/SHM,
temporary bytes, CPU/RSS and query/update latency for long-line and dense-note
mixes; extraction-only observations cannot predict those costs.
[#142](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/142)
needs its independent DOCX 32 MiB input, container expansion and structural
evidence limits, coordinated with shared admission and publication budgets.
[#153](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/153)
owns the explicit trusted adapter/locator boundary and profile compatibility
separation; this primitive can be wrapped by that contract without another
parser. Its fourth-format proof and #144 prerequisite remain open.

## Local verification scope

`tests/markdown-scale.test.mjs` exercises generated byte/unit boundaries,
exact UTF-8 locators, frontmatter safety, explicit failures and v1 regression.
Measure parser wall/CPU and whole-process peak RSS on generated cap-sized
inputs in fresh Node processes. These observations concern extraction only;
product, mixed-corpus, installed-host, deployment and resource qualification
require their separately reviewed evidence.
