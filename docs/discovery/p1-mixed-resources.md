# P1 mixed persistent resource witness

The public-only synthetic corpus authority in `tests/fixtures/p1b-mixed/authority.json`
was frozen before search or extraction. At each size (100, 1,000, 10,000), all
sources are admitted to a single public index: 23 original public Markdown
seeds, deterministic even-index background notes and seven pinned binary
fixtures (five PDF, two DOCX). The binary population stays constant; this is
not a representative large binary workload. The earlier separate-scope
resource witness and original 66 Markdown judgments are unchanged; this
witness uses the 63 public judgments and the existing binary anchor oracles.

Three fresh trials per size run in the same pinned, read-only public native
qualification container. No real Vault is used. Each trial measures build,
100 warm searches (including binary queries), cold CLI, reopen, note
update/delete/restore, integrity, intentional FTS-only damage, in-place repair,
repaired gold, and removal of the derived database. Exactly five PDF and two
DOCX conversions occur during build; repair reuses canonical evidence. All
native descriptions must match across repair, and original bytes must match
the frozen manifest before and after the trial. A full derived database rebuild
is covered separately by the prior witness, not equated with FTS-only repair.

Phase wall time, cgroup CPU delta, process RSS and peak RSS, cgroup memory and
service peak, swap, and database/WAL/SHM sizes are recorded. Process peak is
cumulative within one trial process; cgroup peak is cumulative across the
container, including tmpfs and other charged memory. Neither is an Obsidian
host measurement. Manifest verification is outside the measured phases.
Native peers retain per-process CPU and file limits and bounded output; the
Node parent needs room for the full index. The container retains its memory,
swap, CPU, PID, scratch, and time limits. No production host budget verdict,
general DOCX security claim, or phase closure follows from these trials alone.

### Current-plan characterization

The existing full-count mixed corpus witness also characterizes the bounded
current-plan projection: reuse the exact verified original manifest digests
and pinned profiles as a trusted plan, verify current source count and
native outcomes/diagnostics (including partial and failed), then measure
100 current-plan queries on the same ordered golden cases, full coverage
projection, and a fresh CLI current-plan query. Report these as separate
phases and raw current-query samples; aggregate CPU now includes these
additional operations, so it is not the previous workload's CPU metric.
The plan is supplied by the test authority, not filesystem discovery by
the search operation. No new parser calls, storage or UI qualification.
