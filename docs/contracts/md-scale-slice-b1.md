# MD-SCALE-01 slice B1

Scope and decision: [#143 dispatch 7917046127](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/143#issuecomment-7917046127), base `a82f66d3b0fec48bae2c40c06c61aeec33b7e1e0`, tree `a85677da180454ecebfe2d4c363e57916ea31c4c`. CAP/AC-01, 02, 08; [ADR-0001](../adr/0001-embedded-lexical-core.md), [ADR-0002](../adr/0002-format-independent-document-extraction.md) and [slice A](md-scale-slice-a.md). Inactive, synthetic, core-only candidate for practical note sizes, pending independent review.

## Registration, ownership and compatibility

- `persistentScaleMarkdownView(file, scope, {create})` explicitly selects v7. `readScaleMarkdownView(file, scope)` opens a committed-core read-only view. The trusted owner supplies a separate `.sqlite` path, stable UUIDs, admissible exact relative `.md` paths, source revision digests and raw-byte callbacks. The scope is checked against every admitted row; it remains an owner-supplied scope, including for an empty index. These APIs are internal core capabilities.
- `MD_SCALE_DESCRIPTOR` and `V7_PROFILES` are immutable application constants. `extraction_profile` contains exactly the registered `(profile, contract)` identity, currently `markdown-yaml-2.9.1-lines-scale-v2` / `markdown-line-evidence-v1`. The contract identity binds the fixed source recognition, bounds and UTF-8 line locator semantics. `source.profile` references that table by FK. SQL has no profile enumeration. Application code selects the trusted Markdown extraction/validator, and the registry rows assert compatibility only. Changing a descriptor incompatibly requires a distinct contract/profile identity and explicit reviewed rebuild/registration policy.
- Opening validates format, required tables/triggers, the profile FK, exact registry rows, source compatibility, WAL and absence of fixture binding. The same registry and named-source checks fence publication, claim cleanup, maintenance and committed reads. Peer `data_version` changes invalidate source metadata validation. Committed reads use a bounded-result SQLite snapshot and refuse a detected intervening commit. Ordinary queries access canonical FTS/evidence, with source metadata revalidation on open/peer change. They do not read originals. Format checks apply to owned stores; integrity checks cannot authenticate arbitrary SQLite files or prove original content after arbitrary direct SQL writes.
- `create` exclusively creates a new file, refuses any preexisting file or orphan WAL/SHM/journal entry, retains failures for owner classification, and does not migrate or replace v5/v6. Existing v5/v6 readers, writers and schemas retain their profile sets. Any eventual rebuild requires separate owner authorization, a new owned file, exact original revisions and retained authoritative UUID/path catalogue, compatible evidence inventory, integrity and resource verification before verified old-cache retirement. FTS repair alone reuses canonical evidence. No automatic original, database or sidecar deletion is introduced.

## Preparation, publication and committed access

Bounds are inclusive: one source per preparation/commit, 1,048,576 source bytes, 16,384 nonempty evidence units, 32 MiB/10,000 sources per index. The existing named path, query, result-count, header (8 KiB), key/list (64 each) and typed Properties contracts apply. The candidate admits only scale Markdown. No batch API or configurable limits. A read exceeding its fixed byte/type admission refuses and leaves pending; an admitted invalid UTF-8 or unit overflow commits `failed` with zero Properties/evidence. A closed malformed/oversized header commits `partial` with the parser's specific reason, zero Properties and surviving body; unclosed header is partial with zero body. Empty and Properties-only outcomes use slice A semantics.

The shared staging/claim/transaction path checks source ID, scope, path, generation, revision, fixed profile and private pending token before preparation and publication. Original bytes are copied into an immutable-for-preparation buffer, hashed before and after the trusted parser, and checked by the scale result validator. The trusted parser supplies typed Properties; a second bounded line-validation pass checks exact sequence, UTF-8 ranges, original line/ID, nonblank coverage and failure/partial outcome invariants. It does not rerun YAML extraction. The existing canonical source/evidence and external-content FTS triggers commit atomically. A refusal or rollback leaves the staged generation pending and no unproved evidence. Claim cleanup is fenced; a tampered/locked cleanup requires the existing explicit exact-generation recovery, never claim stealing. Rename verifies the bounded target bytes and preserves source/evidence identity while minting a generation; deletion and superseding stage invalidate outstanding work.

`search(term, predicate, limit)`, `describe(id)` and `selected(id, unit)` use the existing lexical reader and return the explicit scale `profile`, revision, path and original byte/line locator. Committed unit/detail shape is checked before disclosure. FTS ranking, whole-token identifiers, typed predicates and result limits are unchanged for ordinary profiles. These are committed snapshots, so callers must reconcile physical source observation and current authority separately before claiming freshness or navigating. B1 supplies no current-original/coverage, strict mixed audit, IPC, CLI, package, UI or host activation contract. Large excerpts remain complete in the core. Serializing up to twenty 1 MiB excerpts, rendering, selected original proof, asynchronous execution and editor coordinates require separate qualification before exposure. #104 still governs real Vault use.

## Reuse and verification

Adapt the repository Apache-2.0 implementation at the dispatch base (`markdown.mjs`, `fixture-lifecycle.mjs`, `fixture-admission.mjs`, named coordinates, lexical reader, storage and maintenance), pinned YAML 2.9.1 ISC and embedded SQLite/FTS5. The v7 schema retains the same canonical source/evidence/FTS columns and triggers except the profile-table FK. There is one derived search authority in a chosen candidate file. No dependency or gate change. The static registration is a bounded first step for [#153](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/153); general adapter capability, fourth-format proof and #144 remain governed by ADR-0002.

`tests/markdown-scale-index.test.mjs` independently checks late/repeated RU/EN/technical terms, typed Properties, byte/unit limits and exact locators, scope and profile refusal, registry/FK tampering across peers, admission/rollback/rename/delete/reopen/current claim and corpus/source-count admission. Slice A and P1 regressions retain their established oracles.

## Single-note measurements

Run `node tests/check_markdown_scale_index.mjs long` and `node tests/check_markdown_scale_index.mjs dense` in fresh processes using the admitted author runtime Node 22.24.0 / SQLite 3.54.1. Both generated inputs and their updates are exactly 1,048,576 UTF-8 source bytes. The long case has one unit and 1,048,576 excerpt bytes; dense has 16,384 units and 1,032,192 excerpt bytes. Both place a positive identifier at the end and replace it with a different identifier of equal length. Each run verifies the original range, new/old queries and DB/FTS integrity. Extraction timing is the parser alone; build/update include stage, hash, preparation/validation and complete canonical/FTS commit. Query is an actual committed FTS search returning the full selected excerpt. Updated query includes the old-term negative and new-term positive. CPU is user+system process CPU. Peak RSS is absolute whole-process high-water RSS including startup, both generated byte arrays and the standalone extraction; it is not incremental host or process-tree RSS.

Author observations, three fresh processes per shape, 2026-12-21 (wall / CPU ms; final column total process CPU ms):

| Shape/trial |       Extract |           Write |         Query |          Update | Updated query |     Integrity | Peak RSS KiB | Process CPU ms |
| ----------- | ------------: | --------------: | ------------: | --------------: | ------------: | ------------: | -----------: | -------------: |
| long 1      |   2.22 / 2.39 |   42.80 / 34.33 |   7.10 / 7.06 |   37.33 / 41.61 |   6.38 / 6.48 |   2.23 / 2.22 |       92,440 |         197.69 |
| long 2      |   2.57 / 3.02 |   26.25 / 17.81 | 16.15 / 16.27 |   29.92 / 29.60 | 13.64 / 13.88 |   3.57 / 3.55 |       91,524 |         192.06 |
| long 3      |   2.19 / 2.29 |   29.77 / 22.69 |   6.68 / 6.88 |   36.50 / 42.26 |   6.44 / 6.57 |   2.23 / 2.22 |       91,184 |         181.87 |
| dense 1     | 17.01 / 26.12 | 358.81 / 389.84 |   1.43 / 1.42 | 385.82 / 362.59 |   1.02 / 1.01 | 31.48 / 31.46 |      119,028 |         915.72 |
| dense 2     | 17.20 / 26.14 | 349.22 / 372.27 |   1.47 / 1.46 | 387.90 / 362.07 |   1.05 / 1.04 | 27.91 / 27.90 |      117,532 |         900.13 |
| dense 3     | 17.02 / 26.37 | 346.58 / 370.20 |   1.52 / 1.51 | 393.60 / 367.48 |   1.04 / 1.03 | 33.40 / 33.37 |      117,960 |         899.73 |

Actual file sizes in bytes at phase boundaries (identical across the three trials of each shape). Update was also the sampled state after integrity.

| Shape / phase     |        DB |       WAL |    SHM |
| ----------------- | --------: | --------: | -----: |
| both, initialized |     4,096 |    49,472 | 32,768 |
| long, build       |     4,096 | 1,182,472 | 32,768 |
| long, update      |     4,096 | 2,369,032 | 32,768 |
| long, closed      | 1,196,032 |         0 |      0 |
| dense, build      |     4,096 | 3,514,392 | 32,768 |
| dense, update     | 3,448,832 | 6,802,152 | 32,768 |
| dense, closed     | 3,448,832 |         0 |      0 |

Six single-note runs passed. The dense update sampled 10,283,752 bytes across DB/WAL/SHM, substantially above the closed-DB size. Phase-boundary samples do not establish transient peak disk or scratch/swap costs. [#134](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/134) owns representative mixed-corpus, temp-space, storage attribution and operational resource characterization. These measurements do not establish full-corpus, real-Vault or installed-host qualification and do not amend P1 budgets.
