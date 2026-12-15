# P1a.3 synthetic lifecycle candidate

P1 Basic Search CAP/AC-01, -02 and -08; reuse P1a.2 Markdown parser, exact
lexical behavior and [P0 D4 external-content FTS5 evidence](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/1#issuecomment-7534729131).
The [architect's P1a.2 disposition](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/9#issuecomment-7557989020)
directs the next step toward shared persistence under the accepted
[P1 contract](p1-basic-search.md). This draft does not claim that P1a.2
accepted persistence or that this implements the whole next step.
Only synthetic fixture CLI. Use one explicit derivable SQLite DB with persisted
source revision/status, canonical evidence and one derived external-content index.
The same storage/search/parse implementation serves persistent and ephemeral
fixtures. A scope is fixture metadata, not real authorization.
The single index can hold both independently admitted fixture scopes. Its BM25
corpus statistics are shared; scope filtering tests non-disclosure of hits,
not ranking/statistical/timing isolation or parity with separate fixture DBs. No Vault, host,
UI, IPC, binary assets, KMM/AI, support matrix, resource acceptance, service,
full lifecycle acceptance, concurrent extraction admission or launch/install
change. The prototype uses an existing local Node SQLite runtime.

## Frozen independent acceptance vectors

The existing 24 source and 66 ordered query oracles are unchanged. Add three
explicit synthetic input byte sequences: `old-notice\n` for sources g01 and g02,
`Новый new-notice\n` for the g01 edit. G01 is public; g02 is a distinct restricted
source with identical original bytes. The UTF-8 excerpt bounds are [0,10) for
both old notices and [0,21) for the Cyrillic edit; the text starts at line 1.
For the edited revision the bytes are five two-byte Cyrillic characters, one
space and ten ASCII bytes, excluding the trailing newline.

| Fixture bytes (including newline) | SHA-256                                                            |
| --------------------------------- | ------------------------------------------------------------------ |
| `old-notice\n`                    | `86aeec1adcf4743b661eb0542ebc5584c5f2baba848ee9ffbbf4de94b490791c` |
| `Новый new-notice\n`              | `6b9e18ab76e0378b5cc940b2b5e9da9658d93a9fe348a93780d3a881f4d50401` |

1. Initial admission and replacement produce two distinct IDs with one bound
   revision digest each; independent scope queries return only their own ID.
2. Staging a different revision durably records pending and hides old hits
   before new content becomes current. New hits are also absent while pending.
3. Reopen preserves pending. A superseded or deleted/recreated generation
   cannot apply or delete newer evidence and is refused before a fixture read.
4. A forced rollback during replacement leaves the same pending state; another
   connection never sees uncommitted content. An actual child process killed
   inside an uncommitted delete leaves prior committed evidence intact.
5. The successful edit returns only the new exact revision, original excerpt and
   locator. A matching completed request is not processed again.
6. Committed delete removes all evidence of the selected ID and generation;
   unrelated restricted evidence remains present.
7. SQLite database integrity and FTS external-content comparison pass after
   recovery. Unrelated or incompatible databases are rejected without writes.

Runtime uses the existing 64 KiB maximum source input and a per-database fixture
scope plan limit of 10,000 source IDs and 32 MiB admitted bytes. Generation
tokens identify a specific admission, including recreation of the same source
and revision after delete. They are concurrency checks, not credentials. Create
fixtures under a trusted, explicitly selected local directory; a format-marker
check is not admission of an untrusted SQLite file. Do not copy or open arbitrary
application databases as fixtures.

## Explicit fixture rename reconciliation (candidate)

Follow the [post-#17 alignment](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/17#issuecomment-7563509988)
and the accepted P1 rename/reconciliation contract. The unbound synthetic CLI
accepts `action: "rename"`, `id`, exact `generation`, distinct `target`,
`scope` and trusted fixture `root`. The caller explicitly declares a rename;
identical bytes alone do not infer identity or a filesystem event. The operation
does not move/write files or prove old-path absence. It reconciles the old
fixture ID to the new fixture ID (not a stable production ID or alias), checks
the existing committed scope/generation and unused destination before reading
the bounded target fixture, and verifies its revision digest. Recheck both
identities under the write transaction. A successful response contains the new
generation and unchanged outcome; stale, pending or occupied identity returns
false; malformed or mismatched content fails. The bound five-ID writer rejects
rename; no registry, wire protocol or host-navigation expansion.

Atomically move existing canonical evidence ownership without changing rowids,
byte ranges, excerpts, Properties, revision or outcome. No new extraction,
FTS rebuild, index, schema or dependency. The old ID no longer resolves;
the old generation cannot mutate the renamed source. On failure roll back the
entire move. The existing trusted synthetic fixture scope and checked-read
boundary apply; this is not a filesystem permission check or watcher. A changed
destination is not reconciled by this operation. Actual file discovery, stable
production identity policy, concurrent physical file events and Vault recovery
remain outside this candidate.

Regression vectors: actual fixture rename with typed Properties, Cyrillic CRLF
and NUL; old/new lookup and rowid/byte preservation across CLI reopen; stale
and pending generation, occupied and restricted destination before read,
revision mismatch, intervening stage of source or destination, bound writer
denial, injected rollback and FTS integrity. No host or phase-close claim.
