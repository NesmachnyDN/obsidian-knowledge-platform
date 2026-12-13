# Obsidian adapter

User interface and host integration. No independent indexing or ingestion authority. Implementation follows P0 runtime decision.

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
`tools/synthetic-plugin-fixture/observed-pilot.cjs`. Its trusted session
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
