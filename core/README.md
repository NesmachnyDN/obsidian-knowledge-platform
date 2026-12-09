# Shared core

Application contracts, source/evidence, retrieval and orchestration. Independent of Obsidian UI. Add modules only for accepted slices.

## P1a.2 fixture-only entry point

This draft exposes the shared core through `tools/fixture-search.mjs`, not the
Obsidian UI or a real Vault. With Node 22 on Linux and locked dependencies installed,
try a new synthetic file and a one-query plan:

```sh
fixture=$(mktemp -d)
printf '%s\n' '---' 'kind: adr' '---' 'Решение REQ-17' > "${fixture}/g01.md"
printf '%s\n' '{"scope":"public","sources":[{"id":"g01","scope":"public"}],"queries":[{"term":"REQ-17","predicate":{"key":"kind","type":"string","value":"adr"}}],"inspect":["g01"]}' |
  node tools/fixture-search.mjs --synthetic-root "${fixture}"
rm "${fixture}/g01.md"
rmdir "${fixture}"
```

The request takes a trusted fixture-only plan, not SQL or an authorization credential.
Results identify the source, revision digest and original half-open UTF-8 byte bounds
with a 1-based line and literal excerpt. Optional `inspect` shows parsing outcomes
for admitted IDs; unavailable or inadmissible IDs are represented with null.
See the [draft contract](../contracts/p1a2-fixture-cli.md) and run `make accept`
for the frozen-corpus suite.

## P1a.3 persistent synthetic lifecycle candidate

The separate fixture CLI stores one derived SQLite view in a new explicit
`.sqlite` file under a trusted synthetic directory. No real Vault, background
watcher, host access, or production authorization is supported. Commands take
one JSON object on stdin and return JSON; each invocation opens and closes
the same view.

1. `node tools/fixture-lifecycle.mjs --synthetic-db /tmp/demo.sqlite` with
   `{"action":"init","scope":"public"}`.
2. Run the same command with `{"action":"stage","scope":"public","id":"g01","revision":"<SHA-256 of exact synthetic bytes>"}`.
   A staged revision hides any old hit immediately and returns a generation.
3. `{"action":"apply","scope":"public","id":"g01","generation":"<returned generation>","root":"<synthetic directory containing g01.md>"}`.
4. Use `search` (with `term` and optional predicate/limit) or `show` (with `id`);
   all requests include the selected fixture scope. Use `delete` with the current
   ID and generation, and `integrity` to validate canonical evidence and FTS postings.

A different revision or recreated source has a different generation, so old
requests cannot make evidence current. The core retains prior guarantees for
typed Markdown parsing and search. See the [bounded draft contract](../contracts/p1a3-synthetic-lifecycle.md).
