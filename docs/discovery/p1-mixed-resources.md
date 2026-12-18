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

### Representative Markdown through the named mixed API

The [bounded follow-up](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7757732753)
reuses the existing actual-file Markdown materializer and 63 public P1a
ordered judgments through the current strict named-mixed search and original
resolver. The nominal mixed sizes 100, 1,000 and 10,000 correspond to 93, 993
and 9,993 actual Markdown files here. Seven historical binary metadata rows
are included only when reconstructing the frozen manifest formula; no binary
files are materialized or verified. The UUID mapping preserves the original
fixture-ID lexical order for tie comparisons; it is not a new product identity
policy. The witness verifies the original bytes, public-only admission,
seed outcomes/Properties, exact ordered hits and original editor coordinates,
and unchanged source, catalogue and closed-index bytes. Exact partial reason
codes are checked where the frozen seed specifies them. The current bounded
five-hit request limit exceeds every expected result count in this oracle.

The 93-file scenario runs in ordinary engineering tests. For explicit larger
development-runtime evidence, run from the prepared repository checkout:

```sh
node --input-type=module -e '
import {checkNamedRepresentative} from "./tests/support/named-mixed-representative.mjs";
for (const size of [1000, 10000])
  console.log(JSON.stringify(checkNamedRepresentative(size)));
'
```

This is Markdown quality and locator evidence, not a representative mixed
binary workload, real Obsidian/CLI transport parity, ranking generalization,
resource qualification or native/host admission. No real Vault is used.

### Distinct scalable binary-load inputs — preparation only

The [bounded decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7759703290)
and separate [frozen authority](../../tests/fixtures/p1b-binary-load/authority.json)
define a measurement-only workload of 100, 1,000 and 10,000 actual public
synthetic files: 90% Markdown (the ordered prefix of the existing public
materializer, including every public seed), 5% PDF and 5% DOCX. This is not a
claim about an actual Vault's format distribution or a new phase acceptance
gate. It does not replace the historical seven-binary oracle, which includes
scan, invalid, blank, columns and furniture cases.

The test-only generator reuses the existing deterministic PDF and OOXML
constructors. Binary inputs are distinct, with varying lengths, one or two
PDF pages and Russian/English DOCX heading, list and merged-cell content.
The original marker rule, fixed before extraction, is:

- PDF `LOAD-PDF-{index:06d}`: exactly one occurrence on page `1 + index % 2`,
  expected partial in the existing native-text-only profile; no inferred
  semantic structure or pretense of measured word geometry.
- DOCX `LOAD-DOCX-{index:06d}`: exactly one occurrence in
  `word/document.xml`, child path `[0, 1 + list_count, 1, 0, 1]`, where
  `list_count = 2 + 3 * (index % 4)`; cell range `[0, 1, 0, 2]`, whole
  marker code-point span, expected complete within the bounded supported
  structural subset.

The manifest hashes filename, NUL, public scope, NUL, SHA-256 of the actual
file bytes and LF in ascending filename order. Static controls verify all
three actual corpora and the original authored anchor locations, unique
binary digests, exact prefixes, size bounds and public-only seed inclusion.
No native conversion, parser admission, search result, binary throughput or
actual host qualification is demonstrated. A future native trial requires
separate reviewed authority for these new inputs and all applicable
isolation, runtime and resource checks; do not activate the old pinned
five-file PDF witness on these new files.

### Scoped native trial of the 100-source binary-load corpus

The [decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7759930396)
and [pre-conversion freeze](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7759943693)
bound this candidate to exactly five PDFs and five DOCX documents in the
100-source corpus. The separate [per-file authority](../../tests/fixtures/p1b-binary-load/native100.json)
is checked before any native call, including exact format, length and
digest. The existing native peers, authorities, fixed profiles and native
worker implementations remain unchanged.

The optional `chore/okp-public-binary-load-run` mode of the existing
public native PDF workflow requires independent exact-source and activation
review before a single hosted attempt. It uses the same pinned image,
signed Ubuntu packages, Node/SQLite pair, read-only source, no network,
nonroot user, cgroup and deadline controls. Its total scratch tmpfs ceiling
is unchanged (960 MiB scratch and 64 MiB for the existing named-pilot
`/tmp` coordinate). No donor files are fetched in this mode. The test-only
peer checks the frozen byte allowlist, then calls the existing native worker
with the same per-document CPU, wall, input and output limits; no arbitrary
file or format selection is admitted.

The named mixed witness uses one canonical index and the existing 63 public
Markdown judgments and original resolver. It checks all ten binary
markers, typed locators and outcomes, 20 negative binary queries, exact
CLI search/resolve parity, unchanged refresh with no additional native
conversion, integrity, unchanged source/catalogue/closed DB and cleanup.
The ordinary engineering test uses explicitly marker-only doubles, not
native extraction. A successful hosted attempt would demonstrate only the
bounded synthetic case; no real Obsidian or production parser/host security
admission, formal resource verdict, or phase closure. Parent build CPU
excludes child conversion CPU; wall time and closed index size are
characterization only. Larger corpus activation needs separate scope and
review; the historic seven-binary qualification remains unchanged.

### Scoped 1,000-source native characterization

The [decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7760324413)
and [freeze](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7760342232)
extend the existing witness to the distinct
[100-file binary authority](../../tests/fixtures/p1b-binary-load/native1000.json)
(50 PDF, 50 DOCX, 900 Markdown). The separate opt-in
`chore/okp-public-binary-load-1000-run` mode selects only this frozen
1,000-source corpus; the 100-source mode and older native authorities remain
bounded as before. No arbitrary native input is admitted. The standard
container and per-converter bounds remain unchanged.

Before independent activation, the 1,000-source marker-only double test
checks the same canonical lifecycle and gold oracle as the hosted driver:
63 public Markdown judgments, 100 original binary markers and 200 negative
binary queries. Initial extraction must call each converter exactly 50
times, unchanged refresh and a known-path Markdown edit/restore must call
neither, PDF rename/restore retains identity and compatible extraction, and
DOCX delete/restore makes one new admitted DOCX conversion (new identity,
old reference unavailable). The restored corpus and all current gold
judgments are checked again; CLI search/resolve parity is exercised on the
first and last binary of each format and the typed Markdown case. The
100-source mode retains its original full binary parity checks.

Resource characterization reuses the existing cgroup phase measurement.
It includes CPU of exited converter and CLI children. Cgroup memory current
and lifetime peak include file cache/tmpfs and are not process-tree RSS;
parent RSS is recorded separately. Scratch and DB/WAL/SHM are checkpoint
occupancy, not continuous maxima. The 100 positive binary strict searches
produce raw latency values and nearest-rank p50/p95; these are in-process
queries, not actual UI latency. Container totals span input preparation,
all named phases and cleanup; phase sums exclude gaps. No swap is allowed.
No thresholds are relaxed: this is one diagnostic trial on 1,000 public
synthetic inputs, not formal P1 resource/operational acceptance or actual
Obsidian, and no larger activation is inferred.

### Scoped 10,000-source native characterization

The [decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7761846058)
and [freeze](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7761865049)
admit only the separate [1,000-binary authority](../../tests/fixtures/p1b-binary-load/native10000.json)
in the existing 9,000 Markdown / 500 PDF / 500 DOCX corpus. The opt-in
`chore/okp-public-binary-load-10000-run` mode is limited to one reviewed
attempt; the previous two binary-load modes retain their exact admission and
strict-query behavior. The same 180-second container deadline, CPU, memory,
swap, PID, native package and per-converter limits apply. The 1 GiB aggregate
tmpfs is redistributed to 768 MiB scratch and 256 MiB `/tmp` only in this
mode, because original-file blocks plus the derived index exceed the previous
64 MiB mount allocation. This is not a higher aggregate budget.

PR92 measured 51.17% of aggregate CPU in binary gold and CLI checks and
33.89% in initial build. Repeating the full physical inventory for every
binary marker at 10k would multiply the cost of the test oracle. Instead,
on this **owned quiescent synthetic corpus only**, check one complete
physical observation and canonical current-coverage plan, then audit all
1,000 binary markers, outcomes, locators, scoped core hits and original
resolutions, and all 2,000 core negative controls, using the existing
index and original resolver. Recheck the observation, restored source
manifest and exact catalogue/index digests. This is not a new product
search mode, not a bypass for mutable user data, and not 1,000 strict
end-to-end queries.

The independently predeclared strict sample is identical for both formats:
50 indices, `10*i+i%4` for `i=0..48`, plus `499`. On these 100
positive strict queries, compare to the core result and report raw latency
and nearest-rank p50/p95. At positions 0, 5, 10, 15, 20, 25, 30, 35, 40
and 49 in each format's sample, also perform strict original resolution
and the two strict negative controls (20 original resolutions and 40
negative strict queries). CLI parity remains first/last of each format
and the typed Markdown case. Retain all 63 strict Markdown judgments and
23 distinct original resolutions, full edit/rename/delete/restore lifecycle,
integrity, initial 500+500 conversions, no extra conversions on unchanged,
Markdown edit or PDF rename, and exactly one additional DOCX restoration
conversion. Explicit receipt fields distinguish core and strict counts;
all three sizes have marker-double tests in the existing engineering gate.

The prior phase measurement semantics apply unchanged. Positive strict
samples at the larger size are stratified, not identical document queries
to the 1k sample. The 10k trial is a distinct diagnostic and is not the
formal ZenBook CPU, UI, RSS, scratch-peak or product acceptance trial.
If the bounded attempt fails or exceeds limits, retain the evidence and
hold the affected scope. Do not retry blindly, alter thresholds or infer
host/native production admission or phase closure.

### Native cost attribution on the same 10,000-source witness

The [bounded decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7763932312)
adds measurements to the existing 10k witness, without extending admission,
changing native profiles, replacing any oracle or increasing the deadline
or other resource limits. The earlier 100/1,000 peer replies retain their
original shape. For the 10k peer, the original extraction result is wrapped
with integer microsecond measurements and checked against the same 1 MiB
output limit. The envelope measures Python main wall time (including result
serialization), exact fixture admission, extractor wall time, DOCX native
inventory wall time, absolute Python process CPU (including interpreter
startup/imports), and CPU of waited child processes (including Poppler).
The Node driver measures each synchronous adapter boundary including
launch, pipe exchange and JSON parsing, parent CPU and cgroup CPU.
Initial 500 PDF / 500 DOCX calls and the single DOCX restoration are reported
separately, with sums, per-call raw wall durations and nearest-rank p50/p95.

Wall outside Python main also includes pre-main startup/imports, response
transport, serialization tail, parent parsing and measurement overhead; it
is not an exclusive process-launch measurement. Native extractor wall
includes its own child launches and internal processing. Cgroup CPU is not
a precise per-process clock; signed residuals are retained, not clamped.
Build CPU outside measured adapter boundaries includes observation, catalog,
Markdown processing, admission/commit, indexing and measurement overhead,
not an exclusive SQLite cost. The previous whole-build and whole-trial
measurements remain present.

A separate test-only quiescent diagnostic uses four fixed strict queries
(typed ERR-42, first PDF, last DOCX and absent PDF marker). For each, the
real strict query is timed and compared for exact hit and summary parity
with separately measured existing path validation, catalogue load, physical
observation, plan construction, read-only view open, current query, physical
recheck and close. No production path is replaced. These are sequential
warm-cache component measurements in an owned synthetic corpus, not a
reconstruction of the full strict authority protocol; they cannot be
subtracted as exact causal components of the real strict latency. Existing
final input/catalogue/index digest checks and full lifecycle remain required.
The added measurements are not formal ZenBook resource acceptance, not
general native admission, and not a basis for relaxing freshness checks.

#### Recoverable attribution after the first deadline failure

The [first exact 10k attribution attempt](https://github.com/NesmachnyDN/obsidian-knowledge-platform/actions/runs/49762148015)
verified the signed runtime, effective controls and cleanup, but was killed
at the unchanged 180-second deadline plus five-second termination grace.
No final receipt or phase timings survived. The precise slow phase and
cause are unknown; this is not evidence of a particular product regression.
The [bounded corrective decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7765614005)
retains the full workload and controls and adds recoverable numeric log
checkpoints only in the 10k attribution driver. Preparation and measured
phases emit start and completed events; a failed task has no completed
event. Completed phase records include the existing phase counters and
the strict diagnostic includes the four measured parity results. Every
50 completed adapter responses per format (plus the single restored DOCX)
emit all validated per-call numeric fields, in bounded batches with
one-based per-format positions. These are adapter-boundary observations,
not proof of durable index commit. An incomplete batch can be lost on
termination; partial checkpoints never imply successful final acceptance.
The synchronous log writes occur outside the individual adapter sample
interval, but are included in enclosing build/trial costs. Per-call
counter reads retain CPU and swap before/after; memory current/peak
remain recorded at full phase and trial boundaries. The same strict
diagnostic runs after lifecycle and the initial digest snapshot, before
the two expensive gold phases, to preserve its evidence if a later phase
fails. This changes diagnostic cache/order conditions, not production
search or any oracle. All final digests, counts, gold, lifecycle and
cleanup remain mandatory. No deadline or admission change. The raw sample
batches permit independent reconciliation of the final totals and wall
percentiles; no causal or formal resource acceptance is inferred.

#### Format-specific peer imports

The [bounded follow-up](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7769997492)
removes DOCX-only imports from the test-only PDF peer. DOCX still loads the
same adapter and checks its exact native inventory before and after
extraction. The per-document process, fixture authority, time/CPU and
output bounds, result schema and native worker implementation are unchanged.
The 10k DOCX main-wall measurement now includes the deferred imports;
do not compare its outside-main residual with the earlier run as an
isolated startup cost. Compare full per-format adapter wall/CPU instead.
The earlier receipts retain their original definitions.

On ZenBook, 20 alternating paired fresh-process runs per format in two
clean archived source trees (no project bytecode before or after), using
the same development Python and mocked native extraction/inventory,
measured median child CPU of 48.81 -> 35.89 ms for PDF and
48.88 -> 49.21 ms for DOCX. Median wall was 49.00 -> 36.07 ms and
49.12 -> 49.39 ms respectively. The predeclared characterization criterion
(PDF CPU reduction >=10%, DOCX CPU increase <=10%) passes. The initial
working-checkout comparison was discarded because cached bytecode could
bias it. This is startup/dispatch characterization only, not a native
conversion throughput, actual hosted runtime or product acceptance result.
A new hosted native attempt, if needed, requires separate independent
exact-source activation review and the existing unchanged workload and
controls; no repeated activation of the old candidate.
