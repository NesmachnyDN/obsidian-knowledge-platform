# PERF-DB-01 (#256) | v8 binary proof and ordered reads

Owner-directed author slice for CAP-01/02/08 and AC-01/02/08. The supplied
base is `58bbc5de08b742036d9d1f5e5f46074d96e1e294`. The workspace has an
empty Git marker. Commit identity and cleanliness could not be verified
locally. Input SHA-256 values for the measured readers follow.

| File under core/storage | SHA-256                                                          |
| ----------------------- | ---------------------------------------------------------------- |
| scale-reads.mjs         | 06c6ac844138a3c5282ec57a7ee0c5f26b738a8e1dea69da1b07806f5d437a55 |
| practical-proof.mjs     | 22038d59b6476c6ccaa1717be9a027b2d2c9383b10c4522a42c50fd04d4801fd |

Direct Codex author session, isolated DEV memory database, supplied audit
aggregates and synthetic inputs only. Model effort and included capacity
verification belong to the dispatch record and were unavailable here.
Reuse the repository's Apache-2.0 readers and existing Node SQLite runtime
with public-domain SQLite. The experiment requires no new dependency.

## Storage and authority

Owner-supplied read-only PREPROD audits 8224979159 and 8225050978 reported
unchanged file stamps. The [v8 policy](../../core/storage/schema/README.md)
uses [0007-index.sql](../../core/storage/schema/0007-index.sql) with user
version 8 and three registered contracts. The older v5/v6 formats and
v7 Markdown candidate have separate identities. The following combines
reported sizes with source DDL. Installed package hash, full live PRAGMA
output and installed runtime build were unavailable for independent comparison.

| Object                      | Reported size or population         | Role and decision                                                                                                                                                               |
| --------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mixed index                 | 356,573,184 bytes                   | Keep one canonical extraction and lexical retrieval authority. Preserve costly evidence and provenance across any owned rebuild.                                                |
| extraction_profile          | Three contracts by policy           | Text primary key and contract constrain source admission. Keep registry and key.                                                                                                |
| source                      | 4,905 rows, about 7.21 MB           | Keep indexed identity, path, revision, generation, scope, profile, outcome, byte count and JSON detail including Properties. The authoritative UUID catalogue survives rebuild. |
| evidence                    | 986,059 rows, 251,109,376 bytes     | Keep original unit, locator and body. PDF 775,170, DOCX 28,040, Markdown 182,849. The table occupies about 70% of the file.                                                     |
| evidence(source, unit)      | 58,556,416 bytes                    | Keep uniqueness, source lookup and FK cascade support. About 16% of the file.                                                                                                   |
| lexical and FTS5 shadows    | 38,440,960 bytes (four shadows)     | Keep derived postings and insert/delete synchronization. Repair from canonical evidence.                                                                                        |
| restricted-discovery.sqlite | 5,734,400 bytes, 4,905 observations | Keep separate restartable digest hints. No remaining walk, progress or validation state after retirement.                                                                       |
| Lease store                 | 8,192 bytes                         | Keep separate grant coordination.                                                                                                                                               |

The ordinary v8 source, extraction_profile and evidence tables use rowids; lexical_config and lexical_idx are WITHOUT ROWID shadow tables. Evidence aliases its integer primary key to
rowid. Source and unit are required text, with a cascading source FK.
The shape CHECK requires either Markdown offsets and line or a binary
locator with null offsets and line. Source profile references the registry.
The source ID primary key and unique path key support observed identity
and path searches. The source/unit key also supports exact unit selection
and bounded source counts. These ordinary keys use ascending BINARY
ordering by default. Profile and outcome each had three distinct values
and scope one. These counts give no frequency distribution or evidence
for adding an index. Measured ordinary key allocations: source ID 233,472 bytes; unique path 946,176 bytes; source/unit 58,556,416 bytes; profile PK 4,096 bytes. Distinct evidence source prefixes: 4,456. Aggregate pages, payload and unused bytes are available: evidence 61,306 pages, 232,987,319 payload bytes and 10,265,340 unused bytes; source/unit index 14,296 pages, 48,345,584 payload bytes and 7,081,107 unused bytes. These are aggregate allocations/utilization indicators, not distributions of per-page fill or index write costs. Prefix skew, null fractions, planner statistics and sidecar sizes remain unmeasured.

[Discovery](../../tools/internal/restricted-discovery.mjs) stores a strict
WITHOUT ROWID observation keyed by path. Its stamp includes device, inode,
mode, links, size and nanosecond modification and change times. The proof
binds the discovery binding, path, stamp and revision. Path and revision
overlap indexed metadata. Walk and observation changes share a local commit.
A restart cursor selects work and cannot certify membership. Independent
file commits require live reconciliation after interruption. Consolidation
would couple hint retirement and recovery to the canonical writer. The
reported size and timings give no measured benefit for that change.

## Query decisions

| Path                | Evidence and disposition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Metadata validation | 64 sampled physical rowid windows, 16,129 rows. Three baseline repetitions (separate Markdown and binary predicates): 24.804, 26.513, 23.879 ms; fused predicate: 23.949, 26.903, 23.465 ms. Zero invalid baseline pages and zero disposition mismatches, not compared field values. Fused plan retains Markdown predecessor lookup. Page enumeration, binary JS validation and full integrity proof excluded. Reject fusion.                                                                                                                                                            |
| Binary proof        | Profile quantile sample: 12 DOCX (3,444 rows, 313,430 bytes, 1–1,533 units) and 12 PDF (44,279 rows, 2,181,457 bytes, 2–27,351 units), total 47,723 rows and 2,494,887 body bytes. Existing ordered projection: 199.360, 191.976, 198.704 ms; rowid-first: 205.198, 178.844, 174.488 ms. Identical order and values across all 24 sources; no fingerprint algorithm is established. Median reduction 9.996% (198.704 to 178.844 ms); medians outside each other’s ranges, ranges overlap and candidate repetition 1 was slower. Targeted projection only, not full proof or host timing. |
| Properties          | JSON scan over source detail. Keep predicates pending measured selectivity and cost.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| FTS                 | MATCH joins evidence by rowid and source by ID. Sorting by BM25, source ID and unit preserves ties. Keep ranking. Neither the sort nor the JSON scan has measured causal attribution.                                                                                                                                                                                                                                                                                                                                                                                                    |

The [proof](../../core/storage/practical-proof.mjs) first checks physical
types and lengths in bounded rowid pages. The [reader](../../core/storage/scale-reads.mjs)
then checks source totals before ordered retrieval. The authenticated PREPROD comparison 8225050978 reported the following plan pair: baseline — SEARCH evidence USING INDEX sqlite_autoindex_evidence_1 (source=?), USE TEMP B-TREE FOR ORDER BY; rowid-first — SEARCH evidence USING INTEGER PRIMARY KEY (rowid=?), LIST SUBQUERY 1, SEARCH evidence USING COVERING INDEX sqlite_autoindex_evidence_1 (source=?), USE TEMP B-TREE FOR ORDER BY. Both retain explicit ordering; the second has a covering inner search and PK outer retrieval. The original synthetic run independently emitted the same plans (record below).

The decision threshold set before timing was a median reduction of at
least 15%, exceeding the baseline range relative to its median, with no
slower paired run. This conservative screen reflects the overlapping
PREPROD samples and the cost of changing shared retrieval.

| Warm synthetic pass | Existing ms | Rowid-first ms |
| ------------------- | ----------: | -------------: |
| 1                   |     365.351 |        340.190 |
| 2                   |     357.638 |        339.533 |
| 3                   |     333.028 |        353.674 |
| 4                   |     343.167 |        339.208 |
| Median              |     350.403 |        339.862 |

The 3.0% reduction falls below the 9.2% baseline range. Pass 3 regressed.
Reject rowid-first. Keep the existing proof, bounds, fatal decoding,
canonical locator and terminal checks, transaction and authority fences.
No runtime change, migration or rollback is required.

## Reproduction and limits

Run the following from the repository root with Node 22.24.0 and SQLite
3.54.1. The memory fixture uses the v8 table layout, one synthetic profile
and default temp_store 0. Its input SHA-256 is
`56b9e64a2f2e53d8fa248006951b4ef2e7a48962cf97d213bab20f351c698ac4`.
Each pass covers 24 sources of 2,000 rows each, 2,496,000 excerpt bytes.
An untimed ordered field comparison warms both queries. Alternate execution
order. Wall time includes budget SQL, streaming, decoding, PDF unit checks
and byte counting. The fixture uses contiguous rowids and uniform excerpts.
It excludes admission, terminal verification, digest, peer commits and disk
I/O. It cannot establish adversarial equivalence or installed performance. Unlike production proofRows, which uses descriptor.maxUnits + 1 and materializes small sources, this controlled projection comparison fixes a 2,001-row limit and always streams.

Original synthetic run record (existing R1 author command item_44, event line 88, successful exit): command SHA-256 e2ff48a5bef0181d4a41d77caddbb62a1ecac0c27568d57682aaf0e1e1f8e3f8; authenticated event SHA-256 63b5baec227cad445635c4646a232e9a864b6fddb0e2b544780e9d99a268505e. The command implements the displayed script; formatting only differs. Author session Node version was logged as v22.24.0, paired SQLite version 3.54.1 verified on the identical pinned runtime binary during R2; the original benchmark stdout did not separately print the SQLite version. Author log records the reader SHA-256 values in the opening table; the coordinator recomputed them from exact accepted Git blobs and current identical candidate files (not the 40-digit Git blob IDs in the PREPROD aggregate). Original stdout (order of indices, then timings in ms): fixture SHA-256 56b9e64a2f2e53d8fa248006951b4ef2e7a48962cf97d213bab20f351c698ac4; temp_store 0; baseline and rowid-first plans as above; [0,1] 365.351, 340.190; [1,0] 339.533, 357.638; [0,1] 333.028, 353.674; [1,0] 339.208, 343.167. No timing rerun.

```js
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { bindScaleReads } from "./core/storage/scale-reads.mjs";
import { practicalUnit } from "./core/storage/practical-proof.mjs";

const db = new DatabaseSync(":memory:");
db.exec(readFileSync("core/storage/schema/0007-index.sql", "utf8"));
db.exec("PRAGMA foreign_keys=ON; BEGIN; INSERT INTO extraction_profile VALUES('pdf','test')");
const ids = Array.from({ length: 24 }, (_, i) => String(i).padStart(36, "0"));
const insert = db.prepare("INSERT INTO evidence(source,unit,locator,body) VALUES(?,?,?,?)");
const hash = createHash("sha256");
for (const id of ids) {
  db.prepare("INSERT INTO source VALUES(?,?,?,?,?,?,?,?,?)").run(
    id,
    id,
    "r",
    "public",
    "g",
    1000000,
    "partial",
    "{}",
    "pdf",
  );
  for (let line = 1; line <= 2000; line++) {
    const row = [
      id,
      "p1l" + line,
      JSON.stringify({
        kind: "pdf-page",
        page: 1,
        line,
        startWord: 0,
        endWord: 1,
        box: [0, 0, 1, 1],
      }),
      "x".repeat(52),
    ];
    hash.update(JSON.stringify(row));
    insert.run(...row);
  }
}
db.exec("COMMIT");
console.log(hash.digest("hex"), db.prepare("PRAGMA temp_store").get());
const reads = bindScaleReads(db, true);
const sql = readFileSync("core/storage/scale-reads.mjs", "utf8");
const fields = sql.split("const fields = mixed")[1].split("`")[1];
const { boundedText } = await import("./core/storage/scale-reads.mjs");
const { DOCX_STORAGE_BYTES } = await import("./core/docx-scale-evidence.mjs");
const projection = fields
  .replace(/\$\{boundedText\("(\w+)", DOCX_STORAGE_BYTES\.\w+\)\}/g, (_, name) =>
    boundedText(name, DOCX_STORAGE_BYTES[name]),
  )
  .replace("${DOCX_STORAGE_BYTES.body}", DOCX_STORAGE_BYTES.body);
const order = "SELECT rowid FROM evidence WHERE source=? ORDER BY rowid LIMIT ?";
const queries = ["source=? ORDER BY rowid LIMIT ?", "rowid IN (" + order + ") ORDER BY rowid"].map(
  (where) => {
    const query = "SELECT " + projection + " FROM evidence WHERE " + where;
    console.log(
      db
        .prepare("EXPLAIN QUERY PLAN " + query)
        .all(ids[0], 2001)
        .map((r) => r.detail),
    );
    return db.prepare(query);
  },
);
const budget = db.prepare(
  "SELECT count(*) AS units, coalesce(sum(octet_length(body)),0) AS bytes FROM (SELECT body FROM evidence WHERE source=? LIMIT ?)",
);
for (const id of ids) {
  assert.deepEqual(queries[0].all(id, 2001), queries[1].all(id, 2001));
}
function run(index) {
  const start = performance.now();
  let count = 0;
  for (const id of ids) {
    const totals = budget.get(id, 2001);
    assert.equal(totals.units, 2000);
    assert.equal(totals.bytes, 104000);
    for (const row of queries[index].iterate(id, 2001)) {
      const unit = practicalUnit(reads.evidence(row), "pdf");
      count += Buffer.byteLength(unit.excerpt);
    }
  }
  assert.equal(count, 2496000);
  return (performance.now() - start).toFixed(3);
}
for (const pair of [
  [0, 1],
  [1, 0],
  [0, 1],
  [1, 0],
]) {
  console.log(pair, pair.map(run));
}
db.close();
```

## Directory commits for #256 and #253

[31 December 2026 author scope](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8251136741)
under ADR-0003 and CAP/AC-01, 02 and 08. The supplied, host-verified base
is `8a5ad4018d488a3eb98177a341fce3a3a62547a0`. The isolated Codex
author session used Node 22.24.0 and disposable synthetic inputs. The
supervising dispatch owns model, effort and included capacity verification.
The [#269 pilot evidence](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8250944188)
remains separate.

The existing Apache-2.0 discovery spool and copied-corpus fixtures reuse
the public-domain SQLite transaction and savepoint support in Node.
The private walk commits up to 16 directories together. It stops starting
new scans once it reaches 64 raw entries, including exclusions. The last
indivisible scan can cross that threshold. A hard interruption can replay
one group, with at most 15 completed directories and 63 entries preceding
the last scan. On cooperative expiry the savepoint discards the partial
directory and its provisional counters. The transaction persists the sealed
prefix and exact stalled path together. Repeated expiry on that path reports
`discovery-window-pressure`. The existing admission and live verification
checks still govern publication and disclosure.

The warm regression in `tests/copied-corpus-restart.test.mjs` counted
successful private SQLite commits containing directory completion rows.
The fixture contained 128 sibling directories with one Markdown file each
plus the root. Both runs preserved the initial token, coverage, paths,
UUIDs, revisions and generations across unchanged reconciliation.

| Synthetic run                     | Sealed directories | Directory commits | All private commits |
| --------------------------------- | -----------------: | ----------------: | ------------------: |
| Accepted source, threshold failed |                129 |               129 |                 144 |
| Candidate, threshold passed       |                129 |                 9 |                  24 |

The reduction was 93.0% for directory commits against a 50% minimum.
The root committed alone, followed by eight groups of 16. The separate
130-source mixed fixture recorded 17 private commits and 16 state changes
without re-extraction. The 23 focused checks passed, including raw entry
accounting, partial rollback, repeated expiry, simulated interruption before
commit, restart, mutations, revocation and stale evidence withholding.
The interruption test injects an exception at the SQLite commit boundary.
These counts measure transaction frequency. Physical bytes and installed
latency require separate evidence. Recovery uses the existing private walk
and lease. Source rollback follows ADR-0003 after confirmed retirement.

## Open work

#262 source closure/post-CI 52762586890 PASS, but actual installed PREPROD timing remains HOLD (issue #253). Owner-authorized unchanged-startup targets remain 5 s warm, 10 s cold. Historical operational timing/I/O figures are omitted here because the supplied aggregate records do not bind them to comparable phase boundaries and exact bases. No installed speedup claimed.

Prioritize current phase attribution across SQL, decoding, hashing,
coverage, locks and IPC before another candidate. A future query change
needs sparse, negative and full int64 rowid coverage, malformed evidence
and interruption tests. The full #256 inventory, write and concurrent read
costs, cold runs, frozen 1k/10k budgets and actual UI availability remain
open. Reuse comparable #133 and #134 measurements. Preserve #253's earlier
4/4 + 2/2 evidence and require actual PREPROD qualification.
