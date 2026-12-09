# P1a.2 Markdown fixture CLI candidate

Draft scope for [issue #4](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/4#issuecomment-7542043448): the P1 contract CAP-01/02/08 candidate receives real synthetic UTF-8 Markdown and exposes one ephemeral SQLite FTS5 search through a thin, fixture-only CLI. No production authorization or permission changes, installation, Obsidian UI, persistent index, concurrency, refresh, other formats, AI, KMM, or resource-budget acceptance.

## Independently specified cases

Retain unchanged the 24 source and 66 ordered query oracles. In addition, the input
`# Heading\r\n\r\n- list item\r\n\r\nplain\n`
has exactly three literal, nonblank physical-line units. It is not a Markdown
structure tree: preserve heading and list markers. Exact tuples
(excerpt, byte start, byte end, 1-based line): (`# Heading`, 0, 9, 1),
(`- list item`, 13, 24, 3), (`plain`, 28, 33, 5). A line made solely of spaces is not evidence.
An opening delimiter without a matching closing delimiter returns partial reason
`unclosed-frontmatter` with no trusted properties or body; a closed duplicate
Properties map returns `duplicate-frontmatter-key` with no trusted properties
and unchanged body. An unsafe integral value is rejected before trusting
Properties, including when written in decimal or exponent notation, or inside
a list. The note body remains searchable without a Properties predicate.
A valid plain ISO calendar date is typed as a date in a standalone property;
quoted scalar dates and all date-looking list members are strings in this
bounded fixture profile. Date-typed list membership is not supported.
An invalid UTF-8 byte yields failed with no locator; valid
whitespace-only Markdown is empty. Successful Properties without body may still be
complete. This accepts the specified literal-line profile, not all Markdown structures.

## Limits and dependency candidate

The draft bounds a fixture view to 10,000 sources, 64 KiB/source, 32 MiB/corpus, 8 KiB frontmatter, 64 keys, 64 values/list, 128 body units/source, 256 query characters and 20 returned hits. One YAML dependency: `yaml@2.9.1`, ISC, no declared runtime dependencies, pinned lock integrity, no lifecycle scripts. Use its document/AST API only, bounded flat properties/scalar lists, no object conversion or alias expansion; reject tagged/anchored/nested nodes, unsafe integers and duplicate keys. Pinned public OKS `85fdb98a391375dbeef1c2086bae039fae1fb923` (MIT) was a reference: its parser matched 21/24 typed/outcome results and all 24 locator sets, but not bare flow-list members and dedicated duplicate reason. No donor runtime code is imported.

The CLI receives an explicit synthetic directory and source plan. The selected scope is applied before opening a file and reconsidered before disclosing a hit. It is an in-process fixture scenario, not an access boundary for untrusted callers or ordinary Vaults; separate instances compare independent views without a second persistent index. Model-free/no runtime network, and SQLite support is checked by opening FTS5 with the pinned tokenizer. No content/absolute paths in CLI error diagnostics.
