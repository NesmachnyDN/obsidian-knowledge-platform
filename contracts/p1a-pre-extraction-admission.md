# P1a synthetic Markdown pre-extraction admission

Bounded [P1](p1-basic-search.md) / [ADR-0001 §2](../docs/adr/0001-embedded-lexical-core.md)
qualification, not a deployment or phase-acceptance claim. The persistent
fixture's one fixed Markdown parser and options identify the compatible profile;
there is no config selector, model, second writer service, store or IPC. The
ordinary unbound CLI and bound synthetic writer both call the same admission
path. Existing readonly host/CLI queries do not open it. This isn't mixed-version
compatibility: older binaries or direct SQL are not participating writers.

A short SQLite transaction reserves the exact current source ID, pending
revision and generation under the existing scope/epoch fence. The token uses
private existing pending detail, not another table or index; pending detail is
not disclosed in search/describe. Same-key contenders return false before
source read or parsing. The winner releases the transaction before source work,
checks a live claim before read/parse, and rechecks under the commit
transaction. An intervening generation/epoch change cannot publish obsolete
evidence. The authorization checks are program/transaction boundaries, not
an OS file-read authorization claim.

Successful publication atomically replaces pending detail, inserts canonical
evidence and updates FTS. Unsuccessful work clears only its exact pending token
and can be explicitly retried. If cleanup itself cannot write, the API reports
`FIXTURE_ADMISSION_RECOVERY_REQUIRED` with the original error as its cause and
the exact attempted generation; the CLI emits a redacted recovery message.
If that generation is still current and pending after known lock release and
verified holder exit/reap, use existing exact-generation delete/invalidate and
re-stage to mint a new generation. If already superseded or withdrawn, do not
resume it. Do not silently retry or guess its status.
A killed holder may leave a pending claim with no
hits; no age-based stealing or automatic replay. After verified reap, an
explicit existing delete/invalidate and stage can mint a fresh generation.
A new legitimate source revision also supersedes the older generation under the
existing rules. Same raw bytes under different source IDs remain separate.

Tests count actual read and parser entries across real simultaneous processes
blocked at a deterministic barrier, verify one canonical row, and compare
typed Properties and original UTF-8 evidence after reopening. Inherited
scope/epoch, stale work, rollback, readonly and golden cases still apply. No
actual Obsidian, Vault, packaging, workload or performance qualification.
