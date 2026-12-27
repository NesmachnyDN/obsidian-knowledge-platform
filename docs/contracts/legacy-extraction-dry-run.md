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
  reach identity-match-unqualified. All `ok` replies remain incomplete at
  the coverage step, including those with plausible nonempty blocks.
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
coverage. Comparison against the pinned donor source remains outstanding.

Tests use only synthetic authenticated wire fixtures and a bounded
in-memory reader, with independent expected dispositions, no app launch
or private data. Repeat the same inputs to obtain the same aggregate.
Before any actual copied-file qualification, separately establish a
secure bounded archive reader, authorization/revision observations,
resource measurements, full locator/coverage comparison and canonical
admission/writer integration. Never reuse test database or grant.
