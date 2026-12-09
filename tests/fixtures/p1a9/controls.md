# P1a.9 preimplementation expectations

1. Exact pinned executable/runtime before source/DB reads. Reject wrong/malformed fixed manifest, unknown format, non-WAL DB and wrong scope/epoch before ready; never auto-create reader database.
2. One dedicated writer over fixed private manifest, fixed database path, exclusive ownership; a second writer fails, independent real CLI and pinned host processes read-only.
3. Trust only admitted ID / exact raw digest; same-byte distinct admitted IDs never conflate; absent/foreign IDs and wrong revisions never disclosed. Restriction switches use separate fresh private fixtures.
4. Commit new pending revision = atomically no old/new hits on either reader; stale generation and epoch cannot publish; source mismatch keeps pending invisible.
5. Valid replace = both readers return original bytes, digest, exact geometry of new committed evidence, each operation from fresh state; delete atomically hides it and cannot replay a stale completion.
6. Revoke during prepared commit prevents completion; during prepared read prevents response/open on both readers. Synchronized checkpoints establish ordering, not sleeps. Preserve fail-closed checks at disclosure and open.
7. Actual SIGKILL of owned writer after committed pending, reap, reopen canonical WAL and check FTS/SQLite integrity, pending invisible (no background replay), exclusive ownership reacquired only after reaping.
8. Actual live plugin unload with owned reader ready; revoke, reap, no paths/leaked result; cleanup scratch DB/WAL/SHM and process scope; note/artifact hashes intact.
9. Preserve real prior 9/7 + g18 navigation and ordered 198 public corpus assertions; no changes to #15 frames/gates, existing source inputs, application production path or contract.
