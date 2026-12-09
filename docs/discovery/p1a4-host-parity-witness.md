# P1a.4 synthetic host / CLI parity witness

Optional evidence-only reproduction for CAP/AC-01, -02 and -08 under the
[accepted P1 contract](../../contracts/p1-basic-search.md) and
[ADR-0001](../adr/0001-embedded-lexical-core.md). This uses the installed
[already witnessed P0 host/child setup](p0-search-reproducer.md) and the existing
[P1a.2 Markdown fixture entry point](../../contracts/p1a2-fixture-cli.md);
there is no plugin integration or product protocol change.

## Scope, frozen vectors and result

The tested code is pinned at OKP `cd08f838f1902866d50f6ef8bc08ba20bad3974a`,
the [green post-merge P1a.3 develop](https://github.com/NesmachnyDN/obsidian-knowledge-platform/actions/runs/48352540598).
Four source files come from the frozen P1a.1 seed: `g01`, `g02`, `g03`,
`g18`. The fifth is `g99` with exact bytes `alpha\0beta\n`, SHA-256
`c81629f4fe0c966f796498fec41567683bc52e4d23832f193ea954161c630403`,
unit `h1`, byte bounds [0,10), line 1. The expected excerpt includes NUL.
The preparer checks source bytes against independently recorded hashes, byte
locators and line anchors. It does not derive expected outputs from the engine.

| Scope      | Search      | Exact typed predicate | Ordered hits |
| ---------- | ----------- | --------------------- | ------------ |
| public     | ERR-42      | version:number=2      | g01:h1       |
| public     | ERR-420     | version:string="2"    | g02:h1       |
| public     | ERR-420     | version:number=2      | none         |
| public     | UTF8-ANCHOR | any                   | g18:h1       |
| public     | beta        | any                   | g99:h1       |
| public     | alpha       | any                   | g99:h1       |
| public     | not-present | any                   | none         |
| restricted | ERR-42      | version:number=2      | g03:h1       |
| restricted | ERR-420     | any                   | none         |

Every ordered hit is compared as a complete object, including source ID,
revision SHA-256, evidence unit, original UTF-8 start/end offsets, 1-based line
and exact excerpt. The actual standalone CLI and the local-child result received
in the real Obsidian renderer independently match the frozen vector, not merely
each other. Both branches use the same committed lexical code on actual
synthetic Markdown files. Each fixture scope admits its own files.

The initial isolated trial's one-shot activation at three seconds failed with
`Error: Command "eval" not found. It may require a plugin to be enabled.`
It was not a parity result. Later disposable trials with delayed readiness
passed 9/9 each. The reusable launcher below uses capped readiness probes
rather than a fixed startup assumption, and a fresh isolated run of this
launcher also passed 9/9. Across successful trials the normalized full result
SHA-256 was `619e32a54d1111243649afbd8bd344262194815465144400d8fbe271ee176231`.

Verified ZenBook runtime: Obsidian 1.15.1 snap revision 73, Electron 43.8.9,
renderer Node 24.22.1; local child and standalone CLI Node 22.23.2 /
SQLite 3.51.3. All runtime checks are strict. This is a small **ephemeral fixture
parity** witness, not evidence for a recommended or supported installation,
production IPC or authorization, real Vault access, UI interaction/navigation,
persistent lifecycle parity, benchmarks, or P1a acceptance. No resource
or responsiveness claims are made.

## Reproduce optionally, fail closed

Use a trusted Linux checkout containing the pinned commit, existing locked
`yaml@2.9.1` from that checkout's normal dependency setup, and the already
installed matching Node/SQLite and Obsidian snap above. Bash, Git, Bubblewrap,
Xvfb, Python 3, jq and ordinary core utilities must already be present. The
runner does not install or download anything, does not disable Electron
sandboxing, and has no fallback to an ordinary user session. Simply skip this
optional witness on machines without the required versions or isolation.

Save the five named literal blocks below in a **new disposable directory**,
preserving LF and final newlines, then run `bash run.sh PATH_TO_CHECKOUT` from
that directory. Both paths use the same private network/PID/IPC namespaces,
cleared environment, scratch HOME and fixture files. The host additionally
uses private Xvfb and a scratch config/profile. The one hardcoded local
activation probe is confined to this namespace and checks the synthetic vault
path before enabling the one synthetic test plugin. No remote debugging port,
real Vault, real profile, or system configuration is touched. Missing
isolation, incompatible runtime, activation/child timeout or assertion
mismatch exits nonzero. The scratch app/profile is deleted; the runner retains
only synthetic CLI/host results and launcher diagnostics in a new output
directory next to the recipe. A failed trial must not be reported as a pass.

Check `jq -cS '.results' OUTPUT/result.json | sha256sum` against the normalized
digest above. Nonzero exit, missing result or an error result is not a witness.

### run.sh

```text
#!/bin/bash
set -euo pipefail
repo=$(git -C "${1:?pass the repository with preinstalled locked dependencies}" rev-parse --show-toplevel)
evidence=$(cd "$(dirname "$0")" && pwd)
base=cd08f838f1902866d50f6ef8bc08ba20bad3974a
snap=/snap/obsidian/73
node_bin=$(readlink -f "$(command -v node)")
command -v bwrap >/dev/null
command -v Xvfb >/dev/null
command -v python3 >/dev/null
command -v jq >/dev/null
test -x "$snap/app/obsidian" && test -x "$snap/app/obsidian-cli"
test "$("$node_bin" -p 'process.versions.node+"/"+process.versions.sqlite')" = 22.23.2/3.51.3
test "$(jq -r .version "$repo/node_modules/yaml/package.json")" = 2.9.1

work=$(mktemp -d)
# Keep only synthetic output/logs outside the launch; delete generated Obsidian profile on exit.
output=$(mktemp -d "$evidence/output.XXXXXXXX")
trap 'for f in cli-public.json cli-restricted.json result.json host.log; do if test -f "$work/$f"; then cp "$work/$f" "$output/"; fi; done; rm -rf -- "$work"; printf "Synthetic output: %s\n" "$output"' EXIT
cd "$work"
git -C "$repo" archive "$base" core tools tests/fixtures/p1a/seed.json | tar -xf -
cp "$evidence/"{prepare.mjs,child.mjs,launch.py} .
mkdir node_modules
cp -R "$repo/node_modules/yaml" node_modules/
"$node_bin" prepare.mjs
printf '%s\n' \
  '90d168875f2625c13c9bfc84ff7babe910d4cf3323bba7cfb0eef91a7fa9b4ed  plans.json' \
  '40018c018e054e7394e619aadb2a7ffad8a9ccd2736c98db6cfbaf43b451e722  expected.json' | sha256sum -c

mkdir -p {home,cache,config/obsidian,profile,runtime,vault/.obsidian/plugins/okp-parity-proof}
chmod 700 runtime
printf '# Synthetic host launcher\n' >vault/fixture.md
printf '%s\n' '{"id":"okp-parity-proof","name":"OKP Synthetic Parity Probe","version":"0.0.1","minAppVersion":"1.0.0","description":"Isolated synthetic renderer and local child parity probe","author":"OKP","isDesktopOnly":true}' >vault/.obsidian/plugins/okp-parity-proof/manifest.json
printf '%s\n' '["okp-parity-proof"]' >vault/.obsidian/community-plugins.json
printf '%s\n' '{"cli":true,"vaults":{"0123456789abcdef":{"path":"/work/vault","ts":1,"open":true}}}' >profile/obsidian.json
printf '%s\n' '{"x":0,"y":0,"width":1000,"height":700,"maximized":false}' >profile/0123456789abcdef.json
cp profile/*.json config/obsidian/
cp "$evidence/host-plugin.cjs" vault/.obsidian/plugins/okp-parity-proof/main.js

isolate=(
  bwrap --unshare-net --unshare-pid --unshare-ipc --die-with-parent --clearenv
  --ro-bind /usr /usr --symlink usr/bin /bin --ro-bind /lib /lib --ro-bind /lib64 /lib64
  --ro-bind "$snap" "$snap" --ro-bind /etc/fonts /etc/fonts
  --ro-bind /etc/alternatives /etc/alternatives --ro-bind /etc/ld.so.cache /etc/ld.so.cache
  --ro-bind /etc/passwd /etc/passwd --ro-bind /etc/group /etc/group
  --proc /proc --dev /dev --tmpfs /tmp --tmpfs /home --bind "$work" /work
  --ro-bind "$node_bin" /work/node-bin --chdir /work
  --setenv PATH /usr/bin:/bin --setenv LANG C.UTF-8 --setenv HOME /work/home
)
for scope in public restricted; do
  jq -c ".${scope}" plans.json |
    timeout -k 2s 10s "${isolate[@]}" /work/node-bin /work/tools/fixture-search.mjs --synthetic-root /work/fixtures >"cli-$scope.json"
done
timeout -k 3s 39s "${isolate[@]}" /usr/bin/python3 /work/launch.py
```

### prepare.mjs

```text
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
const gold = JSON.parse(readFileSync("tests/fixtures/p1a/seed.json")).filter(r => ["g01","g02","g03","g18"].includes(r.source_id));
gold.push({source_id:"g99",path:"g99.md",scope:"public",utf8:"alpha\0beta\n",sha256:"c81629f4fe0c966f796498fec41567683bc52e4d23832f193ea954161c630403",units:[{id:"h1",start:0,end:10,excerpt:"alpha\0beta"}]});
const lines={g01:9,g02:7,g03:7,g18:4,g99:1};
const sources=gold.map(r => ({id:r.source_id,scope:r.scope}));
const queries = {
  public: [
    [{term:"ERR-42",predicate:{key:"version",type:"number",value:2}},["g01"]],
    [{term:"ERR-420",predicate:{key:"version",type:"string",value:"2"}},["g02"]],
    [{term:"ERR-420",predicate:{key:"version",type:"number",value:2}},[]],
    [{term:"UTF8-ANCHOR"},["g18"]],
    [{term:"beta"},["g99"]],
    [{term:"alpha"},["g99"]],
    [{term:"not-present"},[]],
  ],
  restricted: [
    [{term:"ERR-42",predicate:{key:"version",type:"number",value:2}},["g03"]],
    [{term:"ERR-420"},[]],
  ],
};
mkdirSync("fixtures");
for (const row of gold) {
  const raw=Buffer.from(row.utf8);
  assert.equal(createHash("sha256").update(raw).digest("hex"),row.sha256);
  assert.equal(raw.subarray(row.units[0].start,row.units[0].end).toString(),row.units[0].excerpt);
  assert.equal(raw.subarray(0,row.units[0].start).toString().split("\n").length,lines[row.source_id]);
  writeFileSync("fixtures/"+row.path,raw);
}
const expected={};
const plans={};
for(const [scope, cases] of Object.entries(queries)){
  plans[scope]={scope,sources,queries:cases.map(([q])=>q)};
  expected[scope]=cases.map(([,ids])=>ids.map(id=>{
    const row=gold.find(r=>r.source_id===id);
    return {sourceId:id,revision:row.sha256,...row.units[0],line:lines[id]};
  }));
}
writeFileSync("plans.json",JSON.stringify(plans, null, 2)+"\n");
writeFileSync("expected.json",JSON.stringify(expected, null, 2)+"\n");
```

### child.mjs

```text
import { readFileSync } from "node:fs";
import { runFixtureSearch } from "./tools/fixture-search.mjs";

const plans=JSON.parse(readFileSync("/work/plans.json"));
process.once("message", request => {
  if(request?.type!=="parity" || request.id!==1) process.exit(2);
  const responses=Object.fromEntries(["public","restricted"].map(scope => [scope,runFixtureSearch("/work/fixtures",plans[scope]).queries]));
  process.send({id:1,responses,node:process.versions.node,sqlite:process.versions.sqlite},()=>process.disconnect());
});
```

### host-plugin.cjs

```text
const { Plugin }=require('obsidian');
const fs=require('node:fs');
const {fork}=require('node:child_process');
const assert=require('node:assert/strict');

module.exports=class extends Plugin { async onload() {
  let child,timer;
  try {
    assert.equal(this.app.vault.adapter.getBasePath(),'/work/vault');
    assert.equal(require('obsidian').apiVersion,'1.15.1');
    assert.equal(process.versions.electron,'43.8.9');
    assert.equal(process.versions.node,'24.22.1');
    child=fork('/work/child.mjs',[],{execPath:'/work/node-bin', env:{PATH:'/usr/bin:/bin',HOME:'/work/home',LANG:'C.UTF-8'},stdio:['ignore','ignore','pipe','ipc']});
    const result=await new Promise((resolve,reject)=>{
      timer=setTimeout(()=>reject(Error("local child timeout")),8000);
      child.on('error',reject);child.on('exit',(c,s)=>reject(Error('child exited '+c+' '+s)));
      child.once('message',resolve);child.send({type:'parity',id:1});
    });
    assert.equal(result.id,1);
    assert.equal(result.node,'22.23.2');
    assert.equal(result.sqlite,'3.51.3');
    const expected=JSON.parse(fs.readFileSync('/work/expected.json'));
    for (const scope of ['public','restricted']) {
      assert.deepEqual(result.responses[scope],expected[scope]);
      assert.deepEqual(result.responses[scope],JSON.parse(fs.readFileSync('/work/cli-'+scope+'.json')).queries);
    }
    const report={renderer:true,synthetic:true,vaultMatches:true,obsidianApp:require('obsidian').apiVersion,rendererNode:process.versions.node,electron:process.versions.electron,childNode:result.node,childSqlite:result.sqlite,assertions:9,results:result.responses};
    fs.writeFileSync('/work/result.tmp',JSON.stringify(report));fs.renameSync('/work/result.tmp','/work/result.json');
  }catch(e){fs.writeFileSync('/work/result.json',JSON.stringify({error:e.message}));}
  finally{if(timer)clearTimeout(timer);if(child&&child.connected)child.disconnect();}
}};
```

### launch.py

```text
import os, pathlib, signal, subprocess, time, json
root=pathlib.Path('/work')
os.environ.update(HOME='/work/home',XDG_CONFIG_HOME='/work/config',XDG_CACHE_HOME='/work/cache',XDG_RUNTIME_DIR='/work/runtime',DISPLAY=':77',LIBGL_ALWAYS_SOFTWARE='1')
pathlib.Path('/tmp/.X11-unix').mkdir(mode=0o1777,exist_ok=True)
x=subprocess.Popen(['Xvfb',':77','-screen','0','1024x768x24','-nolisten','tcp','-extension','GLX'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
app=None
try:
    for _ in range(50):
        if pathlib.Path('/tmp/.X11-unix/X77').exists():break
        time.sleep(.1)
    else: raise RuntimeError('Xvfb unavailable')
    with (root/'host.log').open('w') as log:
        app=subprocess.Popen(['/snap/obsidian/73/app/obsidian','--user-data-dir=/work/profile','--disable-gpu','obsidian://open?path=/work/vault'],stdout=log,stderr=log,start_new_session=True)
        started=time.monotonic()
        next_probe=started
        probes=0
        activated=False
        while time.monotonic()-started<27:
            if (root/'result.json').exists():
                result=json.loads((root/'result.json').read_text())
                if 'error' in result: raise RuntimeError(result['error'])
                print(json.dumps({k:v for k,v in result.items() if k!='results'},ensure_ascii=False),flush=True)
                break
            if app.poll() is not None: raise RuntimeError('isolated Obsidian exited early')
            if not activated and probes<12 and time.monotonic()>=next_probe:
                probes+=1
                next_probe=time.monotonic()+1
                try:
                    activation=subprocess.run(
                        ['/snap/obsidian/73/app/obsidian-cli','eval',
                         'code=app.vault.adapter.getBasePath()==="/work/vault" ? (app.plugins.setEnable(true), "okp-parity-activated") : "wrong-vault"'],
                        text=True,capture_output=True,timeout=1,check=False)
                    log.write(activation.stdout+activation.stderr)
                    log.flush()
                    activated=('okp-parity-activated' in activation.stdout.splitlines())
                except subprocess.TimeoutExpired:
                    log.write('Disposable host activation probe timed out\n')
                    log.flush()
            time.sleep(.05)
        else: raise RuntimeError('isolated Obsidian probe timeout')
finally:
    if app and app.poll() is None:
        os.killpg(app.pid,signal.SIGTERM)
        try: app.wait(timeout=3)
        except subprocess.TimeoutExpired: os.killpg(app.pid,signal.SIGKILL);app.wait()
    if x.poll() is None: x.terminate();x.wait(timeout=3)
```
