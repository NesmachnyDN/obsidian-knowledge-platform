# ADR-0003 — Generation-aware copied reconciliation

**Accepted 31 December 2026** under [OKP-256-GENERATION-RECONCILE-20261231](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8248533184).
CAP/AC-01, 02 and 08. Base `e93be527eb9cce281dbec5fdfe66dfb0d594d4a9`.
This decision narrows the desktop maintenance exclusion in the
[copied contract](../contracts/restricted-copied-corpus.md). It retains
[ADR-0001](0001-embedded-lexical-core.md), the [P1 disclosure rules](../contracts/p1-basic-search.md)
and one canonical v8 SQLite/FTS5/WAL store. KMM remains independent.

## Evidence and choice

[Installed #266](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8244391337)
took 43.579 s warm and 46.055 s cold through readiness. First verified
queries took 12.797 and 17.103 s. The form was absent in all 258 warm
active samples. The [synthetic overlap study](../implementation/cqrs-poc-256.md)
showed 1,980 to 383 ms to first result. A [second walk and checkpoint optimization](../implementation/discovery-handoff-256.md)
gave no material improvement. Direct SQLite reads do not establish an
engine bottleneck. The [phase audit](../implementation/phase-attribution-256.md)
and released diagnostic hold remain historical evidence.

Reuse the repository's Apache-2.0 desktop owner, guarded reader, native
maintenance worker, private walk and synthetic fixtures with Node 22.24.0
and public-domain SQLite 3.54.1. No donor code, dependency, persistent
proof, schema, second store, service or diagnostic channel. The existing
worker can decide on the same connection and walk it will use for mutation.
A separate preliminary inventory would repeat observation and require a
new trust boundary. WAL snapshots alone cannot authorize a reader through
publication.

## Decision and consequences

A committed generation comprises the admitted catalogue, physical index,
validated SQLite snapshot and source generations under the same grant and
receipt. The catalogue token alone cannot distinguish an in-place edit.
Cold startup, dirty events, failed admission and unknown continuity fence
search. Only a previously reconciled, still-admitted registration can
remain available in the read-only discovery phase. The ordinary reader
still proves its own snapshot and verifies each disclosed original. The
desktop also pins the physical index and lease file. Coverage is withdrawn
during discovery. A visible change, pause, unload or observed loss of
authority withdraws access. An unverified corpus cannot support exhaustive
results. A retained hit never authorizes navigation without revalidation.

The existing bounded child holds the private lease. The canonical connection
uses query-only mode after loading TEMP identity rows. The private walk
can checkpoint. A nonempty WAL requires retirement before writable open
because SQLite can checkpoint on close. Discovery checks the exact live
membership, catalogue, source revisions, evidence and generation. Its
unchanged path combines identity and coverage, checks the final live tree
and authority, and keeps the reader after durable receipt verification.
There is no persisted shortcut to full admission across processes.

A difference requires a one-shot, token-bound retirement exchange with
the same child. The parent fences search, drains the registration and
physical reader, then grants permission. The child rechecks its budget,
lease, authority, data version and physical stamp before enabling writes.
Only changed or pending sources require extraction. Existing bounded
transactions and catalogue rotation remain recoverable. The desktop
publishes the verified receipt after confirmed subgroup retirement and
admits the new registration only for the covered revision. The reader
proves the new generation before answering. This is an atomic disclosure
boundary across recoverable commits. A checkpoint, failed write or lost
proof cannot expose provisional rows.

Recovery uses the existing lease, walk, claim and rotation procedures.
Keep the index and originals. Roll back via protected source delivery
after confirmed retirement and receipt recovery. Do not mix worker and
desktop versions or reopen a reader across an uncertain write.

### Installed phase observation

The [31 December 2026 owner decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8259308287)
permits the existing copied owner to display its #272 phase vector once
in an ordinary Obsidian Notice. The trusted local launch selects startup
or the first plan after successful startup. This reuses the admitted
writer reply and existing UI. The vector grants no authority and adds no
diagnostic channel. The [installed procedure](../implementation/obsidian-pilot.md#installed-phase-notice-256)
applies in DEV and TEST, then in existing PREPROD only after actual TEST
success. All qualification requirements below apply.

## Qualification

Use the [applied contract](../contracts/restricted-copied-corpus.md)
and focused DEV tests in `tests/copied-generation.test.mjs`,
`tests/copied-operational-owner.test.mjs` and `tests/copied-maintenance.test.mjs`.
Exercise the exact mixed fixture, live verified queries, changed-only
extraction, withdrawal before mutation, publication, malformed frames,
pressure, peer writes, leases, replacement, restored timestamps and links.
Synthetic host doubles cannot qualify native enrollment or installed latency.

After independent exact review, protected delivery and post-merge CI,
obtain separate authorization for the **existing PREPROD** installation.
Use the same profile, copy, grant, package/runtime pins and canonical index.
Confirm exclusive ownership, clean retirement, stable authority, unchanged
membership and resource limits. Keep the protected originals untouched.
Capture local aggregate wall times, CPU, peak RSS, swap, storage, active
input latency and form availability. Keep private identifiers and results local.

1. Match the documented #266 cache and launch conditions. Record warm
   reconciliation and cold fresh-process startup separately, including
   the native language restart. Time from launch or reconciliation trigger
   through ready and through the first displayed verified counted documents
   result. Record the query shape locally and hold it fixed. Report missing
   baseline conditions and individual trials. Use the existing P1 trial
   and resource requirements.
2. With the verified form open, start unchanged reconciliation. Submit the
   same query during discovery. Sample form visibility and input response
   throughout. Verify ordered results, counts, withheld candidates, freshness
   and original navigation locally. Record observed phase transitions,
   retirement, receipt publication and rebind separately where observable.
   Check the strict audit independently. Test mutation and interruption on
   disposable TEST fixtures only. Stop on lost authority, pressure or
   uncertain retirement.
3. Require warm ≤5 s, cold ≤10 s, responsive verified search during
   reconciliation, no stale disclosure and all existing regression gates.
   Keep the first-query endpoint separate from readiness. If any target
   fails, identify the remaining observable stage and record unresolved
   attribution. Compare a stronger isolated architectural alternative on
   the same workload and safety oracle before another owner decision.
   No automatic fallback, new profile, duplicate index or PROD access.
