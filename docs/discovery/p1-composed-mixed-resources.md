# Composed named mixed resource witness

This is an opt-in engineering characterization of the existing managed modal,
owned reader and maintenance child, not actual Obsidian or P1 acceptance.
[Decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7753632809)
reuses project Apache-2.0 code and the previously frozen 3 KB corpus
([earlier development witness](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7753532062)).
The 100, 1,000 and 10,000-source prefix manifest digests are unchanged. Binary
inputs are opaque synthetic bytes with predeclared PDF/DOCX typed evidence;
no native parser is launched. The 100-source fixture test runs in ordinary
CI. The scaled opt-in witness runs one fresh process/trial per size
(100, 1,000 and 10,000) serially in the same service; it stops on failure.
[Follow-up decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7754819510).
The prior 1,000-source receipt remains historical and unmodified.

After independent exact-candidate source/activation review, push that exact
candidate to the existing public lexical workflow's dedicated
`chore/okp-public-composed-resource-run` activation ref. The same signed
Node/SQLite pair, read-only token, nonroot offline service, 2 GiB/no-swap,
2 CPU, 128 tasks, 180 s service deadline and owned 1 GiB scratch apply.
Existing lexical smoke and persistent resource modes and engineering gates
are unchanged. Retire only the owned activation ref after terminal outcome.
A failure or timeout remains a failure, not a waiver or automatic retry.

The trial starts from the frozen source/catalogue and an empty canonical
derived index. Managed startup uses actual child reconciliation. Search
exercises the actual admitted reader/IPC and modal test double, three
warmups and 100 timed positive queries across formats, plus independent
identity/revision, exact byte/typed locator, outcome counts, negative and
Properties checks. Gold CLI parity compares complete summaries and hits
across all formats and filters. A separate fresh CLI sample includes process
startup but does not flush OS caches. CLI invocations are asynchronous with the
existing 5 s deadline and bounded output; successful output is accepted only
after complete child close strictly before the monotonic deadline. Spawn and
stream errors fail closed, including absent stdin. Each wait time is recorded
separately. A selected
normal-note edit invalidates old results, refreshes the exact revision and
restores the original. Typed navigation uses the existing editor test double
and a synthetic binary lease, not actual viewers. Delete/restore reconciles
the catalogue (remove/add assigns a new UUID); all other identities remain
unchanged. Rebuild preserves the resulting catalogue and ordered checked hits.
Canonical binary source and evidence rows are compared across unchanged
binary revisions. The fixed synthetic maintenance peer emits a bounded count
receipt on a separate test-only pipe after each successful operation; actual
PDF/DOCX adapter calls must equal the initial build counts before discard and
twice those counts after rebuild. No native extraction or product protocol
change is implied. Retire all owners before integrity and derived discard/rebuild;
verify original manifest and cleanup. Actual process interruption at this
scale is not exercised by this witness.

The bounded [recovery follow-up](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7757426943)
fault-injects diagnostic setup, registration, retirement, cleanup and CLI
completion failures in ordinary tests. A registration failure with unconfirmed
retirement preserves the owned scratch root; primary and cleanup errors are
retained together. Failed retirement never authorizes root removal. The CLI
tests cover descriptor exhaustion, synchronous launch failure, owned-PID
guards, unsuccessful deadline signals and distinct callback/stream failures.
These are deterministic diagnostic recovery checks, not real host, native
parser or scale interruption qualification.

The receipt contains per-phase wall time, cgroup CPU including descendants
that exit during each phase, cgroup memory snapshots and cumulative service
peak (including charged scratch), parent RSS samples, sampled swap, and
DB/WAL/SHM boundary sizes. It does not measure continuous process-tree RSS,
host idle/peak delta, total temporary footprint or real renderer input
latency. Continuous 10 ms driver timer intervals include the nominal
interval and observations straddling phase boundaries; they are not excess
delay or actual UI input latency. Boundary observations are reported separately
rather than discarded/reset, with the largest intervals above 100 ms and count
of all such completed intervals. The terminal partial interval is reported
separately, not mixed into ordinary timer percentiles. Short groups with fewer
than 20 samples report no p95.
Synchronous fixture/integrity work remains driver work, not renderer work.
Each of the 100 timed modal queries additionally reports the paired guarded
session call wall time, parent process CPU during that call, and remaining
modal wall time. The session duration includes reader search, authority checks,
serialization and scheduling; it is not pure IPC overhead. No subtraction of
separate processes or profiled times establishes native FTS or IPC CPU.
Query samples include modal result delivery/rendering in the double, not real
Obsidian. The selected edit latency is a single observation, not p95. Whole-trial monotonic wall and raw
cgroup CPU counters include fixture generation, root removal and interphase
work; each phase records raw CPU boundaries, and unallocated CPU is reported
separately. Phase start/terminal markers localize failures or timeouts. The
outer service remains responsible for process-tree and mount cleanup. The
cumulative service peak may include earlier sizes in the same service, not
an isolated per-size peak; raw initial/final counters disclose this. Even a
successful scaled run is one trial per size, not three-trial qualification.
Native/host admission and formal resource/recovery acceptance remain open.
Do not change budgets or infer P1 closure from this witness.
