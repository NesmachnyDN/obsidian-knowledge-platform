# Shared core

> Implementation notes by increment. Status statements and receipts describe the original bounded slice, not current host admission or phase acceptance. Run commands from the repository root at the applicable reviewed revision. Current constraints are in the product/contract/ADR documents and issue history.

Application contracts, source/evidence, retrieval and orchestration. Independent of Obsidian UI. Add modules only for accepted slices.

## Current entry points

- Shared retrieval and evidence: `core/lexical.mjs` and `core/fixture-lifecycle.mjs`; the same core is used by UI and CLI.
- Physical schema, storage and recovery: [v5 policy](../../core/storage/schema/README.md).
- Named synthetic Markdown/mixed pilot and original navigation: [Obsidian pilot guide](obsidian-pilot.md).
- The [accepted P1 contract](../contracts/p1-basic-search.md) governs scope, coverage, recovery and budgets. No real Vault or production-host admission follows from these examples.

## Increment history and implementation reference

The sections below retain the original slice details and evidence provenance.
Their API examples apply at the corresponding reviewed revision; the current
entry points above and accepted contract take precedence over historic status
language.

## P1a.2 fixture-only entry point

This draft exposes the shared core through `tools/fixture-search.mjs`, not the
Obsidian UI or a real Vault. With Node 22 on Linux and locked dependencies installed,
try a new synthetic file and a one-query plan:

```sh
fixture=$(mktemp -d)
printf '%s\n' '---' 'kind: adr' '---' 'Решение REQ-17' > "${fixture}/g01.md"
printf '%s\n' '{"scope":"public","sources":[{"id":"g01","scope":"public"}],"queries":[{"term":"REQ-17","predicate":{"key":"kind","type":"string","value":"adr"}}],"inspect":["g01"]}' |
  node tools/fixture-search.mjs --synthetic-root "${fixture}"
rm "${fixture}/g01.md"
rmdir "${fixture}"
```

The request takes a trusted fixture-only plan, not SQL or an authorization credential.
Results identify the source, revision digest and original half-open UTF-8 byte bounds
with a 1-based line and literal excerpt. Optional `inspect` shows parsing outcomes
for admitted IDs; unavailable or inadmissible IDs are represented with null.
See the [draft contract](../contracts/p1a2-fixture-cli.md) and run `make accept`
for the frozen-corpus suite.

## P1a.3 persistent synthetic lifecycle candidate

The separate fixture CLI stores one derived SQLite view in a new explicit
`.sqlite` file under a trusted synthetic directory. No real Vault, background
watcher, host access, or production authorization is supported. Commands take
one JSON object on stdin and return JSON; each invocation opens and closes
the same view.

1. `node tools/fixture-lifecycle.mjs --synthetic-db /tmp/demo.sqlite` with
   `{"action":"init","scope":"public"}`.
2. Run the same command with `{"action":"stage","scope":"public","id":"g01","revision":"<SHA-256 of exact synthetic bytes>"}`.
   A staged revision hides any old hit immediately and returns a generation.
3. `{"action":"apply","scope":"public","id":"g01","generation":"<returned generation>","root":"<synthetic directory containing g01.md>"}`.
4. Use `search` (with `term` and optional predicate/limit) or `show` (with `id`);
   all requests include the selected fixture scope. Use `delete` with the current
   ID and generation, and `integrity` to validate canonical evidence and FTS postings.

A different revision or recreated source has a different generation, so old
requests cannot make evidence current. The core retains prior guarantees for
typed Markdown parsing and search. See the [bounded draft contract](../contracts/p1a3-synthetic-lifecycle.md).

## P1b.2 — PDF locator representation

The derived index format was version 2 in P1b.2. Older indexes are refused
without automatic migration or removal. Rebuild a new derived index from
original sources; do not overwrite or delete originals. Markdown hit fields
and exact byte/line navigation are unchanged. Internally, the same evidence
table and FTS index can store a PDF hit with a `locator` containing
`kind: "pdf-page"`, one-based page and extractor line, half-open word range
(`startWord`, `endWord`), and a top-left bounding box in PDF points.
PDF hits do not report fabricated Markdown byte offsets. The fixture readers
are still Markdown-only; PDF representation tests use synthetic previously
extracted records, not an actual converter or UI-navigation witness.

## P1b.4 — mixed extraction admission

Derived index version 3 binds the explicit extractor/profile separately from
the source revision. Versions 1 and 2 are refused unchanged; no deployed
index is migrated. The existing Markdown API is unchanged. PDF admission
requires a trusted internal native adapter, not an external parser command
or user-selected path. Its exact revision, profile, outcome, reason and
bounded native evidence are checked before the existing transaction. A
source ID cannot silently change profile; explicit delete/recreate is
required. Stale claims and unavailable routes do not read or extract.
A PDF result carries the profile and page locator; Markdown keeps its
original byte/line fields. One source/evidence table and one FTS engine.
The public hosted witness connects the actual qualified native adapter to
the persistent lifecycle and reopens the same database with the existing
CLI. This is not a general PDF CLI input mode, supported real Vault worker,
or actual Obsidian navigation.

## P1 identity reconciliation (IAC-01-02)

Derived index version 4 separates logical source ID from a unique fixture path
key in the same source table. Versions 1–3 are refused unchanged. A reconciled
rename changes only the path key and generation, after exact revision and
collision checks; evidence row IDs, unit identities, revision, scope and
extractor profile are unchanged. Stage and apply use the logical ID; apply
reads the currently bound path. A newly admitted logical source can explicitly
supply a distinct path key and reuse a freed name; an existing source cannot
change its key through stage. Hits and descriptions expose `sourcePath` when
it differs from the logical ID; otherwise the fixture key equals the ID,
retaining the existing unrenamed golden response shape. The fixed-bound
Markdown IPC fixture still permits only identity-equals-path and no rename.
This is the bounded synthetic canonical index, not an authoritative real-Vault
identity registry or proof of identity persistence across a derived rebuild.
A future trusted discovery plan must preserve logical IDs independently of
paths. No KMM runtime dependency or additional index.

## Trusted Markdown source coordinates

`persistentMarkdownView(path, scope, {create})` is an internal application
core entry point over the same lifecycle and SQLite format. The caller supplies
canonical lowercase UUIDv4 logical source IDs and exact relative `.md` paths
(e.g. `Архитектура/План решения.md`) as explicit path keys. New IDs require an
explicit path; subsequent staging preserves the current binding. Rename is
explicit, verifies the same revision and retains canonical evidence. A caller
may reconstruct the derived DB using the same externally retained ID/path map.
Search and current evidence resolution report the actual path key; coverage
is labelled `trusted-markdown-plan`, not actual physical discovery.

Paths are bounded to 1024 UTF-8 bytes and 255 bytes per component, preserve
case and Unicode spelling without normalization, and reject absolute paths,
empty or hidden/dot components, backslashes, colons, control characters and
ill-formed Unicode. These checks define coordinates, not filesystem
containment or authorization. The owner must bind paths to an approved
original reader and retain authoritative IDs across rebuild; no arbitrary
filesystem reads or registry are implemented here. Use only a trusted owned
index consistently through its chosen view; this is not mixed-mode database
admission. The existing fixture APIs retain their original ID/path restrictions
and no CLI/IPC or Obsidian activation is added. Only Markdown extraction is
available through this new entry point. Actual discovery, scope binding and
operational qualification remain separate.

The internal `readMarkdownView(path, scope)` opens the same unbound WAL index
with SQLite read-only access. It exposes current coverage/search, current
original resolution and close, not raw search, index metadata or
writer/maintenance operations. It shares the persistent view's read binders
and checks all index coordinates before resolving a Markdown reference.
The caller still supplies the trusted current plan and original-reader
admission.
SQLite may create or retain WAL/SHM sidecars even on a read-only connection;
this is not a filesystem-immutable or hostile-storage security boundary.

## Sentence punctuation and exact technical identifiers

The same Unicode61 FTS5 tokenizer retains `-_.` inside technical tokens.
For a single word of letters/combining marks, the shared query adapter matches
either the original quoted whole token or that token with exactly one terminal
period. This reconciles the pinned IAC lexical oracle's `API` query against
the original sentence ending in `API.` without changing extracted bytes,
evidence coordinates or the index. Explicit punctuation, digit-containing
terms and phrases retain strict quoted semantics; no prefix or substring
matching, raw MATCH grammar or second index is introduced. This bounded
behavior is not a general natural-language punctuation normalizer.

## P1b.5b — synthetic DOCX admission

Derived index version 5 stores typed DOCX structural locators and their evidence
labels in the existing evidence table and FTS index. Versions 1–4 are refused
unchanged. The profile is admitted through the same revision/profile/generation
claim as Markdown and PDF; the internal callback is not a user-selectable CLI
command. The hosted mixed witness permits only the two frozen public DOCX byte
identities, with the same signed native closure and offline resource bounds as
P1b.5a. A result has an original part, structural path, Unicode code-point range,
optional physical cell range, and text/heading/list/furniture label. No PDF page
or invented byte range is assigned. No general DOCX worker, arbitrary Vault
access, migration or actual Obsidian navigation is authorized by this slice.

## Current original evidence resolution

The internal synthetic lifecycle view and CLI share a current-only resolver.
The fixture CLI action `resolve` accepts a `reference` with exactly
`sourceId`, `revision`, `id`, `start`, `end`, plus the existing
trusted synthetic root and scope. Binary references instead contain exactly
`sourceId`, `revision`, `id`, `profile`, `locator`. PDF and DOCX locators
must pass the existing typed validators and exactly match the canonical
admitted unit. No path or excerpt is accepted from the reference. A scoped committed unit and its generation are read in one SQLite
snapshot. The exact original byte digest is checked; Markdown additionally checks its
half-open byte range and original line against the canonical excerpt.
The fixed profile-to-extension mapping selects the binary original in the
trusted synthetic root. A fresh snapshot must still match. Binary resolution
authenticates the admitted locator against the exact original revision; it
does not reconstruct the locator or independently authenticate a corrupted
canonical index.
A rename that completed before resolution uses the new bound path; rename,
revision change, deletion or deletion/recreation during resolution refuses.
No parser is invoked or second index created. Read failures are redacted by
the existing CLI error boundary. This does not resolve historical versions,
authorize arbitrary filesystem access, change fixed-bound IPC, or qualify
actual Obsidian navigation. Retention and durable identity across rebuild remain
separate requirements.

## Derived FTS repair

For a quiescent, single-scope, unbound **synthetic** database, the lifecycle
CLI action `repair` restores the FTS5 external-content index from its
existing canonical evidence. It takes an immediate SQLite transaction,
rejects pending work and other scopes, checks canonical table integrity
and foreign keys, rebuilds only FTS, and checks FTS/content consistency
and database integrity before commit. No original read or extraction,
new storage format, source generation change, or parallel index.
A process interruption rolls back the repair transaction; an explicit
retry can repair the index. This does not certify canonical content
against originals, repair damaged canonical tables, provide a product
maintenance scheduler or make a damaged live host ready for queries.
Fixed-bound worker/IPC maintenance is not enabled.

## Revocation independent of extraction availability

The scoped generation fence for rename and delete does not require the
original extractor to be installed. Stage and extraction admission still
require an available exact profile; a missing converter must not prevent
explicit invalidation of already committed or pending evidence. Rename
verifies the exact original digest at the new trusted path using the
canonical profile's fixed extension in the synthetic CLI. A deletion
during extraction fences that claim, even when requested by a CLI with no
binary converter. No filesystem discovery, new schema, or production
watcher is implied.

## Current-plan coverage and search

The unbound synthetic lifecycle view exposes `current(plan, query = null)`.
The trusted caller supplies the current authorized inventory as
`{sources:[{id,pathKey,revision,profile}],excluded}` (at most 10,000 total
including the caller-supplied excluded count). A null revision means
unverified bytes; a null profile means no qualified route. This is not a
filesystem scan, source registry, or independent proof of current bytes.
Existing fixed-bound IPC is unchanged and refuses this operation.

Within one SQLite read snapshot, compare exact logical ID, path key, revision
and profile against scoped canonical source metadata. Return per-source
processing outcomes (pending, complete, partial, empty, failed, unsupported)
and separate freshness (current, stale, unverified). Current partial/failed
diagnostics are typed reason codes, never excerpt or path from a stale row.
Missing, pending, unknown, mismatched and unsupported entries cannot contribute
hits. Scoped index-only rows are counted as unplanned, not disclosed. The
summary's `completeWithinPlan` concerns extraction coverage of a nonempty
authorized plan only (no unplanned rows, all current complete/empty); it
does not certify FTS integrity, actual Vault discovery or excluded content.

With a query `{term,predicate,limit}`, return summary and ordered hits using
the same lexical reader, admitting only matching current complete/partial IDs
before the result limit. Coverage and hits use the same snapshot. No original
read, extraction, new schema or second index; existing low-level search remains
index-relative, not a current-plan guarantee. This is a bounded fixture API,
not an actual host UI or authorization interface.

CLI: `node tools/fixture-lifecycle.mjs --synthetic-current-db INDEX.sqlite`
with JSON stdin `{"action":"current","scope":"public","plan":{...},"query":null}`.
This explicit mode admits only current requests (3 MiB input cap); ordinary
lifecycle mode retains its 4 KiB cap. Query responses omit the per-source
inventory. Physical discovery, durable identity authority, host transport,
actual UI freshness and operational acceptance are separate remaining work.

## Owned flat synthetic source inventory

The Linux fixture adapter `withFixturePlan(directory, scope, catalog, consume)`
constructs the current plan from the actual admitted Markdown bytes. Its
trusted external catalog contains exactly `{id,pathKey,scope,extension}`
per entry. It does not infer a logical ID from a path, inode or digest.
An explicit catalog rename preserves the logical ID; replaying the catalog
after retiring the derived index reconstructs the same source identity.
The catalog must be retained by the fixture authority; this is not yet a
product-owned durable registry or automatic rename detector.

The adapter enumerates only a flat, separately owned synthetic directory,
bounded to 10,000 catalog and physical entries (including excluded and
missing admitted sources in the plan), and reads only scoped catalog
Markdown paths. Unmapped and other-scope physical entries contribute an
excluded count, not names or content. Missing admitted Markdown has an
unverified revision; non-Markdown entries are unsupported in this adapter
because it has no qualified binary route. The existing binary admission
and direct plan API are unchanged. Only regular single-link same-device
Markdown files, <=64 KiB each and <=32 MiB admitted bytes, are read.
Unsafe or unstable observations fail the request, rather than silently
serving stale data.

The opened directory descriptor anchors the scan and reads; root identity
and metadata and admitted file metadata are checked before/after reads
and after the synchronous consumer. Admitted directory membership and the
excluded count are enumerated again after the consumer, independently of
directory timestamp resolution, without rereading content. This detects observed changes but
is not an atomic filesystem snapshot or security guarantee against a
hostile concurrent writer. No recursive traversal, symlink resolution at
the file, extraction, publication, second index or real Vault permission.
The scope/catalog and owned synthetic root are trusted inputs, not an
authentication mechanism.

CLI: use the existing `--synthetic-current-db INDEX.sqlite` mode with
`{"action":"discover-current","scope":"public","root":"SYNTHETIC_ROOT","catalog":[{"id":"g01","pathKey":"g01","scope":"public","extension":".md"}],"query":null}`.
A query uses the exact existing current-plan query shape. The result is
returned only after the inventory recheck. This bounded observation is
deliberately separate from routine cached-plan search; future host event
integration must establish and invalidate its authority before reuse.

## Observed-current synthetic background transport

The separate `startObservedFixture(root, scope)` launcher uses the exact
qualified portable Node/SQLite pair and the existing anonymous framed stdio
session (one request in flight, request IDs, deadlines, cancellation and
owned retirement). It does not change the historical frozen or fixed-bound
IPC. Only a trusted owned `/tmp/okp-child-fixture-*` directory is admitted,
with fixed `sources/`, `catalog.json` and `index.sqlite` coordinates.
The catalog has shape `{"catalog":[{id,pathKey,scope,extension}]}`, at most
100 entries and 16 KiB; the scope, catalog digest and coordinate identities
are bound out of band to the session. Changes revoke its authority; restart
explicitly with a new binding. No request can select paths or scope.

The worker opens the existing canonical unbound index read-only, rejects
fixed-bound indexes, and uses the existing inventory observer and current
coverage/search in a read snapshot. It performs no extraction or index
mutation (SQLite can use its ordinary WAL sidecars). The parent validates
the response envelope, summary counts, scoped IDs, path aliases and
Markdown locator shape, and rechecks the binding before disclosure.
The child checks physical bytes through the observer; the parent does not
independently hash originals or authenticate a hostile child. This is a
trusted local synthetic session, not a hostile-filesystem atomic snapshot.

The query shape remains `{term,predicate,limit}`, limit <=5, and the separate
worker returns `{summary,hits}` instead of just hits. No full inventory
report crosses this transport. Existing 4 KiB request and 64 KiB response
frame limits remain; oversize/backpressure fails closed rather than
truncating. This is a bounded 100-entry witness, not a qualification of
10,000-source transport or actual Obsidian UI, installation or user Vault.

## Observed-current presentation witness

The existing synthetic search modal has a separate explicit observed mode
used by `createObservedSearchModal(Modal, app, session, navigate, dismissed)`.
It consumes the validated observed-child response, displays all canonical
outcome/freshness counts and planned/excluded/unplanned counts, and labels
coverage as relative to the synthetic plan at search time. Empty search
results do not hide incomplete coverage. Results are literal text and use
the current path alias where present. The old frozen-array modal and its
historical activation remain compatible.

The caller supplies an owned, already admitted observed session. Closing
retires the child and waits for exit before dismissal. Query edits and
explicit `modal.invalidate()` notifications clear both results and
coverage and fence delayed search/selection responses. The caller must
deliver source/index-change notifications; changes of scope/authority
require retirement and a newly admitted session. No watcher or actual
host event subscription is introduced. Search-time observation is not
continuous freshness. A selected hit is re-queried and must still match
its entire canonical evidence before navigation is requested. The
navigation callback must independently verify original bytes and honor
the supplied current-generation guard before any actual selection.
No actual Obsidian navigation or installation is claimed by this headless
adapter; historical host qualification remains separate.

Tests exercise the existing modal double with controlled responses and
with the actual observed child and CLI oracle; the pinned portable smoke
executes the real launcher. The presentation adds bounded text and at
most five buttons; it performs no renderer extraction or database work.
Selection adds one explicit background query. Headless roundtrip timing
is diagnostic only, not a host responsiveness measurement.

### Named mixed synthetic recovery

The opt-in named mixed writer shares the named catalogue, SQLite v5 and
single-source admission with the existing lifecycle. Named writes validate the
whole coordinate/scope invariant before mutation and after commits by other
connections; the connection-local SQLite data version avoids repeating the
scan for its own valid writes. The flat fixture API retains its separate
multi-scope contract; do not mix it with a named index.

Named catalogue capacity and physical inventory capacity are independently
bounded at 10,000. During a rename or removal before catalogue reconciliation,
an absent original remains a planned pending/unverified identity but is not
a physical file. Count present observed revisions plus excluded physical
entries against the physical bound; keep absent identities in the coverage
summary and never admit them as current hits. The strict owner observation
still refuses an over-limit tree. Named reply validation checks feasibility
against pending/unverified counts (the summary does not contain the exact
absent subset); the owner checks the exact physical bound. The fixed fixture
plan and reply keep their original combined capacity rule.

The named mixed writer can stage at most 16 explicit
`{id, revision, pathKey, profile}` records per transaction via
`stageMixedMany`. The pilot uses that existing bounded staging mechanism
before extraction. Invalid coordinates, unavailable adapters or conflicting
paths refuse the entire staging group without changing previous generations.
The named mixed writer now also exposes `replaceMarkdownMany` with the same
16-source bound and compact `{id, generation}` claims as Markdown-only
replacement. All claims must be Markdown in the same reservation transaction
before any original read. Any unavailable or non-Markdown claim refuses the
whole group; completion is atomic under the existing corpus-byte guard.
Within each bounded pending window the pilot completes its Markdown group
at the first Markdown position, then continues the remaining binary sources
in their original relative order. No binary group or replay of already
committed work is introduced. Markdown-only and flat fixture APIs are
unchanged. This adapts the existing Apache-2.0 admission and batch completion
at accepted base 58093fe; no new dependencies or schema changes.

After interruption, reopen the same catalogue and index. Completed compatible
rows are reused. A pending claim from a killed holder must not be stolen: only
after verified holder exit/reap, use `indexedSources()` to identify the exact
pending generation, `remove(id, generation)` to invalidate it, then
`refreshNamedMixedPilot` with the admitted adapters to restage the retained
UUID. If removal fails or the generation changed, re-observe instead of
invalidating another generation. No automatic replay, real Vault access or
native extraction qualification is implied.

### Optional admitted index windows (#241)

Practical verified reads accept `selection` with `kind` equal to `sources`,
`fragments` or `source` (the latter requires `sourceId`), an offset from 0
through 100000 and optional `count: true`. The counted projection returns
`window` with kind, offset, total, exact, hasPrevious and hasNext. Total counts
admitted indexed units after filtering. The 120000 ranked-row count bound
includes duplicates and denied rows. A full page at the bound may have a lower
bound total and unknown continuation. If the requested page is incomplete at
that bound, the reader continues only the ranked work needed for the equivalent
legacy page, not additional count-only work. Natural exhaustion with a short
page produces an exact total and no continuation; inexact windows must consume
the full requested page through hits and withheld units. SQLite can rank and sort more rows before yielding
the first candidate. Returned hits and withheld units
jointly consume the window. Only selected evidence is read and verified.
Each offset is a fresh guarded query. Stable traversal requires an unchanged
index and admission. Legacy top-K omits the window and has unknown continuation
when full. The copied channel alone opts into 10 or 20 with counting, subject
to the original encoded frame bound. Oversize replies fail closed.

### Mixed verified-candidate reads (#130)

The read-only named view shares the existing Markdown candidate selection
with the mixed coordinate policy. It ranks accepted complete/partial indexed
sources with exact catalogue bindings using canonical FTS and Properties,
then calls the original resolver with `evidenceReference(hit)` for each
selected hit. Typed PDF/DOCX locators and exact source SHA-256, revision and
profile survive the same generation and canonical hit comparison as Markdown.
A concurrent index commit during selection/verification refuses disclosure;
selected file and catalogue authority checks remain in the owning adapter.
Missing/changed originals withhold selected candidates without backfill.
Unrelated physical sources are not traversed. See the [pilot guide](obsidian-pilot.md#default-installed-mixed-verified-candidates-130)
and the [owner-approved contract](../contracts/p1-basic-search.md#operational-verified-mixed-search-and-mandatory-strict-audit)
for operational versus strict audit acceptance.
