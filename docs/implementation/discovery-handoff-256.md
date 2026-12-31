# Copied writer discovery and checkpoint evidence

[#256 and #253, owner continuation](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8245857610) · 31 December 2026 · Author only · Accepted base `a929f75f1949b1c641dff08dfd44f53386183950`

**Keep the current writer.** Six paired synthetic runs saved 1,002 SQLite row changes per pass but showed no material wall-time improvement. A read-only inventory followed by writer revalidation added work. Keep reader retirement, publication and verified-search fences. No ADR change or runtime adoption.

CAP-01/02/08 and AC-01/02/08 govern this slice under [ADR-0001](../adr/0001-embedded-lexical-core.md), [P1](../contracts/p1-basic-search.md) and the [copied corpus contract](../contracts/restricted-copied-corpus.md). Reused the repository's Apache-2.0 writer and fixtures, pinned Node SQLite and built-in Node instrumentation. No dependency, storage format, profile or engine change. The isolated DEV sandbox had an empty Git marker. Compared the four writer files and starting roadmap byte for byte with GitHub at the supplied base. Full checkout identity and delivery checks belong to the runner.

## Host status

[Actual #266 PREPROD](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8244391337) remains **HOST_TIMING_HOLD**. Warm/cold reconciliation took 43.579/46.055 s and fresh verified queries 12.797/17.103 s. The form was visible in zero of 258 warm active samples. [#265](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8238589117) recorded 27.516/53.336 s and 10.618/17.037 s respectively. Single runs cannot establish a trend or attribute host time to this writer. Retain the prior ledgers (#253 4/4 + 2/2, #265 2/2, #266 1/2 and three actual reviews).

The [phase-only diagnostic](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8245772587) measured 1,420.789, 1,395.001 and 1,425.569 ms warm on 1,002 unchanged sources. The [mocked count and profile](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8244860283) describe a different run. Its 51.3% discovery share and 83 commits cannot establish production wall time.

## What the writer persists

[Owner admission](../../tools/internal/restricted-owner.mjs) takes the lease, checks the grant, physical identity and version, proves the catalogue and index and opens the private memo. [Discovery](../../tools/internal/copied-discovery.mjs) commits the root and sealed directory, then groups cached files into four 16-row identity pages. A miss can end a group. [The memo](../../tools/internal/restricted-discovery.mjs) checks the lease-bound proof and full stamp. A warm hit skips the body read and observation upsert. The queue still records each file and its transition to an observed revision and UUID. [Reconciliation](../../tools/internal/restricted-reconcile.mjs) advances retirement, application and snapshot-bound coverage independently. Final live verification and catalogue verification precede retirement.

Both arms recorded 6,087 owner identity checks, 2,003 memo lookups, 1,002 file observations, zero observation upserts, 82 state changes and 83 successful memo batches per measured pass. The 18 walk transactions include root, directory and 16 cached groups. The remaining transactions cover stamp verification (16), retirement cursor (15), application cursor (17), coverage (16) and cleanup (1). SQLite total_changes deltas count logical row changes, including cleanup. They cannot measure bytes written, page traffic or sync latency.

The 64 cursor-only transactions together took a median 16.72 ms on A, including transaction work and the in-transaction checkpoint. Even that entire interval is about 1.2% of median wall. The walk transaction interval includes live file observation and identity work. Treating its full duration as write cost would overstate the opportunity. Extending the four-page interval would increase crash replay beyond the [documented bound](obsidian-pilot.md) and could lose useful progress on a pause.

## Paired DEV screen

Node 22.24.0 at `/runtime/node`, SQLite 3.54.1. Use [corpus(t)](../../tests/support/copied-corpus.mjs) and the [1,002-source recipe](cqrs-poc-256.md#baseline-and-screen). Verified the sorted filename and content digest manifest SHA-256 `19f5fde988bcbfee91d0baea22b774d1f139f2759921058c846ff5db82a9fab4`. Build once, reuse one index, process, token and adapters. Warm A then B once, then alternate AB, BA three times without cache eviction. Use the [prior screen](reconcile-performance-256.md#paired-dev-measurements) of consistent improvement above 15% or material absolute savings beyond baseline variation with exact results and safety checks.

Load separate tooling graphs with Node registerHooks and URL suffixes, sharing core. Remove hooks before timing. A uses the original logic. B changes only the in-memory copy of copied-discovery.mjs. Keep observed candidates queued until their page resolves identities. Fetch the next checked file strictly after the previous path key. Replace each observed file's delete and insert with a guarded update of kind, revision, UUID and proof matching file kind, path and stamp. Require exactly one changed row. Keep exclusions, membership checks, transaction boundaries and live sweeps. Also return immediately from verifyPages when already ready. A first scratch attempt still selected the first queued file and failed closed on the second promotion. Corrected the cursor before collecting pairs.

Time from writer call through return with performance.now and process.cpuUsage. Phase boundaries follow owner open, discovery including publication, reconciliation including final fences and memo retirement. Total includes closing resources. Time each memo transaction around transaction(db, work) with total_changes sampled outside that interval. Both arms use identical instrumentation without filesystem mocks or profiling. Compare complete receipts, unchanged count, token, source and evidence rows ordered by rowid and ordered verified replies outside the timer. All matched, including Markdown, boolean Properties, PDF and DOCX queries. Only the initial PDF and DOCX extractions ran.

| Pair   |   A wall / CPU ms |   B wall / CPU ms | A / B discovery ms | A / B reconcile ms |
| ------ | ----------------: | ----------------: | -----------------: | -----------------: |
| 1      | 1414.17 / 1520.68 | 1395.33 / 1509.54 |    765.12 / 747.20 |    546.96 / 553.93 |
| 2      | 1419.95 / 1525.05 | 1433.77 / 1480.46 |    777.23 / 767.92 |    550.15 / 579.89 |
| 3      | 1431.65 / 1525.49 | 1432.01 / 1519.31 |    769.94 / 755.03 |    562.27 / 575.89 |
| 4      | 1406.23 / 1543.79 | 1371.12 / 1490.91 |    764.59 / 733.79 |    551.89 / 543.61 |
| 5      | 1438.75 / 1487.47 | 1420.09 / 1463.64 |    775.50 / 770.15 |    569.11 / 562.35 |
| 6      | 1433.15 / 1503.47 | 1451.76 / 1499.72 |    759.83 / 761.83 |    584.31 / 601.41 |
| Median | 1425.80 / 1522.87 | 1426.05 / 1495.32 |    767.53 / 758.43 |    557.08 / 569.12 |

Median owner open was 91.92/89.46 ms and retirement 1.29/1.37 ms. Walk transaction time fell from 321.25 to 296.68 ms, while cursor-only time was 16.72/16.83 ms. Total logical changes fell from 4,095 to 3,093. Median discovery saved 9.10 ms within the 17.40 ms baseline range. Wall improved in three of six pairs and the median rose 0.25 ms against a 32.52 ms baseline range. The extra cursor and update logic fails the screen.

## Restart and authority checks

On a one-note fixture, pause at preliminary publication verification and reopen the same ready walk. Count memo COMMIT calls from verifyPages. The scratch assertion of zero failed on A (one commit) and passed on B with identical coverage. The conditional state upsert already avoids a row change there. A fresh warm pass never reaches this retry shortcut.

Both arms passed 42 focused tests each. B used the same scratch transformation via a Node preload. Tests covered cached rollback, restored-mtime replacement, changed prefixes, missing queued children, pressure and rotation recovery, revoked grants, lease identity, damaged walk and digest proofs, peer commits and publication rollback.

```sh
node --test --experimental-test-isolation=none --test-name-pattern='copied (restart|initial proof|completion|publication|preliminary|rotation|grant|discovery|application|proof|coordinate|corpus publishes)|fresh copied discovery|warm mixed discovery|cached groups|restored mtime replacement|restricted lease refuses|discovery checkpoint refuses|restricted coverage refuses|restricted .*staging rolls back|guarded candidate ranking|cancel, revoked grant|copied PDF rolls back|selected binary refresh' tests/copied-corpus{,-restart}.test.mjs tests/restricted-{lease,practical-discovery,practical-staging}.test.mjs tests/practical-named-mixed.test.mjs
```

## Read-only handoff screen

A separate synthetic guard used openRestrictedWorkerReader with full admission, physical index checks and the current token. Stream visitRestrictedPracticalInventory without a memo into a digest of kind, path, complete stamp, live revision and catalogue UUID. Require exactly 1,002 admitted originals and reject exclusions or oversized files in this probe. Check the authority and physical stamp again, then close the reader. The digest stays in the same process. No discovery memo writes or disclosure occur in this pass. Reader SQLite can use TEMP and WAL sidecars.

After ordinary writer acquisition and proof, compare the token and validationSnapshot, repeat the live scan with writer checkpoints, compare the digest and recheck the snapshot before invoking normal discovery. The stable case returned all unchanged. Separate interventions rejected an edited original, added file, removed file and peer generation increment before normal discovery. One diagnostic measured 581.62 ms for the read-only pass and 413.10 ms for the additional writer guard, excluding ordinary writer admission and discovery. This tests a rejection condition on a flat fixture. It supplies no trusted cross-process handoff, restartable walk or evidence for skipping the required live sweeps. A changed snapshot, missing proof or mismatched membership requires fresh admission and observation.

## Next bounded measurement

Under separate host authorization, use the existing PREPROD installation and collect paired warm launches and cold restarts through the first verified counted query. Time retirement, worker startup, admission, live discovery, reconciliation, publication, reader rebind and query separately. Record aggregate counts, elapsed time, CPU and form availability without corpus content. Compare with the [reader measurements](reader-initialization-256.md). If live checks dominate, measure descriptor traversal and repeated memo lookup costs on the same synthetic fixture before proposing any change. If the unavailable interval dominates, use the [logical CQRS study](cqrs-poc-256.md) to scope a separate ADR proposal with exact independent safety and benefit review.

Require ≤5 s warm, ≤10 s cold and responsive verified search during reconciliation on the existing pilot. A 10 s warm fallback requires measured evidence and a recorded owner decision. This DEV screen provides no host qualification.
