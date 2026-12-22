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
of the full UTF-8 excerpt). For display only, the guarded ranker requests
FTS5 highlight on the same integer rowid and bound MATCH expression for each
of at most five retained candidates. The owner checks the entire marked BLOB
against the canonical UTF-8 body, using two delimiter bytes impossible in
valid UTF-8. It measures the shortest marked span in UTF-16 (first on a tie).
A fitting span, including intervening punctuation in a phrase, produces
`preview.kind = "fts-match"`. The UI identifies the FTS match. When all
marked spans exceed 512 units, `span-too-wide` identifies a first window.
If the highlight cannot be reconciled, `span-unavailable` identifies a first
window with an unverified FTS span. In particular SQLite can truncate segments
of highlight output at embedded NUL. The UI discloses the reason and interval
for a partial window. Complete windows start at zero and verify the full digest.
Complete DOCX windows use the canonical unit check including code-point count.

Each requested highlight adds one row-constrained FTS lookup, tokenization
and a linear byte comparison inside the existing ranking snapshot. For a body
of B bytes the temporary marked BLOB has at most B + 2B bytes (two markers
per nonempty disjoint span), at most 12 MiB for a 4 MiB binary unit.
This bounds the BLOB, not SQLite scratch space or process RSS. The comparison
retains one span across the row scan. The full BLOB stays inside the reader.
The original-source verification and its read counts are unchanged.
The canonical unit ID, source range, profile, ranking, counts and typed
locators carry through. Verified search remains incomplete even at zero
withheld. Strict summary counts retain their original meaning.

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
