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
| lexical and FTS5 shadows    | About 38.437 MB                     | Keep derived postings and insert/delete synchronization. Repair from canonical evidence.                                                                                        |
| restricted-discovery.sqlite | 5,734,400 bytes, 4,905 observations | Keep separate restartable digest hints. No remaining walk, progress or validation state after retirement.                                                                       |
| Lease store                 | 8,192 bytes                         | Keep separate grant coordination.                                                                                                                                               |

The v8 tables use rowids. Evidence aliases its integer primary key to
rowid. Source and unit are required text, with a cascading source FK.
The shape CHECK requires either Markdown offsets and line or a binary
locator with null offsets and line. Source profile references the registry.
The source ID primary key and unique path key support observed identity
and path searches. The source/unit key also supports exact unit selection
and bounded source counts. These ordinary keys use ascending BINARY
ordering by default. Profile and outcome each had three distinct values
and scope one. These counts give no frequency distribution or evidence
for adding an index. Per-key size, prefix skew, null fractions, statistics,
page utilization and sidecar sizes remain unmeasured.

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

| Path                | Evidence and disposition                                                                                                                                                                                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Metadata validation | 64 sampled pages, 16,129 rows. Two reads took 24.804, 26.513, 23.879 ms. Fusion took 23.949, 26.903, 23.465 ms with equal values. Reject fusion.                                                                                                                                    |
| Binary proof        | 24 representative sources, 47,723 rows, about 2,494,887 excerpt bytes. Existing ordered projection took 199.360, 191.976, 198.704 ms. Rowid-first took 205.198, 178.844, 174.488 ms. Full ordered fingerprints matched. The roughly 10% median reduction overlaps baseline timings. |
| Properties          | JSON scan over source detail. Keep predicates pending measured selectivity and cost.                                                                                                                                                                                                |
| FTS                 | MATCH joins evidence by rowid and source by ID. Sorting by BM25, source ID and unit preserves ties. Keep ranking. Neither the sort nor the JSON scan has measured causal attribution.                                                                                               |

The [proof](../../core/storage/practical-proof.mjs) first checks physical
types and lengths in bounded rowid pages. The [reader](../../core/storage/scale-reads.mjs)
then checks source totals before ordered retrieval. The existing query
searches the source/unit index and sorts projected rows in a temporary
B-tree. The candidate sorts rowids via the covering index, builds an IN
list and looks up payloads by integer primary key. The outer ORDER BY
remains explicit. Both plans below were observed on the synthetic fixture.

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
I/O. It cannot establish adversarial equivalence or installed performance.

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

## Open work

#262 reported 27.295 s warm against 5 s and 51.444 s cold against 10 s,
with matching queries at 11.319 and 10.614 s. Earlier binary/detail and
Markdown metadata phases took 18.744 and 2.560 s on another base. Recent
logical reads of about 1.18 GB and physical writes of 113 MB cannot assign
those costs to this query.

Prioritize current phase attribution across SQL, decoding, hashing,
coverage, locks and IPC before another candidate. A future query change
needs sparse, negative and full int64 rowid coverage, malformed evidence
and interruption tests. The full #256 inventory, write and concurrent read
costs, cold runs, frozen 1k/10k budgets and actual UI availability remain
open. Reuse comparable #133 and #134 measurements. Preserve #253's earlier
4/4 + 2/2 evidence and require actual PREPROD qualification.
