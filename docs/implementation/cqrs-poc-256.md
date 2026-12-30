# #256 | Search during copied-corpus reconciliation

**No-go for runtime changes.** A guarded reader returned identical candidates
during unchanged discovery. The desktop owner must retire that reader before
maintenance and blocks disclosure while work is pending. A committed edit
also invalidated the retained reader. The experiment establishes a useful
overlap point inside the engine, but no independently usable desktop search.

[Approved scope](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8225468192)
after [#263 closure](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/263#issuecomment-8226913448).
CAP/AC-01, 02 and 08 under [ADR-0001](../adr/0001-embedded-lexical-core.md),
[P1](../contracts/p1-basic-search.md) and the [copied contract](../contracts/restricted-copied-corpus.md).
Direct Codex author, isolated synthetic DEV, supplied base
`cf0397c1cdae7e7c96617f5b13706cbc096fce29`. The isolated runner created a worktree at the exact accepted base and verified HEAD before publishing its only two documentation changes. The model-side empty Git marker prevented a full Git check inside the sandbox. At publication all tracked runtime, dependency-lock and fixture blobs remained identical to the accepted base; at R2 the clean R1 checkout and complete exact base-to-candidate diff were reverified, with no runtime/fixture diff. Eight sampled local blob hashes also matched the remote accepted reference. The runner mounted the pinned Node binary read-only at /runtime/node; original events item_20, item_91, item_178, item_232 and item_257 identify node v22.24.0, SQLite 3.54.1 and process.execPath /runtime/node. Item_212 hashes that binary; R2 independently checked the identical binary and version. This establishes the runner-bound source/runtime and publication state, not continuous per-file attestation during every command. See the retained original synthetic event record below.

Retain #253's 4/4 + 2/2 and #263's two content rounds and two
reviews under the existing 2+2 policy. No reset or independent review here.

Reuse the Apache-2.0 repository reader, writer and synthetic harness, Node
22.24.0 and its public-domain SQLite 3.54.1 with existing FTS5 and WAL.
Node binary SHA-256
`72e21d4997cdf1d1b4046a02d2d8556a5efae6d1d734d077674bc6b1e83a117e`.
One disposable index per fixture, existing lease and discovery files,
no new dependency, persistent profile, storage or runtime contract.
KMM remains separate.

## What must precede disclosure

- [Coordinator](../../plugin/desktop/copied-index-coordinator.cjs)
  `runPlan` lifecycle and `canDisclose` fence pending, dirty, retired,
  failed and unadmitted states. Retirement precedes the writer window.
  The [launcher](../../tools/internal/copied-maintenance-launcher.mjs)
  admits one native group and owns its retirement. The
  [writer](../../tools/internal/restricted-owner.mjs) takes the lease,
  checks grant, catalogue, version and storage pressure, walks live
  membership, reuses only stamp-bound discovery hints and publishes
  bounded changes. [Reconciliation](../../tools/internal/restricted-reconcile.mjs)
  stages pending generations, extracts and commits under publication
  fences. The coordinator publishes the verified token, checks the
  covered revision and restores the reader. A change during finalization
  can require another pass. A checkpoint alone cannot clear startup dirtiness.
- [Desktop admission](../../plugin/desktop/copied-read.cjs) checks the
  fixed host, receipt, mapping, grant and worker. The
  [parent](../../tools/internal/named-pilot-reader.mjs) binds the
  authority and starts the owned child. The
  [observed session](../../tools/internal/observed-session.mjs) snapshots
  the query, verifies asynchronously before dispatch, sends a bounded
  framed request and verifies returned UUID/path pairs against the
  catalogue before accepting the response. Generation and admission
  checks protect delivery. The worker projects bounded previews. The observed session retains only the latest accepted hits for original navigation and clears them when its generation changes.
- [Reader](../../tools/internal/candidate-named-mixed.mjs)
  `openOwnerReader` pins the physical index and guards both sides of
  each operation with authority and index checks. The
  [catalogue](../../tools/internal/markdown-catalog.mjs) streams canonical
  records into the owned connection's bounded TEMP uniqueness table.
  Each ranked source lookup calls `proof.get`, which checks readiness,
  coordinates, version, storage and scratch identity. The
  [authority](../../tools/internal/named-pilot-authority.mjs) checks the
  catalogue stamp and digest. [Physical stamps](../../tools/internal/named-pilot-paths.mjs)
  cover the main file and sidecars, including replacement and raw writes
  outside SQLite's version counter.
- [Named reads](../../core/named-sources.mjs) validate the first snapshot
  on open. `readSnapshot` uses a deferred read transaction and fences
  `data_version` across it. `verifyWrite` always checks the guarded
  format and registry. A new version requires layout and full identity
  and evidence proof. [Scale reads](../../core/storage/scale-reads.mjs)
  check source bounds, Markdown ranges and predecessor geometry, then
  [practical proof](../../core/storage/practical-proof.mjs) validates
  binary metadata, exact UTF-8, structured locators and terminal totals.
  Only the initial writer can resume its proof. The
  [contract](../contracts/restricted-copied-corpus.md) requires full
  reader and peer revalidation. A peer commit identifies no trusted
  changed-source set. A changed row outside the requested hits can
  invalidate the entire snapshot.
- [Lexical ranking](../../core/lexical.mjs) iterates FTS5 matches joined
  by evidence rowid and source ID, ordered by BM25, ID and unit.
  Admitted source detail and typed Properties determine eligibility.
  Only accepted candidates need excerpts. Automatic type inference has
  a separate version-bound memo. After the read transaction,
  [original verification](../../core/original-resolver.mjs) groups hits
  by source, checks live SHA-256 and matches Markdown intervals.
  [Inventory](../../tools/internal/ordinary-grant.mjs) rechecks selected
  files and ancestors. The final version and authority fences precede
  disclosure. Changed or missing originals can be withheld. Verified
  candidates carry unverified corpus freshness and incomplete coverage.
  Strict search still requires full live observation.

## Baseline and screen

Use [copied support](../../tests/support/copied-corpus.mjs) `corpus(t)`
with its frozen PDF and DOCX and the
[restart fixture](../../tests/copied-corpus-restart.test.mjs) Markdown
pattern. Extend to 1,000 files named `0.md` through `999.md` containing
`WARMTEST`, with `---\nflag: true\n---\n` prepended to the first.
Total 1,002 originals, 23,540 bytes. SHA-256 of JSON.stringify of the
sorted array of filename and original SHA-256 pairs
`19f5fde988bcbfee91d0baea22b774d1f139f2759921058c846ff5db82a9fab4`.
Compare within a single built corpus to keep generated UUIDs, revisions,
ranking, evidence and token identical. The initial synthetic build runs
once. Unchanged passes require all 1,002 unchanged and the same token.

Wall and CPU milliseconds below. Instrumented baseline used
`performance.now`, `process.cpuUsage`, synchronous filesystem and hash
wrappers and SQLite statement get/all/run and exec timers. These include
Node binding overhead and omit iterator steps, prepare, async I/O and
one-shot hashes. Timings are attribution samples, not additive totals.
No instrumentation in paired timings.

| Phase                             |          Wall ms |           CPU ms | Observations                                                                                                         |
| --------------------------------- | ---------------: | ---------------: | -------------------------------------------------------------------------------------------------------------------- |
| Unchanged reconcile, three passes | 1732, 1731, 1750 | 1831, 1787, 1840 | Each made 136,357 lstat and 74,984 realpath calls, together 840–858 ms. Timed SQL 253–258 ms. Hash updates 24–25 ms. |
| Rebind and first query            |    111, 104, 102 |    113, 129, 103 | Full open plus first search. Timed SQL sums 46.40, 41.42 and 41.89 ms, mostly evidence.                              |
| Initial open                      |           125.90 |           179.32 | 2,029 evidence statement calls, 32.91 ms. Source statements 9.43 ms.                                                 |
| First common query                |            12.35 |            12.29 | Five hits, 323 lstat calls. Timed MATCH calls 0.30 ms, excluding ranking iteration.                                  |
| Typed Properties query            |           237.32 |           285.42 | One hit, 1,001 source and 2,014 other SQL calls. 20,211 lstat and 12,112 realpath calls took 129 ms.                 |

The five queries in order use `q` from
[Markdown support](../../tests/support/markdown-pilot.mjs), limit five.
Use `WARMTEST`, `PAGE-TWO-42`, `REPEAT-DOCX-142`, `WARMTEST` with
boolean `flag=true`, and `NOMATCH`. Counts were 5, 1, 3, 1, 0.
Across 20 warm requests, nearest-rank p50/p95/max were 6.23/218.34/237.31
ms. Parent precheck 0.67/0.91/0.97, worker and presentation
2.39/214.52/233.12, parent hit verification 3.11/3.47/4.37.
The selective predicate visits all matching sources to fill the limit.
The absence of a match still incurs catalogue verification. The small
sources make this a test of identity and metadata costs with little
binary decoding.

After baseline, screen for at least 15% median reduction in time to first
verified result, consistent in all three pairs, with no material regression
in search or total work beyond observed variation and no safety failure.
The baseline reconcile range was 1.1% of its median and rebind range 8.6%.
The 15% screen also exceeds the earlier 9.22% projection variation.
Require actual disclosure during maintenance and preserve the 300 ms
warm p95, 1 s normal update and 5 s warm / 10 s cold startup targets.
These small samples cannot qualify the frozen 10k or installed budgets.

## One candidate and paired results

Compare close-before-write and rebind-after-exit with an already open
guarded reader held across unchanged discovery. In both arms start the
clock before the first operation, include reader open and a fresh writer
child, and stop after the fifth response and writer exit. The driver
forks a synthetic child using `maintainSyntheticCopiedCorpus` with the
same token and failing extraction adapters. In the child, signal the
first `walkEntries` cancellation check in directory enumeration, after
writer admission. In the overlap arm hold that checkpoint on a private
pipe until the five requests finish. The writer holds the lease and
discovery work, with no canonical publication at this point. The control
continues without waiting. The barrier measures availability at a known
point, not concurrent throughput. The writer waits for the reader, so
the first response includes the time to reach that point.

For reproduction, use the following sequence with the fixture above.
The direct probe composes the existing operations in the parent process.
It measures guarded candidate delivery to the test driver without the
desktop coordinator, framed worker transport or renderer.

```js
const parent = await bindRestrictedAuthorityAsync(root, token, COPIED_CORPUS_PROFILE);
await parent.verifyAsync();
const { reader } = copiedCorpusReader(root, token);
for (const query of queries) {
  await parent.verifyAsync();
  const result = presentPractical(reader.search(query, "verified", true));
  await parent.verifyHits(result.hits);
  assert.deepEqual(result, expected[queries.indexOf(query)]);
}
reader.close();
parent.close();
```

The exact original driver commands, outputs, exit codes and SHA-256 bindings are retained in the evidence record below; item_111 creates/runs the baseline driver and item_161 creates/runs the paired checkpoint driver (including the writer barrier and timer boundaries). Item_185 derives the change driver and item_195 derives the authority-fence driver. No benchmark was rerun for documentation correction. Record the expected results before the pairs. Use the same sequence with
the reader kept open until writer exit for the overlap arm. Recheck the
first query after exit in that arm before closing. All 30 comparisons
and three post-exit checks matched full ordered objects, including
locators, revisions, stamps, excerpts, previews and withholding.

| Pair and arm | Open | Writer wall / wait | First | Five queries in order          | Total | CPU parent / writer |
| ------------ | ---: | -----------------: | ----: | ------------------------------ | ----: | ------------------: |
| 1 control    |   98 |           1787 / 0 |  1983 | 9.16, 6.18, 6.48, 212.42, 5.61 |  2214 |          353 / 2034 |
| 1 overlap    |   95 |         2025 / 245 |   387 | 9.08, 6.47, 7.35, 215.50, 5.87 |  2207 |          378 / 2030 |
| 2 overlap    |   92 |         2037 / 234 |   383 | 9.05, 6.94, 5.95, 205.78, 5.91 |  2216 |          355 / 2073 |
| 2 control    |   94 |           1794 / 0 |  1980 | 8.59, 6.25, 6.26, 205.82, 5.37 |  2204 |          344 / 2062 |
| 3 control    |  105 |           1863 / 0 |  2067 | 9.42, 9.74, 6.84, 227.53, 5.83 |  2317 |          395 / 2130 |
| 3 overlap    |  105 |         2084 / 243 |   438 | 8.94, 6.98, 8.07, 212.96, 5.57 |  2292 |          373 / 2103 |

Median first response fell 80.5% at the test boundary. Total wall
changed by less than 2% in every pair. Search p50/p95/max across 15
requests per arm were 6.84/227.53/227.53 and 7.35/215.50/215.50 ms.
The small sample makes p95 the maximum. No evidence of faster ranking
or lower total work. The control has no in-maintenance results.

Main DB 528,384 bytes, catalogue 65,055, discovery 647,168 and lease
8,192 after build. Main WAL 0 and SHM 32,768 at the checkpoint in both
arms. After writer exit the control had no sidecars, while the retained
reader kept SHM and the empty WAL. Linux process I/O deltas per arm
were about 6.08 MB read and 4.44 MB written by the parent including its
waited child. Writer alone reported 2.59/4.44 MB. These are logical
rchar/wchar including pipes and accounting reads. Physical read/write counters were zero. Filesystem backing is not established by these counters. Do not add writer-only figures to the parent figures including its waited child. Peak RSS high-water marks were 98,724–106,276
KiB for the reused parent including fixture setup and 82,944–83,784 KiB
for fresh writers. These are neither concurrent sums nor idle deltas.
No unlinked scratch, peak sidecar, swap or lock-wait attribution.

## Change and failure boundaries

The original 128-note fixture plus two binaries totals 16,545 bytes,
manifest `413b109f47fc806b6d458798f064784e683a97324bd43bd8506746b02296a5b6`
by the same recipe. Three fresh Node processes over the existing index
returned the same ordered hits. Open took 41.95/42.50/41.80 ms and first
query 14.28/11.47/11.31 ms. Spawn to response p50/p95/max was
132.76/135.71/135.71 ms, process CPU 168.79/163.83/167.76 ms and peak
RSS 73,796/73,100/72,636 KiB. This is cold process state with no OS cache
eviction. The test driver used Node IPC for these samples.

Replace the first ranked Markdown original successively with
`CHANGED0`, `CHANGED1` and `CHANGED2`. Each old query withheld exactly
one stale hit. Search p50/p95/max 3.71/5.80/5.80 ms. Reconcile wall
239/243/233 ms, CPU 257/271/245 ms. Each pass processed one source and
retained the catalogue token. The old reader refused the new query and
retry. Reopen returned the same UUID with a new revision. Wall through
fresh result 268/268/259 ms, query alone 4.04/3.68/3.52 ms. The
118,784-byte DB retained WAL of 53,592, 107,152 and 173,072 bytes
respectively while the old reader stayed open. These tiny files are
outside the normal-note update workload.

Rename then delete that original. Each old path was withheld before
publication and the old token failed after rotation. Fresh readers
returned the new path then zero hits. Separate probes refused warm and
fresh access after grant permission widening, grant removal, catalogue
mutation or main-file displacement. A peer's uncommitted PDF locator
mutation left the committed hit visible. After commit the old reader
refused even unrelated Markdown. Reopen rejected the NUL locator with
`invalid-scale-evidence`. The first probe expected
`invalid-practical-evidence` and failed its assertion. The focused
rerun verified the actual error and all four authority failures.

For a separate decoding diagnostic use the 1,024-row PDF from
[the dense proof test](../../tests/copied-corpus.test.mjs), with the
same 128 notes and DOCX. Synthetic units SHA-256 of JSON.stringify
`840f8b467f69a6a43e78c4096d558f29071a18c030e0c9c64f8ef87a79ada137`.
Time `bindScaleReads(db, true).proofRows` and each iterator step,
then `practicalUnit(reads.evidence(row), source.profile)` and equality
against each fixture unit. SQL and row materialization took
5.79/5.28/4.59/4.68 ms. Decode, validation and assertion took
8.34/5.71/6.09/5.42 ms. This isolates a projection with timer and
assertion overhead, excluding metadata sweeps and terminal proof.
It gives no estimate for the audited binary population.

The custom framed-child attempt (item_221) and existing-worker attempt (item_240) both failed with CHILD_EXIT before readiness. Item_266 caught CHILD_EXIT and printed a misleading ready 45.98 with rpc []; its successful exit covered only the separate PDF projection diagnostic, not framed search. Item_281 exited zero without a ready frame or search reply. The repository fixed portable reader test (item_322) also returned CHILD_EXIT. No successful framed ready/search exchange, IPC latency or cause was established; runtime remained unmodified.

No native maintenance launcher,
actual UI, installed rebind, active input, PREPROD or PROD run.
The direct measurements exclude framing, IPC, renderer, actual host
admission and native extraction. The full frozen 1k/10k cycle, pressure,
rebuild, independent strict audit and representative cold and concurrent
host measurements remain outstanding.

## Disposition

Retain the current owner and proof. WAL isolates committed snapshots
but cannot certify catalogue membership, current permissions or the
unchanged status of unrelated evidence. The existing physical and
version fences deliberately reject committed changes. Keeping a reader
through publication also retained WAL. The current [search contract](../contracts/restricted-copied-corpus.md#search-and-handoff)
requires close before writes. An early result at the test boundary
cannot satisfy the desktop admission predicate. No production change
or new runtime regression test is justified.

The next owner decision is whether to authorize a narrow read-only
discovery interval with verified-candidate disclosure before publication.
First obtain installed phase attribution on the authorized existing copy,
including reader retirement, walk, publication, rebind, guarded request,
IPC and rendering. If the interval warrants a contract change, define
the authority and receipt lifetime, exact publication barrier, cancellation,
dirty-state disclosure, WAL pressure and recovery before implementation.
Require retirement before any mutation and full proof after a changed
snapshot. A changed-only proof would separately need authenticated
transaction-level change coverage across peers, failures and restart.
The present hint and version mechanisms cannot supply it.

The [prior audit](storage-performance-256.md) retains 4,905 sources,
986,059 evidence rows, 356,573,184 main DB bytes and 38,440,960 FTS
shadow bytes. Rowid-first gained 3.01% against 9.22% baseline variation
and was rejected. The supplied #253 pilot recorded 27.295 s warm,
51.444 s cold and 11.319/10.614 s search. The startup and interactive
goals remain unmet. Those observations have different boundaries.
No installed acceleration or acceptance follows from this PoC.
The separately authorized existing PREPROD exit requires unchanged startup ≤5 s warm and ≤10 s cold, and available, responsive search while reconciliation is active, with actual verified results and all existing authority and freshness fences. #256 and #253 remain open; the present direct probe cannot qualify those conditions.

## Retained exact original synthetic evidence

The coordinator preserved the bounded synthetic command record with exact commands, outputs, exit codes, original event IDs and SHA-256 hashes, no new harness or rerun. Local engineering evidence receipt **okp-256-cqrs-poc-synthetic-evidence-r2-20261230.json** (SHA-256 5bf1fe0be61de87c87efb97a1bd2f39adbad8bd6482c86e020558047c5fd3d85).
The original author JSONL SHA-256 is 7b9ccadd0686bececb084d7a7ed778fbb80f4072012ee972fc9dea9949b192b6;
the existing author runner SHA-256 is 21fca0e68cea512a0c91c6239146968a2ecec64740e606ff5904e0805f6397b8.
The receipt is retrievable by its name and digest from the existing local engineering evidence store; it contains the full selected synthetic commands and results, not any private or installed corpus. Current R1 source tree was verified clean at its exact HEAD, with only the two documentation paths changed from accepted base; the unchanged lockfiles, runtime source and fixtures match Git blobs. Node binary and version were reconfirmed without rerunning the benchmark.

| Original event                                   | Command/result binding                                                                                                                |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| item_20, item_91, item_178, item_232, item_257   | Pinned runtime/version and executable identity                                                                                        |
| item_111, item_161                               | Exact baseline and paired driver command, checkpoint, timings and 1,002-file manifest emitted                                         |
| item_185, item_195                               | Change and authority-fence drivers including initial failed assertion and subsequent checks                                           |
| item_212                                         | Original SHA-256 of node and four temporary scripts                                                                                   |
| item_292                                         | Derived 128-note manifest and dense-unit digest printed in the original author session; these were not emitted by each measured probe |
| item_221, item_240, item_266, item_281, item_322 | Actual framed/transport attempts and fixed-test failure; no successful ready/search exchange                                          |
| item_182                                         | 17 focused in-process passes                                                                                                          |

Driver digests captured by item_212 (original executed scratch scripts):
baseline 6e5a5428b5dafafcb5d8380f4dbb6b74c4f2b64755efeecd6e53a5a2a806a981;
paired f80e7960ea2b81f3dc8214b90c5244e336a96548a9d15c4d4d0266fb2d6849c1;
change 724c7cdc90eb9764dab67142fad0aa20fb8ba9cc5bb45ab9b44864b40be26bca;
fence 47b0a5b85df1c09eac9b2642e9c42b1521f25d18ca62c37bf3edbeaf1a4a54eb.
The original report describes the recipe; the retained exact commands reconstruct the scripts and invocation. Derived fixture hashes in item_292 are not independently emitted by each benchmark. No installed timing, filesystem attribution or successful framed-search proof is claimed.

## Focused checks

Node's default test isolation returned file-level results only. The
first command selected the named cases in-process and passed 17/17.
The second passed all four owner lifecycle cases and failed the fixed
copied-reader framing case at `tests/markdown-read-channel.test.mjs:139`.
The temporary synthetic drivers described above were separate from this
suite. No broad gate rerun. Protected delivery and independent review
remain with the runner.

```sh
node --test --experimental-test-isolation=none \
  --test-name-pattern='single writer|failed durable|change during final|automatic sequential|restored mtime replacement|cached groups and retirement|publication expiry|rotation returns|restart refuses|publishes once|linked originals|rolls back provisional rows on revoke|guarded candidate ranking|peer binary evidence corruption|unchanged mixed searches|v8 identity, claim' \
  tests/copied-index-coordinator.test.mjs tests/copied-corpus-restart.test.mjs \
  tests/copied-corpus.test.mjs tests/practical-named-mixed.test.mjs tests/practical-mixed.test.mjs

node --test --experimental-test-isolation=none \
  --test-name-pattern='fixed copied reader frames|retire the exact reader|same-cache restart fences|visible changes coalesce|a rejected reader retirement' \
  tests/markdown-read-channel.test.mjs tests/copied-operational-owner.test.mjs
```
