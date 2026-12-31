# Fresh copied reader initialization (#256, #253)

The dense PDF fixture spent most of reader initialization validating binary
evidence. Returning four bounded columns as SQLite arrays during that proof
saved **50.44 ms of 278.98 ms** at the median through the first verified
counted documents query. All nine pairs improved on this fixture. The
1,000-note control showed no material gain. Keep the narrower projection
for the shared v8 proof. Actual initialization and reconciliation remain
open acceptance work.

## Scope and evidence

The owner’s 31 December 2026 request prioritizes eliminating initialization
delay, then safe CQRS and warm reconciliation within five seconds. A ten-second
fallback requires new evidence and a recorded decision. This direct Codex
author dispatch covers CAP-01/02/08 and AC-01/02/08 on supplied base
`038360f9ceca7ee8c4222841e82c5415a9a9669e`. The isolated DEV workspace has an empty
Git marker. Fourteen sampled input blobs, including the changed files,
reader, proof, authority and fixture inputs, matched GitHub at that base.
Full checkout identity, model effort and included capacity verification
belong to the runner. No changes to the #265 ledger.

The [installed observation](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8242644510)
after normal sidebar retirement and rebind recorded 0.214 s for the reader/form
and 11,278.1 ms for an immediate counted documents query with five verified
hits, without a writer or reconciliation. The reader window included startup
and later observation. Its 12.03 CPU seconds, 1,130,233,971 logical read bytes,
zero physical read bytes and 23,420,928 write bytes cannot be assigned to
one query or establish canonical writes.

The [delayed first query](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8241480918)
took 296.2 ms after 119.9 s during harness correction. The
[warm pair](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8241372295)
took 468.7/276.4 ms for counted fragments/documents. These observations
motivate measuring the entire immediate path. The earlier #265 PREPROD
warm/cold reconciliation took 27.516/53.336 s, first queries took
10.618/17.037 s and active search was unavailable. The synthetic coordinate
saving did not materially shorten the whole writer operation.

## Where the reader works

The [channel](../../tools/internal/markdown-read-channel.mjs) binds the
[copied reader](../../tools/internal/candidate-named-mixed.mjs).
[Restricted open](../../tools/internal/restricted-owner.mjs) checks the
grant and stamps, loads the temporary identity proof and binds the owner
to one connection. [Named reads](../../core/named-sources.mjs) require an
initial guarded snapshot before returning the view. Each guarded read checks
format and data version. A new version requires layout and complete evidence
and identity validation. The outer version fence and owner checks still
reject intervening changes.

A separate instrumented baseline used synchronous phase timers around the
existing functions, with process CPU and Linux /proc/self/io rchar deltas.
One fresh open per fixture, wall/CPU ms and logical bytes below. Nested
phases overlap. The identity projection and catalogue load had wall-only
timers. The counters include measurement reads and unrelated process work.

| Phase                                             | 1,000 notes            | 1,024 PDF units      | 24,000 PDF units         |
| ------------------------------------------------- | ---------------------- | -------------------- | ------------------------ |
| Reader open                                       | 102.26/129.24 · 880392 | 47.87/69.70 · 386260 | 257.53/300.38 · 20792558 |
| Catalogue load, wall                              | 24.73                  | 5.41                 | 5.13                     |
| Layout                                            | 0.65/0.64 · 1540       | 0.65/0.64 · 1540     | 0.68/1.67 · 1542         |
| Evidence metadata including Markdown pages        | 19.61/19.60 · 192848   | 4.47/7.04 · 217424   | 31.33/34.20 · 4104534    |
| Practical proof including binary metadata and PDF | 31.54/35.60 · 560      | 21.46/27.15 · 57904  | 208.16/236.60 · 16577082 |
| Binary metadata                                   | 0.65/0.64 · 112        | 0.94/0.93 · 112      | 19.00/20.35 · 4001906    |
| PDF validation including row retrieval            | 0.58/0.57 · 112        | 13.72/18.04 · 57456  | 183.07/210.15 · 12480626 |
| Identity projection, wall                         | 9.40                   | 2.79                 | 1.65                     |
| First verified query                              | 211.69/246.60 · 493441 | 41.01/44.42 · 89976  | 40.14/45.99 · 135030     |
| Guarded rank including counts                     | 200.46/223.99 · 230880 | 33.70/34.66 · 54128  | 30.67/31.54 · 99186      |

The dense PDF path consumed 71% of open wall time. The note-heavy path
spent most of its combined time in the query. The [storage audit](storage-performance-256.md)
already rejected a rowid-first plan. Here the [binary proof](../../core/storage/practical-proof.mjs)
checks physical types, lengths, profile and null Markdown coordinates before
reading any binary unit. The old projection then materialized seven named
fields even though only unit, locator, label and excerpt enter binary validation.

[Scale reads](../../core/storage/scale-reads.mjs) now prepare a proof-only
statement on first binary use. It returns those four fields in decoder order
with Node’s existing setReturnArrays. The same bounded BLOB expressions and
decoder serve named reads and proof. This costs one additional statement per
binary proof binding. It preserves source and rowid order, descriptor limits,
budget checks, the small-source threshold, streaming and cancellation.
Fatal decoding, canonical locator serialization, terminal totals and DOCX
validation still apply to every row. The same proof owner serves writer
validation including publication. No separate writer optimization or proof
reuse across snapshots is introduced.

Reuse the repository’s Apache-2.0 code and fixtures and public-domain SQLite
through Node 22.24.0 with SQLite 3.54.1. The /runtime/node SHA-256 was
`72e21d4997cdf1d1b4046a02d2d8556a5efae6d1d734d077674bc6b1e83a117e`.
The original and candidate scale-reads.mjs SHA-256 values were respectively
`06c6ac844138a3c5282ec57a7ee0c5f26b738a8e1dea69da1b07806f5d437a55`
and `ba6d6d020b2a4d1f9c25644862b7dc86564ecca3f60f1414821193a9ec61929a`.

## Paired DEV measurements

Use [corpus(t)](../../tests/support/copied-corpus.mjs) and the
[accepted fixture](cqrs-poc-256.md#baseline-and-screen). Build once per
shape with run(), reuse its returned token and index, then open and close
a fresh reader per arm. The 1,000-note fixture includes five PDF and 20 DOCX
units. The dense shapes use 128 plain WARMTEST notes, the same DOCX and
the [dense PDF producer](../../tests/copied-corpus.test.mjs#L104). The
24,000-unit extension repeats the same first anchor with successive IDs
and line locators. This stresses proof work with synthetic wire evidence,
without claiming native extraction fidelity for those repeated units.

The sorted filename and original SHA-256 pairs serialized with JSON.stringify
hashed to `19f5fde988bcbfee91d0baea22b774d1f139f2759921058c846ff5db82a9fab4`
for 1,000 notes and `413b109f47fc806b6d458798f064784e683a97324bd43bd8506746b02296a5b6`
for both dense shapes. The JSON unit arrays hashed to
`840f8b467f69a6a43e78c4096d558f29071a18c030e0c9c64f8ef87a79ada137`
and `65daa4c87d19283919d86710c84859373c02edf6b68acefbfeba05a159fa0480`
respectively.

The sandbox refused a separate Node subprocess with EPERM. Use one process
per shape, alternating AB and BA with separate module URL suffixes via
node:module registerHooks. A loads the saved base scale-reads.mjs and
practical-proof.mjs, B loads the candidate. Deregister before timing.
Use the same parent authority and presentation implementations for both.
The temporary driver SHA-256 was
`149b76f567c1ba5ed5346bf18cc3d8d9a1b0f074966960ddcbe7eca683ce2088`.
No OS cache eviction, phase wrappers or discarded first pair. Sample
performance.now(), process.cpuUsage() and rchar at each boundary.
CPU sums user and system. Total is separately timed and includes the
intermediate samples. Parent setup, module loading, closure and test
assertions are outside the timed interval.

```js
const parent = await bindRestrictedAuthorityAsync(root, token, COPIED_CORPUS_PROFILE);
await parent.verifyAsync();
const start = now();
const { reader } = copiedCorpusReader(root, token);
const open = elapsed(start);
const query = now();
await parent.verifyAsync();
const result = presentPractical(
  reader.search(
    {
      term: "WARMTEST",
      predicate: null,
      limit: 5,
      selection: { kind: "sources", offset: 0, count: true },
    },
    "verified",
    true,
  ),
);
await parent.verifyHits(result.hits);
const first = elapsed(query);
const total = elapsed(start);
reader.close();
parent.close();
```

Every arm returned five hits and the expected 1,000 or 128 documents.
Deep equality against the first A covered the entire ordered presented
reply including locators, revisions, stamps, counts and withholding.
In a separate read-only transaction on the 24,000-unit shape, compare
the ordered arrays from proofRows followed by evidence and practicalUnit
against rows followed by practicalUnit. Deep equality passed for all
24,000 PDF and 20 DOCX units. SHA-256 of the respective JSON.stringify
outputs after validation was
`4718c3fb4460f78f340f032a1495fd0ebe89381a45cdd617e63750e220178256`
and `c3afa6f1b1de5574020ab032c1dc41540975dc75f5dc3678c9d5b6d8c5c156ef`.

Each table cell gives A → B in wall/CPU ms. Pair labels show execution order.

### 24,000 PDF units

| Pair | Open                          | First query               | Combined                      |
| ---- | ----------------------------- | ------------------------- | ----------------------------- |
| 1 AB | 266.55/311.11 → 222.44/267.93 | 41.04/46.52 → 45.25/53.13 | 307.69/357.75 → 267.77/321.15 |
| 2 BA | 246.96/274.26 → 198.59/225.32 | 37.02/46.88 → 43.62/80.35 | 284.04/321.21 → 242.28/305.75 |
| 3 AB | 242.38/259.19 → 201.30/213.36 | 32.46/32.95 → 34.58/37.57 | 274.89/292.21 → 235.94/250.99 |
| 4 BA | 236.10/246.84 → 194.34/208.06 | 42.82/77.95 → 32.67/37.86 | 278.98/324.87 → 227.07/246.00 |
| 5 AB | 251.66/286.20 → 194.47/222.71 | 32.05/34.67 → 34.02/38.73 | 283.77/320.94 → 228.54/261.52 |
| 6 BA | 239.53/254.80 → 188.29/202.74 | 31.30/32.24 → 30.51/30.21 | 270.89/287.11 → 218.85/233.02 |
| 7 AB | 234.10/242.10 → 218.95/255.06 | 44.93/78.92 → 31.08/34.43 | 279.09/321.10 → 250.09/289.56 |
| 8 BA | 241.75/270.92 → 190.09/200.56 | 31.66/31.43 → 33.89/39.66 | 273.47/302.43 → 224.03/240.29 |
| 9 AB | 242.39/251.49 → 195.78/206.33 | 30.28/31.41 → 30.05/31.14 | 272.73/282.96 → 225.89/237.53 |

Median open fell from 242.38/259.19 to 195.78/213.36 ms. First query
moved from 32.46/34.67 to 33.89/37.86 ms. Combined medians fell from
278.98/320.94 to 228.54/250.99 ms, a reduction of 18.08% wall and
21.80% CPU. Every B wall time was below the fastest A. The 50.44 ms
median wall saving exceeded the 36.80 ms A range. CPU ranges overlapped
but every paired CPU total improved. Median combined rchar moved from
20,921,939 to 20,856,403 bytes. The small read difference and unchanged
ordered SQL support a materialization gain. These counters do not isolate
allocator costs or physical I/O.

### 1,024 PDF units

| Pair | Open                      | First query               | Combined                    |
| ---- | ------------------------- | ------------------------- | --------------------------- |
| 1 AB | 45.61/70.19 → 40.31/64.54 | 41.31/44.16 → 38.87/43.96 | 87.02/114.47 → 79.25/108.58 |
| 2 BA | 30.64/43.26 → 27.87/37.96 | 33.35/42.34 → 35.15/49.57 | 64.06/85.68 → 63.09/87.61   |
| 3 AB | 30.43/40.99 → 27.15/37.48 | 34.95/36.96 → 31.98/33.03 | 65.44/78.01 → 59.19/70.58   |
| 4 BA | 26.92/30.99 → 25.06/29.49 | 30.93/36.50 → 31.49/37.05 | 57.90/67.55 → 56.61/66.61   |
| 5 AB | 26.05/27.40 → 24.23/26.25 | 31.05/34.54 → 30.61/34.99 | 57.16/62.01 → 54.89/61.31   |
| 6 BA | 26.99/37.66 → 23.94/31.45 | 38.58/39.17 → 30.47/31.66 | 65.63/76.91 → 54.47/63.19   |
| 7 AB | 37.90/40.22 → 23.83/25.00 | 31.15/35.69 → 30.46/34.85 | 69.11/75.98 → 54.34/59.92   |
| 8 BA | 25.78/26.37 → 23.65/23.61 | 31.29/32.11 → 30.65/31.39 | 57.13/58.54 → 54.34/55.05   |
| 9 AB | 26.59/26.59 → 24.32/24.30 | 32.67/35.01 → 30.60/32.48 | 59.32/61.66 → 54.98/56.84   |

Combined medians moved from 64.06/75.98 to 54.98/63.19 ms. The 9.08 ms
wall saving was within the 29.89 ms A range. This smaller fixture alone
would not justify selection.

### 1,000 notes

| Pair | Open                          | First query                   | Combined                      |
| ---- | ----------------------------- | ----------------------------- | ----------------------------- |
| 1 AB | 111.01/141.37 → 108.02/141.93 | 222.76/259.80 → 220.99/258.88 | 333.88/401.29 → 329.09/400.91 |
| 2 BA | 100.18/121.31 → 92.10/114.44  | 214.65/242.91 → 206.96/230.85 | 314.89/364.31 → 299.12/345.35 |
| 3 AB | 81.45/83.21 → 94.42/97.40     | 205.93/292.95 → 205.01/293.09 | 287.44/376.23 → 299.48/390.56 |
| 4 BA | 87.71/99.72 → 82.79/95.24     | 218.07/294.88 → 204.67/235.62 | 305.85/394.69 → 287.52/330.93 |
| 5 AB | 87.77/113.73 → 90.13/112.45   | 193.20/213.96 → 199.15/220.03 | 281.03/327.76 → 289.34/332.55 |
| 6 BA | 81.86/81.85 → 85.39/86.99     | 193.12/196.75 → 188.98/191.56 | 275.05/278.66 → 274.44/278.61 |
| 7 AB | 84.66/91.26 → 86.05/104.21    | 203.95/232.32 → 214.24/232.00 | 288.68/323.66 → 300.35/336.28 |
| 8 BA | 84.32/86.03 → 81.48/83.00     | 192.47/196.29 → 187.59/191.03 | 276.85/282.39 → 269.13/274.10 |
| 9 AB | 80.82/86.66 → 84.15/89.95     | 197.86/203.00 → 205.85/243.57 | 278.74/289.73 → 290.06/333.60 |

Combined medians moved from 287.44/327.76 to 290.06/333.60 ms.
The 2.62 ms wall increase falls within the 58.83 ms A range. No benefit
is established for this workload.

## Adverse checks and limits

The dense test now corrupts the final streamed PDF body with invalid UTF-8
while retaining SQLite TEXT and byte length. A temporary module hook
replacing the bad byte with the original ASCII C in the array decoder made
the test fail with a missing exception (RED). With the unmodified candidate
both fresh reader and writer admission reject the corruption (GREEN).
Existing peer tests reject malformed binary locators and terminal metadata,
revalidate after peer changes and recover after repair. Publication tests
reject changed revision and membership without replacing the catalogue.
The focused run also covered interrupted proof, signed rowid endpoints,
provisional rollback, stale originals, schema/FTS changes and selected
binary identity.

```sh
/runtime/node --test --experimental-test-isolation=none --test-name-pattern='peer binary evidence|v8 PDF sink|v8 identity|v8 round-trips|unchanged mixed searches|v8 refuses peer|v8 refuses noncanonical|dense PDF proof|dense evidence admission|evidence range proof|copied publication rejects|copied corpus publishes|copied PDF rolls back|selected binary refresh|copied channel denies|restored mtime replacement' tests/practical-mixed.test.mjs tests/copied-corpus.test.mjs tests/markdown-read-channel.test.mjs tests/copied-corpus-restart.test.mjs
```

20 passed. A separate baseline selection including the fixed portable
framing case returned 18 passed and one failure. The failure detail was
truncated. The portable case was excluded from the final direct-reader
selection and remains unverified here. The earlier [CQRS experiment](cqrs-poc-256.md)
also lacked a successful framed exchange. This slice measures the direct
guarded path without IPC, host rendering, process launch, cold storage or
installed resource qualification.

Keep reader retirement and the current publication barrier. After independent
review, protected merge and post-merge CI, qualify actual immediate reader
and first verified search on the existing PREPROD copy. Then use new evidence
for safe no-write discovery overlap and writer reconciliation. Any disclosure
change needs separate approved architecture and exact acceptance. Both issues
remain open.
