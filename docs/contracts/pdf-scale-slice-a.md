# PDF-SCALE-01 slice A – bounded native producer

Candidate under [#135 and its CAD dispatch](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/135#issuecomment-7906718262),
CAP/AC-01/02/08, base `fc7845b7b00c7dfd0a9b4da05f5a8e7f953a1bdb`.
The dispatch records Sol high, included subscription routing, the existing
feature checkout, no commits and subsequent independent review. P1 synthetic
v1 remains accepted. This slice is an internal product primitive, awaiting
transport, admission, index, navigation and installed acceptance. No scope or
runtime authorization follows from a producer result.

## Frozen producer contract and controls (before implementation)

Reuse the existing Poppler 24.02.0-1ubuntu9.11 subprocess route (GPL-family
utilities, separate distro executables; no imported or redistributed code),
canonical `p{page}l{line}` line units, finite page and word geometry (2000 pt
ceiling), and native-only partial coverage. Use one fixed candidate identity,
`pdf-poppler-24.02.0-noble.11-native-lines-batched-v2`. Source <=64 MiB,
actual pages 1–1000, contiguous page ranges of at most eight, <=4 MiB stdout
and stderr per native invocation, <=128000 units and <=32 MiB cumulative
UTF-8 excerpts. Preserve the existing line/word ordinal ceiling of 65536.
Stage the admitted stream once in private scratch, hash incrementally against
the expected revision, hold a read-only staged original, verify identity
around tool invocations and hash it again before success. Keep only the
current batch's XML/layout/evidence. No path, profile, tool or limits are
selected by a request. Cancellation or any invalidation prevents successful
terminal delivery, including after provisional batches. A closed or broken
stream without a successful terminal is invalid. No complete or empty native
coverage claim; only partial on success, failed otherwise.

Poppler bbox-layout page nodes are ordered by the requested inclusive `-f`
/ `-l` range; the producer binds each returned node to that absolute ordinal,
requires the full range without gaps or extra nodes, and emits strictly ordered
page/line units. If native markup lacks explicit page numbers, order is a
trusted tool contract and is checked against independent absolute-page gold;
no claim of independently detecting permutations of indistinguishable pages.
Any explicitly supplied page index must agree with the range. Reject invalid
hierarchies, geometry, malformed/oversize output, nonzero exits and warnings.

Predeclared expected outcomes for generated inputs and controlled native doubles:

| Control                                                                   | Expected result                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1, 8, 9, 30, 300, 1000 pages                                              | One distinct `PAGE-0001` through `PAGE-NNNN` marker on every respective page at line 1, repeat `REPEAT-42` on pages 1 and N (once for N=1), late marker `LATE-99` on page N; all lines accounted for, 1..8 then 9..16 etc., final inclusive page N. Markers in a single line at x=50, baseline y=740 on a 595×842 page, Helvetica 12; box xMin=50 within 0.1, yMin in [92,96], yMax in [103,106], finite and in page; word ranges match actual authored words. |
| Two-column fixture                                                        | Reuse frozen `columns-v2.pdf` anchor expectations, page 2 marker `PAGE-TWO-42`; column x positions 50 and 320; no semantic reading-order claim.                                                                                                                                                                                                                                                                                                                |
| Valid image-bearing source                                                | Draw a deterministic varied raster on the page with a native marker in its original top-left region, preserve that marker and partial coverage; native-only cannot claim image text. Large trials use actual image payload, no inert padding.                                                                                                                                                                                                                  |
| Blank / image only                                                        | Zero units; partial with `no-native-text-unverified` / `image-without-native-text`.                                                                                                                                                                                                                                                                                                                                                                            |
| 1001 pages, >64 MiB, zero bytes                                           | Failure; no successful terminal, oversize stream rejected before any native command.                                                                                                                                                                                                                                                                                                                                                                           |
| Encrypted, malformed, unsupported                                         | Failure; never empty or complete.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Wrong page count/order/index, non-finite/out-of-page or >2000 pt geometry | Failure; record geometry rejection separately.                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Error, warning, malformed XML or oversized output in later batch          | Earlier batches remain provisional; failure terminal invalidates them.                                                                                                                                                                                                                                                                                                                                                                                         |
| >128000 units or >32 MiB excerpt bytes                                    | Failure, never truncate or make a successful terminal.                                                                                                                                                                                                                                                                                                                                                                                                         |
| Cancel before, within or after batch; abandoned generator                 | Failure or no terminal; all provisional results unusable.                                                                                                                                                                                                                                                                                                                                                                                                      |
| Wrong expected digest or changed/replaced staged source                   | Failure, even if a batch was already emitted.                                                                                                                                                                                                                                                                                                                                                                                                                  |

Ordinary CI uses controlled native doubles and frozen independent assertions.
Actual generated Poppler cases are explicit opt-in developer trials subject to
native isolation and applicable process controls; report actual pinned vs
local runtime and resource measurements separately from installed acceptance.

The scale fixture also authors four fixed technical prose lines at 24-point
vertical intervals below each page marker. Expect five units per page, the
marker at line 1 and four distinct line addresses 2–5 with their authored
text; repeats in prose are intentional. The image-bearing variant places
actual RGB technical grid/trace illustrations below the text on selected
pages. No compressed or inert ballast is used.

## Producer boundary and compatibility

`worker/pdf_batched.py` exposes `produce(source, revision, scratch, execute,
cancelled)`. The trusted worker owns every coordinate except the admitted
byte stream and expected SHA-256. It yields ordered `PdfBatch` records (the
inclusive page range is present even for zero units), then exactly one
`PdfTerminal` on normal consumption. `PdfTerminal(outcome="partial")` means
all admitted pages were traversed within the native-text profile, the stage
identity and final digest were verified, and the reported page/unit/excerpt
counts are authoritative for that run. The PDF Properties list is empty.
Failure has zero successful counts; preceding batches must be discarded.
On close, process termination or transport break there may be no terminal;
that is also failure for publication. Cancellation is polled during staging
and before/after each bounded tool call and each batch; cancellation during a
native call may wait for its existing five-second timeout or external worker
retirement. The consumer must fence cancellation and the current source
revision/scope/generation again at publication.

The original is staged with at most 1 MiB per stream read, chmod 0400 in
private scratch, and an open descriptor pins its inode. Every tool uses the
same path, with metadata identity checked before and after each call; the
one final streaming digest uses the pinned descriptor. The producer does not
rehash or copy the PDF per batch. Poppler may reopen/read portions of it per
invocation. One bounded `pdfinfo`, at most 125 bounded `pdftotext -bbox-layout`
range calls and one bounded `pdfimages -list` (whole document, for image-only
classification and diagnostic refusal) are used. Successful stdout is at
most 4 MiB per command; stderr is separately capped and any diagnostic is a
failure. The native runner temporarily lowers the single-threaded worker's
inherited per-file soft limit to at most 4 MiB for tool captures, then restores
it, never raising the inherited ceiling for a tool. Existing native process
timeout remains five seconds. No native engine or new runtime dependency was
introduced; XML parsing, page/word checks and line construction reuse
`worker/pdf_native.py` and Python's standard library.

The producer candidate initially had no native peer entry point. B2 adds a
fixed internal peer mode while installed entry points remain unchanged. Required follow-up in the current product components:

1. **Read and corpus authority.** `core/source-primitives.mjs`,
   `core/source-coordinates.mjs`, `tools/internal/fixture-file.mjs` and the
   corpus accounting in `core/fixture-lifecycle.mjs` / `core/storage/lexical-storage.mjs`
   use v1 64 KiB reads and a shared 32 MiB corpus ceiling. Define explicit
   format/profile-specific admission, bounded descriptor streaming and digest
   verification, plus a reviewed corpus budget that can admit one 64 MiB
   original and representative mixes. Preserve the existing source-count,
   scope, file replacement and generation fences.
2. **Worker and transport.** `tools/internal/native-converter.mjs` validates
   64 KiB fixture identities, sends one snapshot with `spawnSync`, and accepts
   one <=1 MiB reply. `worker/native_peer.py` selects only the v1 PDF/DOCX routes
   and sets a 1 MiB hard file-size limit; that prevents even large staging.
   Admit the candidate as a fixed separate capability only after review of
   staging (the original may need 64 MiB), child output caps, outer 20-second
   PDF deadline, CPU, RSS, scratch and process-tree retirement. Keep the
   existing production budgets and binder until measured and separately
   accepted. The next transport needs bounded frames (serialized evidence
   metadata can exceed excerpt/XML bytes), order/range and revision/profile
   checks, final count validation, a single terminal, and guaranteed discard
   on missing terminal, cancel, expiry, process/protocol error or wrong
   revision. No user-controlled native program, profile or path.
3. **Locator/admission.** `core/extraction-profile.mjs`,
   `core/evidence-locator.mjs`, `core/current-coverage.mjs`,
   `tools/internal/current-fixture-reply.mjs` and `core/original-reference.mjs`
   currently whitelist v1 and its two-page/128-unit/1 MiB result limits.
   Add candidate-specific page 1–1000, line/word/geometry and cumulative
   evidence limits with strict increasing absolute page/line IDs and verified
   page ranges. Retain v1 validation; keep the same canonical locator kind,
   ID and original-revision semantics. Update profile allowlists, typed
   coverage and failure reasons explicitly. The exact profile and options
   bind to the admitted generation, never silently reinterpret v1 evidence.
4. **Atomic index publication.** The current `bindExtraction` prepares entire
   results before `bindCorpusCommit`. Consume candidate batches provisionally
   with bounded staging, and use the existing single canonical evidence/FTS
   transaction only after terminal success and revalidation of the pending
   claim. No successful coverage or searchable provisional units, including
   in a concurrent reader or after a crash. `core/storage/schema/0005-index.sql`
   and storage validation require an explicit compatible profile/schema
   migration or rebuild decision and recovery tests. Measure canonical text,
   locator row overhead, FTS, DB/WAL and temporary bytes with
   [#134](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/134).
   No second persistent index or full exported text store.
5. **Original navigation and coverage.** `tools/internal/current-original.mjs`,
   `tools/internal/markdown-original-protocol.mjs` and
   `plugin/synthetic/native-file-handoff.cjs` use current v1 profile/size and
   original verification. Extend the trusted original resolver to verify the
   actual file and selected absolute page against the current admitted
   revision without making the renderer transport a 64 MiB PDF. Use the same
   approved native PDF page-reference/handoff and explicit native-only partial
   disclosure. Update installed UI and equivalent operational CLI plus the
   independent strict audit. Require original-page navigation, gold occurrence,
   cancellation, revision/failure, resource and installed parity evidence.

Practical DOCX (initial 32 MiB source target) and Markdown (initial 1 MiB)
need separate format-specific contracts, resource and compatibility evidence.
They are outside slice A. Lexical extraction and retrieval remain independent
of KMM. #135 and actual-data admission #104 remain open.

## Developer native witness

`tests/check_pdf_scale.py` generates independent authored PDFs and checks the
native producer, including frozen columns and blank fixtures. Cases `1`, `8`,
`9`, `30`, `300`, `1000`, `large`, `columns`, `blank`, `image`, `malformed`,
`unsupported`, `encrypted`, `1001` and `geometry` are opt-in. The `large` case
has 30 pages with 11 real uncompressed 1680×1200 RGB raster illustrations
(`66,528,000` image bytes before PDF structure/text). The `encrypted` fixture
uses local Ghostscript only for synthetic generation; it is not a product
engine or mandatory dependency. The witness requires a nonroot offline
read-only source/runtime sandbox and bounded writable scratch. In an
appropriately admitted sandbox with the checked local toolchain, run each
case in fresh processes:

```sh
python3 -B -m tests.check_pdf_scale generate 1000
timeout 20 prlimit --as=2147483648 --cpu=10:10 --fsize=67108864:67108864 -- \
  python3 -B -m tests.check_pdf_scale check 1000
```

Substitute another fixed case name for `1000`. The local-development file
limit above allows staging the candidate, with the per-tool cap enforced by
the adapter; it is not a production-budget change. Report actual version,
source bytes, pages, all gold units, tool stdout total/peak and invocation
count, producer wall, self/children CPU, self peak RSS and maximum child RSS
separately. RSS maxima do not measure simultaneous process-tree RSS, and local
per-process controls do not establish qualified worker/cgroup or installed
runtime resource acceptance.

At this base, local `dpkg-query -W poppler-utils libpoppler134` identifies
`24.02.0-1ubuntu9.11` and `pdftotext -v` reports 24.02.0. The installed peer's
pinned native closure was not exercised. The ordinary workspace Bubblewrap
probe failed to create the network-namespace loopback route (`Operation not
permitted`); the scoped escalated offline synthetic invocation was rejected
with `approval request failed`. No native scale conversion or actual geometry
outlier, resource or occurrence proof was obtained. No alternative relaxed
native invocation was used. The envelope is provisional, including the 1000
actual page and 64 MiB operating targets. The native witness and full chain
qualification remain required.

## Controlled producer measurements

Separate generated-PDF inputs were passed through actual staging, digest,
XML/geometry validation and provisional production, with a controlled native
executor emitting the predeclared five authored lines per page. The mock
cannot establish PDF decoding, native layout, occurrence quality, child CPU,
installed runtime or process-tree resource acceptance. No native program was
invoked. Each measurement used a new Python 3.12.3 process and counted mock
stdout, with elapsed wall/CPU for producer iteration, and peak self RSS.
The large case was regenerated and measured in a separate process to avoid
inheriting the fixture generator's memory high-water mark.

| Generated input bytes | Pages (mock) | Units | Excerpt bytes | Mock stdout total / peak (bytes) | Calls | Wall (s) | CPU (s) | Peak RSS (KiB) |
| --------------------: | -----------: | ----: | ------------: | -------------------------------: | ----: | -------: | ------: | -------------: |
|                 18073 |           30 |   150 |          6898 |                    63324 / 16885 |     6 |    0.007 |   0.007 |          20912 |
|                178655 |          300 |  1500 |         68728 |                   631514 / 16885 |    40 |    0.061 |   0.061 |          20900 |
|                597166 |         1000 |  5000 |        229028 |                  2104735 / 16965 |   127 |    0.221 |   0.220 |          21156 |
|              66548672 |           30 |   150 |          6898 |                    63324 / 16885 |     6 |    0.307 |   0.307 |          22536 |

Controlled geometry rejections distinguish one invalid page-size case and two
invalid word-box cases. The controls also exercise the real 128000-unit and
32 MiB excerpt ceilings with a one-unit/one-byte overrun, in addition to
small deterministic middle-batch controls. These are bounded-validation proofs,
not real-document outlier rates. The image-bearing source is approximately
63.47 MiB, from real raster data. Its native conversion and the joint practical
64 MiB/1000-page envelope remain unqualified.

## Slice B1 candidate wire (internal, no activation)

- Fixed 4-byte unsigned big-endian payload length followed by UTF-8 JSON.
  Payload 1 byte–16 MiB, total including prefixes ≤128 MiB,
  ≤125 batch frames and exactly one terminal (≤126 frames in total).
  These provisional serialization caps do not qualify operational resources.
- Both event kinds contain `kind`, `revision` (expected lowercase SHA-256),
  and `profile` (`pdf-poppler-24.02.0-noble.11-native-lines-batched-v2`).
  Batch (`kind="batch"`) has exactly the additional fields `first_page`,
  `last_page` (inclusive), `units` (array). Ranges start at 1, contiguous,
  each 1–8 pages, ending at ≤1000; empty units are valid.
- Units retain exactly `id`, `locator`, `excerpt`, absolute strictly ordered
  unique `p{page}l{line}`, and canonical `pdf-page` locator (page within range,
  line/word indices ≤65536, zero start word, exclusive end word matching
  single-space joined words, finite nondegenerate top-left box ≤2000 pt).
  Excerpt ≤4 MiB UTF-8 per unit, cumulative ≤32 MiB and ≤128000 units.
- Terminal (`kind="terminal"`) has exactly the additional fields `outcome`,
  `reason`, `pages`, `units`, `excerpt_bytes`. Partial counts must equal all
  observed ranges and evidence; reason is `native-text-only` for nonempty
  evidence, otherwise `image-without-native-text` or `no-native-text-unverified`.
  Failed terminal has all three counts zero and a producer failure reason
  (`FAILURE_REASONS` or `native-extraction-failed`); it invalidates all batches.
- `worker/pdf_batched_wire.py` writes events incrementally, delaying the
  terminal until producer exhaustion. Serialization, limit or IO failure
  aborts; consumer requires clean EOF and trusted outer success certification.
  `tools/internal/pdf-batched-wire.mjs` stages synchronously and discards on
  malformed, missing, duplicate, trailing or truncated frames, identity,
  range/count/limit errors, failed terminal, sink error or abort. `finish`
  requires `end` (EOF) and explicit admitted=true, code=0, signal=null,
  diagnostic=false, cancelled=false from the trusted process supervisor.
  The receipt authorizes no publication by itself; no full-result buffer.
- Existing v1 profile/limits and runtime/package/admission stay unchanged.
  B2 must bind fixed peer admission, outer launch/exit and retirement; later
  storage work must decide schema v6/profile/rebuild and atomic publication.

## Slice B2 candidate peer and supervisor (internal, no activation)

- `worker.native_peer pdf-batched-v2 <lowercase SHA-256>` requires the exact
  argument count and revision; reuses sandbox, runtime manifest, private scratch,
  producer and B1 wire. Candidate-only 64 MiB file limit, 45 CPU seconds and
  90-second supervisor wall cap are provisional. Individual tool captures retain
  the 4 MiB soft bound. v1 modes and limits are unchanged.
- `createBatchedPdfExtractor` requires the existing native writer enrollment,
  pinned bwrap digest and identical isolation arguments. The fixed read-only
  synthetic authority admits PDF identities of 1–64 MiB only. The trusted caller
  supplies the canonical fixture path and expected revision. One no-follow regular
  descriptor is hashed before spawn, streamed with backpressure and independently
  rehashed, with descriptor and path identity fenced before and after transfer.
  Only the revision argument and stdin bytes enter the injected peer.
- The asynchronous supervisor stages through B1, discards on any stream, protocol,
  diagnostic, cancellation, timeout or child-status failure, and requires actual
  exit and close plus clean EOF. Completion receipt follows successful descriptor
  closure and a final cancellation check. It kills only its exact bwrap child; PID namespace
  and die-with-parent provide inner containment. The enrolled writer must never
  kill or wait for emptiness of its own writer subgroup. The outer maintenance
  owner still requires `withNativeRetirement` before releasing ownership.
- The returned terminal is provisional transport evidence. Atomic SQLite v6
  publication, final generation/scope/revision fences, operational budgets and
  installed admission remain separate acceptance work. No IPC callback or result
  accumulation is introduced.

## Slice B3 candidate canonical index

Base `92eb3584c577f3cbef22892bed0ba202d1d2014a` (B2 #150).
The internal `openBatchedPdfIndex` writer and `readBatchedPdfIndex` reader
use a separate explicitly created v6 derived SQLite file. The same application
ID, source/evidence tables, external-content FTS5 and triggers are retained;
v6 adds the batched profile to the source CHECK. Existing v5 and candidate v6
openers reject each other's format. Rebuild into a fresh owned file from
retained identities and admitted originals; no in-place migration or automatic
retirement. Preserve incompatible files and sidecars for owner recovery.

The synthetic owner supplies the exact scope, original byte count from its
admitted source authority, finite corpus byte budget and B2 extractor bound
to the canonical original path. It must coordinate one writer and independent
WAL readers. `replace(id, generation, bytes, extract, signal)` calls the
trusted extractor as `extract(revision, sink, signal)`. A synchronous stage
writes checked batches directly into canonical evidence and FTS within one
dedicated asynchronous immediate transaction. The writer exposes no concurrent
read or mutation on that connection. A certified B1 receipt returned by B2,
exact cumulative totals, current pending claim and final owner/cancellation
and corpus budget fences precede atomic source completion. Failure rolls back
all provisional rows and releases only the exact pending claim. After a crash,
the outer owner must establish writer retirement before explicitly recovering
an exact pending generation/token or arranging a new admitted revision.
The original corpus budget is separate from measured derived DB/WAL costs.

The B2 inner process receipt and SQLite publication do not retire the outer
maintenance subgroup. Its owner still performs mandatory retirement before
acknowledging completion or releasing ownership. B4 must integrate this
candidate with installed authority, original navigation, coverage and
resource qualification. The active v1 package, default profile and limits
remain as before.

## Slice B4 candidate mixed integration

The synthetic native opt-in value `OKP_SYNTHETIC_NATIVE_MIXED=2` selects
candidate mixed coordinates and the v6 canonical index; value `1` retains
the v1 mixed route. Candidate creation is explicit, in a fresh owned
derived index. Existing v5 storage is not silently migrated or deleted.
The candidate retains Markdown and DOCX admission limits; PDF uses the B2
batched profile, up to 64 MiB and 1,000 pages. The 256 MiB original corpus
bound is a synthetic qualification limit, not a production Vault limit.

The candidate uses the same named catalog, source authority, canonical FTS
and exact current revision verification for the three formats. PDF evidence
is committed only following the certified B1/B2/B3 path. Searches and
selected original resolution use candidate coordinates and the native PDF
handoff to the exact page; DOCX structural navigation remains unchanged.
The framed maintenance owner awaits candidate completion and retains native
writer retirement before acknowledging or relinquishing ownership.

Component tests and the synthetic mixed witness are distinct from admission
of an exact installed artifact. Installed host qualification, resource
measurements and independent acceptance remain required before candidate
activation; the working Vault is not admitted.

Candidate CLI uses explicit `--search-candidate-mixed` (strict audit),
`--search-candidate-mixed-verified` (verified index candidates) and
`--resolve-candidate-mixed` (exact original target). Existing CLI flags
retain v1 semantics. A deterministic, admitted native PDF failure may
produce typed failure coverage only in candidate mode: the worker verifies
the staged source even on failure, the wire requires complete EOF and clean
child exit/close, and the certified failure receipt is bound to the exact
sink. Provisional evidence and FTS writes are rolled back to the source
savepoint before publishing the failed outcome, with final claim, revision,
scope, cancellation and byte-budget fences. Other sources can continue.
Protocol/transport/diagnostic, source identity or cancellation failures do
not establish deterministic coverage and still fail closed.
