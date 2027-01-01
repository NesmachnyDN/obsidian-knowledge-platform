# Obsidian adapter

> Implementation notes by increment. Status statements and receipts describe the original bounded slice, not current host admission or phase acceptance. Run commands from the repository root at the applicable reviewed revision. Current constraints are in the product/contract/ADR documents and issue history.

User interface and host integration. No independent indexing or ingestion authority. Implementation follows P0 runtime decision.

## Ordinary local Markdown pilot (#104)

The Linux x64 desktop entry targets Obsidian 1.16.2. The owner decisions
[host](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/104#issuecomment-8082863107),
[scope](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/104#issuecomment-8082906403)
and [implementation](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/104#issuecomment-8083057284)
cover this bounded candidate. Use disposable synthetic folders until separate
host qualification and owner approval. The existing artifact builder packages
the same Node 22.24.0 / SQLite 3.54.1 worker, locked YAML (ISC), P1 lexical
index and guarded UI. The ordinary route accepts a normally networked host
and uses local files and anonymous worker pipes only.

1. From a reviewed clean checkout build and verify the local artifact using
   `tools/local-plugin.mjs build` with the pinned archive and `verify` with the
   resulting artifact and digest. With Obsidian closed, place the complete
   verified `okp-basic-search` directory in the disposable vault's hidden
   config `plugins` directory. Preserve modes and keep this trusted payload
   local, immutable and outside sync. The synthetic installer remains fixture-only.
2. Use the same user and absolute canonical `XDG_CACHE_HOME` (default
   `$HOME/.cache`) for setup and Obsidian. The existing cache base must be
   outside the vault. From the artifact directory, explicitly grant one
   existing visible relative subtree, for example:

   ```bash
   payload/runtime/node payload/tools/enable-ordinary.mjs /tmp/ExampleVault Work/Ideas
   ```

   Setup creates a fresh private `okp-basic-search/<SHA-256 of canonical vault path>`
   directory with an empty restricted index, identity catalog and `grant.json`.
   Treat all cache files as sensitive. The grant binds the vault, subtree,
   cache and database identities. Source and cache may be on different devices.
   Existing cache directories are refused. An absent or invalid grant blocks
   activation. Use one desktop session and a trusted local filesystem.

3. Enable the plugin and invoke **Search managed OKP Markdown pilot**.
   First open reconciles the subtree. Edits refresh selected files, structural
   changes require reopening. A rename can assign a new source ID. Results
   are verified candidates, with no completeness claim. The native status
   details show the last checked restricted Markdown catalogue count, not a
   count of successfully extracted or fully indexed files. Pending, stale,
   unavailable and failed states clear that aggregate. The status bar tooltip
   and sidebar show the logical index size at the last successful coordinate
   and catalogue check. This non-atomic sum includes the database and any
   SQLite WAL, SHM and journal files present when checked. The size is unknown
   until verified and clears when the observation becomes stale or invalid.
   Corpus freshness and completeness remain unverified. Reporting uses the
   existing file checks without extra reads, scans or polling.
   Only lowercase
   `.md` and supported Properties are included. Hidden paths and other formats
   are excluded. A securely observed regular Markdown file over 64 KiB is
   excluded without reading its contents; its old catalogue/index entry is
   retired at full reconciliation. The status details report the count of
   oversized exclusions at that full reconciliation, separately from
   catalogued outcomes, not a count of all unsupported formats. A selected
   refresh crossing the size limit requires full reconciliation; old hits are
   withheld. Shrinking a note makes it eligible at the next full refresh,
   possibly with a new source ID. This is not large-note extraction.
   Symlinks, hardlinks, unsafe paths and aggregate limit violations still block
   refresh. P1 bounds include 64 KiB per admitted note, 32 MiB admitted bytes,
   10,000 Markdown entries including oversized exclusions, 20,000 entries,
   depth 32 and five results. If external changes were not observed or a
   previously oversized note has shrunk, invoke **Refresh OKP Markdown index**
   from the command palette or **Refresh Markdown index** from the OKP index
   sidebar. This explicitly reconciles the selected subtree without opening
   search; it closes any owned search modal and drains the old reader first.
   Concurrent maintenance is not duplicated, and an intervening change can
   leave the result stale. Check the maintenance receipt before searching.
   Original navigation checks current evidence
   and editor content before selection.
4. Disable the plugin and close Obsidian before moving the cache or payload.
   Re-enabling with the intact grant reuses the index. To revoke, remove the
   grant after retirement. For reselection or recovery, set aside the whole
   private per-vault directory before running setup again. Never share or
   transplant cache state between selections.

### Explicit practical Markdown grant (#143)

For a fresh disposable or owner-authorized copied-file vault, append
`--practical-markdown` to the setup command. The private grant explicitly
selects the scale Markdown profile and compact v8 store. The desktop owner
and fixed worker launchers validate that profile before admitting any
request. The existing grant without this flag remains the v1 64 KiB route;
neither route adopts or overwrites the other's cache.

The practical route admits lowercase Markdown up to 1 MiB per file within
the same 32 MiB admitted corpus budget and existing source/entry bounds.
Binary files remain excluded. Search is verified-candidate only; compact
preview and editor digest proofs preserve late source coordinates without
transmitting the whole note. Status reports exclusions over 1 MiB for this
profile. Full refresh, selected edits and oversized retirement use the
same owned cancellation and retirement barriers. Restricted practical full
and selected reconciliation stage up to 16 changed revisions in the existing
checked batch transaction, rechecking ownership through its final commit
boundary. Each source still receives its individual durable claim and evidence
publication, so batching never retains a group of large extracted notes or
changes publication and recovery semantics. Do not copy a cache between
vaults; create an explicit grant in a fresh private cache.

### Copied startup (#253)

The copied writer retains verified digest observations in the existing private
SQLite discovery memo after successful reconciliation. The restricted copied corpus contract describes this bounded retention.
The same transaction prunes absent paths and clears the walk, validation
cursor and scheduling hints. Every new walk enumerates membership and checks
the live grant, path, device, inode, mode, link count, size, nanosecond mtime
and ctime. A matching lease-bound observation can skip a body read.
The catalogue, extraction checks, coverage, final sweep and desktop rebind
still govern search admission. Consecutive cached candidates share a commit
across up to four 16-row identity pages. A rollback leaves their queue
entries available. Stamp verification and reconciliation also checkpoint
at most four pages apart. Window expiry saves completed progress, including
only whole coverage pages. A crash can replay the uncommitted group.

The synthetic copied restart test measures reconciliation wall time, process
CPU and discovery body bytes. The mixed restart test counts discovery
commits on 128 Markdown files and two binaries. The #253 R4 synthetic run
reduced this count from 51 to 17. Host qualification still needs cold and warm
launches and repeated native language restarts on existing PREPROD. Record
aggregate discovery, hashing, transaction, coverage and rebind timings
through the first successful search. Compare against the proposed 10 s cold
and 5 s warm targets.

For #253, each coordinate check takes the device from the same directory
stat that validates the owned root or private cache. The grant read still
checks the private cache before and after reading, and the authority checks
the final root identity. Each check starts fresh. On the synthetic mixed
restart, root `lstatSync` calls fell from 5,398 to 3,620. Grant pathname
checks (1,778), storage checks (870) and discovery commits (17) stayed
constant. These counts measure metadata work in DEV. Startup latency
through the first successful search requires separate PREPROD measurements.

Ordinary Markdown discovery opens the granted directory and checks its device
and inode before enumeration. It resolves each child through the open parent
using Linux `/proc/self/fd` and refuses symbolic links. Extraction, selected
refresh, verified search and navigation reopen the bounded directory chain
and check the observed identities. The worker requires accessible procfs.
The regression swaps an enumerated directory for a link to a same-device
folder and counts reads of the outside note by device and inode.

The focused `tests/ordinary-local.test.mjs` uses packaged modules, UI doubles
and real child processes. It checks the copied Node executable against the
portable worker digest before activation. The test exercises scope, Properties,
navigation, changes and revocation. The original authority is checked before
catalogue publication and inside evidence transactions. Full and selected
refresh recheck each prepared original and its admitted ancestors after
writing evidence and before committing. A mismatch rolls back the group
and releases its matching claims. This check covers at most 16 originals
and their paths of up to 32 directory levels each. It uses the inventory's
file and directory stamps without rereading note bodies or scanning the
whole tree per group. An external change after the final check can still
race the SQL commit. Verified search checks current original bytes again.

Measure comparable synthetic admission, warm search and high-churn refresh
on the same pinned runtime and filesystem. Scope the measurement to the
bounded pilot; broader scaling remains tracked separately. Record elapsed
time, CPU, peak RSS and any failed operation. Do not equate synthetic
measurements with installed-host or real-Vault qualification.

### Synthetic comparison for #186

Use the pinned Node 22.24.0 / SQLite 3.54.1 worker and the same local
filesystem for all three cases. Run each case in a fresh process with a
fresh private synthetic cache. The shared workload uses 16 notes of 48 KiB
for both grants. The practical-only workload uses 16 notes of 1 MiB. Each
note has an ASCII padding line and a unique final marker. Replace every
marker with an equal-length marker before one selected refresh of all 16
paths. Use the fixed portable owner and its verified reader. Measure initial
full reconciliation, 100 warm searches after one unmeasured warmup, and
selected refresh including reader retirement and replacement. Check one
exact hit per query and verify the old marker disappears after refresh.

Record per-phase elapsed time and aggregate user/system CPU for the owner
and workers, plus peak RSS with the sampling method and any failures.
Report runtime, filesystem, case and trial separately. A parent-only CPU
or RSS measurement omits the worker. Keep the copied-file host evidence
separate from this synthetic comparison.

## Current entry points and runtime ownership

For the synthetic source-level pilot, `tools/markdown-pilot.mjs` owns the
CLI and reconciliation, `plugin/synthetic/observed-pilot.cjs` owns UI
registration/navigation, and `core/` owns the single index and evidence.
See [schema policy](../../core/storage/schema/README.md) and
[accepted P1 contract](../contracts/p1-basic-search.md). No installable
production plugin or approved real Vault is supplied.

The current adapter deliberately reuses these existing components:

| Dependency                                        | Current responsibility                                      | Installable-pilot obligation                                              |
| ------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------- |
| `tools/fixture-child-protocol.mjs`                | Synthetic runtime/coordinate admission and bounded protocol | Explicit admitted runtime/transport boundary                              |
| `tools/internal/markdown-actualization.mjs`       | Owner-bound event and maintenance coordination              | Runtime lifecycle ownership outside the renderer                          |
| `tools/synthetic-plugin-fixture/search-modal.cjs` | Shared modal also used by frozen witness                    | Single reusable UI implementation, preserve pinned historical path/recipe |

Do not copy the shared modal or extraction logic into a second implementation.
Before installing the first pilot, record the exact artifact manifest,
dependency closure, ownership and admitted host/worker versions; include the
two SQL source resources or bundle identical content, test the installed
artifact outside the source checkout, and qualify install/remove/rollback,
actual UI/CLI parity and resource bounds. The frozen witness paths remain
historical qualification artifacts, not installation instructions. Gate source
roots and TypeScript includes still allow the former `contracts/` source
root; Markdown contracts now live in `docs/contracts/`.
No code currently occupies that root. Any removal from the gate configuration
requires its separately authorized change under SDD.

For source-level managed adapter registration, callbacks remain inadmissible
until command and event registration completes. A partial registration
failure throws `PILOT_UNAVAILABLE` with the original `cause` and an awaitable
`retirement` receipt from the existing disposal path. Any retained callbacks
are inert; the future admitted host owner must roll back host registrations
and await successful retirement before replacement. Rejected retirement is
not permission to replace the owner. This is not actual Obsidian lifecycle
or install/remove qualification.

### Storage-free named host boundary

The named parent uses `tools/internal/named-pilot-authority.mjs`,
`tools/internal/named-pilot-reader.mjs`, and the existing observed session and
maintenance modules. The authority binds the same immutable catalogue, physical
coordinates, and SHA-256 token as the standalone worker facade; it never opens
SQLite. Shared source bounds/digests, coverage vocabulary, bounded descriptor
I/O, and reference/reply validation have one storage-free implementation.
`tools/markdown-pilot.mjs` retains the existing synchronous search and original
resolution exports for the standalone/worker paths. The old
`tools/fixture-current-client.mjs` exports are preserved; only explicit legacy
standalone calls load the historical generic adapter, which may access SQLite
for mixed original resolution. Future named host code must not use that legacy
adapter. Named reader and maintenance entry points still enforce the existing
standalone runtime pin; a portable worker launch binding and actual host
admission are separate obligations. No catalogue checks or resource ceilings
are relaxed.

### Fixed portable Markdown worker binding

The source-only named host preparation entry is
`tools/internal/portable-markdown-pilot.mjs` (`bindPortableMarkdownPilot(root)`).
It accepts only the existing synthetic root shape. Prepare the previously
qualified Linux x64 Node 22.24.0 executable at the absolute canonical location
`runtime/node` relative to the trusted payload root, as a regular single-link
read-only executable (for example mode 0555). This executable is **not** a
tracked source payload member. Its pinned SHA-256 is
`72e21d4997cdf1d1b4046a02d2d8556a5efae6d1d734d077674bc6b1e83a117e`.
Use the already verified publisher archive; do not substitute PATH Node,
Electron, or a different build.

Preparation asynchronously hashes a bounded descriptor (128 MiB maximum)
and checks physical identity before and after the read. The opaque capability
binds the synthetic root and rechecks canonical path and exact file metadata
before each fixed reader or maintenance spawn. Missing, writable, linked,
substituted, mismatched or inaccessible executables fail closed, including
when the admitting nonroot owner lacks execute permission. The metadata check is not
a fresh cryptographic hash per search: the trusted local owner must keep the
payload and runtime immutable during use. It is not protection against an
active same-UID attacker racing exec or tampering with package code. Workers
retain independent exact Node/SQLite 3.54.1 admission. No caller-supplied
executable, script, environment or shell; the standalone wrappers retain
their existing runtime guards.

The returned `operations` and asynchronous verified reader `start` are
compatible with the existing managed adapter. They share its existing
maintenance owner slot and process-exit settlement. No unmanaged portable
maintenance launcher is exposed. The owner must close
operations and retire readers before replacement. In the portable managed
Markdown route, an ordinary warm query reuses its reader; selected
maintenance first waits for physical reader exit, then uses the existing
writer slot and starts a fresh admitted reader in the same logical search
session only after successful current maintenance. Invalidated or failed
retirement never admits a late replacement or writer. This ordering is not
a new database, worker command, or resource-acceptance claim. The portable binding
does not register an Obsidian plugin, enable a native extractor, or prove
actual host unload, installation, UI responsiveness or P1 acceptance.

### Cooperative portable authority binding

Initial portable owner binding, reader startup and full reconciliation rebind
use the same descriptor/stat/digest and physical coordinate checks as the
synchronous standalone authority. The bounded catalogue bytes are collected
while hashing, with event-loop yields between decoding, parsing and validation;
the second exact fingerprint remains mandatory. The standalone worker still
uses synchronous binding. No extra index, process or dependency is introduced.

The maintenance slot is reserved before awaiting authority and released on
failed binding. The verified writer token is mandatory at reader binding; a
replacement physical catalogue cannot be adopted during that handoff. During
managed startup, the existing opening receipt survives until a late reader has
retired; invalidation, disposal and loss of host
admission prevent publication and pre-dispatch launch. Unconfirmed startup
retirement quarantines the writer owner. All pending receipts settle before
writer retirement is decided, including reentrant disposal. Observed loss of
host admission latches startup invalidation and requires full reconciliation
on restoration. A close during post-worker rebind rejects late adoption and
retains ownership until settlement. These synthetic controls do not
establish actual renderer latency or Obsidian lifecycle qualification.

### Typed Properties controls

The existing search form accepts one exact typed property predicate.
Select text, number, boolean (literal `true` or `false`), date
(`YYYY-MM-DD`), null (literal `null`), or list membership with an explicit
text, number, boolean or null member type. Text remains literal; selecting
a list member type does not parse a list or coerce strings. A quoted date
or list date-like value remains text under the existing extraction profile.
The same bounded query validator, canonical index and transport are used.
An incomplete or invalid filter refuses submission; changing any field
revokes old results.

### Isolated development host admission

The [owner decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7792744297)
permits development on Obsidian 1.15.1 (Linux x64, Electron 43.8.9,
renderer Node 24.22.1) only in a disposable synthetic pilot. The launcher
must provide private network/PID/IPC namespaces, cleared environment,
scratch HOME/profile, private display, no real Vault mounts, and retain
Electron sandboxing. Launch with the explicit process environment
`OKP_SYNTHETIC_HOST=1`; the plugin requires the exact API/runtime and
loopback-only interfaces, and the existing canonical synthetic root
and worker admission. The environment flag does not establish isolation
or grant real-data permission. Ordinary sessions remain denied. Actual
operational host security qualification remains tracked in
[#104](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/104).
No changes to native runtime admission.

### Desktop activation and retirement handoff

The desktop entry establishes the owner-settlement receipt before invoking
the payload loader or binding. Reentrant unload stops admission immediately;
an already transferred owner must settle its existing disposal receipt, even
if the host does not await unload. Failed activation without a transferred
owner is distinct from unconfirmed retirement. A rejected retirement receipt
is not permission to replace an owner.

Portable preparation reserves the existing maintenance slot before the
asynchronous executable admission. A second activation of the same synthetic
root is refused while the old admission or owner retirement is pending.
Failed admission releases only its own reservation. No second writer registry,
worker, timer, or index is introduced. This is source-level same-payload
ownership; actual Obsidian module reload, cross-process quiescence and
rollback remain separate. The existing disabled installer still requires an
operator-confirmed stopped host; no live-host removal is admitted.

## Standalone synthetic pilot payload preparation

The [explicit payload manifest](../../tools/pilot-payload.files) selects the
existing CLI, owned read/maintenance paths, shared UI adapter and their
reachable local modules, including both SQL resources. It also retains the
project license and existing npm package/lock metadata. The sole non-builtin
runtime dependency is locked YAML (ISC). Frozen host launchers, historical
plugin manifests, native extraction workers, tests, profiles, sources and
derived databases are not payload members.

From the permanent clean checkout, select an independently accepted exact
commit containing the manifest. Prepare a fresh disposable local directory
using ordinary Git and npm; do not install into an existing Vault or profile:

```bash
(
  set -euo pipefail
  commit=$(git rev-parse HEAD)
  stage=$(mktemp -d)
  printf 'Preparation directory: %s\n' "$stage"
  git show "$commit:tools/pilot-payload.files" > "$stage/payload.files"
  mapfile -t paths < "$stage/payload.files"
  test "${#paths[@]}" -gt 0
  git archive --format=tar "$commit" -- "${paths[@]}" > "$stage/payload.tar"
  sha256sum "$stage/payload.tar"
  mkdir "$stage/payload"
  tar -xf "$stage/payload.tar" -C "$stage/payload"
  cd "$stage/payload"
  npm ci --offline --omit=dev --ignore-scripts --no-audit --no-fund
)
```

Record the selected commit, exact file membership, archive digest and installed
dependency version/license/integrity against the lock. A missing cache entry
fails preparation; do not substitute a different package or runtime. Retain
test-only dependencies separately from the payload and test from outside the
source checkout. This is source preparation, not a shipped plugin or a
redistribution recipe. The admitted portable Node/SQLite pair and qualified
Obsidian host are still prerequisites for actual worker/UI execution. Do not
reuse the historical host manifest or launch a worker on an unsupported runtime.
The existing install/remove/rollback, offline, parity, resource and operational
acceptance obligations remain unchanged.

## Named mixed synthetic CLI

For an existing **owned, populated synthetic** pilot with the named UUID
catalogue and v5 index (see [named mixed recovery](lexical-core.md#named-mixed-synthetic-recovery)),
the same supported portable Node/SQLite CLI now has explicit read-only actions:

```sh
printf '%s\n' '{"term":"REQ-17","predicate":null,"limit":5}' |
  node tools/markdown-pilot.mjs --search-mixed /tmp/okp-markdown-pilot-ROOT
```

Search returns canonical ordered hits and strict current-plan coverage.
`completeWithinPlan` describes only the admitted plan: missing, changed or
partial planned sources prevent completeness. Unadmitted physical sources
contribute to `excluded` and do not by themselves make the plan incomplete;
never interpret this flag as complete physical corpus coverage.
Use `--resolve-mixed` with the exact reference from a returned hit: Markdown
`{sourceId,revision,id,start,end}`; PDF/DOCX
`{sourceId,revision,id,profile,locator}`. The result is `{hit,target}` with
a relative path and editor range for Markdown or the typed profile/locator
for binary evidence. No original text field, extraction, maintenance,
native viewer invocation or host activation is performed. Requests and
mixed results use the existing bounded CLI/transport limits and fail closed
on invalid or stale input. Legacy flags remain Markdown-only. This is a
synthetic handoff surface, not a way to import arbitrary PDF/DOCX or use
a real Vault.

### Owned mixed search worker

The explicit `startObservedNamedMixedFixture(root)` entry point reuses the
existing standalone read child and anonymous bounded frames, with the same
pinned Node/SQLite runtime. Its out-of-band named-mixed authority token and
reply validation bind the exact mixed catalogue, root/index identities,
public scope and typed evidence. Each search executes the existing strict
canonical mixed search and complete result-size guard in the default strict
standalone mode. The explicit `verified` mode uses the selected candidate
path described below. Extraction, writes and host activation remain outside
both read modes. Catalogue replacement
revokes the reader. Legacy Markdown modes are unchanged.

### Portable mixed reader

The explicit `startPortableNamedMixedFixture(root, ticket, expected, current, mode)`
entry (strict by default) reuses the already-admitted packaged Node/SQLite executable, fixed
read-worker script, named-mixed authority token and mode-specific reply/original
validators. Its catalogue observation and per-operation host verification use
the same asynchronous authority/retirement guard as the portable Markdown
reader. The Markdown entry still accepts only its own search modes. The
mixed reader requires the exact mixed token, current admission and latest
accepted hit before delivering the typed target; it neither extracts nor
writes evidence. The supplemental installed-artifact witness exercises it
with SQLite disabled in the host and the existing opaque mixed test fixture.
Native parser admission and actual viewer qualification remain separate.

### Owned mixed original navigation

The same explicit mixed child resolves only the latest accepted hit, using the
compact reference shapes above and the existing full physical observation and
canonical original resolver. Markdown keeps the existing bounded base64 proof
and parent digest/UTF-8/locator checks; PDF/DOCX return only the relative path,
profile and typed locator, which the parent compares to the exact accepted hit.
No binary bytes are sent to the caller, no extraction or index writes occur, and
no native viewer or host UI is invoked. The existing original frame ceiling
(87,512 bytes), search ceiling (65,536 bytes), request ceiling (4,096 bytes),
request deadline and latest-hit/async retirement guard are reused. New search,
cancel, close and authority revocation invalidate delivery. The caller must
still revalidate current original/editor state at actual navigation time.
This adapts project Apache-2.0 code at ae91f5c (no new dependency). Tests:
`named-mixed-original.test.mjs`; UI/host integration remains separate.

## Increment history and implementation reference

The following sections preserve original slice contracts, commands and
limitations. Run them only for the applicable reviewed revision and admitted
synthetic scope; the current entry points above govern navigation.

## Disposable observed-current pilot preparation

The current preparation is deliberately **not an installable or activated
Obsidian plugin**. The official host/runtime pair still requires security
qualification. Do not copy the historical vulnerable-host manifest or
entrypoint into an actual profile.

Using the separately qualified portable Node 22.24.0 / SQLite 3.54.1 and
existing locked dependencies, from the reviewed checkout run:

```sh
node tools/pilot-stage.mjs
```

This creates a fresh owned `/tmp/okp-child-fixture-*` directory and prints
its root, sources, derived index and catalog. Only the four previously
frozen public Markdown fixtures are materialized (g01, g02, g18 and g99;
g99 is the existing NUL control). The restricted fixture is not copied.
The original digests are checked before index admission. A new
`sources/.obsidian/community-plugins.json` contains an empty array;
no plugin directory, host launch, existing Vault modification, runtime
download or global installation occurs. The profile folder is counted
as one excluded physical entry by the flat inventory observer.

For explicit maintenance of that same disposable profile, the trusted operator
can edit or remove its four admitted files and run:

```sh
node tools/pilot-stage.mjs --refresh /tmp/okp-child-fixture-ROOT
```

This updates the existing derived index using the shared lifecycle. Committed
unchanged revisions are not re-extracted, missing files remove their indexed
evidence, and reappearance creates a new generation under the fixed catalog
identity. Missing coverage remains unverified. Unknown files are not admitted;
changing the catalog is not supported. The operation returns change counts and
current coverage, not source contents. Only the single owner may run maintenance
on its quiescent synthetic profile; each source commits independently and the
final observation is rechecked. This is not an atomic multi-source snapshot,
a real Vault writer, an automatic scheduler, or host/runtime acceptance.

The future separately admitted synthetic host harness can use
`registerObservedPilot(Modal, plugin, vaultRoot, start)` from
`plugin/synthetic/observed-pilot.cjs`. Its trusted session
factory must bind the same synthetic source directory and public scope.
The controller registers the existing modal through one command and
invalidates results on standard Vault modify/create/delete/rename events.
Retirement must be wired to plugin unload. This adapter does not authorize
a host or launch a worker on its own.

Before selecting an original, the modal re-queries the exact canonical
hit. The observed client permits original access only for an exact copy
of a hit in the last validated response, checks the bound authority and
uses the shared bounded read and Markdown locator checks. The host
adapter re-queries the canonical hit and checks the original again after
opening, then compares the actual
editor file, newline-normalized full text and selected excerpt. It
rejects stale/revoked evidence rather than selecting it. These are
headless host-contract tests with the real portable child, not actual
Obsidian editor or unsaved-buffer integration acceptance. Opening an
editor may precede a later rejection of selection; no claim of atomic
navigation is made.

For rollback of a preparation-only profile, first retire and reap all
owned children, verify the recorded newly created root and its contents,
and preserve any subsequently introduced unique data or unknown files.
Remove only that verified disposable root, not its parent, an existing
profile or any real Vault. The automated test owns and removes its
fresh synthetic root. Actual plugin installation, disable/uninstall,
runtime-qualified host activation and restoration of a previous host
profile remain separate required acceptance work.

## Disposable Markdown discovery pilot

The next source-level increment uses ordinary Markdown paths and a durable
identity catalogue, still **without Obsidian activation or a real Vault**.
On the approved portable runtime, from the reviewed checkout:

```sh
node tools/markdown-pilot.mjs --prepare
```

This returns a newly owned private synthetic root, a `sources` directory with
one sample ADR, `identity.json` and one derived `index.sqlite`. Substitute
that returned root for `ROOT` below. Add or edit only synthetic Markdown in
`sources`, then run:

```sh
node tools/markdown-pilot.mjs --refresh ROOT
printf '%s\n' '{"term":"REQ-17","predicate":{"key":"kind","type":"string","value":"adr"},"limit":5}' |
  node tools/markdown-pilot.mjs --search ROOT
```

Search observes current revisions and returns only matching indexed evidence
from the admitted catalogue. Unregistered files are excluded until refresh;
stale or missing revisions do not return hits. Refresh discovers visible
regular `.md` files recursively, preserves exact spelling, assigns UUIDv4 to
new paths and retires absent bindings. It excludes hidden subtrees and other
formats, refuses visible links and malformed candidates, and limits visited
entries to 20,000 (including visible directories and excluded entries),
with a separate 10,000 admitted-document and catalogue-identity limit.
This bounded overhead permits a populated Obsidian profile without reducing
document capacity. Hidden subtrees are not traversed; their roots still count
as excluded entries. Named plan and reply counts use the same physical-entry
ceiling, accounting for absent catalogue identities; the historical flat
fixture limit remains 10,000. Depth remains 32, originals 64 KiB each /
32 MiB total, and the catalogue 16 MiB. The existing relative path bounds apply. A visible
replacement-character filename is refused conservatively.

For an intentional rename, move the synthetic file yourself, then run
`node tools/markdown-pilot.mjs --move ROOT 'old/path.md' 'new/path.md'` before
ordinary refresh. The old path must be absent and the new path present and
unassigned. The explicit owner assertion preserves the UUID; unchanged
committed evidence retains its row identity, while changed revisions are
reprocessed. Unannounced moves and observed deletion/reappearance get new IDs;
identical bytes alone never establish identity. Replacing a file between scans
without observed deletion is treated as an edit. Run only one owner operation
at a time on a quiescent synthetic tree; no concurrent writer, filesystem
sandbox, hostile snapshot or power-loss durability claim is made.

`identity.json` holds active UUID/path coordinates only. It is not a second
search store and **must be retained** independently of the rebuildable index.
Each changed catalogue is written through a same-directory temporary file,
flushed and atomically replaced before derived reconciliation. If interrupted
after publication, a subsequent refresh reconciles the recorded authority
and reuses matching evidence. Finish that recovery before a new explicit move.
A missing index can be recreated from the retained catalogue and originals;
a missing or malformed catalogue, unknown index or orphan sidecar is refused,
not silently recreated or deleted. If an interrupted extraction leaves a live
or orphaned admission claim, use the existing exact-generation recovery
procedure after verifying the owner has exited; do not steal the claim. Any
retained interrupted temporary file requires owner classification before
cleanup. Preserve all originals and identity metadata before retiring the
owned synthetic root. This is engineering coverage of discovery and identity,
not operational host/runtime, representative resource, or P1 phase acceptance.

### Resolve a current Markdown hit

The disposable discovery pilot accepts only an exact evidence reference on
standard input (the five `sourceId`, `revision`, `id`, `start`, `end` fields
from a search hit):

```sh
node tools/markdown-pilot.mjs --resolve ROOT < reference.json
```

The result contains the canonical `hit` and `target` with a relative `path`
and zero-based UTF-16 editor `from`/`to` coordinates. The CLI does not return
the entire document. The owning catalogue, not the request, supplies the
current path; stale revisions, retired IDs, forged ranges and unreconciled
moves are refused. An internal bounded original projection is shared with the
existing editor navigation adapter, which rechecks the exact search hit and
original before selection. Headless modal tests exercise ordinary paths,
CRLF and astral Unicode. No new host registration, background transport,
activation, or real Vault admission is provided by this increment.

### Bounded Markdown refresh transactions

The trusted Markdown pilot stages changed revisions in groups of at most
16 sources, then reserves a distinct durable admission token for each pending
source in each group. Original reads and parsing occur outside the write
transaction. Every claim, generation, scope, path and revision is rechecked
before the prepared group is committed to the existing SQLite index; the
combined corpus-byte ceiling still applies. Any failed preparation or stale
claim prevents publication of that group, and cleanup releases only matching
claims. Previously completed groups remain valid. SQLite synchronization and
journal configuration are unchanged. Existing single-source and fixed-bound
fixture APIs keep their original transaction semantics.

An interrupted process may leave up to 16 durable claims for explicit
recovery. Verify the holder has exited, then invalidate each affected exact
generation using the established lifecycle recovery procedure; never steal
claims or delete the authoritative identity catalogue. This change does not
make the entire refresh atomic and does not qualify concurrent pilot owners.

### Read-only index access

Search and original navigation open the existing canonical unbound WAL index
read-only. Refresh remains the writer; no additional index is introduced.
Every request still observes and hashes the actual source tree, checks the
catalogue and verifies the observation before returning data. Host events
only invalidate displayed results; they are not proof that no file changed.
SQLite read-only access may retain `-wal`/`-shm` files. A missing main DB with
orphan sidecars remains a hard refusal, not an automatic deletion or rebuild.
Only after independently verifying all holders are closed and classifying the
entire derived index as disposable may its owned DB and known sidecars be
retired together; preserve the authoritative identity catalogue and originals.

An unchanged refresh still observes and hashes the complete admitted tree.
Rows with an exact matching ID, path and revision and a nonpending outcome
reuse the checked index metadata without reopening a staging transaction.
Pending, new and changed revisions retain the existing durable admission path;
verified unchanged renames retain their existing evidence. This optimization
relies on the same single quiescent owner contract, not on file timestamps,
watcher completeness or concurrent-writer safety.

### Bounded Markdown read channel (source-level)

The internal `bindMarkdownReadChannel` adapter reuses the existing v1
search/close dispatcher on an already-owned channel. It binds the public
synthetic pilot directory, index identity and exact catalogue, and executes
the existing current-only search (full observation and hashing) per request.
Observed authority replacement permanently retires the bound reader. An
unchanged catalogue permits a normal source edit and reconciled revision;
any catalogue replacement requires a new binding. No request selects a path
or scope. The corresponding `markdownObservedReply` policy validates the
bound UUID/path coordinates, coverage basis/counts and exact evidence shape.
A reply exceeding the existing 65,536-byte frame budget is refused in full,
not truncated or represented as a successful empty search.

This is source-level protocol integration tested on an in-memory owned
channel against the actual synthetic index. It does not launch a child,
qualify a runtime, establish cross-process authority, register a host adapter
or provide filesystem containment. A future admitted host/worker connection
must establish both ends' authority and recheck it before delivering results;
no real Vault is admitted. At this source-level increment no new cache,
store or transport was introduced. The later private reader-session
eligibility proof is described under
[default installed mixed verified candidates](#default-installed-mixed-verified-candidates-130).

The internal `bindMarkdownObservedChild` consumer binds an already-owned
framed child to a separately checked Markdown authority. It reuses the
existing observed-session delivery and latest-hit navigation guard. A
response is delivered only after rechecking that authority; original
resolution uses the existing current Markdown resolver and exact hit match.
The existing observed modal and editor navigation are exercised against
this consumer, the Markdown read dispatcher, asynchronous in-memory framed
streams, and the actual synthetic index (including Properties and Unicode
editor coordinates). Catalogue replacement during response delivery revokes
the session. This is not a child launcher or a qualified host integration;
the caller must still establish admitted runtime and cross-process authority.

### Explicit verified-candidate search (incomplete corpus)

For the same owned synthetic profile, an opt-in alternative to strict
`--search` is `--search-verified ROOT` with the identical bounded JSON query.
This ranks the committed canonical SQLite index using the existing lexical
engine and typed Properties, admits only exact catalogue UUID/path bindings,
and checks each selected original via the existing current evidence resolver
(full source digest, byte locator, excerpt and committed generation). Only
verified candidates are returned; missing or changed originals are withheld.
Unsafe selected paths, malformed index or changed authority refuse the request.
At most the requested limit of ranked candidates is checked; withheld slots
are not filled from lower ranks. Every response has
`basis: "verified-index-candidates"`, `corpusFreshness: "unverified"`,
`completeWithinPlan: false`, `hits` and `withheld`. An empty result does not
establish absence across the corpus. This mode does not inspect unrelated
physical files, establish full scope coverage or infer new/deleted paths.
Ranking and Properties selection reflect indexed revisions; each disclosed
hit is verified against the corresponding exact current original revision.

The strict `--search` and `--resolve` operations, complete-plan coverage,
refresh/move/rebuild lifecycle and existing modal protocol remain unchanged.
Run the existing explicit refresh to reconcile the whole corpus. No watcher,
automatic refresh, persistent observation cache, second index, new service,
host activation or actual Vault admission is introduced. Only the single
quiescent owner may use the pilot. This is not a concurrent-filesystem
snapshot guarantee or a substitute for accepted operational parity and
resource gates. Do not silently substitute candidate results for strict
current coverage; future UI integration must display the distinction.

### Default installed mixed verified candidates (#130)

Under the [2026-12-21 owner decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/130#issuecomment-7900171211),
`--search-mixed-verified ROOT` accepts the same bounded JSON query as
`--search-mixed ROOT`. The explicit standalone `startObservedNamedMixedFixture(root, "verified")`
retains one owned framed CLI worker for repeated genuine operational queries.
Use its search operation for the 100 warm same-process CLI searches in the
operational scenario. The exact same query and verification path is exposed
by the one-request CLI. The standalone default remains strict.

The installed portable mixed owner selects `named-mixed-verified` at the
fixed reader launch, including replacement readers after selected refresh.
The modal and status bar disclose verified candidates and bounded withheld
counts, with corpus freshness and completeness unverified. Empty results
are non-exhaustive. The strict mode still returns its full current-plan
summary and remains the independent audit. Strict and verified reply shapes
are separately validated under the exact mixed catalogue and typed hit
rules. Original navigation uses the existing strict `--resolve-mixed` and
owned original protocol, with exact latest hit, canonical requery, revision
and typed locator verification before the original handoff. The modal's
existing cancellation, source events, serialized maintenance and authority
revocation continue to fence delivery and navigation.

This adapts the repository's Apache-2.0 verified Markdown candidate path at
`8c968a739757ec5a3f604847e8ebe8587ef7d7ca`, the existing mixed original
resolver, selected reads and fixed portable transport. No added dependency,
service, persistent cache or index. The owned verified reader retains a
private in-memory eligibility proof for its admitted catalogue and SQLite
connection, fenced by the database data version. A version change requires
renewed storage validation and eligibility calculation. The proof is scoped
to that reader session and discarded on retirement. Each query still
revalidates current catalogue/index identity and the exact selected original
bytes against the indexed revision before disclosing hits. Candidate ranking
reads indexed metadata; only selected source bytes are read per ordinary
query. See the
[prospective P1 resource and audit contract](../contracts/p1-basic-search.md#operational-verified-mixed-search-and-mandatory-strict-audit).
The bounded synthetic tests cover typed mixed parity, stale and deleted
candidates, unsafe/unmapped paths, malformed IPC, and guarded navigation.
The bounded installed synthetic host, native viewer and representative
trials are covered by the [P1 acceptance record](../product/ROADMAP.md#p1-synthetic-acceptance-and-next-delivery),
including exact carry-forward and merge verification. Earlier results retain
their original scope; actual-data admission remains separate.

### Bounded known-path actualization

After changing already registered Markdown originals in the disposable
profile, the owner can request a selected refresh:

```sh
printf '%s\n' '{"paths":["Архитектура/Решение 17.md"]}' |
  node tools/markdown-pilot.mjs --refresh-changed ROOT
```

The request contains one to sixteen distinct, exact, already registered paths
within the existing JSON input limit. The operation checks catalogue/index
membership, hashes only selected originals, rechecks authority and uses the
same durable generation/admission/extraction transactions as full refresh.
Unchanged selected revisions incur no staging writes. An `updated` result
reports only `changes.processed` and `changes.unchanged` for the selection;
`corpusFreshness` is always `unverified` and `completeWithinPlan` is false.
The canonical identity catalogue is not changed by this operation.

A missing or unregistered path, missing index without orphan sidecars,
catalogue/index membership mismatch, or pending revision outside the
selection returns `status: "reconciliation-required"` without staging.
Use full `--refresh` for these cases, create/delete events, restart or lost
notifications; use the existing explicit `--move` for an intentional rename
when its prerequisites hold. Unsafe paths, invalid index coordinates,
revoked authority or extraction/claim failure refuse the operation. An
interrupted or failed staged operation may leave pending generations; use
the existing reconciliation and exact-generation recovery procedure.

This is the same single quiescent synthetic owner contract, not an automatic
watcher, concurrent writer or proof that unselected files are unchanged.
The actual source/index limits remain in force for the data processed; full
physical corpus membership, byte limits and completeness must be established
by full reconciliation. The `--search-verified` mode never relies on hints
as proof of a hit: it checks each selected original independently. The
strict `--search` and its coverage contract are unchanged. No new store,
persistent cache, dependency or host activation is introduced.

### Verified-candidate modal session

An already-owned Markdown framed channel and its consumer can be bound
with the explicit out-of-band mode `verified` (the default remains `strict`).
The v1 request shape, runtime check, frame budgets and legacy fixture mode
are unchanged; a request cannot select a mode or supply a source path.
The consumer accepts only the matching result shape and admitted coordinates;
strict/candidate mismatches retire the session. A verified reply must contain
an unverified corpus label, false completeness and a bounded withheld count.

The existing search modal labels the verified-candidate mode throughout the
session. It displays the withheld count and states that an empty candidate
result is not exhaustive. Exact Markdown paths, Properties filters and
latest-hit navigation use the existing UI and original-resolution guard.
Navigation still uses the strict original-resolution route. An owner may
use the existing selected-refresh API between searches of a quiescent
profile; edits are not automatically scheduled by this change. Catalogue
replacement revokes the existing session and requires fresh admission.

The actual synthetic index is exercised through asynchronous in-memory
framed streams and an editor test double. This is not a qualified Obsidian
installation, actual worker launch, automatic watcher or cross-process
trust proof. It makes no new operational latency or completeness claim.

### Managed Markdown pilot actualization

The source-level `registerManagedMarkdownPilot` adapter accepts the same
owned disposable Markdown profile and a trusted, already-admitted verified
session factory and root-bound maintenance operations supplied by that owner.
The controller awaits these operations; it does not construct its own
synchronous maintenance backend. The existing `bindMarkdownMaintenance`
backend is for execution within the synthetic owner boundary, not the UI.
An already admitted executor must supply `verify`, `selected`, `reconcile`
and `close`, bound to the exact public synthetic source root. It uses the
existing modal and owner lifecycle. Startup
performs full reconciliation before creating the first reader. Vault modify
notifications enqueue at most sixteen distinct relative Markdown paths;
repeated notifications coalesce. They immediately invalidate displayed
results but do not perform I/O in the notification callback. The next search
applies the existing selected-refresh operation before dispatching its query.
This is lazy event-driven actualization, not a continuously running watcher.

Create/delete/rename events, invalid or excessive hints, an explicit
`uncertain()` notification and a selected `reconciliation-required` result
require full reconciliation. The adapter closes the prior modal and waits
for both its owned transport and its outstanding search/navigation operation
to finish. Reopen the search command to reconcile and admit a fresh session.
A rename notification is not identity evidence: ordinary reconciliation does
not infer a rename; use the existing explicit move contract for an intentional
identity-preserving move. Catalogue/authority replacement by another owner
is refused, not silently adopted. Dispose retires the session and prevents
further work. Hints never establish corpus freshness; the verified-candidate
mode and original verification remain unchanged. During an outstanding
maintenance operation, a further hint conservatively requires full
reconciliation and prevents admission or delivery from that operation.
Startup reserves its owner slot until reconciliation settles; disposal
awaits in-flight maintenance before closing the maintenance authority.

The adapter is tested against asynchronous in-memory frames, an editor/vault
test double and the actual synthetic index. It does not activate a host,
launch a worker, admit a real Vault, provide background refresh or establish
UI-thread resource acceptance. Awaiting a synchronous backend is not
thread offload. A production owner must provide an admitted off-thread
executor and qualify lost-event handling, resource use and recovery.
The fixed standalone Markdown reader now performs original resolution in its
existing child; the other admitted adapters retain their synchronous APIs.

### Owned Markdown original navigation

For `startObservedMarkdownFixture`, navigation is asynchronous in both strict
and verified modes, with no synchronous fallback or second process. The fixed
reader alone admits the compact `sourceId/revision/id/start/end` request.
Both ends require the latest accepted hit; search, cancellation and retirement
invalidate navigation eligibility. The child reuses the guarded canonical
resolver and full/selected physical reads respectively. The parent rechecks
authority and operation generation around the await, then checks canonical
base64, the full original digest, UTF-8 and locator before calling the existing
`markdownEditorTarget`. The modal retains its before/after editor checks.
Frozen/generic channels and the CLI keep their existing contracts.

This adapts project Apache-2.0 code at
`96099158511b374587a45580fcd6f048b931e8d4` (canonical resolver, guarded authority,
framed lifecycle and editor projection); no dependency or donor code is added.
It implements the bounded P1 CAP-01/02/08 navigation slice authorized in issue
#7 comment 7717328522. Tests are `markdown-async-original.test.mjs` and the
pinned-process parity cases in `markdown-owned-reader.test.mjs`.

The dedicated original frame ceiling is 87,512 bytes: canonical base64 for
64 KiB plus bounded envelope overhead. Search replies remain 65,536 bytes and
requests 4,096 bytes. One bounded write may await stream backpressure; another
write while outstanding is refused. This trades bounded encoding/copying and
parent digest/projection work for moving physical reads and canonical SQLite
resolution off the caller. Parent authority binding and catalogue verification
remain synchronous; this is not full UI-thread or host qualification. EM must
run pinned strict/verified parity, full acceptance and the paired 9,998-note
comparison before making resource claims. Earlier 317→39 ms selected-resolution
measurements describe the predecessor, not this transport change.

### Named mixed search modal (source-level)

The explicitly bound `registerNamedMixedPilot` adapter reuses the admitted
named-mixed reader, observed modal and canonical index. The trusted owner
supplies a session factory for the exact public synthetic source root and
an asynchronous binary viewer opener. The adapter accepts strict and verified
named-mixed sessions and refuses Markdown-only and generic mixed fixture
sessions. Search reports strict observed plan coverage or verified-candidate
disclosure according to the session mode, renders exact paths (including
original extensions), PDF page/line and DOCX structural coordinates, and
preserves Properties.
Markdown opens through the existing guarded editor selection. For binary hits
the supplied opener receives only the canonical path and profile and must
synchronously return an owned lease: `ready` is a promise for the current view
(path/profile, digest of the bytes actually loaded, synchronous locator
selection); `retire()` synchronously returns true only after irrevocably
cancelling the operation and releasing its pending/acquired resources, including
preventing late activation. Opening has a one-second synthetic harness deadline.
Close, input/source invalidation, timeout, rejection and failed verification
retire the lease. Malformed readiness, including throwing accessors, also
triggers retirement; only a synchronous true acknowledgement permits recovery.
Rejected asynchronous acknowledgements are observed but neither accepted nor
awaited. Missing acknowledgement quarantines the registration (no new owner,
disposal reports failure). A thrown opener must not leave resources.
Successful guarded synchronous selection transfers the view to the host.
After asynchronous opening the adapter rechecks the exact current hit,
original target, authority and view path/profile/revision before selecting
the canonical locator. Closing holds ownership until the reader and in-flight
operation settle. This is a trusted host contract, not proof that arbitrary
host code honours retirement or meets real UI latency requirements.

This is the bounded synthetic adapter, not an implementation or qualification
of a real PDF or DOCX viewer, a host launcher, automatic actualization or
permission to access a real Vault. The trusted host must independently
establish actual viewer identity and exact locator rendering. No DOCX page
number is inferred. No additional reader, extraction or index is introduced.

### Managed named mixed actualization

The explicit `registerManagedNamedMixedPilot` composes the existing managed
hint coordinator and typed original modal with a **mixed** admitted
maintenance authority for the same public synthetic root. Startup reconciles
before starting the named-mixed reader. Modify hints coalesce up to
sixteen admitted relative Markdown/PDF/DOCX paths. The next search processes
only changed compatible revisions; notifications invalidate displayed hits
immediately. A selected receipt never asserts corpus completeness. Strict sessions
independently observe and verify the entire physical plan. Ordinary verified
sessions verify the selected candidate originals.
Unknown paths, create/delete/rename, overflow and uncertain or concurrent
notifications require full reconciliation after retiring the old reader and
outstanding operation. Ordinary rename notifications reconcile remove/add;
only the existing explicit trusted move preserves logical identity on rename.

`refreshChangedNamedMixed` uses the selected Markdown read/refresh pipeline,
canonical staging, grouped Markdown completion and individual binary
admission. The caller must supply the already-admitted extractor adapters;
no parser executable or arbitrary options are accepted from the UI or IPC.
The selected operation does not rewrite the identity catalogue and does not
re-extract unchanged revisions. Pending work outside the selection or missing
catalogue/index coordinates requires reconciliation. Durable interrupted
claims require the existing explicit exact-generation recovery, never a blind
claim reset. The same canonical index and physical source checks determine
search disclosure, even following a failed refresh.

`bindNamedMixedMaintenance` reuses the fixed Markdown maintenance owner's slot,
framed request/reply validation, child retirement and authority rebind. It
requires the pinned runtime and a trusted synchronous factory for an admitted
mixed child with piped stdio. The factory must return an owned child or throw
without leaving resources, and establish containment/retirement of any native
descendants. The operation is reserved before the trusted factory runs. A reentrant
request is refused, and close during startup cancels the returned child and
waits for retirement before releasing the slot, without dispatching the
request. An unsuccessful spawn without a positive PID is never signalled;
retirement still requires close. The shared slot is
process-local, not an interprocess lock for
arbitrary external writers; existing trusted single-owner and canonical claim
constraints still apply. The child uses `executeNamedMixedMaintenance` with
its locally admitted adapters. The fixed standalone Markdown worker remains
Markdown-only; no new native execution route is admitted here.

This adapts project Apache-2.0 code at
`b06c5a1e086dc757c5146da95609003f382058ea` under issue #7 comment 7739629520.
`named-mixed-actualization.test.mjs` and `named-mixed-managed.test.mjs` exercise
canonical selected writes, failures, structural reconciliation, invalidation,
owner contention and disposal. The pinned test peer uses opaque synthetic
binary identities and deterministic typed evidence, not a native parser.
The explicit `bindPortableNamedMixedPilot` composes that trusted mixed
child factory with the portable packaged Node capability, asynchronously
verified mixed authority and serialized physical reader/writer lifetime.
The factory is invoked with the checked fixed executable and owned root,
not from any renderer configuration or request frame. The portable owner starts the verified mixed reader by default. The logical
session retains that mode during selected refresh and reader rotation.
Full reconciliation is refused while the portable reader is owned;
only after its retirement may the shared maintenance owner rotate the
catalogue token. Closing the composed owner revokes new work and waits
for pending reader startup, late replacement and confirmed retirement
before releasing the common root reservation; failed retirement retains
the reservation. The installed-artifact supplemental witness uses the fixed
synthetic test peer with the admitted Node, not a native parser or a viewer.
The installed desktop defaults to Markdown-only. An explicitly requested
native mixed development candidate is described below; actual mixed host
activation still requires independent admission and qualification.

The shared packaged `serveMaintenance` entry admits exactly one bounded frame
only after EOF, using the existing root and runtime checks. The fixed Markdown
wrapper selects only its Markdown executor. A trusted mixed launcher supplies
its executor and already-admitted adapters out of band, not through a frame.
The installed synthetic mixed witness now executes that packaged entry and
canonical mixed operation; the opaque adapter remains a test-only caller.
Malformed, extra and stale-authority requests refuse mutation. This reuses the
existing transport, not a native launch or descendant-containment admission.
The separately accepted native100 result ([receipt](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7802061074))
qualifies the frozen functional witness, not this integrated native launcher.

The development fallback is an asynchronous test adapter around synchronous
canonical operations, not offload. No new dependency, database or normative
KMM contract. Representative host, runtime-native extraction, lost-event,
recovery and resource qualification remain P1 obligations.

## Local desktop plugin artifact (INSTALL-01)

The local Linux x64 package is a **disabled synthetic pilot**, not a released
community plugin or permission to launch Obsidian. The host allowlist is empty
at this revision: the assembled `main.js` rejects activation before accessing
Vault coordinates or launching a worker. `minAppVersion` is manifest metadata,
not security qualification. The loader uses the official `PluginManifest.dir`,
`Vault.configDir` and `FileSystemAdapter.getBasePath()` contracts. The
[pinned official declaration](https://github.com/obsidianmd/obsidian-api/blob/3dd534d82a0bba0cc383657c95d83fa351646d72/obsidian.d.ts#L7422-L7427)
defines `manifest.dir` as a Vault path, not an absolute filesystem path;
`getBasePath()` provides the absolute Vault root (lines 4499–4503), and
`configDir` identifies the configuration folder (lines 10255–10261).
Declaration SHA-256: `e6e2edfbeb61fcd325002208983356c199551cd9d791e529c5cdd3f3b6e2eea8`.
The entry requires the exact Vault-relative `<configDir>/plugins/okp-basic-search`
coordinate before joining it to the qualified absolute Vault root. An absent,
absolute, noncanonical or wrong config path is refused. The current
inventory permits only a single canonical hidden config directory, including
custom names. Visible or nested config paths are refused, not indexed.

From a clean, exact independently reviewed commit, using the previously
qualified publisher archive, prepare and verify the artifact locally:

```sh
node tools/local-plugin.mjs build /absolute/path/to/node-v22.24.0-linux-x64.tar.xz
node tools/local-plugin.mjs verify "$ARTIFACT" "$DIGEST"
```

The build prints the fresh artifact path, commit, receipt SHA-256, entry count
and byte count. Preserve the digest independently of the artifact. It is an
integrity receipt, not a signature or protection from an active same-UID
attacker. The builder uses the existing explicit source manifest, the locked
production YAML dependency installed offline with scripts disabled, the pinned
Node executable and publisher license. No global installation or network
fallback. It records file membership, modes, sizes and exact SHA-256; a missing
cache entry, archive, runtime or changed content fails closed.

For an already prepared owned synthetic pilot, with Obsidian **not running**,
prepare the intended hidden config directory with `community-plugins.json`
containing `[]` and an empty or existing private `plugins` directory. The
operator chooses the actual config directory, e.g. `.obsidian` or `.local-okp`.
The installer does not create, enable or rewrite profile configuration:

```sh
node tools/local-plugin.mjs install "$ARTIFACT" "$DIGEST" "$ROOT" .obsidian
node tools/local-plugin.mjs remove "$DIGEST" "$ROOT" .obsidian
```

Install refuses an existing plugin directory, normalizes modes in the fresh
private staging tree, verifies the staged copy, then renames it into place. Remove requires a disabled quiescent profile and the
same independently retained digest; unknown or modified members are preserved
by refusing removal. Exact permission modes are checked for the artifact root
and nested directories (`0700`), including special bits, and the integrity
receipt (`0600`); mode-only modifications are not repaired or removed. Rollback is removal of this exact disabled install, then
optional reinstall of the previously verified artifact; no existing install is
overwritten. Never remove while an owner or child is active. The tool does not
claim crash-atomic recursive removal or adversarial concurrent file protection.
Real Vault installation, host activation, actual UI and full lifecycle/resource
acceptance remain separate. Test doubles are not an admitted Obsidian runtime.

## Recurring portable host authority (HOST-02a)

The portable host's recurring catalogue verification uses bounded asynchronous
descriptor reads (64 KiB chunks), with the same exact SHA-256, byte ceiling,
growth sentinel, single-link regular-file admission and descriptor/path
identity checks as the standalone synchronous route. An observed mismatch
permanently revokes authority. The parent reserves an operation before the
first await, checks authority before dispatch and after response, and rejects
overlap and results invalidated by cancellation or close. Maintenance retains
the existing writer ownership until in-flight checks and child retirement
settle. Worker and standalone verification remain synchronous; initial binding,
full reconciliation rebind and actual renderer qualification remain separate.
This is cooperative host I/O, not offload of all hashing or metadata work.

The managed host carries the existing UI/actualization current-operation
predicate across the new pre-dispatch await. Notification and disposal
invalidate the pending predicate synchronously. An invalidated maintenance
request must not start a child; the existing owner remains held until the
verification and any already-owned process settle. The bounded search shape is
validated before snapshotting its fields; noncanonical hidden, accessor or
extra fields are refused rather than normalized. Host admission and UI
currency are both checked before reader and maintenance dispatch. This does not qualify renderer
startup or full host retirement.

## Packaged native mixed launch boundary

The accepted installed native witness (issue #7, comment
[7803796358](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7803796358))
demonstrated four admitted conversions and retirement in the existing mixed
maintenance path. The packaged synthetic launcher promotes that fixed boundary,
not the disposable witness or its four fixture identities.

`bindPortableNativeMixedPilot` composes the existing mixed owner and reader
with the fixed packaged writer. An independently admitted outer Linux host
must supply a verified read-only native rootfs, empty input, public byte
authority, read-only parent scope and the three private writer cgroup control
mounts. No request chooses a converter, executable or path. The entry enrolls
before IPC, and actual child close is acknowledged only after the dedicated
subgroup is empty; a missing retirement fence retains ownership. The native
peer sees only immutable stdin bytes and the packaged adapter subtree in its
own offline nonroot namespace. It retains the admitted size, deadline, CPU,
scratch and reply bounds; the synthetic authority is not a product index.

The package remains disabled by default. The desktop entry selects Markdown
unless the isolated launcher explicitly supplies
`OKP_SYNTHETIC_NATIVE_MIXED=1`. The existing development-host admission and
fixed native factory both remain mandatory; failed mixed binding never falls
back to Markdown. A fresh exact mixed-host activation decision and verified
runtime mounts are required before execution. Source-level tests are not
actual mixed UI, representative resource or operational qualification.

### Native PDF handoff (desktop candidate)

The owner-directed reuse decision and actual-host observations are recorded
in issue #7 [7812172072](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7812172072)
and [7812471859](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7812471859).
The pinned Obsidian 1.15.1 host opened pages 2, 1 and 2 in new native tabs
with the correct visible page, toolbar, marker and canvas. A same-leaf
transition did not meet that oracle. The public `Workspace.openLinkText`
Promise neither attests loaded revision/page nor guarantees cancellation.

The historical [reference-only candidate review](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/117#issuecomment-7825719819)
and [disabled staging evidence](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/117#issuecomment-7826227753)
remain valid only in their original scopes. The
[owner-approved handoff decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7826222219)
replaces the prospective manual-reference route, not those results.

After canonical current-hit requery and original revision/profile/locator
verification, the native mixed adapter resolves the exact Vault file and
Metadata Cache identity with empty source context, rejects ambiguous delimiters
and synchronously checks current authority and abort before
`Workspace.openLinkText(path + "#page=" + page, "", true)`. The
[documented page fragment](https://obsidian.md/help/embeds) is passed as one
user-initiated new-tab request, never a renderer lease. No extra Promise
continuation between final synchronous checks and dispatch. The final
canonical original read is asynchronous; unobserved external edits after it
are not detected merely by path/metadata identity (N-04). Delivered source,
scope and input invalidation, including observed ABA, rejects the old action.
No synchronous full-document read or claim of atomic current bytes at dispatch.

OKP waits at most one second for the host request (cooperative event-loop
deadline), or stops waiting on abort. A resolved Promise is an accepted
request, not verified display; deadline or post-dispatch abort yields only
requested status. A failed request is distinct; rejected Promises remain
observed after timeout or unload, with a generic diagnostic and no replay.
A successful/requested handoff closes the search modal so the native tab
can be used; errors while current are disclosed without claiming display.
The ordinary user tab is host-owned. OKP neither detaches it nor claims to
cancel an already dispatched action. Actual correct page/file and host
ownership must be verified independently in the isolated installed witness,
including repeated requests and tab counts. No private viewer API, clipboard
step, new renderer, dependency, extraction or storage.

The verified binary lease and Markdown selection contracts are unchanged.
If any lease/startup retirement is unproved, disposal rejects before
closing maintenance or releasing its existing root reservation; no
same-process replacement on the quarantined root. Confirm isolated host
retirement and recover by the existing admitted startup procedure, not
plugin reload or a presumed successful Promise. New source, activation and
result reviews are required for the handoff candidate; the previous
reference-only approval is not inherited. No real Vault, host activation
permission, representative resource qualification or phase close follows
from this source change.

### Native DOCX handoff (desktop candidate)

The [owner decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/117#issuecomment-7855226776)
and [final selection and dispatch](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/117#issuecomment-7855240482)
define the revised [P1 DOCX contract](../contracts/p1-basic-search.md#native-docx-handoff).
The installed entry's fixed mixed registration uses the same canonical
requery and original resolver as PDF. The shared native handoff validates
the DOCX profile, structural locator, exact Vault path and Metadata Cache
resolution before the final synchronous current-authority and abort check.
It calls `Workspace.openLinkText(path, "", true)` once. The request has no
page, paragraph or cell fragment. Waiting and late rejection handling share
the PDF deadline and host-owned tab semantics.

On request acceptance or timeout while current, the search modal closes
after presenting the exact part, structural path, cell range if present and
excerpt from the selected canonical hit in a dismissible plain-text Obsidian
Notice. The message distinguishes accepted from requested and labels viewer
display unverified. Only one receipt is retained; observed source/access
changes, another search command or unload clear it. If Notice construction
fails, the modal retains the reference and request status with stale actions
cleared. A rejected or thrown workspace request produces an explicit failure.
There is no public viewer-registration preflight in this route; compatible
viewer availability and actual in-Obsidian display must be witnessed.

Office Lite Viewer 0.3.6 (MIT, source
`d1d8448286f4230e1c4aa776ca3c3461d73b5539`) is the optional selected
qualification candidate following static source review. Plain-text viewing
is sufficient for the P1 handoff oracle; arbitrary paragraph/cell visual
positioning is deferred to P2, and XLSX is viewer compatibility only.
No viewer is bundled, required as a dependency, installed or activated.
The [prior exact-source checkpoint](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7836451775)
remains historical. A changed candidate needs fresh independent review and
CI. HOLD_ACTIVATION and HOLD_MERGE remain until the established mixed
host/native admission gap and installed witness requirements are resolved.
The witness must include a compatible viewer, exact original in-app display,
visible canonical paragraph and cell evidence, missing-viewer behavior,
repeated requests, tab ownership, invalidation and retirement, strict mixed
search and CLI parity, alongside the existing resource and recovery gates.

### Bounded native launch receipts and interrupted ownership

The fixed synthetic native converter synchronously emits a bounded
`OKP_NATIVE_RECEIPT` record on the inherited diagnostic stderr before
each admitted spawn, on validated return, and on exact-byte denial.
Records contain only kind, public fixture revision, writer PID and
monotonic timestamp. A failed pre-spawn receipt prevents dispatch.
Stdout remains the existing framed maintenance IPC; no new request field,
store, service, polling or selectable sink is introduced. An unmatched
attempt is not a successful conversion. These diagnostics are confined to
the admitted public/synthetic route, not a production telemetry policy.

A writer killed during binary extraction can leave a durable pending
claim. Do not clear it by assuming successful process retirement.
After actual exit and the owned subgroup fence, the bounded witness
checks exact pending source/revision/profile, the abandoned claim and
absence of evidence; it uses the previously accepted explicit
exact-generation remove/stage recovery without invoking another parser.
The fresh pending generation has no claim; unrelated committed evidence
and the catalogue identity remain intact. This is not automatic recovery
or permission to mutate a real Vault.

### Read-only native source mount topology

The pinned native rootfs has an empty `/src`, not a precreated
`/src/worker`. Mount a private bounded 1 MiB tmpfs at `/src`, bind only
the installed worker directory at `/src/worker` read-only, then remount
`/src` read-only. The peer verifies that its source mount is read-only,
bounded and contains only the worker subtree. No rootfs or package bytes
are changed and no wider payload is exposed. Reduce inner scratch from
704 to 703 MiB: outer tmpfs 256 MiB + inner tmpfs 64 MiB + scratch
703 MiB + source mount 1 MiB = 1 GiB. Resource, authority, namespace
and ownership requirements remain unchanged. The non-parsing installed
probe must establish actual import, sandbox, preparation and inventory
success before another native activation is requested.

## Native index status and right sidebar

The first desktop status slice implements the owner-directed
[UX-STATUS-01](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/108)
and [UX-STATUS-02](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/109)
using the pinned public Obsidian declaration already cited above. One status
item is registered only on the admitted synthetic desktop path. Click, Enter
or Space reveals the same native right-dock ItemView; startup does not create
or reveal a leaf. The status projection observes the existing managed
actualization lifecycle in both modes. Verified-candidate Markdown and mixed
replies populate last-query aggregates. Strict mixed plan coverage stays in
the modal; the status item does not infer a verified or withheld count from it.
There is no new query, inventory scan, background timer, process, dependency
or persistent store. Repeated identical state snapshots do not render again.

The label distinguishes pending, checking, checked, changes pending, error
and unavailable. Last verified query count, withheld candidates and processing
duration (including existing maintenance/IPC, excluding UI rendering) are
query-local aggregates, not corpus totals. Unknown source/outcome totals and
index size remain unknown; corpus freshness and completeness remain unverified.
The projection retains no paths, source text or query terms. Source events,
authority revocation, unexpected reader retirement and disposal clear cached
aggregates; a normal modal dismissal keeps the last query. A late invalidated
reply is not reported. Optional UI failure must not block search or owner
retirement. The native panel reuses the same in-memory snapshot and detaches
only its own view type on unload. The native Search OKP button invokes the
same guarded managed search callback as the command palette. Merely opening
the panel does not start maintenance or search. Closed, replaced or retired
view controls cannot invoke that callback; the existing search owner checks
admission and serializes open/retirement. The sidebar presents the same snapshot
as native index/coverage, maintenance (when observed), and search sections.
Its explicit action stays mounted while metrics update, preserving native
keyboard focus; a detached or retired control cannot invoke search. Actual
compactness, theme, collapsed sidebar, keyboard, coexistence and resource
behavior require separate authorized isolated Obsidian UI qualification.
This slice does not change
P1 close criteria or admit the mixed/native product route.

### Copied search and index sidebars (#205)

A restored left search leaf uses the existing copied registration to mount
the query and Properties controls when search is admitted. Explicit commands
and the ribbon reveal the leaf and focus the input. Restoring the form runs
no query or reconciliation. Under [ADR-0003](../adr/0003-generation-aware-reconciliation.md),
a previously reconciled reader may serve verified candidates during
read-only discovery. The status shows that originals are being checked.
An unchanged run retains the form. A dirty event or mutation withdraws
old results and the leaf shows the reason search is unavailable. After
rebind the same leaf mounts a fresh form without replaying the query.
A connection failure can be retried through the search command.

The operational right leaf presents index status, coverage and maintenance
controls. The managed pilot described above retains its Search OKP action.
Synthetic lifecycle tests exercise the shared modal and owner notifications.
Native restart, reinstall and language relaunch still require host evidence.

### Copied operational recovery (#247)

For #244, review each plugin message in context in both locales. Show only
what supports an action, navigation, a result, current status or a material
limitation. State the impact and offer only enabled actions. Avoid repeated
warnings and implementation details. Keep diagnostics in their existing
channels or explicit details.

The right leaf, status bar and accessible tooltip share the recovery outcome.
When retry is blocked, search is unavailable and the administrator is a
source of help.
Only a timeout before dispatch with confirmed child exit and clean subgroup
retirement offers **Retry reconciliation**. The owner checks admission and
the current receipt, mapping, catalogue and empty writer group before offering
the action and again on use. A visible change cannot start a retry. The single
retry allowance resets after completed reconciliation and verified reader
rebind. Search stays fenced through an incomplete retry.

Receipt publication precedes reader startup. The owner distinguishes the
initial receipt pin, initial snapshot, reader startup, receipt recheck,
mapping and grant verification, registration and final reader admission.
If cleanup fails or pilot access is later revoked, the owner retains the
first terminal stage and records the additional condition separately.

For a blocked retry, record the accepted package revision, phase sequence,
fixed reason and retirement outcome locally. Check admission, resource limits,
SQLite and receipt state as applicable. Confirm retirement before reopening
Obsidian through the existing admission route. Exclude paths, tokens and raw
errors from shared evidence. A failed stage alone cannot establish the
underlying runtime cause.

## Compact result excerpts (#128)

The shared search modal (`tools/synthetic-plugin-fixture/search-modal.cjs`)
renders the location and preview disclosure metadata (`FTS match`,
`First window ...` plus `[offset, end) of length UTF-16 units`) verbatim, then
clips only the excerpt text to at most 240 code points and four lines. The
preview disclosure is therefore never consumed by the excerpt budget, even for
long labels or locators. A long row is a native navigation `button` with
`aria-expanded` on a separate native `Show more` / `Show less` button; the
navigation button carries `max-width: 100%; height: auto; white-space: normal;
overflow-wrap: anywhere`. Expansion restores the exact delivered excerpt and
collapsing restores the bounded view. Invalidation and generation guards keep
stale rows and toggles inert.

`tests/support/synthetic-layout.mjs` adds a deterministic, reproducible
synthetic text-layout model at a 1024×799 viewport (fixed monospace cell
metrics and a conservative reduced content box). `tests/compact-excerpt.test.mjs`
uses it to check wrapped result height, navigation/toggle control bounds,
240/241 and multi-line clipping, preview disclosure retention and the negative
fixed-height/no-wrap controls. This synthetic model is **not** actual host
rendering evidence: the issue's required real 1024×799 Obsidian layout,
text/control bounds, wrapped height and overflow/clipping witness still needs
an admitted isolated Obsidian host and remains missing; it is not fabricated
here.

The owner-local Markdown status projection may show the last observed successful
maintenance operation (full reconciliation or selected refresh, UTC completion
time). A verification-only check or query retains that observation without
inventing a new update time. Selected processed/unchanged counts describe only
the existing selected maintenance receipt, not indexed corpus coverage. An
invalid, stale, failed or revoked observation is unknown; no extra scan, index
read, background polling or persistent statistics are introduced.

The same ordinary-owner full reconciliation already computes scoped outcomes
from the canonical current-plan summary. Its existing maintenance reply carries
only the six bounded aggregate counts, accepted against the rebound catalogue
size; the status surfaces show complete, empty, partial, pending, failed and
unsupported Markdown outcomes at that full reconciliation. Verification alone
retains the observation. Selected refresh, staleness and retirement invalidate
it; no complete-corpus or present-time coverage is inferred. Other owner modes
do not emit these counts. No additional read, query, scan or polling is introduced.

The restricted ordinary owner also reports logical index bytes from its existing
validated DB and present SQLite WAL/SHM/journal coordinate observations after a
successful catalogue verification. Both native surfaces show the last checked
sum, which is not an atomic filesystem snapshot, allocated disk space, total
cache size, or corpus coverage. Verification can update the size; a successful
query retains it. Staleness, unavailable/invalid size, failure or revocation
clears it. Public and mixed owners leave size unknown. No new stat, read, SQL,
polling, storage or protocol operation is introduced.

## One-shot copied writer attribution (#256)

The [31 December 2026 decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8254983552)
covers CAP/AC-01, 02 and 08 on base `a3552c10dbadf23f4ef34f69edce6a8334a7bd19`.
The #270 pilot recorded 17.793 s warm and 38.497 s cold with active verified
search. The #271 descriptor hold remains in force. Reuse the Apache-2.0
copied owner, worker, bounded transport and fixtures under ADR-0003 and the
[phase audit](phase-attribution-256.md). This decision permits an optional
projection on the admitted writer reply only. No added descriptor, message,
persistent measurement, dependency or authority.

The trusted local caller can supply a synchronous, bounded in-memory sink
as the fourth argument of `createCopiedOperationalOwner`. Use the first plan
or pass `true` as the fifth argument to select the first plan after successful
startup. At #272 the normal desktop entry supplied neither. No setting, event, request,
grant or corpus value selects measurement. The launcher sets
`OKP_WRITER_PHASES=1` only for the selected admitted worker. The worker
removes it before native adapter setup. The package and role checks, write
barrier, deadlines and subgroup retirement remain mandatory.

Encode the canonical final frame first. The optional `writerUsV1` field
contains eight nonnegative integer microsecond durations, bounded together
by the 240 s writer limit. The opt-in parent removes only this key from
a success candidate and applies the exact product validator. Unknown keys
fail validation. A missing, malformed, incomplete, excessive or inconsistent
sample is discarded. The sender falls back to the original bytes if the
extension fails or exceeds the existing 65,536-byte payload limit.
No diagnostic retry or additional write follows. The parent checks the
child sum against dispatch through validated reply and accepts a sample
only after successful close. Child time before dispatch can invalidate
this comparison.

The local sink receives one numeric vector. The order is

- Window count, then eight cumulative child durations. Boundaries are
  worker entry after imports, request acceptance, adapter setup and rotation
  arming, owner admission, discovery and memo flush, publication or unchanged
  proof, reconciliation, cleanup, and reply construction including ordinary
  encoding. The publication interval can include waiting for retirement.
- Total dispatch through validated reply and validated reply through close.
- Actual reader retirement count and duration, then rebind count and duration
  through final admission. An empty slot has no retirement. Retention has
  no rebind. A shared drain is counted once.
- Total durable receipt publication and enclosing plan duration from initial
  indexing or discovery notification through reconciled notification.

Use monotonic elapsed microseconds within each process. Do not sum nested
intervals. Missing windows, clock faults, overflow, interrupted plans,
failed admission, disposal or trial expiry suppress delivery. The 240 s
trial bound applies independently of timer scheduling. A paused receipt
suppresses projection and parent observation even after all eight marks.
The missing window prevents cumulative delivery even when checkpoint
publication and reconciliation succeed. Module loading,
host launch, separate enrollment, reader child readiness, search and
presentation internals remain unknown. The vector cannot establish readiness,
freshness or a performance improvement.

### Qualification and rollback

The [#272 review](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/272#issuecomment-8255322628)
corrects the earlier pressure receipt. An ordinary reply in both modes
requires zero samples even with the selector enabled. The discriminating
DEV comparison used the same inline frame on both parents. Node 22.24.0
released eight slots after reaching EMFILE immediately before each spawn.
The normal launcher and retirement proxy used a Bash peer and synthetic
admission and group state. The supplied read-only baseline lacks core.
Both runs resolved those imports from the candidate checkout. The baseline
launcher, child owner, protocol and retirement code ran directly from the
accepted source. Native enrollment and installed packaging require separate
verification.

| Parent        | Ordinary                    | Inline enabled                               |
| ------------- | --------------------------- | -------------------------------------------- |
| Accepted base | Exact product, zero samples | BAD_RESPONSE, zero samples, assertion exit 1 |
| R1 candidate  | Exact product, zero samples | Exact product, one checked sample, exit 0    |

All four peers exited successfully with one enrollment and five empty
group checks each. The R2 focused run covered the actual copied writer,
reader, registration and modal with synthetic clocks and transport. A late
work-window expiry after the reconciliation mark preserved the paused
receipt, published it and the subsequent reconciled receipt, restored
verified search and delivered zero samples. Retained discovery kept the
first reader. Mutation withdrew it before writing and rebound the next
generation. The tests check all 17 entries and enclosing bounds, including
a two-window follow-up, and suppress delivery on failed retirement or unload.

The supplied R1 host record for `4faa93267a70a2f80fadaa81e5f97e946e9eb1e4`
identifies `okp-256-inline-phase-proof-20261231.py` with explicit
`gpt-6.2-sol` high, catalog verification, fresh admitted capacity guard
at 1798722878 and bwrap isolation. The host reports local `make quick`
and hook PASS before publication intent. The dispatch record establishes
the requested route. Server-resolved identity is unknown. The host owns
the R2 quick receipt and exact revision verification.

Three paired unchanged one-note windows on one synthetic copy took
32.441/28.460, 32.736/31.669 and 44.206/28.987 ms off/on. Order alternated
off/on, on/off, off/on. Canonical frames matched. The smallest of 100
positive clock deltas was 68 ns. One event-loop turn before each window
took 0.067–1.029 ms. This screen includes the writer and projection in
process. Its variation and small sample preclude a latency conclusion.

After independent exact review, required CI, protected delivery and post-merge
CI, qualify the pinned package in existing TEST with the synthetic corpus.
Verify selector isolation, pressure, unchanged and changed generations,
retirement, cancellation, recovery and ordered verified results. Only under
existing host authorization use the established PREPROD profile, copy and
canonical index. Compare matched warm and cold endpoints separately, including
active verified search and immediate counted results. Stop on lost authority,
pressure, uncertain retirement or changed product outcomes. Select optimization
from measured costs toward ≤5 s warm and ≤10 s cold. PROD requires separate
authority.

Rollback starts by omitting the sink. For package rollback, confirm retirement
and recover the current receipt under the existing procedures, then restore
the complete previously admitted package through protected delivery. Keep
the canonical index and originals. Never mix parent and child revisions.

### Installed caller qualification (#256)

Historical #273 procedure. Use the [installed phase Notice](#installed-phase-notice-256)
for the current decision.

The [owner continuation](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8256054751)
and [author dispatch](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8256158863)
cover CAP/AC-01, 02 and 08 on base `17fbe2b83f6a99d76c66f591b1e9e32e5cfd9c07`.
Reuse the Apache-2.0 [artifact verifier](../../tools/local-plugin.mjs),
[native admission](../../tools/internal/native-host.mjs), installed
[owner](../../plugin/desktop/copied-operational-owner.cjs) and
[event binding](../../plugin/desktop/copied-index-controls.cjs).
The [caller](../../tests/support/copied-phase-qualification.mjs) stays in
the trusted checkout outside the artifact. Its [focused checks](../../tests/copied-phase-qualification.test.mjs)
exercise admission refusal, independent writer checks, drain ordering and
event teardown with synthetic inputs. The #272 enrollment hold requires
actual installed evidence. Ordinary TEST took 0.971 s for reconciliation
and 2.964 s for launch. The #270 PREPROD comparison remains 17.793 s warm
and 38.497 s cold.

1. After independent exact review, required CI, protected delivery and
   post-merge CI, start with the existing isolated TEST and synthetic input.
   Pin the delivered commit, complete installed artifact, independent
   integrity digest, runtime and host environment. Run the existing
   `tools/local-plugin.mjs verify` against the installation before launching.
   Keep the package immutable. The existing launchers lack the support
   mount ([host preflight](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8256320924)).
   Obtain explicit host approval for a single session-only addition to the
   existing isolated launch arguments, `--ro-bind "$reviewed" /okp-qualification`.
   Use an immutable, verified export of the delivered public tracked tree
   at `reviewed`, including the caller and its relative imports from
   `plugin`, `tools` and `core`. Check the exact tree against the reviewed
   commit before launch. Exclude Git metadata, untracked files, private
   data, links outside the tree and writable aliases. Require a single
   read-only mount with no submounts in the renderer. Keep all existing
   isolation, package and native mounts. No writable scratch substitute,
   launcher edit or copy into the plugin. Retire the temporary mount with
   the session. Without approved delivery, stop before invoking support.
   Confirm the existing native scope, fixed mounts,
   exclusive writer group, grant, receipt, canonical index and resource
   limits. Require one renderer and one operator. Exclude concurrent
   commands, edits, reloads, shutdown and other owners during the trial.
2. In the ordinary installed session, complete reconciliation and verify
   counted search and original navigation. Close the search surface and
   wait for idle workers. This positive witness matters because the entry
   can also settle retirement without a successful bind. In the same
   renderer, first verify that the existing trusted local CLI can await
   an async expression and resolve the host's own `require("obsidian")`
   and the reviewed support module. Check the actual loaded OKP reference
   against that renderer's app, Plugin class, manifest, adapter and OKP
   retirement getter. The lookup must be a witnessed read-only inspection
   on this exact host. For example, where the operator has observed
   `app.plugins.getPlugin("okp-basic-search")` returning the active instance,
   verify that lookup twice in a local CLI preflight before using it.
   Never use the manager for lifecycle transitions. If the live reference,
   host exports, awaited execution or ordinary restoration cannot be
   established, stop before unloading. Substitute the independent installed
   package digest for `digest` locally in both expressions.

   [The builder](../../tools/local-plugin.mjs) writes `main.js` as the exact
   [desktop entry](../../plugin/desktop/entry.cjs) followed by
   `module.exports = module.exports.createDesktopPlugin(require("obsidian"));`.
   The caller compares those bytes after full verification. It requires the
   already loaded CommonJS main export to own the live instance's prototype
   and unload method, and that module's `require("obsidian")` to return the
   same API object as the CLI. The entry's `loadOperationalPayload` requires
   the absolute installed owner and controls paths under `payload/plugin/desktop`.
   For each, the caller checks the canonical filename, the unique loaded
   child of that main, the identical module in the caller's read-only cache
   lookup and the same exports through ordinary resolution. This ties
   `createCopiedOperationalOwner` to the same module-local `reserved` flag.
   If the host evaluates the entry in a separate wrapper, hides its module
   graph, resolves a different API or fails any identity check, stop with
   the ordinary owner intact. Never load a second main, inject a loader,
   change cache entries or infer identity from filenames alone.

   ```js
   (async () => {
     try {
       const api = require("obsidian");
       const active = app.plugins.getPlugin("okp-basic-search");
       const support = require("/okp-qualification/tests/support/copied-phase-qualification.mjs");
       if (typeof support.qualify !== "function" || typeof support.preflight !== "function")
         return false;
       if (active.app !== app || (await support.preflight(active, api, digest)) !== true)
         return false;
       return (
         active === app.plugins.getPlugin("okp-basic-search") && active.retirement === undefined
       );
     } catch {
       return false;
     }
   })();
   ```

3. Only after literal `true`, use one awaited local expression with the
   same verified lookup.
   Keep the result local until all acceptance checks pass. Use the host's
   existing trusted invocation only. No global bindings or persistent
   session state are needed.

   ```js
   (async () => {
     try {
       const api = require("obsidian");
       const {
         qualify,
       } = require("/okp-qualification/tests/support/copied-phase-qualification.mjs");
       const loaded = app.plugins.getPlugin("okp-basic-search");
       if (loaded.app !== app || loaded !== app.plugins.getPlugin("okp-basic-search")) return false;
       return JSON.stringify(await qualify(loaded, api, digest, true));
     } catch (error) {
       return error?.message === "QUALIFICATION_PREFLIGHT" ||
         error?.message === "QUALIFICATION_RENDERER"
         ? false
         : null;
     }
   })();
   ```

   The caller rechecks the full package, renderer, fixed coordinates,
   copied host and native admission. A local `false` means refusal before
   unload. A `null`, timeout or missing result leaves retirement uncertain.
   Stop in either case. Only the numeric vector can leave the local session
   after all checks pass.

   The ordinary entry binds through `bindOperationalEvents` without a sink.
   Direct `onunload()` sets `#retired` synchronously, retains the `#owner`
   promise as `retirement` and invokes the registered disposer through
   `#retireOwner` once. The [search registration](../../plugin/desktop/copied-search-view.cjs)
   sets `disposed` before cleanup. Commands, activation and current-view
   checks fence old work. Its finally path disposes the wrapped owner even
   if status cleanup fails. Verify the old surfaces have closed locally.
   The instance remains loaded. A later host unload returns immediately
   with the same receipt. It cannot dispose the diagnostic owner.

   Both bindings use `forwardVaultChanges` before asynchronous admission.
   The wrapper buffers a visible change during binding. Disposal first
   clears `active` and calls `vault.offref` for modify, create, delete and
   rename. A removal failure still drains the owner and rejects retirement.
   Host `registerEvent` cleanup remains with normal UI unload. Require the
   host's existing event API and ordinary restoration contract on this
   installation, including safe cleanup of previously removed references.
   Stop before direct unload if these are unproven. Exclude host unload
   throughout the diagnostic interval.

   The owner fences access, cancels the trial and clears listeners.
   [Coordinator disposal](../../plugin/desktop/copied-index-coordinator.cjs)
   waits for pending work and retires the reader. Only a successful drain
   releases `reserved`. The caller requires the same fresh ordinary receipt
   fulfilled with `undefined` before the single opt-in bind. The real Modal,
   Notice and synchronous local sink select one plan. The caller explicitly
   awaits diagnostic disposal with the same success requirement. Before
   unload, after ordinary retirement and before vector release it obtains
   fresh native admission and requires `group.empty() === true` separately,
   following the [writer launcher](../../tools/internal/copied-maintenance-launcher.mjs).
   Busy, missing, throwing or indeterminate evidence blocks the handoff.
   Confirm the reader and modal have retired before restoration.

4. With `true`, startup uses Resume and the next Start must enter discovery
   with an admitted reader. Use the real search modal during the 15 s
   preparation interval. Submit the same local query during discovery and
   verify responsiveness, ordered verified candidates, counts, withheld
   results and original navigation. Check the immediate counted result in
   the 15 s inspection interval after reconciliation. With `false` in a
   separately planned fresh session, measure Resume and check the first
   verified counted result after readiness. The waits are outside the
   measured plan. The modal uses the product reader and disclosure guards.
   Check the normal sidebar and launch endpoints independently on the
   ordinary route. If discovery ends before the active query, record the
   missing witness and stop. A vector alone proves neither UI behavior nor
   cold launch latency.
5. After confirmed disposal, use the normal host UI to disable and
   re-enable OKP in the same profile before exit. Verify fresh ordinary
   activation, reconciliation, verified search and navigation, then
   confirm retirement on normal shutdown. Preserve the package, receipt,
   index and originals. On refusal, null, timeout, lost authority, pressure,
   unexpected change, missing evidence or ambiguous retirement, discard
   the vector and stop. Never retry or reload across uncertainty. Establish
   retirement and recover the current receipt under the existing procedure
   before ordinary restoration. Package rollback follows the procedure above.
6. Only after TEST passes and under current PREPROD authority repeat the
   matched observations on the existing copy, profile and canonical index.
   Follow [ADR-0003](../adr/0003-generation-aware-reconciliation.md) for
   cache conditions, strict audit, resources and separate warm, cold and
   first-result endpoints. Keep all private observations local. Export only
   the accepted 17 numbers in the order above. No paths, content, queries,
   identifiers or timestamps. No PROD execution or optimization decision
   follows from this caller.

### Installed phase Notice (#256)

The [owner decision of 31 December 2026](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8259308287)
covers CAP/AC-01, 02 and 08 on base `6c553d187e4e7aa773b88d92988fcad70e1895a7`.
The [#273 terminal record](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/256#issuecomment-8257448447)
reports ordinary TEST reconciliation at 0.963 s and launch at 2.928 s
with counted search and navigation. The read-only mount worked. The
awaited CLI could resolve neither `require("obsidian")` nor the support
module. Those timings carry no phase attribution.

The [installed entry](../../plugin/desktop/entry.cjs) reuses the Apache-2.0
[copied owner](../../plugin/desktop/copied-operational-owner.cjs),
[inline reply validation](../../tools/internal/copied-maintenance-reply.mjs)
and existing Obsidian Notice. The owner measures one plan as described
above. It preserves the same grant, receipt, worker, reader and event
binding. The Notice contains only `OKP_PHASES_V1 ` followed by the compact
JSON array of 17 integers in the #272 order. It expires after 60 seconds
and unload requests immediate removal. Missing or invalid observations
produce no Notice. UI failure leaves product settlement independent.
The [focused tests](../../tests/copied-entry-phases.test.mjs) exercise
the assembled entry, real owner, coordinator, status and search sidebar
with synthetic host, receipt, worker and clock boundaries. They cannot
establish installed visibility, native enrollment or latency.

1. After independent exact review, required CI, protected delivery and
   post-merge CI, use the existing isolated TEST profile and synthetic
   copy. Pin the delivered commit, runtime and independent artifact digest.
   Match `build.json` to that commit, compare installed `main.js` with the
   delivered entry plus the builder suffix and verify the whole immutable
   installation with `node tools/local-plugin.mjs verify "$installed" "$digest"`.
   Check existing native mounts, scope, exclusive group, grant, receipt,
   canonical index and resource limits. Confirm prior session retirement,
   empty group and clean recovery before each launch. Use one operator and
   renderer. Keep the #273 support checkout outside the session.
2. Match the [ADR-0003](../adr/0003-generation-aware-reconciliation.md)
   cache and launch conditions, including native language restart. Record
   a default run with the flag absent. For each separate diagnostic launch
   add just one transient environment assignment to the existing isolated
   renderer launch arguments. Use `--setenv OKP_COPIED_PHASE_TRIAL startup`
   for the first Resume or `--setenv OKP_COPIED_PHASE_TRIAL warm` for the
   first subsequent Start after successful Resume. Keep both existing
   copied mode flags at `1`. Omit the assignment for default operation.
   Unknown values and other host modes leave measurement off. Never edit
   the launcher, reload the plugin or switch selectors in a running session.
3. Use ordinary UI controls. For cold startup time fresh launch through
   readiness and separately through the first displayed verified counted
   documents result. For warm, first verify readiness, counted search
   and original navigation after Resume. Keep the form open, trigger
   unchanged Start and submit the same query during discovery. Sample
   visibility and input response throughout. Time from Start through
   readiness and separately through the first displayed verified counted
   result. Check immediate results after reconciliation. Compare ordered
   hits, counts, withheld candidates, freshness and original navigation
   with the default run. Record individual trials and phase transitions.
   A missed discovery witness or changed outcome holds the trial.
4. Inspect the active renderer's Notice text promptly using the existing
   trusted local CLI. Confirm the ordinary Notice selector on this host.
   This read-only expression returns only a bounded array or null.

   ```js
   (() => {
     const marker = "OKP_PHASES_V1 ";
     const matches = Array.from(
       document.querySelectorAll(".notice"),
       (el) => el.textContent,
     ).filter((text) => text.startsWith(marker));
     if (matches.length !== 1 || matches[0].length > marker.length + 171) return null;
     const raw = matches[0].slice(marker.length);
     try {
       const v = JSON.parse(raw);
       return Array.isArray(v) &&
         v.length === 17 &&
         v.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 240000000) &&
         v[0] > 0 &&
         v.slice(1, 9).reduce((sum, n) => sum + n, 0) <= v[9] &&
         v[9] + v[10] + v[15] <= v[16] &&
         v[12] + v[14] <= v[16] &&
         JSON.stringify(v) === raw
         ? v
         : null;
     } catch {
       return null;
     }
   })();
   ```

   Expect null with the flag absent, before warm Start and after expiry.
   Require exactly one valid vector for the selected successful plan.
   Keep it provisional and local. Check default and invalid selectors,
   cancellation, interruption, recovery and mutation on disposable TEST
   fixtures under the existing procedures.

5. Retire normally. Confirm reader and worker retirement, empty group,
   event teardown and valid receipt. Discard the vector on failed or
   ambiguous retirement, lost authority, pressure, missing evidence or
   unexpected change. Stop and recover under the existing procedure
   before another launch. Restore the default environment and verify
   fresh ordinary search, navigation and absence of the marker. For
   package rollback restore the complete previously admitted package
   through protected delivery after retirement and receipt recovery.
   Preserve originals and the canonical index.
6. Only after actual TEST success repeat matched unchanged observations on
   the existing PREPROD profile, copy, grant and canonical index. Apply
   the [P1 trial and resource requirements](../contracts/p1-basic-search.md#proposed-resource-budgets-on-zenbook)
   and [independent strict audit](../contracts/p1-basic-search.md#operational-verified-mixed-search-and-mandatory-strict-audit).
   Report wall time, CPU, peak RSS, swap, storage, active input latency
   and form availability. Keep private details local. Require warm ≤5 s
   and cold ≤10 s readiness. Report first results separately. Account for
   nested intervals and unassigned time. Select the next bounded correction
   from measured bottlenecks under a separate decision. #253 and #256
   remain open until actual acceptance.
