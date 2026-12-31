# Restricted copied corpus

Source-tree candidate for #188 and #143 under CAP/AC-01, 02 and 08.

## Admission and operation

The trusted local owner uses `tools/internal/copied-corpus.mjs` with a
disposable copy and a private cache. `prepareCopiedCorpus(vault, subtree)`
creates a fresh restricted v8 database, empty identity catalogue and a
single-subtree `restricted-copied-mixed-v8` grant. It returns the cache root
and initial authority token. Existing caches require their existing owner.
The grant binds the physical vault, subtree, cache and database identities.
Its stamp, catalogue fingerprint and profile participate in the token.
Keep the token local. Both TMPDIR and SQLITE_TMPDIR must designate the private
cache root in the dedicated owner process.

`maintainCopiedCorpus(root, { op: "reconcile", token }, adapters, signal)`
observes the selected subtree and reconciles the catalogue and index.
Use `{ op: "selected", token, paths }` for up to 16 known subtree-relative
paths. New or missing paths require full reconciliation. The local caller
must supply both trusted, separately admitted native adapters. Their signatures
are `batchedPdfExtractor(path, revision, sink, signal)` and
`docxExtractor(path, revision, signal)`. The owner supplies the exact physical
original and observed SHA-256. The native boundary must independently verify
the original bytes, length, revision, approved runtime and isolation.

The [v8 registry](practical-mixed-b2a.md) selects Markdown at 1 MiB,
PDF at 64 MiB and DOCX at 32 MiB with the existing extraction and evidence
limits. Observation uses bounded descriptor reads and checks every ancestor.
Reject links, escapes, cross-device originals and multiple file links. Hidden
entries are excluded. Unsupported suffixes and zero-length binaries count as
unsupported. Oversized files count separately. Unsupported and oversized
entries preclude a complete plan. Preserve producer partial and failed outcomes.

The existing writer slot and private lease serialize work. Catalogue and
discovery records use bounded pages. Stage at most 16 identities per batch
and extract one source at a time. No aggregate original-byte or document
ceiling applies to this owner. The existing disk reserve, page and WAL
pressure checks, cancellation and cooperative 220-second maintenance window
apply. The caller must enforce the hard deadline and native worker retirement.
The owner rechecks grant, catalogue, lease, original stamps and claim before
publication. PDF batches require the receipt bound to the exact provisional
sink. DOCX requires the exact structural result and revision. Both use the
canonical v8 writer and existing FTS5 triggers.

Retain the returned token after reconciliation or a cooperative pause.
Replay with the current token reuses committed generations. A full walk
confirms membership across windows. An interrupted catalogue rotation
can invalidate the previous token. Only the trusted local owner can rebind
the same grant and catalogue through `bindRestrictedAuthority` with the
copied profile. Recheck the authorized physical coordinates before retry.
Pending evidence remains unavailable until recovered under the lease.

The copied writer uses version 4 of the private discovery memo. Under
the existing lease it records the authority token, directory queue, source
stamps, observed revisions, proposed UUIDs and verification cursor. A
descriptor-bound directory scan commits its children and exclusions together
with its completion marker. The sealed state counts every queued directory
and file independently of subsequent transitions. Resume and publication
check these totals across pending, completed and excluded rows. A mismatch
rejects the walk and clears it for a fresh attempt. Older walks without
these totals restart. File observation and identity assignment then
advance independently. Restart opens only pending directories and the
ancestor chains needed for the next operation. The original catalogue and
writer remain authoritative. A new token starts a new walk unless the
owner just published the matching catalogue and recorded its token.

The verification cursor schedules stamp checks. It cannot certify an
earlier prefix. Before catalogue replacement and again before returning
coverage, the owner checks the entire retained membership and original
stamps against the live tree, including excluded zero-length binaries.
Changes to a directory or source invalidate the observation and require
a fresh walk. The existing per-source publication checks still apply.
Retirement and application cursors skip committed work only. If a pending
source exhausts the window during application, the sealed walk records its
UUID and revision under the current authority token. A second expiry on that
source and revision before publication reports `discovery-window-pressure`.
The marker survives readmission and the preliminary sweep. Publication of
that source, advancement of the application cursor or a new authority clears
it. A retry still checks the committed index and reuses published evidence.
Coverage counts resume only for the same walk, token and unchanged physical index
under the initial proof conditions below. A peer change requires a new
coverage scan. After expiry in the final sweep, a retry of the same sealed
walk with unchanged catalogue membership and complete coverage tied to the
current physical index snapshot skips the preliminary live sweep.
It still verifies the catalogue, reconciles from the committed cursors,
checks coverage and sweeps the entire live tree before disclosure. Catalogue
replacement always requires the preliminary sweep. Successful copied reconciliation
retires the sealed walk, scheduling and validation cursors and prunes absent
paths. Lease-bound verified observation hints may remain in the existing
private memo. A new walk must enumerate live membership and validate the
complete original stamp and proof before reusing a digest; a hint neither
certifies freshness nor authorizes disclosure. Invalid proof fails closed.

Node's directory stream has no portable seek or restart cookie. A single
directory's raw enumeration must fit a window. A partial enumeration rolls
back that directory alone. Likewise, an earlier file can change without
changing its parent directory's stamp. The final live stamp sweep and
atomic catalogue replacement each require a single window. Repeated expiry
of the same indivisible operation reports `discovery-window-pressure`
without a completeness claim. A hard interruption can lose the current
operation. There is no aggregate source or byte cap. Directory reads,
source observations and SQLite pages retain the existing deadline, storage
reserve and grant checks.

Copied writer admission checks the work window before the authority scan,
throughout descriptor reads and during the TEMP uniqueness proof. Both scans
restart from the beginning. Under the private lease, the discovery memo records
an admission expiry against the requested token. A second expiry before a
successful admission reports `discovery-window-pressure`. The marker grants
no authority. Every retry verifies the grant, exact catalogue fingerprint and
both uniqueness constraints before using the proof. Grant issuance,
consumption, post-open verification, publication, rotation and final
verification check the window during descriptor reads. A pause after
atomic replacement returns a retry token derived from the exact published
descriptor and digest after checking the physical grant and lease. The
sealed walk retains publication pressure under that token. The next invocation
must admit the catalogue in full before using the walk. A repeated publication
expiry reports `discovery-window-pressure`. A missing original during the
completion sweep invalidates the walk and requires fresh discovery.

A copied writer can resume the initial per-source proof after a cooperative
pause. The private discovery memo records the last fully checked UUID in
ascending order, bound to the lease, authority token and main database stamp.
Reuse requires an unchanged main file, an absent or empty WAL and no rollback
journal at open and proof entry. A changed snapshot restarts the proof. Two
expiries without advancing the same stable proof position, including before
the first UUID, report `discovery-window-pressure`. Progress or completion
clears the stall marker. When the snapshot cannot support resumption, the
writer restarts at the first UUID. A separate lease- and token-bound marker
records expiry without storing a cursor. A second such expiry before proof
completion reports `discovery-window-pressure`. Completion clears that marker.
The writer checks cancellation and the work window every 256 binary rows
while decoding evidence. An interrupted source contributes no cursor progress.
The writer still checks global metadata, evidence shape, catalogue uniqueness
and all source identities. Evidence row checks use indexed physical ranges of at
most 256 rows with cooperative window checks; per-source aggregates include
at most the profile unit bound plus one overflow witness. Repeated expiry
before the resumable source proof reports admission pressure, not coverage.
The initial identity projection starts from the first
UUID on each attempt. A second expiry in that projection under the same
lease and authority token reports `discovery-window-pressure`. A successful
projection clears the marker. Admission and projection retain independent
expiry markers for the same lease and token. An intervening admission expiry
preserves an outstanding projection expiry. Successful admission clears only
its own marker. Readers and peer-triggered revalidation run the full proof. The memo checksum detects accidental corruption within the trusted
private cache. It provides no protection against a writer who can forge cache
metadata. A hard interruption can lose the current window's progress.

Run `OKP_COPIED_SCALE=1 node --test tests/copied-corpus.test.mjs` for the
10,001-note synthetic case. Initial and unchanged replay must complete
within 21 cooperative calls each, preserving the returned authority token
and never reporting coverage on a pause. Changes counters describe the
current call; full unchanged replay is checked against complete coverage
and all original source generations. Diagnostics report elapsed time, process CPU,
process high-water RSS and cache file sizes at individual window boundaries
and for the complete operation. They omit
transient peak disk use and do not establish native worker resource costs.

## Desktop generation boundary (#256, #253)

[ADR-0003](../adr/0003-generation-aware-reconciliation.md) applies to the
fixed operational desktop owner. An explicit reconciliation with a clean,
admitted reader can enter `discovering`. Search remains limited to verified
candidates and the status exposes no coverage. A cold or dirty owner must
finish reconciliation before admitting a reader. Visible events withdraw
the old registration immediately. Pause fences discovery and requests the
existing safe window boundary. A paused or failed discovery cannot certify
a generation. The hard deadline and subgroup retirement remain mandatory.

The desktop dispatches one bounded `{op:"discover",token}` frame to the
enrolled worker. The original `reconcile` request still requires EOF.
The worker uses the same full admission, private lease, TEMP identity
proof and sealed walk. It holds the canonical connection in query-only
mode after TEMP loading. The existing private memo can advance. No catalogue,
claim, evidence or FTS mutation is permitted. An existing nonempty WAL
requires retirement before writable open. The receipt, grant, physical
index, lease, version and original fences remain in force.

A complete UUID/path bijection, matching profiles and revisions, and
current outcomes allow a single coverage projection. This path ignores
saved coverage prefixes. It verifies the final live tree and catalogue
and returns the original token with every planned source unchanged.
A resumed sealed walk uses the ordinary bounded reconciliation cursors
after retirement. The parent validates the result and confirms retirement of the worker,
durably verifies the receipt and rechecks the retained registration.
No reader restart is necessary. A checkpoint carries no coverage.

For a mutation the worker sends exactly one `{op:"write",token}` frame.
Only after confirmed reader retirement and renewed admission may the parent
return that exact frame and EOF. Missing, duplicate, malformed and stale
authority fail closed. The worker rechecks the physical stamp, version,
lease and work window before lifting query-only mode. Normal publication,
rotation, recovery, changed-source application and complete coverage follow.
A peer change cannot supply a trusted changed-source list. After a change,
the parent completes durable publication and rebinds for the covered
revision. Each newly opened reader must pass its full guarded proof before
any result. The ordinary per-source commits become visible to desktop
search together at that boundary.

### Writer handoff after reconciliation (#256, #253)

A writable connection can close successfully while a read-only connection
keeps SQLite from running its last-close checkpoint. A later read-only close
can leave that WAL in place. The desktop generation pin requires an absent
or empty WAL. A complete coverage summary alone cannot establish that condition.

For a full copied reconciliation, the existing owner binds the main file and
sidecars at open. After the retirement barrier and normal coverage checks,
it verifies the lease, grant, catalogue, version, storage and file identities.
For a nonempty WAL it requests one SQLite TRUNCATE checkpoint on the same
connection with zero busy timeout. A retained discovery reader requires a
clean WAL throughout and never triggers this operation. Busy, incomplete or
unknown results prevent a reconciled reply. The writer verifies the physical
WAL and rechecks the sealed files after closing the connection, still under
the lease. SQLite may remove its own empty sidecars at close.

The synthetic regression in `tests/copied-operational-receipt.test.mjs`
holds an idle read-only connection over ordinary reconciliation, then checks
the desktop pin and fresh counted search. `tests/copied-generation.test.mjs`
and `tests/copied-corpus.test.mjs` cover busy snapshots, late replacement,
interruption and replay. This uses the existing Apache-2.0 owner and
Node 22.24.0 SQLite 3.54.1 (public domain). The checkpoint can write pending
pages within the existing worker deadline. Synthetic evidence does not
identify the installed connection history or qualify timing. Recovery and
rollback follow ADR-0003 with the canonical index and originals preserved.

## Local native adapters

For the [#188 owner decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/188#issuecomment-8133537273),
the trusted local writer can pass `createCopiedNativeAdapters(root)` from
`tools/internal/copied-corpus.mjs` to `maintainCopiedCorpus`. The existing
lower-level canonical writer is exercised with injected synthetic producers
only in test support, not through the restricted maintenance entry point.
The latter positively requires the exact pair registered for the exact root;
unknown, spread, wrapped, mixed and public pairs are rejected before work.

The trusted host must independently admit the fixed runtime, worker,
mount namespace and exclusive writer group. It supplies a separate
read-only mount at `/copied-native-authority.json` containing a single
file owned by the writer with mode 0600, one link and at most 8192 bytes.
Its exact UTF-8 bytes are the compact JSON serialization in this field order.

```js
JSON.stringify({
  profile: "restricted-copied-mixed-v8",
  root,
  grant: grant.stamp,
  sources: grant.sources,
  sourceId: grant.sourceId,
});
```

The owner verifies these values against the physical copied grant. The
selected source directory must itself be an exact read-only mount with
no nested mounts. The writer must belong to the populated native writer
group and pass the existing cgroup, scratch, input and runtime checks.
The outer owner retains the hard maintenance deadline, group kill and
confirmed retirement obligations. The local adapter runs inside that
writer. Host provisioning and operational qualification remain separate.

Each call checks the registered suffix and relative path, reopens the
ancestor chain without following links and binds one file stamp and
length to the observed revision. The existing PDF and DOCX descriptor
readers verify the actual bytes and SHA-256 before launch. The adapter
rechecks enrollment, grant, source and cancellation at attempt and
completion. One extraction may run at a time. The authorization expires
with the call and catalogue rotation needs no digest-list update.
The fixed worker receives bytes through stdin. The original source tree
stays outside its mounts.

`adapters.receipts()` returns process-local aggregate attempt and complete
counts for that pair. Completion certifies validated transport, including
partial or failed producer outcomes. The canonical writer still requires
the exact PDF sink receipt or validated DOCX result and its publication
fences. Late failure discards staged PDF evidence. Keep all source details
and errors private. Shared logs may contain only aggregate evidence.

## Search and handoff

`openCopiedCorpusReader(root, token)` owns a guarded verified-candidate
reader. Close it before writes. Search checks selected originals, withholds
stale hits and reports unverified corpus freshness. Resolve an exact
`evidenceReference(hit)` to a canonical hit and a vault-relative original
including the selected subtree. `handoff(hit, host, signal)` requires the
current host vault, a current-operation check and the native open callback.
The callback must run the supplied verification immediately before dispatch.
Use the exact PDF page or the DOCX file with its structural address and
excerpt. Viewer positioning remains unverified.

## Legacy eligibility and evidence

The [read-only window](legacy-extraction-dry-run.md) remains available.
The documented OKS MIT pin `85fdb98a391375dbeef1c2086bae039fae1fb923`
establishes wire authentication. This candidate does not implement the full
protocol 5 collection element validation, the ordered Docling item identity
and locator-to-original mapping, or an independent full-coverage oracle. A successful MAC
cannot establish these properties. No donor evidence enters publication.
Use fresh qualified extraction for admitted originals. Preserve the archive.
Before import, establish producer and option identity, exact item and locator
semantics, complete coverage against the current source, and replay protection
bound to the canonical claim and sink.

The candidate adapts the repository's Apache-2.0 owner, v8 contracts and
storage with existing SQLite/FTS5 and ISC YAML. No donor code or dependency
was added. `tests/copied-corpus.test.mjs` uses generated originals, the DOCX
test peer with independent XML and authored gold checks, controlled PDF wire
responses and a workspace double. It exercises rollback, replay, stale
evidence, selected refresh, scope and links. The fresh-copy test forces
successive expiries during enumeration, observation and verification,
checks directory opens and catalogue membership, and measures the same
elapsed time, CPU, peak RSS and cache bytes as the opt-in scale case.
The #188 adapter candidate reuses the repository's Apache-2.0 native
admission, fixed launcher, descriptor readers and supervisors. The
synthetic `tests/copied-native-adapters.test.mjs` uses host and peer doubles
with real disposable files and the canonical writer. It covers distinct
enrollment, 1001 separate authorizations, denial, cancellation, receipt
discard, publication and unchanged replay. These checks leave native host
qualification, actual Poppler output, installed
handoff, representative resource measurements and #104 operational admission
open.
