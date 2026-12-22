# Practical mixed candidate B2a

Inactive source-tree author candidate for #142/#143, CAP/AC-01/02/08. The CAD v4.1
dispatch on #143 pins develop `00bc4be3428b02286186b56a1441c0afae7cdd53`
after PR #160. The implementation reuses this repository's Apache-2.0 Markdown
parser, named-source lifecycle, native result contracts, canonical SQLite and
FTS5 reader. The pinned YAML dependency and its ISC license carry forward.

## Format and accepted evidence

The owner selects one new v8 derived file. v8 uses the six statements in
`0007-index.sql`, application ID `0x4f4b5031`, UTF-8, WAL and user version 8.
A static registry binds suffix and profile to these contracts and limits.
The index must contain exactly the corresponding three profile/contract pairs.

| Suffix | Profile                                              | Contract                  | Source bytes | Canonical evidence                                                                                                 |
| ------ | ---------------------------------------------------- | ------------------------- | -----------: | ------------------------------------------------------------------------------------------------------------------ |
| .md    | markdown-yaml-2.9.1-lines-scale-v2                   | markdown-line-evidence-v1 |        1 MiB | Up to 16,384 ordered UTF-8 line ranges and the existing 8 KiB Properties header                                    |
| .pdf   | pdf-poppler-24.02.0-noble.11-native-lines-batched-v2 | batched-page-line-v2      |       64 MiB | Up to 1,000 pages, 128,000 page/line units, 32 MiB excerpt bytes and 4 MiB per unit                                |
| .docx  | docx-zip-xml-structural-scale-v2                     | structural-xml-scale-v2   |       32 MiB | Up to 8,192 paragraphs and 4 MiB excerpts, original part/path, character range, immediate cell rectangle and label |

A synthetic index admits up to 10,000 logical sources and 256 MiB of
committed original bytes, including deterministic failed results. These are
the B2a witness bounds. Practical aggregate characterization belongs to #134.

## Source and publication contract

`persistentPracticalView(path, scope, {create, pdfExtractor, docxExtractor})`
owns the writer connection. Use a trusted directory and the retained original
UUID catalogue. Creation reserves the main file exclusively and refuses a
pre-existing WAL, SHM or rollback journal. Reopening requires the caller's
exact format. To rebuild, retain the prior index and sidecars, UUID/path
catalogue and originals. Use a separate owned file, verify the revision,
coverage, exact locators and FTS integrity, and leave retirement to the owner.

`stage(id, revision, profile, pathKey)` shares the named stage operation.
Pass `undefined` for the profile to derive it from the validated path. An
explicit profile must agree, and binary staging requires the corresponding
trusted adapter. A new revision atomically hides the previous evidence.
`await replace(id, generation, read, signal)` acquires the pending claim.
Repeated completion for the same key returns false before extraction.
The claim binds ID, path, scope, generation, digest and registered profile.
A surviving mismatched claim raises the existing explicit recovery error.

For Markdown the owner supplies the bounded exact-byte reader. For binaries
it supplies synchronous `read.observe(pathKey, maxBytes)` returning the exact
`{revision, bytes}` from its admitted original authority. The adapter receives
the trusted path and expected digest. The owner must bind that path to the
same original used by its observer. Publication rechecks the observation and
active claim inside the write transaction. Binary rename verifies the target
observation, followed by the full captured source row under the write lock.
Reentrant calls on the writer are refused while an operation is in progress.

The PDF adapter takes the B2 sink and signal. The v6 and v8 writers share
the same provisional savepoint, checked batches, sink-specific receipt and
terminal checks. A clean certified deterministic failure rolls back every
provisional unit before committing the failure reason. Other failures and
cancellation roll back and release the claim. The B1 DOCX adapter returns
the validated structural result. The writer checks it again immediately
before publication, including original path ordering, nested cells, labels,
reason list and excerpt totals. Binary detail retains the committed unit
count and excerpt bytes. PDF detail also retains terminal page count.
Canonical evidence and external-content FTS publish together.

## Committed reads

`readPracticalView(path, scope)` exposes search, describe and selected on a
read-only connection. Each operation runs in a read transaction with the
peer `data_version` fence. The first snapshot and peer changes check the
registry, canonical DDL, named identities, profile/path compatibility and
source and evidence budgets. The Markdown proof retains its ordinal,
line-gap, canonical ID, range and typed Properties checks. It reads body
bytes on disclosure. Binary proof decodes exact UTF-8 and checks typed
locators in original row order. It streams PDF rows against terminal totals
and validates DOCX one bounded source at a time. Shape checks run before
large SQL values cross into JavaScript. Binary detail is limited to 1,024
bytes. Unit ID / locator ceilings are 12 / 512 bytes for PDF and 640 / 2,048
bytes for DOCX, allowing the maximum escaped part and 61 path steps.
The DOCX label projection is limited to 16 bytes.

Warm queries use the common canonical FTS ranking, one source-detail
decision per matching source, and excerpt fetches only for accepted hits.
An instrumented real SQLite test observes one detail and zero excerpts for
a rejecting predicate, then one additional detail and two excerpts for two
accepted hits. Neither warm query repeats the evidence proof. Description
materializes one bounded source, including its ordered evidence. The view
reports committed revision and coverage. Product physical-current strict
audit, verified-candidate disclosure, installed UI/CLI parity and source
navigation remain governed by their existing contracts and B2b. This
snapshot proof establishes structural consistency. Original authenticity
and semantic completeness still depend on the trusted owner and producer.

## Author evidence

The mixed test reuses the scale Markdown late/repeated text and Properties
case, the frozen two-page PDF column anchors with controlled wire geometry,
and the frozen DOCX XML oracle. The generated small DOCX run uses the B1 JS
boundary and synthetic Python peer. For the larger run the test verifies the
original digest and byte length, reads the saved B1 frame and checks every
ordered structural unit against the frozen gold digest after SQLite readback.
Both original DOCX files and saved results also passed the independent Python
`check_gold` source oracle. The PDF exercise certifies the controlled wire
through the real sink. It does not measure native Poppler extraction.

One run on Node 22.23.2 / SQLite 3.51.3 measured the following in a single
process with Markdown and PDF already present. The text-heavy revision
replaced the large DOCX revision. Wall and parent CPU cover frame read and
validation, claim/commit, no-op repeat, full committed description, gold
comparison, selected reads and FTS checks. Peak RSS is the process high
water including fixture setup. These measurements exclude fresh native
extraction, host disclosure and full-corpus operational costs.

| DOCX witness      | Original bytes | Units | Wall ms | Parent CPU ms | Peak RSS KiB |
| ----------------- | -------------: | ----: | ------: | ------------: | -----------: |
| Near source limit |     33,520,747 | 1,808 |  181.49 |        235.08 |      104,344 |
| Text-heavy        |         86,452 | 6,408 |  692.24 |        747.81 |      177,904 |

The [Markdown B1](md-scale-slice-b1.md), [PDF B1–B4](pdf-scale-slice-a.md)
and [DOCX B1](docx-scale-slice-b1.md) contracts specify the producer and
legacy guarantees. B2a adds shared source-module dependencies to the payload
inventory so existing consumers can still import their dependencies. The
v8 DDL resource and any route selecting v8 remain outside product activation.
