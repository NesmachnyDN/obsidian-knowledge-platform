# #256 | Fresh coordinate checks during reconciliation

**Retain the native resolution change for review.** On the synthetic mixed
fixture, 6,108 lease and authority checks saved 107.41 ms at the median,
over three times the baseline range. Full unchanged reconciliation saved
143.36 ms at the median, within its wider 159.74 ms baseline range.
The decision uses the absolute gain on the changed path. Installed
startup and interactive search remain open.

## Scope and evidence

[Owner priority](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8228367838),
[installed measurements](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8228695720)
and the supplied 31.12.2026 continuation after #264. CAP/AC-01, 02 and 08
under [ADR-0001](../adr/0001-embedded-lexical-core.md), [P1](../contracts/p1-basic-search.md)
and the [copied contract](../contracts/restricted-copied-corpus.md).
Preserve #253 4/4 + 2/2, #263 2/2 and #264 3/4 + 3 reviews.
This is a distinct Codex author task on supplied base
`8a171715736de8a0d81ec9e0e8a9c832c68e3bf9`. The workspace has a
zero-byte Git marker. The runner must verify HEAD, cleanliness and the
diff against that base. Model effort and included capacity verification
belong to the supervising dispatch record and were unavailable here.

Synthetic DEV only. Reuse the Apache-2.0 repository code and fixtures,
Node 22.24.0 and public-domain SQLite 3.54.1. Node SHA-256
`72e21d4997cdf1d1b4046a02d2d8556a5efae6d1d734d077674bc6b1e83a117e`.
One disposable corpus and index per probe with the existing lease and
discovery metadata. No new dependency, storage or consumer contract.
The [reference review](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8228552182)
informs the existing versioned manifest, batching and edit coalescing.
No external code or assets imported. KMM remains separate.

The supplied PREPROD observation measured 28.11 s warm to ready against
5 s. The writer was first observed active at 0.521 s, last observed active at
27.333 s and first observed retired at 27.595 s. Ready followed observed
retirement by 0.515 s. These samples do not timestamp transitions exactly.
Query took 10.311 s.
The writer sample recorded 1,182,304,747 rchar, 419,824 syscr,
108,483,223 wchar and at least 113,168,384 write_bytes, with zero
physical read bytes in that sample. Service CPU was 35.74 s; query duration was reported separately. The 108 UI observations totalled 0.839 s round trip with maximum
0.025 s. Prior cold startup was 51.444 s against 10 s. These boundaries
motivate writer investigation. They cannot attribute time to functions
or predict installed savings.

The [storage audit](storage-performance-256.md) rejected predicate fusion
and rowid-first. The [#264 PoC](cqrs-poc-256.md) found earlier verified
candidates at a controlled checkpoint, no robust total improvement and
no successful framed exchange. Its 1,002-source replay measured 840–858 ms
combined for 136,357 lstat and 74,984 realpath calls and 253–260 ms SQL.
Retain the current publication barrier and reader retirement. A separate
CQRS ADR requires qualified safety and benefit.

## Attribution and change

The [writer](../../tools/internal/restricted-owner.mjs) checks the lease
and active authority at checkpoints. [Discovery](../../tools/internal/restricted-discovery.mjs)
also verifies its own file and version around work. Each coordinate
check traverses the [owned paths](../../tools/internal/named-pilot-paths.mjs)
and [grant](../../tools/internal/ordinary-grant.mjs). The grant checks
the private cache before reading and checks the selection and cache again
afterward. The [lease and discovery metadata](../../tools/internal/restricted-lease.mjs)
require their own fresh checks. These are distinct observations across
potential changes. Reusing an earlier resolution could hide a substituted
ancestor even when the final inode still matches.

Instrument one warm replay with synchronous wrappers around Node fs
functions, using syncBuiltinESMExports and performance.now. Group by
coordinate without logging paths. The first baseline sample counted
136,357 lstat calls in 231.55 ms and 74,984 realpath calls in 505.93 ms.
Of those resolutions, 18,770 were for the root, 12,216 for its parent,
6,108 each for the vault, catalogue and main DB, 6,110 for the selection,
12,216 for sidecars and 7,348 for metadata. Counts measure API calls.
The timers include wrapper overhead and exclude other filesystem work.

Node's JavaScript realpath walks components in JavaScript. Use the
[native resolver](../../tools/fixture-inventory.mjs) for the repeated
coordinate predicate. Resolve every time and compare the raw result
with the exact UTF-8 bytes of the well-formed input. This avoids
replacement-character aliasing on invalid bytes. Mismatch or resolver
failure fails closed. Native resolution may reject paths outside the
platform's limits. The existing lstat checks, directory and file type,
ownership, device, links, private modes, exact grant bytes, descriptor
checks and physical stamps still apply. The change removes repeated JS
component processing. There is no cross-checkpoint cache.

A separate timed count gave 479.02 ms for 74,984 JS resolutions in the
first baseline replay and 303.97 ms for 74,484 native plus 3.87 ms for
448 JS resolutions in the candidate. Both made 136,357 lstat calls
(238.68 and 259.01 ms). A follow-up count in ABBA order reproduced the
52-call difference only on the first pass, confined to sidecar paths
(12,216 then 12,164 in each remaining pass). All other groups matched.
This does not establish the reason for the initial sidecar variation.
The native timer excludes the caller's byte comparison. Use the paired
operation timings below for the decision.

## Paired DEV measurements

Use [corpus(t)](../../tests/support/copied-corpus.mjs) and the #264
fixture recipe. Add 1,000 Markdown files numbered 0 through 999 with
`WARMTEST`, prefixing the first with `---\nflag: true\n---\n`.
The sorted filename and original SHA-256 pair array serialized with
JSON.stringify hashed to
`19f5fde988bcbfee91d0baea22b774d1f139f2759921058c846ff5db82a9fab4`.
Build once per probe. Use one process and one index within each probe.
Load the starting four runtime files as A and the edited files as B
using Node registerHooks with a separate baseline module URL suffix
for the tooling graph. Share core and fixture inputs. Remove hooks before
measurement. Alternate AB, BA, AB, BA. Time with performance.now and
process.cpuUsage without fs wrappers. No OS cache eviction.

Screen for a consistent improvement above 15% or a material absolute
saving beyond variation on the changed path, with exact results and
no safety, retrieval or update regression. Use the full observed baseline
range as the variability check. The samples describe these runs only.

| Pair | A reconcile wall / CPU ms | B reconcile wall / CPU ms | A / B reader open ms | A / B single edit ms |
| ---- | ------------------------: | ------------------------: | -------------------: | -------------------: |
| 1    |         1542.33 / 1633.67 |         1393.15 / 1472.85 |        80.89 / 80.99 |    1596.23 / 1497.13 |
| 2    |         1587.54 / 1720.24 |         1403.16 / 1502.69 |        84.71 / 79.40 |    1590.91 / 1433.97 |
| 3    |         1536.32 / 1637.55 |         1440.00 / 1590.52 |        79.53 / 85.57 |    1552.42 / 1451.87 |
| 4    |         1696.06 / 1847.82 |         1476.70 / 1606.08 |        85.09 / 82.14 |    1557.70 / 1414.23 |

Warm both arms once before the unchanged pairs. Time
`maintainSyntheticCopiedCorpus` with the same reconcile request, token
and adapters through return. Assert identical full response, all 1,002
unchanged, identical source and evidence rows ordered by rowid and only
the two initial binary extractions. Median wall fell from 1564.94 to
1421.58 ms (9.16%). Median CPU fell from 1678.90 to 1546.61 ms.
Process peak RSS reached 131,740 KiB across both graphs and fixture
setup. This is a shared high-water mark.

For a separate paired coordinate probe, bind the copied lease and
authority on the same built index before timing each arm. Repeat
`lease.verify()` and `authority.checkCoordinates()` 6,108 times, matching
the observed vault resolution count. Assert identical returned index
byte sums of 3,402,498,048. Close both outside the timer. This isolates
the repeated checks including their surrounding work. It excludes
discovery, extraction, publication and reader open.

| Pair | A wall / CPU ms | B wall / CPU ms |
| ---- | --------------: | --------------: |
| 1    | 945.81 / 949.89 | 873.87 / 998.16 |
| 2    | 926.51 / 933.68 | 828.89 / 854.39 |
| 3    | 936.30 / 943.46 | 830.84 / 849.89 |
| 4    | 958.08 / 960.20 | 805.41 / 819.75 |
| 5    | 932.35 / 934.82 | 822.55 / 834.12 |

Median wall fell from 936.30 to 828.89 ms (11.47%). Every pair
improved by at least 71.94 ms against a baseline range of 31.57 ms.
The first candidate CPU sample rose. The absolute wall saving qualifies
on the changed path. Do not add it to the full writer result.

For retrieval, use the [#264 sequence](cqrs-poc-256.md#baseline-and-screen)
after each unchanged pass. Bind and verify the async parent before timing
reader open. Time each parent verification, verified search with span,
presentation and parent hit check. Compare full ordered objects including
stamps, locators, revisions, previews and withholding. Counts were
5, 1, 3, 1, 0. All matched. Reader open medians were 82.80 and 81.57 ms.
Query times in ms follow in fixture order.

| Pair | A                              | B                              |
| ---- | ------------------------------ | ------------------------------ |
| 1    | 9.61, 6.77, 5.75, 218.11, 5.50 | 9.54, 5.62, 5.64, 184.38, 5.20 |
| 2    | 9.78, 5.72, 5.80, 201.27, 5.58 | 8.26, 5.61, 5.62, 178.52, 6.28 |
| 3    | 7.99, 6.21, 6.69, 195.48, 5.55 | 9.65, 5.92, 5.48, 189.32, 5.14 |
| 4    | 9.56, 5.55, 5.52, 201.99, 5.01 | 8.38, 5.51, 6.00, 186.33, 4.93 |

The selective Properties query improved in all pairs. Individual short
queries varied in both directions. No consistent retrieval regression
observed. These small direct samples exclude transport and UI.

For the edit probe, replace the first note with the same frontmatter
and `CHANGED0` through `CHANGED7` in sequence. Time full reconciliation
after the write. Assert one processed, 1,001 unchanged, stable token,
exact new SHA-256 revision and unchanged other source rows. Both readers
returned identical verified results for each new term on the same
committed snapshot. Fresh generations differ across edits. Median wall
fell from 1574.31 to 1442.92 ms. This full walk still exceeds one second.
It does not qualify selected refresh or the normal-note update budget.

## Checks and limits

The new byte-distinct resolver fault test failed on the original code
with a missing expected exception and passed with the native predicate.
The original vault-symlink test did not isolate canonical ancestor checks.
The R2 test substitutes a parent above the real vault and confirms the
vault and selected directory retain directory type, device and inode.
The byte alias test uses literal U+FFFD versus a distinct invalid UTF-8
byte with identical decoded spelling; the lone-surrogate test requires
rejection before native resolution. Persistent revocation is preserved.
R2 isolated mutation controls each failed as expected: remove the grant directory canonical predicate; use decoded string equality; remove the UTF-16 well-formedness guard. The unmodified candidate passed all three targeted tests (3/3). No new runtime change or benchmark rerun.

The original focused run passed 48/48, including grant races,
lease and checkpoint tampering, restored mtime, rollback, publication,
recovery, peer invalidation and guarded ranking.

```sh
node --test --experimental-test-isolation=none --test-name-pattern='byte-distinct' tests/copied-corpus-restart.test.mjs
node --test --experimental-test-isolation=none --test-name-pattern='copied coordinate|warm mixed discovery|copied restart|cached groups|restored mtime replacement|copied completion|copied publication|copied rotation|copied grant|copied corpus publishes|copied initial proof|copied proof reports pressure|copied PDF rolls back|selected binary refresh|restricted lease refuses|discovery checkpoint refuses|WAL pressure refuses|ordinary host is explicit|ordinary .*discovery never|restricted checked index|ordinary .*refresh rolls back|ordinary full refresh refuses|guarded candidate ranking|practical owner publication fence|replaced binary original' \
  tests/copied-corpus-restart.test.mjs \
  tests/copied-corpus.test.mjs \
  tests/restricted-lease.test.mjs \
  tests/ordinary-local.test.mjs \
  tests/practical-named-mixed.test.mjs
```

Revert the four runtime edits together to restore JavaScript resolution.
No data migration is needed. The fixture has little binary evidence
compared with the audited 986,059 rows. No installed, cold, framed,
active UI or 10k qualification here. The runner owns quick, hook,
draft publication, hosted CI and distinct independent review.
#256 and #253 remain open. After protected merge and post-merge CI,
separately authorize installation and acceptance on the existing PREPROD
copy. Require ≤5 s warm, ≤10 s cold and responsive verified search
during reconciliation with all existing fences.
