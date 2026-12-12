# P1a.7 disposable synthetic command artifact

Bounded build-and-stage evidence only, not a released or supported product
plugin. See the [technical disposition](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7560048485)
under accepted P1/D-02/D-03/D-10. Implementation base:
`1fb9bf69491c27ee1c9b399b5a98e80e003127cc` ([green push CI](https://github.com/NesmachnyDN/obsidian-knowledge-platform/actions/runs/48358153778)).
The [frozen controls](../../tests/fixtures/p1a7/controls.json) were written
before implementation; normalized JSON SHA-256
`e4d5b0833443145ffe6a485784851bee0215469815b9f0475d3d7d608fe92aa8`.
No requirements, approved budget, supported matrix, package or CI changes.

## Exact artifact and limits

The manually staged manifest and two fixture commands (search and open first
hit) live in [the synthetic-only artifact](../../tools/synthetic-plugin-fixture).
They target only a generated synthetic profile with the hard-coded isolated
workspace, wholly outside a real Vault. Checked read-only mounts carry
the pinned runtime, artifacts and source notes; only disposable scratch
configuration/results are writable. Parent and worker share the existing
Markdown/SQLite core, one scoped in-memory view and one owned worker at a time.
The tests do not create an alternate persistent authority. No shell, listener,
socket, service, network or filesystem selector on wire.

The launcher verifies the previously measured local Node binary digest
`3517c2df0b2f8cd7f422b4b8450ef81c6889f08eb03e281d6de9079b15e6a327` against
the known read-only mount before spawn; the worker rejects incompatible
Node 22.23.2 / SQLite 3.51.3 before fixture access. It launches only one
absolute worker, with no PATH selection or fallback. Out-of-band binding
selects a trusted fixed synthetic scope and root, with admitted filenames
and expected digests from the existing frozen registry. No external
runtime/install support claim is implied by these exact witnessed versions.

Each anonymous pipe uses a four-byte unsigned big-endian size followed by a
strict UTF-8 JSON frame, at most 4,096 request / 65,536 reply bytes. Size is
checked before allocating an app payload; there is one header and at most
one bounded payload per decoder. This does not control OS or Node internal
stream chunks and is not production IPC/auth qualification. There is one
in-flight request; operation/IDs/shape/typed limits are fixed through the
prior fixture semantics. Backpressure, malformed/truncated input, bad
correlation, EOF, no readiness or deadline fail closed. Cancellation/revoke
retires only the owned child; no automatic replay and no stale hit/locator
is issued. Only the five synthetic files of the bound registry can enter,
maximum 4,096 bytes per source; denied entries are not opened.
Worker readiness 2.5 s, request 1 s, termination 250 ms are fixture controls,
not product latency/budget acceptance.

## Verified controls and exclusions

One actual disposable Obsidian 1.15.1 rev73/Electron 43.8.9/renderer Node
24.22.1 profile loads the staged manifest, executes the commands, checks the
scoped prior CLI/gold 9/9 exact results, and selects synthetic g18
`Локатор UTF8-ANCHOR`: original bytes [22,48), original line 4, editor
line3 ch0..19. H01–H07 behavior is observed; the stale case injects a stale
revision descriptor against the unchanged read-only note (the earlier
P1a.6 witness also tested editing a disposable copy). Cancel maps an
intentional pre-query revocation to `CANCELLED`; injected incompatible
runtime refuses. Unload disables the synthetic artifact only and all
owned sessions exit; note and unrelated anchor hashes remain unchanged.
The qualifying unload starts with an actual ready, live owned session,
then verifies the session is reaped and detached before returning the result.
The launcher deletes the entire disposable scratch profile on exit; it is
not an uninstall procedure for an actual user's Obsidian profile.

The default fixture tests exercise actual split/coalesced pipes, bounded
decoder/EOF/oversize controls, close-then-query received in one owned pipe
write (the later frame cannot read a fixture), scope/revision refusal and revocation without
disclosure. They exercise the exact pinned worker when present or an
internal test-only generic runtime peer while still verifying the pinned
worker refusal. The generic peer is not selectable through the artifact.
The full existing 198 ordered cases and required Quality Gates are kept.
No actual Vault, user profile, resource/interaction latency, full
lifecycle/scope authorization, general runtime, installer, release or P1a
acceptance is claimed.

## Interactive search extension — preparation only

The existing proof now additionally drives the actual synthetic search modal
through its command, DOM input, form submission and result/close buttons.
The frozen public fixtures imply the following unfiltered query expectations
(no predicate, limit 5): `ERR-42` → g01, `ERR-420` → g02,
`not-present` → no hits, and `UTF8-ANCHOR` → g18. Compare the complete hit
objects and visible labels with the existing P1a.5 oracle, refuse restricted
g03 disclosure, clear old buttons on input, and verify exact H02 editor
selection. Dismissal and selection must reap the owned worker and clear the
modal before another command; detached old result buttons must not select
or restart work. The original nine-query `results` digest, H01–H07,
source hashes and final live-session unload checks remain unchanged. The new
`interactive` receipt is distinct from historical results; require its seven
queries (the four original unfiltered queries and three exact typed Properties
queries), selected position and retirement/cleanup assertions for the new smoke.
The added controls reuse the frozen public plan entries 0–2: numeric
version=2 with ERR-42, text version="2" with ERR-420, and numeric
version=2 with ERR-420 (empty). Drive the real term/key/type/value DOM
controls, assert exact forwarded predicates, full ordered expected hits, labels,
status and restricted-ID exclusion. A partial key without a selected type
must be refused before the first valid query, without a new worker or changed
candidate query; require partialFilterRefused: true in the receipt.
The bounded 5-second assertion waits are not performance targets; the existing
outer launcher deadline is unchanged.

**Not executed in Obsidian.** This extension is preparation under the
[post-PR #19 alignment](https://github.com/NesmachnyDN/obsidian-knowledge-platform/pull/19#issuecomment-7630970316)
and [paired-runtime disposition](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7581269623).
The historical recipe below is retained for evidence, not permission to run the
superseded runtime. Physical execution requires separately qualified patched
runtime and applicable isolation/preflight; no changed pin, binder, mount,
resource limit, real Vault access or Q100/phase acceptance is authorized here.

## Reproduce in a new disposable profile

Use the already installed prerequisites of [P1a.4](p1a4-host-parity-witness.md)
and the approved exact binary above, with a trusted checkout containing
this commit and the pinned base. No dependency or runtime downloads in
the witness. Save the Python block below to an empty scratch location,
run `python3 prepare-artifact-recipe.py PATH_TO_CHECKOUT NEW_RECIPE_DIRECTORY`
and inspect the generated scripts. The generator does not launch any app.
To actually stage the temporary artifact, run
`bash NEW_RECIPE_DIRECTORY/run.sh PATH_TO_CHECKOUT ABSOLUTE_PINNED_NODE`.
The argument is explicit, canonical and checked by hash; it is never
passed through the protocol or selected from PATH. The modified pinned
P1a.4 runner still fails if bwrap network/PID/IPC isolation cannot start,
has a private Xvfb/no debug port, uses only the new profile and retains
sandboxing. Never retry by changing protections or launching a real Vault.

A zero exit plus the exact H01–H07, g18 position, and complete normalized
result digest `619e32a54d1111243649afbd8bd344262194815465144400d8fbe271ee176231`
are required. Use `jq -cS '.results' OUTPUT/result.json | sha256sum`.
Wrong binary/host, digest, auth scope or byte assertion is failure.
Any publishable package or use on actual data needs a separate decision
and the rest of the accepted P1 gates.

### prepare-artifact-recipe.py

````text
"""Generate an optional isolated test launcher; does not launch Obsidian."""
import re
import subprocess
import sys
from pathlib import Path

BASE = "1fb9bf69491c27ee1c9b399b5a98e80e003127cc"
repo = Path(sys.argv[1]).resolve(strict=True)
dest = Path(sys.argv[2])

def document(name):
    return subprocess.check_output(
        ["git", "-C", str(repo), "show", f"{BASE}:docs/discovery/{name}.md"],
        text=True,
    )

def block(doc, name):
    hits = re.findall(r"^### " + re.escape(name) + r"\n\n```text\n(.*?)^```$", doc, re.M | re.S)
    if len(hits) != 1:
        raise SystemExit("Unexpected pinned recipe block: " + name)
    return hits[0]

a4 = document("p1a4-host-parity-witness")
a6 = document("p1a6-command-navigation-witness")
run = block(a4, "run.sh")

def replace(old, new):
    global run
    if run.count(old) != 1:
        raise SystemExit("Unexpected pinned sandbox template")
    run = run.replace(old, new)

replace("base=cd08f838f1902866d50f6ef8bc08ba20bad3974a", f"base={BASE}")
replace('node_bin=$(readlink -f "$(command -v node)")', '''node_bin=${2:?pass exact pinned installed Node executable}
test "$node_bin" = "$(realpath -e -- "$node_bin")"
test "$(sha256sum -- "$node_bin" | cut -d' ' -f1)" = 3517c2df0b2f8cd7f422b4b8450ef81c6889f08eb03e281d6de9079b15e6a327''')
replace('cp "$evidence/"{prepare.mjs,child.mjs,launch.py} .', '''cp "$evidence/"{prepare.mjs,launch.py,controls.json,incompatible.mjs} .
cp "$repo/tools/"{fixture-stdio-worker.mjs,fixture-synthetic-launcher.mjs} tools/
cp "$repo/tools/internal/"fixture-stdio-{channel,frames,peer,session}.mjs tools/internal/
cp -R "$repo/tools/synthetic-plugin-fixture" tools/
printf '%s\\n' '00daa5bb31fd86167d3765b238c0c60e9245885a84e15dfc0a802880a1e8914d  controls.json' | sha256sum -c''')
replace('["okp-parity-proof"]', '["okp-p1a7-synth","okp-parity-proof"]')
replace('cp "$evidence/host-plugin.cjs" vault/.obsidian/plugins/okp-parity-proof/main.js', '''mkdir vault/.obsidian/plugins/okp-p1a7-synth
cp tools/synthetic-plugin-fixture/manifest.json vault/.obsidian/plugins/okp-p1a7-synth/
cp tools/synthetic-plugin-fixture/main.cjs vault/.obsidian/plugins/okp-p1a7-synth/main.js
cp tools/synthetic-plugin-fixture/proof/main.cjs vault/.obsidian/plugins/okp-parity-proof/main.js
cp fixtures/*.md vault/
for note in g01 g02 g03 g18 g99 fixture; do
  ro_notes+=(--ro-bind "$work/vault/$note.md" "/work/vault/$note.md")
done''')
replace('  --ro-bind "$node_bin" /work/node-bin --chdir /work', '''  --ro-bind "$node_bin" /work/node-bin --chdir /work
  --ro-bind "$work/vault" /tmp/okp-child-fixture-HostProof
  --ro-bind "$work/core" /work/core --ro-bind "$work/tools" /work/tools
  --ro-bind "$work/node_modules" /work/node_modules
  --ro-bind "$work/vault/.obsidian/plugins/okp-p1a7-synth" /work/vault/.obsidian/plugins/okp-p1a7-synth
  "${ro_notes[@]}"''')

dest.mkdir()
files = {
    "run.sh": run,
    "prepare.mjs": block(a4, "prepare.mjs"),
    "launch.py": block(a4, "launch.py"),
    "controls.json": block(a6, "controls.json"),
    "incompatible.mjs": block(a6, "incompatible.mjs"),
}
for name, text in files.items():
    with (dest / name).open("x", encoding="utf-8", newline="\n") as out:
        out.write(text)
````
