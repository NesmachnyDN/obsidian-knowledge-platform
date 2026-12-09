# P1a.6 disposable Obsidian command and exact navigation witness

Optional **evidence-only** witness for CAP/AC-01, -02 and -08 under the
[accepted P1 contract](../../contracts/p1-basic-search.md) and
[ADR-0001](../adr/0001-embedded-lexical-core.md). Applies to OKP
`b8a703ac1cd376934bf3943ac46522bb66a11b76`, the
[green integrated P1a.5 base](https://github.com/NesmachnyDN/obsidian-knowledge-platform/actions/runs/48356631726).
The existing [P1a.4 exact-vector sandbox](p1a4-host-parity-witness.md) is reused
through four explicitly checked substitutions, and the same
[P1a.5 pinned fixture worker](../../contracts/p1a5-fixture-child.md) and its
owned-session binder are loaded unchanged. No ship-ready Obsidian plugin,
installed command, new dependency or application runtime is provided.

## Frozen evidence and controls

Two fresh disposable profiles executed all seven synthetic controls H01–H07.
A real Obsidian command launched the direct local pinned worker and returned all
nine complete ordered result objects across the same five fixed Markdown
files and two distinct fixture scope sessions. The results match the
independently frozen expected vector and the actual isolated CLI, including
NUL in the transported excerpt, exact source revision and UTF-8 bytes.
Normalized full result SHA-256:
`619e32a54d1111243649afbd8bd344262194815465144400d8fbe271ee176231`.

The actual workspace editor opened synthetic `g18.md` and selected
`Локатор UTF8-ANCHOR`. The original CRLF bytes are at **[22,48)**, line 4
(1-based); the observed editor selection was zero-based line 3, columns
0–19. The raw original revision digest and excerpt were validated before
opening. CRLF handling is a fixture byte-to-editor check, not broader
location mapping or NUL rendering acceptance.

Startup cancellation was induced before any query; the scratch harness maps
the deliberately signalled owned child's `CHILD_EXIT` to `CANCELLED`.
An injected SQLite mismatch in a separate disposable child receives the real
pinned worker's `INCOMPATIBLE` before source reads. This is a negative test,
not qualification of an incompatible installed runtime. Public scope refuses a
restricted hit handoff, and modifying synthetic g18 after retrieval prevents
opening it; the previously active anchor and cursor stay unchanged. All owned
worker processes are verified exited. The seven frozen control descriptions
below are byte-identical to their pre-execution version.

This does not qualify a real Vault or user authorization, a product command,
real-user startup/cancel interaction, installation, persistence or freshness
races, packaging, resource/UI latency, a production security boundary, or the
P1a phase. No new performance or workload claims are made.

## Optional reproduction

Use the exact Linux dependencies, locked YAML package, Obsidian snap rev73,
and Node/SQLite from the [P1a.4 prerequisites](p1a4-host-parity-witness.md).
No download, debug port, alternate application, ordinary user profile or
fallback is permitted. The recipe runs the actual renderer Node 24.22.1 and
forks one direct child at a time using the pinned mounted Node 22.23.2 /
SQLite 3.51.3. It does **not** call the incompatible public Node-only
launcher inside the renderer or fork a relay process.

From a trusted checkout containing the pinned base and this document:

1. Save only the `prepare-recipe.py` block below in a separate scratch
   directory. Run `python3 prepare-recipe.py PATH_TO_CHECKOUT NEW_RECIPE_DIRECTORY`
   with a not-yet-existing destination. This only copies bounded literal
   blocks from the trusted checked-out document and pinned P1a.4 document;
   it does not launch anything.
2. Review the generated files, then run
   `bash NEW_RECIPE_DIRECTORY/run.sh PATH_TO_CHECKOUT`. The generated launcher
   is the audited P1a.4 sandbox; its added read-only alias points to the
   same disposable fixture note directory under the sandbox's private
   `/tmp/okp-child-fixture-HostProof`, never an actual Vault. No wire path or
   alternative binary is accepted. Existing Bubblewrap network/PID/IPC,
   private Xvfb, environment clearing, bound readiness, and owned-process cleanup
   remain in effect. The activation is still guarded by the exact synthetic
   Vault path. The launcher's exit trap removes the scratch app/profile
   and preserves only synthetic logs/results under the recipe directory.
3. Require a zero exit, listed H01–H07, nine complete results and the exact
   selection above. Check `jq -cS '.results' OUTPUT/result.json | sha256sum`
   against the normalized digest above. Missing isolation/runtime, a
   mismatch or a failed trial is not a pass and must not trigger fallback.

The extracted blocks were used to re-run the real commands on a new profile.
No change is made to workflows or required CI gates.

### prepare-recipe.py

````text
"""Generate disposable synthetic-only recipe; no app/network launch."""
import re
import subprocess
import sys
from pathlib import Path

BASE = "b8a703ac1cd376934bf3943ac46522bb66a11b76"
BASE_DOC = "docs/discovery/p1a4-host-parity-witness.md"
DOCUMENT = "docs/discovery/p1a6-command-navigation-witness.md"

def extract(document, name):
    pattern = r"^### " + re.escape(name) + r"\n\n```text\n(.*?)^```$"
    matches = re.findall(pattern, document, re.M | re.S)
    if len(matches) != 1:
        raise SystemExit("Missing or repeated documented recipe block: " + name)
    return matches[0]

def replace_once(text, old, new):
    if text.count(old) != 1:
        raise SystemExit("Pinned P1a.4 recipe does not match the reviewed template")
    return text.replace(old, new)

repo = Path(sys.argv[1]).resolve(strict=True)
dest = Path(sys.argv[2])
prior = subprocess.check_output(
    ["git", "-C", str(repo), "show", f"{BASE}:{BASE_DOC}"], text=True
)
current = (repo / DOCUMENT).read_text(encoding="utf-8")
files = {name: extract(prior, name) for name in ("prepare.mjs", "child.mjs", "launch.py")}
for name in ("host-bridge.cjs", "host-plugin.cjs", "incompatible.mjs", "controls.json"):
    files[name] = extract(current, name)
run = extract(prior, "run.sh")
run = replace_once(run, "base=cd08f838f1902866d50f6ef8bc08ba20bad3974a", f"base={BASE}")
run = replace_once(
    run, 'cp "$evidence/"{prepare.mjs,child.mjs,launch.py} .',
    'cp "$evidence/"{prepare.mjs,child.mjs,launch.py,host-bridge.cjs,incompatible.mjs,controls.json} .\n'
    "printf '%s\\n' '00daa5bb31fd86167d3765b238c0c60e9245885a84e15dfc0a802880a1e8914d  controls.json' | sha256sum -c",
)
marker = 'cp "$evidence/host-plugin.cjs" vault/.obsidian/plugins/okp-parity-proof/main.js'
run = replace_once(run, marker, marker + "\ncp fixtures/*.md vault/")
marker = ' --tmpfs /home --bind "$work" /work'
run = replace_once(run, marker, marker + '\n  --ro-bind "$work/vault" /tmp/okp-child-fixture-HostProof')
files["run.sh"] = run
dest.mkdir()
for name, content in files.items():
    with (dest / name).open("x", encoding="utf-8", newline="\n") as out:
        out.write(content)
````

### host-bridge.cjs

```text
const { bindOwnedFixtureChild } = require('/work/tools/internal/fixture-child-session.mjs');
const { fork } = require('node:child_process');
const root = '/tmp/okp-child-fixture-HostProof';
const worker = '/work/tools/fixture-child-worker.mjs';

exports.open = function(scope, injectIncompatible = false) {
  const child = fork(worker, [root,scope], {
    execPath:'/work/node-bin',
    execArgv: injectIncompatible ? ['--import','/work/incompatible.mjs'] : [],
    env:{LANG:'C.UTF-8'},cwd:root,stdio:['ignore','ignore','ignore','ipc'],
  });
  return { child, session:bindOwnedFixtureChild(child,scope) };
};
```

### incompatible.mjs

```text
Object.defineProperty(process.versions, "sqlite", { value: "incompatible-synthetic-control" });
```

### host-plugin.cjs

```text
const {Plugin}=require('obsidian');
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const json=p=>JSON.parse(fs.readFileSync('/work/'+p+'.json'));
const digest=b=>createHash('sha256').update(b).digest('hex');
const query=q=>({term:q.term,predicate:q.predicate??null,limit:5});

module.exports=class extends Plugin {
 onload(){
  this.addCommand({id:'run-frozen',name:'Run frozen synthetic command',callback:()=>void this.prove()});
  this.app.workspace.onLayoutReady(()=>{
   try { assert.equal(this.app.commands.executeCommandById('okp-parity-proof:run-frozen'),true); }
   catch(error) { fs.writeFileSync('/work/result.json',JSON.stringify({error:error.message})); }
  });
 }
 async prove(){
  const children=[];
  try {
   assert.equal(this.app.vault.adapter.getBasePath(),'/work/vault');
   assert.equal(require('obsidian').apiVersion,'1.15.1');
   assert.equal(process.versions.electron,'43.8.9');
   assert.equal(process.versions.node,'24.22.1');
   const {open}=require('/work/host-bridge.cjs');
   const plans=json('plans');const expected=json('expected');const controls=json('controls');
   const marks=[];
   const start=(scope,incompatible=false)=>{const entry=open(scope,incompatible);children.push(entry);return entry;};
   const leaf=this.app.workspace.getLeaf(false);
   const openEditor=async id=> {
    const file=this.app.vault.getAbstractFileByPath(id+'.md');
    assert.ok(file);
    await leaf.setViewState({type:'markdown',state:{file:file.path,mode:'source'},active:true});
    assert.equal(leaf.view.file.path,file.path);
    assert.ok(leaf.view.editor);
    return leaf.view.editor;
   };
   await openEditor('fixture');
   const position=()=>({path:leaf.view.file.path,cursor:leaf.view.editor.getCursor()});
   const navigate=async (scope,hit)=>{
    const source=plans[scope].sources.find(x=>x.id===hit.sourceId);
    if(!source || source.scope!==scope)throw Error('SCOPE');
    const raw=fs.readFileSync('/work/vault/'+source.id+'.md');
    if(digest(raw)!==hit.revision || raw.subarray(hit.start,hit.end).toString()!==hit.excerpt)throw Error('MISMATCH');
    const left=raw.subarray(0,hit.start).toString('utf8').split(/\r?\n/);
    const from={line:left.length-1,ch:left.at(-1).length};
    const to={line:from.line,ch:from.ch+hit.excerpt.length};
    const ed=await openEditor(source.id);
    assert.equal(ed.getRange(from,to),hit.excerpt);
    ed.setSelection(from,to);
    assert.equal(ed.getSelection(),hit.excerpt);
    assert.deepEqual(ed.getCursor('from'),from);
    assert.deepEqual(ed.getCursor('to'),to);
    return {id:source.id,revision:hit.revision,byteStart:hit.start,byteEnd:hit.end,line:hit.line,from,to,excerpt:hit.excerpt};
   };
   const results={};
   for(const scope of ['public','restricted']){
    const {session}=start(scope);await session.ready;
    results[scope]=[];
    for(const q of plans[scope].queries)results[scope].push(await session.search(query(q)));
    assert.deepEqual(results[scope],expected[scope]);
    assert.deepEqual(results[scope],json('cli-'+scope).queries);
    await session.close();
   }
   marks.push('H01');
   const selected=results.public[3][0];
   const selectedPosition=await navigate('public',selected);
   assert.deepEqual(selectedPosition,controls.cases.find(x=>x.id==='H02').expect);
   marks.push('H02');

   const earlier=position();
   let sent=0;
   const cancelled=start('public');const send=cancelled.child.send.bind(cancelled.child);
   cancelled.child.send=(...args)=>{sent++;return send(...args);};
   assert.equal(cancelled.child.kill('SIGTERM'),true);
   const startupOutcome=await cancelled.session.ready.then(()=> "UNEXPECTED_READY",error=>{
    assert.equal(error.message,"CHILD_EXIT");
    return "CANCELLED";
   });
   assert.equal(startupOutcome,"CANCELLED");
   await cancelled.session.exited;
   assert.equal(sent,0);assert.deepEqual(position(),earlier);
   marks.push('H03');

   const incompatible=start('public',true);
   await assert.rejects(incompatible.session.ready,/^Error: INCOMPATIBLE$/);
   await incompatible.session.exited;
   assert.deepEqual(position(),earlier);
   marks.push('H04');

   assert.deepEqual(results.public[0].map(x=>x.sourceId),['g01']);
   await assert.rejects(navigate('public',results.restricted[0][0]),/^Error: SCOPE$/);
   assert.deepEqual(position(),earlier);
   marks.push('H05');

   await openEditor('fixture');
   const anchorPosition=position();
   fs.appendFileSync('/work/vault/g18.md','synthetic stale\n');
   await assert.rejects(navigate('public',selected),/^Error: MISMATCH$/);
   assert.deepEqual(position(),anchorPosition);
   marks.push('H06');

   await Promise.all(children.map(x=>x.session.exited));
   assert.ok(children.every(({child})=>child.exitCode!==null||child.signalCode!==null));
   marks.push('H07');
   const report={renderer:true,synthetic:true,vaultMatches:true,actualCommand:true,startupOutcome,rendererNode:process.versions.node,
    electron:process.versions.electron,assertions:9,controls:marks,selectedPosition,results};
   fs.writeFileSync('/work/result.tmp',JSON.stringify(report));fs.renameSync('/work/result.tmp','/work/result.json');
  }catch(error){fs.writeFileSync('/work/result.json',JSON.stringify({error:error.message}));}
  finally{for(const {child} of children)if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');}
 }
};
```

### controls.json

```text
{
  "completeSearchOracleSha256": "40018c018e054e7394e619aadb2a7ffad8a9ccd2736c98db6cfbaf43b451e722",
  "cases": [
    {"id":"H01","control":"real disposable Obsidian command -> single owned pinned Node child -> shared search, public and restricted fixture sessions","expect":"all nine ordered hits equal complete CLI oracle, including NUL in transport, and original source digest/byte/line/excerpt"},
    {"id":"H02","control":"public command selects UTF8-ANCHOR hit and opens g18 synthetic note through actual workspace/editor entry","expect":{"id":"g18","revision":"8df17304301ac7b45024045e7eb6420d2056d6e96cfdba9a02440b15fa6d30fa","byteStart":22,"byteEnd":48,"line":4,"from":{"line":3,"ch":0},"to":{"line":3,"ch":19},"excerpt":"Локатор UTF8-ANCHOR"}},
    {"id":"H03","control":"cancel while harness-owned local child is starting, before issuing search","expect":"stable fixture CANCELLED, original active synthetic file/cursor unchanged, no query sent or replayed, owned child exits"},
    {"id":"H04","control":"incompatible child runtime in isolated negative control","expect":"INCOMPATIBLE before any source read or navigation; no fallback, no renderer IPC assumption changed"},
    {"id":"H05","control":"public query for exact identifier that exists in both public and restricted scope; then explicit synthetic restricted navigation attempt from public harness","expect":"only expected public g01 hit for ERR-42; restricted transfer rejected, no unauthorized file open and active synthetic file/cursor unchanged"},
    {"id":"H06","control":"synthetic navigation handoff detects revision or byte excerpt change before opening selected g18","expect":"stable fixture mismatch/no open; do not substitute a current locator or claim operational freshness"},
    {"id":"H07","control":"close normal and error/cancel sessions","expect":"all harness-owned processes exited; no external app/user profile or configuration touched"}
  ]
}
```
