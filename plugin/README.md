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

The future separately admitted synthetic host harness can use
`registerObservedPilot(Modal, plugin, vaultRoot, start)` from
`tools/synthetic-plugin-fixture/observed-pilot.cjs`. Its trusted session
factory must bind the same synthetic source directory and public scope.
For the prepared external worker, the separately admitted host harness can
await `prepareObservedLauncher(root, executable)` from
`tools/fixture-current-client.mjs` and supply the returned synchronous factory.
The executable is an out-of-band trusted path to the exact signed Linux x64
Node 22.24.0 archive member, not a Vault setting or PATH lookup. The shared
launcher verifies canonical file identity and the pinned digest once, then
rechecks that identity and the bound public catalog/index authority before
each launch. No old host or arbitrary executable is accepted; the harness
must own the immutable runtime path. This preparation does not establish a
host admission policy or hostile-filesystem isolation. The existing worker
still verifies its runtime and scope on startup. The profile remains disabled.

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
