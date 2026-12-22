# Practical mixed B2b2 synthetic installed route

Author candidate for #142/#143 at develop `1ff276b8f34f875e6c8f99096c94d08f00f3f33b`
after #162. CAP/AC-01/02/08. The sole-author dispatch covers integration of the
[three v8 profiles](practical-mixed-b2a.md) and the [named owner](practical-mixed-b2b1.md).
The [native and desktop pilot contract](../implementation/obsidian-pilot.md) governs execution.

## Provisioning and ownership

The pinned packaged CLI accepts `--prepare-practical-mixed` without a root
argument. It creates a new private synthetic pilot with an empty v8 index,
empty catalogue and the standard sample Markdown note. Reconcile before
searching it. Only the v8 owner creates the practical schema. Its existing
six-statement DDL is also used for the in-memory schema comparison on open.

After desktop admission, the trusted launcher can select
`OKP_SYNTHETIC_NATIVE_MIXED=3`. Unset selects Markdown, 1 selects legacy
mixed, and 2 selects the v6 candidate. An unknown setting refuses loading.
The v8 writer checks fixed argv `ROOT candidate-v8`, the packaged executable,
runtime and native enrollment. The read-only native manifest binds PDF and
DOCX revisions and exact lengths, respectively up to 64 MiB and 32 MiB.
The enrolled child calls the existing batched PDF and structural DOCX scale
adapters. The shared writer reservation, exclusive native cgroup, clean child
environment, terminal receipts, rollback and descendant retirement govern both.
The original catalogue and index are required at host binding. Index version
or token mismatch fails the operation. Preparation never migrates an index.

Installed search defaults to `practical-mixed-verified`. The trusted reader
also accepts `practical-mixed` for strict audit. Its startup token binds the
public catalogue, physical root and v8 identity. The guarded reader owns the
canonical proof and verifies selected originals. Maintenance pauses and retires
the reader before selected writes and restarts it with the current token.
A practical reader has a 30-second readiness deadline and 30-second operation
deadline. The native writer uses the existing 240-second candidate deadline.
Timeout or transport refusal leaves search unavailable.

## Bounded display and navigation

The owner ranks and verifies complete canonical units. The display replaces
only the excerpt with an exact slice up to 512 UTF-16 code units, respecting
surrogate pairs. Each row has `preview.offset` (zero-based UTF-16),
`preview.length` (full excerpt UTF-16 length) and `preview.digest` (SHA-256
of the full UTF-8 excerpt). For display only, the guarded ranker checks
the work budget below for each of at most five retained candidates. Admitted
rows use FTS5 highlight on the same integer rowid and bound MATCH expression
inside the ranking snapshot. The owner checks the entire marked BLOB
against the canonical UTF-8 body, using two delimiter bytes impossible in
valid UTF-8. It measures the shortest marked span in UTF-16 (first on a tie).
A fitting span, including intervening punctuation in a phrase, produces
`preview.kind = "fts-match"`. The UI identifies the FTS match. When all
marked spans exceed 512 units, `span-too-wide` identifies a first window.
If the highlight cannot be reconciled, `span-unavailable` identifies a first
window with an unverified FTS span. In particular SQLite can truncate segments
of highlight output at embedded NUL. If the work budget would be exceeded,
`span-resource-limit` identifies the first window without claiming that the
window contains the match. The UI discloses the reason and interval
for a partial window. Complete windows start at zero and verify the full digest.
Complete DOCX windows use the canonical unit check including code-point count.

Partial windows must fit the canonical coordinates. A hidden UTF-16 unit
costs one to three UTF-8 bytes and a hidden surrogate pair costs exactly
four. A 511-unit slice requires an adjacent hidden pair on the right or,
at EOF, on the left. Markdown checks both byte bounds against the line
range. DOCX uses the code-point count to determine the hidden pair count,
checks the available units separately on each side and enforces the 4 MiB
excerpt limit. PDF enforces its 4 MiB line limit and requires exactly one
space per word boundary. Hidden separators must fit on their respective
sides with nonempty words, accounting for visible edge spaces and the cut
pair. These are feasibility checks. The owner retains the exact proof.

The receiver applies the same work admission rule to feasible bounds on
the canonical UTF-8 bytes and charged positions. The visible slice's
charged runs are present in the full unit even if its first ASCII run
starts before the window. Each known hidden supplementary character
charges four bytes. After reserving a forced cut pair, Markdown's exact
remaining byte surplus over the omitted UTF-16 units requires at least
one charged non-ASCII unit per two surplus bytes, rounded up. Both the
surplus bytes and those units contribute charges. DOCX knows the exact
hidden pair count. On either side of a Markdown or DOCX slice, remaining
ASCII requires a separate run if a non-ASCII edge or a cut pair prevents
continuation. Charged non-ASCII units may fill such a side entirely;
the lower bound allows this overlap. Using additional non-ASCII units
in Markdown costs at least as much as the runs they could eliminate.
PDF charges each hidden separator and a distinct nonempty word toward
the outer end. A visible edge space requires an inner word, which a
cut pair can supply. A non-ASCII edge or a cut pair with further omitted
units requires another charge unless a hidden separator and its word
already supply it on that side. At most one charge per remaining hidden
byte is possible. A highlight-derived kind (including unavailable
and over-wide spans) is refused if the minimum work exceeds the budget.
A resource fallback is refused if the maximum work fits. Complete
windows have exact work inputs; partial windows can leave admission
uncertain, in which case the receiver accepts either feasible kind.
These checks detect impossible work claims from the supplied coordinates
and slice. The fresh selected proof still compares the exact producer
projection, including its kind and full-unit digest.

### Highlight work budget

Before calling synchronous highlight, bound the number of possible token
positions P in the B canonical UTF-8 bytes. Count each run of an identical
ASCII byte once, including runs of separators. Charge every non-ASCII byte
separately. The fixed unicode61 tokenizer cannot start a second token within
one such ASCII run. This conservative count needs no query normalization,
second tokenizer or stored statistics. It may decline a long row with few
actual matches. A long repeated filler with a short late term can still fit.

Admit only B × P ≤ 2²⁸ per row. Rows up to 16 KiB always fit since P ≤ B.
At 4 MiB at most 64 charged positions fit. Across five rows the admission
scan reads at most 20 MiB and the sum of admitted products is at most
1,342,177,280. The existing bounded query produces one quoted phrase or
two alternatives, so there are at most 2P phrase instances even with
overlap. The product limits repeated processing of a growing marked body
as well as P². Each admitted row adds one row-constrained lookup and a
linear comparison. Disjoint nonempty spans add at most two markers per
body byte, giving a conservative 3B BLOB ceiling (12 MiB at 4 MiB).
Only span coordinates survive the lookup. These input and work limits
do not establish a wall-clock, SQLite scratch space or process RSS bound.
The 30-second operation deadline remains in force.

The original-source verification and its read counts are unchanged.
The canonical unit ID, source range, profile, ranking, counts and typed
locators carry through. Verified search remains incomplete even at zero
withheld. Strict summary counts retain their original meaning.

### Transport and original proof

Search and original frames use the existing 65,536-byte payload ceiling.
At most five projected rows are serialized. A window costs at most 3,072 JSON
bytes at six per UTF-16 unit. An admitted path costs at most 2,048 escaped
bytes (1,024 UTF-8 bytes with control characters excluded). A DOCX locator
is limited to 2,048 serialized bytes and its safe ASCII unit ID to 640 bytes
before escaping (at most 1,280 escaped bytes). Each row has under 1 KiB of
remaining keys, scalar coordinates, UUID, revision, digest and profile data.
Five such rows plus the fixed summary fit the search frame. The worker checks
the actual envelope with a maximum request ID. Framing checks encoded length
before buffer allocation and the receiver checks size and shape after decoding.
An out-of-bound result returns a refusal. Legacy replies retain full excerpts
and the existing complete-result ceiling.

Only a compact canonical reference travels in the original request. The
reader resolves the current unit and original and compares it with its latest
projected hit, including the full excerpt digest. The reply binds the target
to the whole expected row. The UI repeats the query and original proof before
handoff and checks the operation and host identity. Markdown binds the digest
of the normalized editor document, full selected range and line digest.
The editor selects the full line, also checking its displayed slice. PDF
requests the exact native page. DOCX requests the original and discloses the
structural part/path, character and cell ranges and exact displayed fragment.
The native request receipt leaves viewer display and positioning unverified.

The CLI actions are `--search-practical-mixed`, `--search-practical-mixed-verified`
and `--resolve-practical-mixed`, each with the exact synthetic root and bounded
JSON stdin. Resolve performs a new canonical proof from the reference alone.
Its returned hit labels the first window `reference-first` because the reference
carries no query or match proof. The navigation target is the same as the worker's.

## Evidence and qualification boundary

On pinned Node 22.24.0 / SQLite 3.54.1 a synthetic in-memory probe used
five separately indexed 512 KiB Markdown lines of repeated `a ` and query
`a`. It timed verified search with in-memory originals, first without
spans, then with preview projection. R1 took 29.674 ms and 47,577.134 ms
respectively. R2 took 31.911 ms and 37.598 ms. All five R2 rows kept
their order, with zero withheld, zero highlight calls and 4,563 result
JSON bytes. Five 16 KiB dense rows at the admission boundary took 32.306 ms
with highlights. Adding a byte per row triggered the resource fallback.
Separate five-row 32 KiB cases exercised sentence-final periods, diacritics,
identifier punctuation and overlapping phrases. All skipped highlight.
These are single source-level observations excluding indexing, IPC and UI.
They do not qualify installed performance or aggregate scale.

The source-tree framed test uses controlled binary producers, original byte
verification, a 1 MiB Markdown source and 4 MiB PDF and DOCX units. Its three
mixed rows occupied 4,617 JSON result bytes. Five Markdown windows with six-byte JSON
escapes occupied 17,534 bytes in the verified envelope with a maximum request ID. The modal double exercises full Markdown
selection, native PDF link dispatch and the DOCX receipt. Neither measurement
includes the four-byte framing header or establishes host latency or capacity.

The installed harness exercises declared payload code and the pinned child
with synthetic adapters. Disabled artifact assembly, the actual synthetic
desktop and native extraction require the separately coordinated qualification.
This slice reuses the repository's Apache-2.0 owner, adapters, protocols and
viewer integration and the existing ISC-licensed YAML dependency. Aggregate
≥2 GiB characterization remains #134. Actual-data admission remains #104.

## PERF-STORAGE-01 installed source route (#134)

The admitted synthetic launcher can select
`OKP_SYNTHETIC_NATIVE_MIXED=perf-storage-01`. This uses the existing fixed
native worker, v8 adapters, deadlines, cgroup retirement and scratch checks.
The CLI action `--prepare-perf-storage-01` provisions a fresh owned root and
returns its initial token. The trusted desktop launcher must set
`OKP_SYNTHETIC_MEASUREMENT_ROOT` and `OKP_SYNTHETIC_MEASUREMENT_TOKEN` to
that exact root and token. Desktop activation checks the root against the
located synthetic Vault's parent and passes the token to the fixed binder.
The portable owner requires the matching prepared authority before any
reader or writer dispatch. Missing, malformed or mismatched values refuse
activation. Full maintenance returns the verified publication token to the
portable owner, which independently rebinds and retains it before serving
another operation. The trusted qualification harness obtains the current
receipt with `await pilot.operations.verifyAsync()` after successful full
maintenance and before retirement. Retain the root and receipt for a deliberate
restart with the same two launch values. The installed desktop UI has no
operator receipt export yet, so hold its post-refresh restart trial until
the current receipt can be obtained through the trusted owner. Never derive
a replacement receipt from the filesystem to resume activation.
For CLI reads, pass the root and the owner's current token
to `--search-perf-storage-01`, `--search-perf-storage-01-verified` or
`--resolve-perf-storage-01`, with the existing bounded JSON input on stdin.
The ordinary v8 selector remains `3`.

Generate the disposable smoke originals and pre-extraction oracle with
`.venv/bin/python -m tests.perf_storage_corpus smoke`. The output names
the created directory. Its manifest records each file's SHA-256, byte size,
format and authored Properties, page or structural expectations. Larger
planned configurations are `256m`, `1g` and `representative`. The last
uses 9,100 Markdown, 500 PDF and 400 DOCX files and checks the actual
2,048–2,304 MiB range before reporting success. These are calibration
targets. Generation is separate from the product payload.

With the pinned Node, `node tests/perf-storage-smoke.mjs` measures the
single-Markdown source lifecycle and emits JSON. Shared FTS occurrences
and shadow-page bytes belong to the whole index. Profile totals distinguish
originals, canonical bodies, serialized locator JSON and source detail.
File sizes and allocated blocks are sampled before opening the diagnostic
connection. Process and enclosing cgroup counters describe the local source
smoke. Native trial accounting requires an isolated cgroup and scratch
high-water observations across the full trial.
The `retryAfterPreAbort` phase measures a retry of empty reconciliation
after a pre-aborted reconcile, with deletion already complete.

Installed qualification still requires an admitted host. Start with the small
mixed fixture, replacing the provisioner's seed so the final count agrees with
the manifest. Derive the native binary authority from the frozen manifest,
then compare strict, retained verified and resolved results with authored
gold before advancing a tier. A future disk-backed root must fit the existing
owned `/tmp/okp-markdown-pilot-*` coordinate and native scratch fence.
