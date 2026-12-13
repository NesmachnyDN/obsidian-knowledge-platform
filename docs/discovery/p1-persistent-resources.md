# P1 persistent-index resource characterization

Decision and scope: issue #7 comment 7656462257. This is a public synthetic hosted characterization, not D03 acceptance on ZenBook, an Obsidian UI measurement, or a full mixed-format workload.

The opt-in public lexical workflow has a separate resource activation branch. It uses the same qualified Node/SQLite pair, read-only checkout, offline isolated service and existing limits (2 GiB memory, no swap, 2 CPUs, 128 tasks, 180 seconds and 1 GiB scratch). Ordinary CI and the existing smoke activation remain unchanged in purpose. A timeout, assertion failure or resource breach fails the run; no hidden retry or increased limit.

For each frozen 100, 1,000 and 10,000-document Markdown fixture, the harness runs three fresh sequential processes per scope. The corpus size describes the entire fixture, not the number of sources indexed by each scope. It verifies the complete original manifest and the unchanged ordered 66-query oracle across both scopes. Manifest verification reads public synthetic test data outside product admission and outside the measured interval. One derived index at a time: build, gold, 100 warm queries, close, fresh CLI process/query, reopen/first query, bounded marker-note update and deletion, integrity, close/retire, rebuild, gold/integrity, close/cleanup. Original synthetic bytes are restored and the manifest is checked again. No user Vault.

Each completed trial emits a RESOURCE_TRIAL JSON record with raw query times and phase data. Warm query time includes core search and ordered result assertion, not UI or IPC. The cold CLI query includes new process startup but does not flush OS caches. Process RSS baseline follows manifest validation; process peak RSS is cumulative from process startup. Cgroup CPU includes descendants and harness work during each interval, not corpus generation or the final manifest check. Cgroup memory peak is cumulative for the entire service, not an isolated trial peak; memory and DB/WAL/SHM phase-boundary snapshots are not continuous peaks. Zero swap is checked at measurement boundaries under the enforced no-swap limit. Cleanup measures derived DB files, not complete hosted job teardown. The workflow retains raw completed trial records even if a later trial fails.

Results may inform subsequent resource optimization and qualified-host acceptance design; they cannot establish actual UI responsiveness, real host worker-tree idle/peak deltas, representative PDF/DOCX extraction or operational recovery.

### Trusted synthetic inventory characterization

The existing scoped Markdown trials also measure one bounded physical
inventory plus coverage report and one physical inventory plus current
query, separately from the original warm lexical measurements. Catalog
IDs/scopes come from the frozen fixture manifest, observed digests must
equal its independently verified bytes, and exact ordered query results
must match the predeclared oracle. The denominator is still the total
corpus (100/1,000/10,000), with only the respective public or restricted
subset read. The new phases include directory enumeration, descriptor
checks, content hashing and final metadata recheck; aggregate CPU includes
this additional work. These are isolated synthetic measurements, not
actual Vault discovery or UI qualification.
