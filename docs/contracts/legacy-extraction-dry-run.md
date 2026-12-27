# Read-only legacy extraction dry-run — #188

CAP/AC-01/02/08; bounded pre-onboarding qualification only, no migration,
operational admission or runtime activation. Reference (no copied code or
dependency): public MIT OKS pin `85fdb98a391375dbeef1c2086bae039fae1fb923`,
`plugin/src/standalone/attachment-cache-storage.ts`,
`attachment-extraction.ts` and `plugin/src/advanced/protocol.ts`.
Retained donor profiles and locators differ from OKP; a valid HMAC is not
proof that extraction is accurate, complete or compatible.

The tooling function `inspectLegacyDryRun` takes the raw v2 manifest, a
local 32-byte integrity key, the independently established donor root
identity, and trusted local callbacks. It does not initialize or open
the donor cache, read originals, decode legacy index postings, write
anything or produce an evidence package.

- Verify canonical UTF-8 envelope, MAC, schema/root, unique source-key
  and exact member name/declared byte length, total size. Invalid manifest
  aborts before any callback.
- Authenticate each bounded member by SHA-256, canonical envelope/MAC,
  root and HMAC of its source identity. The callback receives only a
  manifest-authenticated filename and expected maximum bytes. It must
  perform a bounded read of the already authorized archive member
  without link following or mutation; tooling does not grant filesystem access.
- The independent observation callback is called only for valid current
  practical coordinates, returning null for denied/absent (including
  deleted sources), or an already admitted current revision and fully
  pinned producer identity. These are not inferred from the donor.
  Observations cannot grant a new scope. Compare exact revision and
  extractor/profile/options/build/runtime identities. Verify the
  source binding and reported status. Until the pinned collection element
  schemas are verified, only an `empty` reply with four empty arrays can
  reach identity-match-unqualified. The dry-run requires `pageCount` to be
  null for Markdown and DOCX and a positive safe integer for PDF. A
  contradictory page count yields incomplete at the coverage step. All
  `ok` replies remain incomplete, including those with plausible nonempty
  blocks.
- Report aggregate counts only: corrupt, unsupported, out-of-scope,
  observation-unavailable, stale, identity-mismatch, incomplete,
  identity-match-unqualified, budget-deferred. Classification first checks the byte budget, then
  entry integrity, coordinate/scope and observation, stale revision,
  identity, and finally reported completeness. A matching synthetic
  identity is **not eligible to publish**. The different Docling PDF/DOCX
  profiles require a separate mapping and independent extraction/locator
  oracle; normal qualified extraction remains the fallback.
- Donor metadata limits: 4 MiB manifest, 8192 entries, 66 MiB member and
  4 GiB total, as documented by the pinned donor contract. This bounded
  first dry-run reads at most 8 MiB per member and attempts at most
  32 MiB per invocation, counting declared bytes even for corrupt/missing
  entries. Larger members and remaining over-budget work are explicitly
  deferred, not treated as corrupt or complete. No resource/profile
  limit for normal OKP changes. This is a conservative first-pass report,
  not a resumable complete inventory or representative resource proof.

Before JSON parsing, the dry-run counts braces, brackets, commas and
colons outside strings and limits nesting to 24 containers. The manifest
limit is 65,568 structural tokens, allowing eight per record plus 32 for
the header and envelope. The member limit is 131,072 tokens, a local
allocation bound allowing roughly two tokens per slot for a flat array
of 65,536 empty objects. Dense valid members may exceed this limit.
Structural refusal aborts a manifest or counts a member as corrupt.
These limits bound graph construction alongside the byte caps. Peak RSS
and CPU still require measurement on the pinned runtime.

The handwritten `wireMember` fixtures use the supplied v2 storage and
protocol 5 field descriptions attributed above to the OKS pin. The source
key signs UTF-8 `source` followed by a zero byte and `docs/a.docx`.
Each HMAC-SHA256 signs the literal UTF-8 body with 32 bytes of value 7.
The filename binds the source key and SHA-256 of the entire member envelope.
The ordering vector places `10` before `2` and U+E000 before U+10000.
The deliberately unknown block tests authentication independently of
coverage. The pinned local Git source was compared read-only, with these boundaries:

- `advanced/protocol.ts` `canonical`, `compareCodepoints`, `scalarString`
  and `advanced/storage.ts` `parseCanonical`: UTF-8 scalar order, finite
  numbers, no normalization, exact canonical bytes; scalar/integer-key
  ordering and noncanonical negative vectors cover the adapted encoder.
- `standalone/attachment-cache-storage.ts` `auth`, `pathKey`, `payloadHash`,
  `validateManifest`, `entry` and `standalone/shared.ts` `practicalSources`:
  HMAC of canonical body, source HMAC prefix, payload hash, root binding,
  file name, manifest field/count/byte limits; duplicate file names cannot
  pass the unique source-key plus file-name binding. The donor 66 MiB member
  cap is 64 MiB response plus 2 MiB envelope allowance.
- `standalone/attachment-extraction.ts` `AttachmentIdentity`,
  `CachedExtraction`, `cached`, `strictReply` and
  `advanced/extraction-protocol.ts` `parseExtractionFrame`, protocol 5:
  compare identity fields and source/reply coordinates. The current tool
  intentionally does not implement full legacy block, retry, or locator
  parsing, and makes no reusable-evidence determination. A synthetic exact
  OKP identity is not a valid historical Docling producer profile; all real
  mismatched producer IDs remain mismatched. Empty-only classification is
  provisional, not proof of document coverage.

The independently frozen vector uses Python 3.12 standard-library
`json.dumps(sort_keys=True, ensure_ascii=False, separators=(",", ":"))`,
`hashlib.sha256` and `hmac` on a synthetic empty Docling DOCX reply.
It checks source-key, member and manifest MACs, byte sizes and SHA-256
against the JavaScript fixture and verifies identity mismatch against the
current profile. The independent scalar-order MAC is also frozen. This
is a wire authentication oracle, not a claim that the synthetic source
is a real DOCX or that its extraction/navigation is valid.

Tests use only synthetic authenticated wire fixtures and a bounded
in-memory reader, with independent expected dispositions, no app launch
or private data. Repeat the same inputs to obtain the same aggregate.
Before any actual copied-file qualification, separately establish a
secure bounded archive reader, authorization/revision observations,
resource measurements, full locator/coverage comparison and canonical
admission/writer integration. Never reuse test database or grant.

### Resumable qualification windows

`inspectLegacyDryRunWindow(input, continuation = null)` is an opt-in sibling
of the unchanged historical aggregate API. Each invocation authenticates the
manifest and processes at most 64 consecutive records and 32 MiB of attempted
member bytes. Oversized individual entries count as budget-deferred; an entry
that would exceed this window's remaining aggregate bytes is left for the next
window. The report counts only this window's dispositions, not the whole
archive. The opaque private continuation authenticates the next index against
the exact manifest bytes with a separate MAC domain; changing/reordering the
manifest or altering the cursor rejects before any member read or source
observation. Null at the end means the manifest was traversed, not that any
source is publishable. The trusted local caller must persist the cursor and
aggregate receipt together, must not log the token, and must keep the original
manifest unchanged across a scan. Replaying a token repeats read-only work;
no source or evidence mutation occurs. This enables bounded forward scanning
without increasing the per-member ceiling or claiming migration compatibility.

### Current-profile replay for public synthetic qualification

The #188 dispatch 8120421042 covers a separate in-memory qualification
path for the existing batched PDF and scale DOCX profiles. The trusted
fixture owner opens `persistentPracticalView(path, "public", { create,
syntheticReplay: { key, admit } })` with a dedicated local 32-byte Buffer
key. This option excludes live binary adapters, expanded corpus envelopes
and restricted scope. Use the ordinary named stage and replace operations,
including the independent original observer. Markdown follows its existing
route. The dry-run and legacy Docling replies have no publication path.

The synchronous `admit` callback receives the frozen active identity
`{ scope, id, pathKey, revision, profile }`. The caller must independently
authorize the public synthetic UUID and path, establish producer custody,
and select the exact current producer, build, runtime and options before
consulting retained data. Return null to deny, or the same identity with
these additional fields.

- `original` is the current original Buffer. Its length must match the
  observation and its SHA-256 must equal the revision.
- `producer`, `build`, `runtime` and `options` are independently pinned
  lowercase SHA-256 identifiers for the exact producer and configuration.
- `retained` contains `transcript` and `mac` Buffers plus `coverage`.
  The transcript is the entire length-prefixed PDF wire through terminal
  and EOF, or one compact DOCX scale JSON frame. Coverage contains
  `outcome`, ordered `reasons`, `pages`, `units` and `excerptBytes`.
  PDF has a single reason and the terminal page count. DOCX uses null
  pages. Only validated partial results and complete DOCX results qualify.

The 32-byte HMAC-SHA256 covers UTF-8 `okp:public-synthetic:practical-replay:v1`
followed by a zero byte and UTF-8 compact JSON of this ordered array.

```text
[scope, id, pathKey, revision, originalLength, profile,
 producer, build, runtime, options,
 [outcome, reasons, pages, units, excerptBytes],
 transcriptLength, transcriptSha256]
```

Lengths count bytes and the transcript digest is lowercase hexadecimal.
The owner supplies a previously authenticated record. A matching tag
binds the record to the independently pinned identity. Extraction fidelity
and compatibility require separate producer evidence. The generation and
private admission token belong to the current publication attempt, so
rebuilding a fresh derived file can reuse the same authenticated transcript.

The verifier uses the existing Apache-2.0 core source digest, practical
coordinates, bounded PDF parser and DOCX structural checks, plus Node
22.24.0 built-in crypto (MIT, bundled components under their own licenses).
It takes one bounded transcript snapshot before parsing, at most 128 MiB
for PDF or 24 MiB for DOCX. The caller must enforce those limits before
providing buffers. PDF feeds the existing parser in 64 KiB chunks and
requires a separate receipt for the exact claim and provisional sink.
The live worker success and deterministic failure receipts remain separate.
Both formats compare authenticated coverage with validated results and
recheck the original observation and active claim in the canonical writer.
Cancellation and validation failures roll back provisional publication.

The synthetic tests use hand-authored bytes and frames, including a
two-page PDF and ordered DOCX paragraphs. They exercise canonical FTS
repair, separate-file rebuild, typed original resolution, duplicate
publication, tampering, malformed authenticated frames and late changes.
The bounded copy, hashing and parsing are synchronous. Peak memory,
latency at profile limits, producer capture, compatibility with historical
artifacts, private storage and actual host use remain outside this slice.
