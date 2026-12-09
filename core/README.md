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
