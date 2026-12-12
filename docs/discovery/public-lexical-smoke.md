# Public lexical smoke (not host acceptance)

[Owner-approved process reset](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7646389185).
CAP-01/02/08; AC-01/02/08. This optional workflow reuses the full existing
synthetic Node test suite, including 66 ordered judgments at each declared
corpus size, typed Properties, original byte locators, shared SQLite
lifecycle and the existing transport controls. The original smoke
[48942990573](https://github.com/NesmachnyDN/obsidian-knowledge-platform/actions/runs/48942990573)
used generic test peers because the historical binder refused the new pair.
The patched binding now requires the exact new pair, and this workflow
asserts that both real pinned transports execute and agree with the actual
CLI on all nine frozen scoped results. Actual mounted launcher and Obsidian
execution remain separate.

The selected portable pair is Node 22.24.0 and SQLite 3.54.1, from the
[December 9 security release](https://nodejs.org/en/blog/release/v22.24.0)
and the [tagged SQLite header](https://github.com/nodejs/node/blob/v22.24.0/deps/sqlite/sqlite3.h).
The official signed archive checksum and exact
[release signing key](https://github.com/nodejs/release-keys/blob/481637f813e912c4aa3622d7964ab426c97b8e8d/keys/5BE8A3F6C8A5C01D106C0AD820B1A390B168D356.asc)
are checked before use. The standard hosted Ubuntu image must have libc6
at least 2.39-0ubuntu8.13 per [USN-9730-1](https://ubuntu.com/security/notices/USN-9730-1).
If the disposable runner image is older (as in [the first smoke](https://github.com/NesmachnyDN/obsidian-knowledge-platform/actions/runs/48942386503)),
the job first applies the exact .13 patch to its installed glibc-source
packages through the official signed Ubuntu archive. No new packages,
removals or broad upgrade; fail before candidate use if provisioning fails.
An image meeting the floor needs no update. This never updates ZenBook.
Record the loaded native libraries, image and actual versions; no
unsupported runtime substitution. The tested host image is a disposable
trusted public environment, not an attestation of the entire native closure
for ZenBook production. No archive/library redistribution or global local
installation.

The reviewed workflow is activated only by the coordinator pushing the
exact approved candidate to the absent dedicated branch
`chore/okp-public-smoke-run`. No reruns on the same job; retire the
activation ref after the terminal result. It is not a required CI check.
Use standard hosted provisioning with exact release pins and existing
locks. Verification runs nonroot with loopback-only network, 2 GiB memory,
zero swap, 2 CPUs, 128 tasks, 180-second service deadline and owned 1 GiB
tmpfs, on a fresh disposable job. These test envelope limits are not
the product resource ceilings. A failed runtime or isolation check is
a real refusal; a smoke result does not waive the full product criteria.

After a successful pinned worker run, prepare real Obsidian synthetic-Vault
navigation under the same accepted architecture;
never use the old vulnerable runtime or silently bypass an unsupported
binding. Keep all P1 operational and actual-data gates open.
