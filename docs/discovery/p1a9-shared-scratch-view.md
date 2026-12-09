# P1a.9 same-scope shared scratch view

[Technical disposition](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7560852797)
at `8bd713a12995e5fb3baa8d54cd41580e278731d5`
([green develop CI](https://github.com/NesmachnyDN/obsidian-knowledge-platform/actions/runs/48365295055)).
Only the five named fixtures are admitted from a readonly private manifest.
The manifest pins scope, random run epoch, initial source digests and at most
one trusted setup variant of each same-scope source. Wrong scope, manifest,
SQLite application ID/version or non-WAL state causes refusal. A public
and a restricted view never share a run, ranking space or namespace.

The optional witness opens only `/work/okp-shared/fixture.sqlite`; no
filesystem selector or mutation is added to #15's wire operations. The
disposable supervisor opens one writer under a nonblocking Linux kernel
directory lock (no separate lock file). It alone seeds, stages, replaces,
removes and revokes through the same #11 tables, lifecycle transactions
and triggers. A single extra metadata row binds this scratch DB to the
trusted manifest. The ordinary #11 CLI writer cannot open a bound DB.
Readers each open real SQLite readonly handles against the same WAL. The
normal scoped index remains unchanged, and there is no second index,
reader-side materialization, rollback to a stale DB or startup replay.
Only the DB/WAL/SHM are writable data of the proof; worktree, files,
manifest, and runtime are mounted readonly inside disposable isolation.

An operation checks epoch/scope before work and against a **fresh** read
snapshot at disclosure, plus exact current committed revision and ID for
each hit. For normal synchronous return, the final check is the snapshot
linearization point; bytes already released before a later revoke are not
recalled. The staged command also rechecks fresh evidence before opening
and before cursor selection after Obsidian's asynchronous view change.
There is no production authorization, Vault/profile/installer/distribution
or performance claim. The ordinary fixture plugin and existing gate
commands have not changed. The CLI witness only accepts fixed bounded
query input; no mutation or rebuild mode.

[Frozen independent expectations](../../tests/fixtures/p1a9/controls.md)
digest `1f863824b9bc773e6b0faf7f322fde864e3ebbb7e65b60cbc690ab94012ae8fe`.

## Reproduction on a fresh isolated fixture

Follow [P1a.7's exact prerequisites](p1a7-synthetic-artifact.md), including
pinned executable digest, existing installed Obsidian, and default
sandboxing. Use the already-installed `flock` and never point the runner
at a user profile. The steps convey only the generated five fixtures.

1. Generate a fresh P1a.7 recipe with the linked document's generator.
   Run it first from this checkout for original H01–H07 and 9 golden
   judgments. It remains a separate run and does not use this scratch DB.
2. Save the Python block below to an empty scratch location. Run it with
   the source checkout and a second **freshly generated, not executed**
   P1a.7 recipe directory. It transforms exactly one copy of each expected
   marker and fails closed if a generator changed.
3. Inspect the generated files, then use the exact same `bash run.sh
CHECKOUT ABSOLUTE_PINNED_NODE` command as P1a.7. Its scratch supervisor
   holds one writer until the disposable host exits; artifact and source
   files remain read-only. Independent CLI and actual Obsidian must match
   7 exact public gold results against the one DB. g18 selects
   `Локатор UTF8-ANCHOR`, original [22,48), original line 4, editor
   line3 ch0..19. Acknowledged persistent revoke must block both readers
   and reopening the old result without moving the unrelated cursor.
   The witness also checks live unload/reap and unchanged note hashes.
   The recipe removes the disposable profile and its shared state.

The SQL lifecycle tests separately cover pending, replacement with
original bytes/locators, deletion, old generation, same-byte IDs,
readonly writes refusal and revoke between preparation and commit.
The exact local optional process proof also retained an owned writer
SIGKILL with WAL present, same bound reopen and integrity, no pending
replay, actual nonblocking competing-writer refusal and clean termination. A process-only disposable checkpoint pauses both
real reader entries immediately before the final disclosure check; the writer
commits revoke and ACKs before releasing them. Repeat this separate proof by adding the fixed
third argument `process` to the adapted recipe command.
These are trusted fixture controls, not security isolation for a process
running outside the disposable harness.

### Adapt one fresh P1a.7 recipe

```text
import sys
from pathlib import Path
from shutil import copyfile

repo = Path(sys.argv[1]).resolve(strict=True)
dest = Path(sys.argv[2]).resolve(strict=True)
assets = repo / "tools/shared-fixture-proof"


def change(file, old, new):
    text = file.read_text(encoding="utf-8")
    if text.count(old) != 1:
        raise SystemExit("Unexpected pinned recipe marker in " + file.name)
    file.write_text(text.replace(old, new), encoding="utf-8")


for name in ("seed-ready.mjs", "host-main.cjs", "prepare-shared.mjs", "process.py"):
    if (dest / name).exists():
        raise SystemExit("Use a fresh generated recipe")
    copyfile(assets / name, dest / name)

run = dest / "run.sh"
change(run, "1fb9bf69491c27ee1c9b399b5a98e80e003127cc",
       "8bd713a12995e5fb3baa8d54cd41580e278731d5")
change(run, 'controls.json,incompatible.mjs} .', '''controls.json,incompatible.mjs,seed-ready.mjs,host-main.cjs,prepare-shared.mjs,process.py} .
cp -R "$repo/core/." core/
cp "$repo/tools/"{fixture-shared-worker.mjs,fixture-shared-cli.mjs} tools/
cp "$repo/tools/internal/"{fixture-child-worker.mjs,shared-fixture-bootstrap.mjs} tools/internal/''')
change(run, '"$node_bin" prepare.mjs', '''"$node_bin" prepare.mjs
mkdir okp-shared
"$node_bin" prepare-shared.mjs "${3:-host}"''')
change(run, 'cp tools/synthetic-plugin-fixture/proof/main.cjs', 'cp host-main.cjs')
change(run, '  "${ro_notes[@]}"', '''  --ro-bind "$work/okp-shared-manifest.json" /work/okp-shared-manifest.json
  --ro-bind "$work/fixtures" /work/fixtures
  "${ro_notes[@]}"''')

change(run, 'timeout -k 3s 39s "${isolate[@]}" /usr/bin/python3 /work/launch.py', '''case "${3:-host}" in
  host) entry=/work/launch.py ;;
  process) entry=/work/process.py ;;
  *) exit 2 ;;
esac
timeout -k 3s 39s "${isolate[@]}" /usr/bin/python3 "$entry"''')

launch = dest / "launch.py"
change(launch, "app=None", "app=None\nwriter=None")
change(launch, '    with (root/', '''    writer=subprocess.Popen(
        ['/usr/bin/flock','-F','-n','/work/okp-shared','/work/node-bin','/work/seed-ready.mjs','create'],
        stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,
    )
    if writer.stdout.readline().strip()!='ready': raise RuntimeError('writer not ready')
    with (root/''')
change(launch, "        activated=False", "        activated=False\n        revoked=False")
change(launch, "            if app.poll() is not None:", '''            if not revoked and (root/'revoke-control').exists():
                writer.stdin.write("revoke\\n"); writer.stdin.flush()
                if writer.stdout.readline().strip()!='done': raise RuntimeError('writer revoke failed')
                (root/'revoke-ack').touch()
                revoked=True
            if app.poll() is not None:''')
change(launch, "    if x.poll() is None:", '''    if writer and writer.poll() is None:
        writer.stdin.close()
        try: writer.wait(timeout=2)
        except subprocess.TimeoutExpired: writer.kill(); writer.wait()
    if x.poll() is None:''')
```
