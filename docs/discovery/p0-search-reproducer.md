# P0 remediation — frozen search reproducer

Discovery-only evidence for F-01/F-02, Issue #1 and PR #2. The blocks below are the exact temporary experiment files (not product code or a new engineering tool). They were executed on ZenBook with synthetic data. Original oracle and base probe hashes were posted [before execution](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/1#issuecomment-7535794011). Later variants retain identical corpus and oracle; they change execution only.

## Reproduction

Use an authorized disposable directory on the measured Linux host; do not mount or read a live Vault or HOME in Obsidian. Save each literal block to the indicated filename, preserving LF and final newline, and check its SHA-256. The base runner uses the installed Obsidian snap revision 73 and installed Node CLI. It creates a new synthetic vault/profile per host trial; network/PID/IPC isolation, cleared environment, read-only app/system files, private Xvfb, no disabled Electron sandbox; exact synthetic vault base path is checked before work. CLI uses a fresh directory, isolated network namespace and temporary HOME. The experiment files and temporary profiles are removed after the runs. Stop on any failure, never switch to a working vault.

Commands (in the temporary experiment directory; bash, Python 3, Node 22.23.2, Bubblewrap, Xvfb, installed Obsidian 1.15.1 rev 73):

```text
set -eu
ROOT=$(pwd)
bash run.sh "$ROOT"                 # 18 base trials
python3 tighten.py                  # generates the tighter variant
bash tightened-run.sh "$ROOT"       # three actual renderer trials at 10k
python3 child-variant.py            # generates local-child variant
bash child-run.sh "$ROOT"           # three actual host + local child trials at 10k
```

The three variants must run sequentially; do not run heavyweight extraction or other benchmark tasks simultaneously. A failed trial must be retained and reported, not silently replaced. See [raw results](p0-search-results.md). The base oracle is manually specified and frozen; the generator's background text is deterministic and varied in length and topics, not a private/real corpus. Typed Properties values are explicit JSON projections using scalar/list and invalid-frontmatter patterns from [pinned OKS Properties tests](https://github.com/NesmachnyDN/obsidian-knowledge-search/blob/85fdb98a391375dbeef1c2086bae039fae1fb923/tests/basic-properties.test.ts); no donor code copied and no actual YAML parsing proven.

All terms are quoted and escaped before MATCH, scope and filter names are allow-listed, SQL inputs parameterized, result limit 20. The expected technical identifier match is case-folded whole-token/phrase with '-_.' included in the token; default Latin diacritic removal explains cafe/café. Not literal substring or case-sensitive identifier equality. Gold results are manually specified independently of ranking output. Repeated equal body text tests stable tie-break; most positive gold terms are deliberately discriminative. Recall/MRR over this oracle do not measure unrestricted corpus-wide ranking quality.

Generated variant files, for comparison with the output of the transformation scripts:

- `tightened.cjs`: `bfd0304a63bcc1383b166d12484962f95f4d415e3bdc44f541b63d4824a3456b`.
- `tightened-run.sh`: `4d4c2df66f22a835ef13762cf2a9f378ebfcc5e6e7a0c00b83f144fde69ba345`.
- `tightened-monitor.py`: `d47ad01d8e68bcd1d67b366870691af624791236d255ac1e4e3a990145f24a92`.
- `child-probe.cjs`: `7edf1d6ea360b0879c00dab59146ae5b7d3624e87248bdb484cb7b8ec82b4fc7`.
- `child-monitor.py`: `f34b15801aada9b814306a7ecf7e611048e2b49adf1a633926a042013bb1be78`.
- `child-run.sh`: `4b1e6d163e83e1f87009885f5b3b76f1b1d492b6581f0cdddf1469459c7409b5`.

## Exact input and scripts

### oracle.json

SHA-256: `b0621800af41a02cf0bc7e830bc4cc7a5778d64da022dbd9cdd20272e2ad091b`.

```text
[["ERR-42","public","any",["g01:h1"]],["err-42","public","any",["g01:h1"]],["ERR-420","public","any",["g02:h1"]],["ERR-42","restricted","any",["g03:h1"]],["ERR-420","restricted","any",[]],["svc.api","public","any",["g01:h1"]],["svc.apix","public","any",["g02:h1"]],["A_B","public","any",["g01:h1"]],["A_BC","public","any",["g02:h1"]],["REQ-17","public","any",["g04:h1"]],["REQ-170","public","any",["g05:h1"]],["API.v2","public","any",["g04:h1"]],["API.v20","public","any",["g05:h1"]],["ERR-42","public","adr",["g01:h1"]],["ERR-42","public","note",[]],["ERR-42","public","boolTrue",["g01:h1"]],["ERR-420","public","boolTrue",[]],["ERR-420","public","boolFalse",["g02:h1"]],["ERR-42","public","num2",["g01:h1"]],["ERR-420","public","num2",[]],["ERR-420","public","str2",["g02:h1"]],["ERR-42","public","tagAlpha",["g01:h1"]],["ERR-42","public","tagTwo",["g01:h1"]],["ERR-420","public","tagAlpha",[]],["СИСТЕМА","public","any",["g06:h1","g07:h1"]],["журналирование транзакция","public","any",["g06:h1","g07:h1"]],["cafe","public","any",["g09:h1"]],["café","public","any",["g09:h1"]],["X-Y","public","any",["g10:h1"]],["Z_9","public","any",["g10:h1"]],["BAD-YAML","public","any",["g11:h1"]],["BAD-YAML","public","adr",[]],["locator-one","public","any",["g12:h1"]],["locator-two","public","any",["g12:h2"]],["section-marker","public","any",["g12:h1","g12:h2"]],["not-present","public","any",[]],["BG-000042","public","any",["b000042:h1"]],["BG-000043","public","any",[]],["BG-000043","restricted","any",["b000043:h1"]]]
```

### probe.cjs

SHA-256: `407c256579ce600faf7ec711976b3f755ebf80b82847f19e839391e172719e03`.

```text
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { DatabaseSync } = require('node:sqlite');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ms = x => +x.toFixed(3);
const stats = xs => { const s = [...xs].sort((a,b)=>a-b); return {p50:ms(s[Math.ceil(s.length*.5)-1]||0),p95:ms(s[Math.ceil(s.length*.95)-1]||0),max:ms(s.at(-1)||0)}; };
const gold = [
 ['g01','public',{kind:'adr',enabled:true,version:2,tags:['alpha','two words']},['РУССКИЙ ERR-42 svc.api A_B']],
 ['g02','public',{kind:'adr',enabled:false,version:'2',tags:['beta']},['русский ERR-420 svc.apix A_BC']],
 ['g03','restricted',{kind:'adr',enabled:true,version:2,tags:['alpha']},['РУССКИЙ ERR-42 svc.api A_B']],
 ['g04','public',{kind:'note'},['Контроль REQ-17 API.v2']],
 ['g05','public',{kind:'note'},['контроль REQ-170 API.v20']],
 ['g06','public',{kind:'note'},['Система журналирование транзакция']],
 ['g07','public',{kind:'note'},['Система журналирование транзакция']],
 ['g08','public',{kind:'note'},['архивирование политика']],
 ['g09','public',{kind:'note'},['café documentation']],
 ['g10','public',{kind:'note'},['X-Y Z_9']],
 ['g11','public',null,['BAD-YAML body marker']],
 ['g12','public',{kind:'note'},['section-marker locator-one','section-marker locator-two']]
];
const phrases = [
 'knowledge architecture governance and platform design. Обзор интерфейса и границ компонентов.',
 'Data pipeline processes sources in stages. Жизненный цикл обработки и метаданные.',
 'Access policy defines roles and constraints. Проверка полномочий и ограничений.',
 'Operational metrics include latency and capacity. Измерение нагрузки и доступности.',
 'Business capabilities map to processes and services. Связи объектов предметной области.',
 'Versioned contracts describe compatibility. Изменения схемы и правила миграции.',
 'Network configuration defines routing and dependencies. Управление подключениями.',
 'Evidence supports decisions and review. Обоснование решений и трассировка.',
 'Storage operations use consistent snapshots. Проверка целостности и восстановления.',
 'Service ownership and incident handling. Описание ответственности и рисков.',
 'Integration patterns and transformation rules. Форматы сообщений и адаптеры.',
 'Testing documents include assertions and examples. Проверка граничных сценариев.'
];
function corpus(n) {
 const result = [...gold];
 for(let i=0;i<n-gold.length;i++){
  const id='b'+String(i).padStart(6,'0');
  const sections=1+(i%3);
  const bodies=Array.from({length:sections},(_,j)=>{
   const count=1+((i*17+j*11)%25);
   const p=Array.from({length:count},(_,k)=>phrases[(i*7+j*3+k*5)%phrases.length]).join(' ');
   return (j===0?'BG-'+String(i).padStart(6,'0')+' ':'')+p;
  });
  result.push([id,i%2?'restricted':'public',{kind:'note',enabled:i%2===0,version:i%5,tags:['generated']},bodies]);
 }
 return result;
}
const predicates={any:'1',adr:"json_extract(s.props,'$.kind')='adr'",note:"json_extract(s.props,'$.kind')='note'",boolTrue:"json_type(s.props,'$.enabled')='true'",boolFalse:"json_type(s.props,'$.enabled')='false'",num2:"json_type(s.props,'$.version')='integer' AND json_extract(s.props,'$.version')=2",str2:"json_type(s.props,'$.version')='text' AND json_extract(s.props,'$.version')='2'",tagAlpha:"EXISTS(SELECT 1 FROM json_each(s.props,'$.tags') WHERE type='text' AND value='alpha')",tagTwo:"EXISTS(SELECT 1 FROM json_each(s.props,'$.tags') WHERE type='text' AND value='two words')"};
const ddl = "PRAGMA foreign_keys=ON;PRAGMA busy_timeout=100;PRAGMA journal_mode=WAL;PRAGMA synchronous=NORMAL;CREATE TABLE s(id TEXT PRIMARY KEY, name TEXT, scope TEXT NOT NULL, props TEXT, rev TEXT);CREATE TABLE e(id INTEGER PRIMARY KEY, source TEXT REFERENCES s(id) ON DELETE CASCADE, locator TEXT, body TEXT, UNIQUE(source,locator));CREATE VIRTUAL TABLE f USING fts5(body,content='e',content_rowid='id',tokenize=\"unicode61 tokenchars '-_.'\");CREATE TRIGGER ai AFTER INSERT ON e BEGIN INSERT INTO f(rowid,body) VALUES(new.id,new.body);END;CREATE TRIGGER ad AFTER DELETE ON e BEGIN INSERT INTO f(f,rowid,body) VALUES('delete',old.id,old.body);END;CREATE TRIGGER au AFTER UPDATE ON e BEGIN INSERT INTO f(f,rowid,body) VALUES('delete',old.id,old.body);INSERT INTO f(rowid,body) VALUES(new.id,new.body);END;";
function query(db,term,scope='public',filter='any'){
 assert(['public','restricted'].includes(scope)); assert(Object.hasOwn(predicates,filter)); assert(term.length>0&&term.length<=128);
 const quoted='"'+term.replaceAll('"','""')+'"';
 const sql="SELECT e.source||':'||e.locator AS hit,s.scope FROM f JOIN e ON e.id=f.rowid JOIN s ON s.id=e.source WHERE f MATCH ? AND s.scope=? AND ("+predicates[filter]+") ORDER BY bm25(f),e.source,e.locator LIMIT 20";
 const rows=db.prepare(sql).all(quoted,scope);
 assert(rows.every(r=>r.scope===scope));
 return rows.map(r=>r.hit);
}
async function run(dir,n){
 const phase=p=>fs.writeFileSync(path.join(dir,'phase'),p);
 const file=path.join(dir,'index.sqlite');const metrics={n,node:process.versions.node,electron:process.versions.electron||null};
 phase('baseline');await sleep(600);
 let previous=performance.now(),lag=[],current='baseline';
 const timer=setInterval(()=>{const now=performance.now();lag.push([current,Math.max(0,now-previous-10)]);previous=now;},10);
 const mark=p=>{current=p;phase(p);};
 let db;
 try {
  mark('generate');let t=performance.now();const records=corpus(n);metrics.fixtureHash=digest(records);metrics.fixtureBytes=Buffer.byteLength(JSON.stringify(records));metrics.generateMs=ms(performance.now()-t);
  const oracle=JSON.parse(fs.readFileSync(path.join(dir,'oracle.json'),'utf8'));
  metrics.oracleHash=digest(oracle);metrics.rows=records.reduce((a,r)=>a+r[3].length,0);
  mark('open');t=performance.now();db=new DatabaseSync(file);db.exec(ddl);metrics.createMs=ms(performance.now()-t);
  metrics.sqlite=db.prepare('select sqlite_version() v').get().v;
  const ins=db.prepare('INSERT INTO s VALUES(?,?,?,?,?)'),ev=db.prepare('INSERT INTO e(source,locator,body) VALUES(?,?,?)');
  const batches=[];mark('build');t=performance.now();
  for(let i=0;i<records.length;){const b=performance.now();db.exec('BEGIN');let count=0;do {const [id,scope,props,bodies]=records[i++];ins.run(id,id+'.md',scope,JSON.stringify(props),digest(bodies));bodies.forEach((text,j)=>ev.run(id,'h'+(j+1),text));count++;}while(i<records.length&&count<50&&performance.now()-b<4);db.exec('COMMIT');batches.push(performance.now()-b);await sleep(0);}
  metrics.buildMs=ms(performance.now()-t);metrics.batch=stats(batches);
  mark('first');t=performance.now();metrics.firstHits=query(db,'ERR-42');metrics.firstMs=ms(performance.now()-t);await sleep(0);
  mark('oracle');const actual=[];let recall=0,mrr=0,positive=0;
  for(const [term,scope,filter,expected] of oracle){const got=query(db,term,scope,filter);actual.push(got);assert.deepEqual(got,expected,JSON.stringify([term,scope,filter]));if(expected.length){positive++;recall+=got.slice(0,10).filter(x=>expected.includes(x)).length/expected.length;mrr+=1/(got.findIndex(x=>expected.includes(x))+1);}await sleep(0);}
  metrics.judgments=oracle.length;metrics.orderedDigest=digest(actual);metrics.recall10=recall/positive;metrics.mrr=mrr/positive;
  mark('warm');const warm=[];for(let i=0;i<120;i++){const q=i%4===0?['knowledge','public','any']:oracle[i%oracle.length];t=performance.now();query(db,...q.slice(0,3));if(i>=20)warm.push(performance.now()-t);await sleep(0);}
  metrics.query=stats(warm);
  mark('update');const changed='NEW-42 '+phrases.slice(0,12).join(' ');metrics.updateBytes=Buffer.byteLength(changed);
  const updates=[];for(let i=0;i<20;i++){t=performance.now();db.exec('BEGIN IMMEDIATE');db.prepare('UPDATE s SET name=?,rev=? WHERE id=?').run('renamed.md',digest([changed,i]),'g01');db.prepare('UPDATE e SET body=? WHERE source=?').run(changed+' '+i,'g01');db.exec('COMMIT');updates.push(performance.now()-t);await sleep(0);}
  metrics.update=stats(updates);assert.deepEqual(query(db,'ERR-42'),[]);assert.deepEqual(query(db,'NEW-42'),['g01:h1']);assert.equal(db.prepare("SELECT name FROM s WHERE id='g01'").get().name,'renamed.md');
  db.exec('BEGIN');db.prepare('DELETE FROM s WHERE id=?').run('g01');db.exec('ROLLBACK');assert.deepEqual(query(db,'NEW-42'),['g01:h1']);
  mark('delete');t=performance.now();db.prepare('DELETE FROM s WHERE id=?').run('g01');metrics.deleteMs=ms(performance.now()-t);assert.deepEqual(query(db,'NEW-42'),[]);
  await sleep(0);mark('rebuild');t=performance.now();db.exec("INSERT INTO f(f) VALUES('rebuild');INSERT INTO f(f,rank) VALUES('integrity-check',1)");metrics.rebuildMs=ms(performance.now()-t);assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');await sleep(0);
  const bytes=p=>fs.existsSync(p)?fs.statSync(p).size:0;
  metrics.dbBytes=bytes(file);metrics.walBytes=bytes(file+'-wal');metrics.shmBytes=bytes(file+'-shm');
  mark('reopen');db.close();t=performance.now();db=new DatabaseSync(file);db.exec('PRAGMA foreign_keys=ON');metrics.reopenMs=ms(performance.now()-t);t=performance.now();assert.deepEqual(query(db,'ERR-420'),['g02:h1']);metrics.reopenedFirstMs=ms(performance.now()-t);
  mark('idle');await sleep(600);mark('cleanup');t=performance.now();db.close();db=null;metrics.closedDbBytes=bytes(file);for(const p of [file,file+'-wal',file+'-shm'])if(fs.existsSync(p))fs.unlinkSync(p);metrics.cleanupMs=ms(performance.now()-t);metrics.residualDbBytes=bytes(file)+bytes(file+'-wal')+bytes(file+'-shm');
  await sleep(20);
  metrics.lagByPhase=Object.fromEntries([...new Set(lag.map(x=>x[0]))].map(p=>[p,stats(lag.filter(x=>x[0]===p).map(x=>x[1]))]));
  metrics.activeLag=stats(lag.filter(x=>!['baseline','idle'].includes(x[0])).map(x=>x[1]));
  return metrics;
 }finally{clearInterval(timer);if(db)db.close();}
}
module.exports=run;
if(require.main===module)run(process.argv[2],Number(process.argv[3])).then(x=>fs.writeFileSync(path.join(process.argv[2],'result.json'),JSON.stringify(x))).catch(e=>{console.error(e);process.exitCode=1;});

```

### monitor.py

SHA-256: `2aa30f3c8b7088a279b2bab020d1bf94a9eec3d24186748ab238b52c3a2df476`.

```text
import json, os, pathlib, signal, statistics, subprocess, sys, time
root=pathlib.Path(sys.argv[2]); mode=sys.argv[1]; n=int(sys.argv[3]); trial=int(sys.argv[4])
def tree(pid):
    rows={}
    for entry in pathlib.Path('/proc').iterdir():
        if not entry.name.isdigit(): continue
        try:
            s=(entry/'stat').read_text().rsplit(')',1)[1].split()
            rows[int(entry.name)]=(int(s[1]),int(s[11])+int(s[12]),int(s[21])*os.sysconf('SC_PAGE_SIZE'))
        except (OSError,ValueError,IndexError): pass
    ids={pid}
    while True:
        new=ids|{k for k,v in rows.items() if v[0] in ids}
        if new==ids:break
        ids=new
    swap=0
    for k in ids:
        try:
            for line in pathlib.Path(f'/proc/{k}/status').read_text().splitlines():
                if line.startswith('VmSwap:'):swap+=int(line.split()[1])*1024
        except OSError:pass
    return sum(rows[k][2] for k in ids if k in rows),swap,{k:rows[k][1] for k in ids if k in rows}
def hostswap():
    d={line.split(':')[0]:int(line.split()[1])*1024 for line in pathlib.Path('/proc/meminfo').read_text().splitlines() if line.startswith(('SwapTotal:','SwapFree:','MemAvailable:'))}
    return d['SwapTotal']-d['SwapFree'],d['MemAvailable']
def files():
    return sum(p.stat().st_size for p in root.glob('index.sqlite*') if p.is_file())
x=None
if mode=='host':
    os.environ.update(HOME=str(root/'home'),XDG_CONFIG_HOME=str(root/'config'),XDG_CACHE_HOME=str(root/'cache'),XDG_RUNTIME_DIR=str(root/'runtime'),DISPLAY=':77',LIBGL_ALWAYS_SOFTWARE='1')
    pathlib.Path('/tmp/.X11-unix').mkdir(mode=0o1777,exist_ok=True)
    x=subprocess.Popen(['Xvfb',':77','-screen','0','1024x768x24','-nolisten','tcp','-extension','GLX'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    for _ in range(50):
        if pathlib.Path('/tmp/.X11-unix/X77').exists():break
        time.sleep(.1)
    else: raise RuntimeError('Xvfb unavailable')
    cmd=['/snap/obsidian/73/app/obsidian','--user-data-dir=/work/profile','--disable-gpu','obsidian://open?path=/work/vault']
else:
    cmd=[sys.argv[5],str(root/'probe.cjs'),str(root),str(n)]
start=time.monotonic(); host0,avail0=hostswap(); samples=[]; cpu={}; activation=None
with (root/'run.log').open('w') as log:
    p=subprocess.Popen(cmd,stdout=log,stderr=log,start_new_session=True)
    try:
        while time.monotonic()-start<40:
            elapsed=time.monotonic()-start
            phase=(root/'phase').read_text().strip() if (root/'phase').exists() else 'startup'
            rss,swap,ticks=tree(p.pid)
            for k,v in ticks.items():cpu[k]=max(cpu.get(k,0),v)
            samples.append((elapsed,phase,rss,swap,files()))
            if mode=='host' and elapsed>3 and activation is None and phase=='startup':
                activation=subprocess.Popen(['/snap/obsidian/73/app/obsidian-cli','eval','code=app.vault.adapter.getBasePath()==="/work/vault" ? app.plugins.setEnable(true) : "wrong-vault"'],stdout=log,stderr=log)
            if (root/'result.json').exists():
                result=json.loads((root/'result.json').read_text());break
            if p.poll() is not None:raise RuntimeError('process exited without result: '+str(p.returncode))
            time.sleep(.02)
        else:raise RuntimeError('probe timeout')
    finally:
        if activation and activation.poll() is None:activation.terminate()
        try:os.killpg(p.pid,signal.SIGTERM)
        except ProcessLookupError:pass
        try:p.wait(timeout=3)
        except subprocess.TimeoutExpired:
            os.killpg(p.pid,signal.SIGKILL);p.wait()
        if x:x.terminate();x.wait(timeout=3)
assert 'error' not in result,result
assert any(s[1]=='baseline' for s in samples)
assert any(s[1]=='idle' for s in samples)
baseline=int(statistics.median(s[2] for s in samples if s[1]=='baseline'))
idle=int(statistics.median(s[2] for s in samples if s[1]=='idle'))
peak=max(s[2] for s in samples if s[1] not in ('startup','baseline'))
host1,avail1=hostswap()
result.update(mode=mode,trial=trial,launchToBaselineMs=round(1000*next(s[0] for s in samples if s[1]=='baseline'),1),wallMs=round(1000*samples[-1][0],1),sampleCount=len(samples),baselineRss=baseline,idleRss=idle,peakRss=peak,idleDelta=idle-baseline,peakDelta=peak-baseline,observedTreeCpuMs=round(sum(cpu.values())*1000/os.sysconf('SC_CLK_TCK'),1),maxTreeSwap=max(s[3] for s in samples),hostSwapBefore=host0,hostSwapAfter=host1,memAvailableBefore=avail0,memAvailableAfter=avail1,peakDbFiles=max(s[4] for s in samples),residualDbFiles=files())
print(json.dumps(result,ensure_ascii=False),flush=True)

```

### run.sh

SHA-256: `7bffe8edcdfa9a88c7b47fd9ee4be447ce6a9f0c68e756563116306de28dfd07`.

```text
#!/bin/bash
set -eu
root=$1
node_bin=$(command -v node)
for n in 100 1000 10000; do
 for trial in 1 2 3; do
  for mode in cli host; do
   p=$(mktemp -d "$root/run.XXXXXXXX")
   cp "$root"/{oracle.json,probe.cjs,monitor.py} "$p/"
   mkdir -p "$p"/{home,cache,config/obsidian,profile,runtime,vault/.obsidian/plugins/okp-remediation}
   chmod 700 "$p/runtime"
   if [ "$mode" = cli ]; then
    timeout -k 3s 45s unshare -Urn env HOME="$p/home" XDG_CACHE_HOME="$p/cache" python3 "$p/monitor.py" cli "$p" "$n" "$trial" "$node_bin" >> "$root/raw.jsonl"
   else
    printf '%s\n' "$n" > "$p/n"
    printf '# Synthetic\n' > "$p/vault/fixture.md"
    printf '%s\n' '{"id":"okp-remediation","name":"OKP P0 Remediation","version":"0.0.1","minAppVersion":"1.0.0","description":"Synthetic offline probe","author":"OKP","isDesktopOnly":true}' > "$p/vault/.obsidian/plugins/okp-remediation/manifest.json"
    printf '%s\n' '["okp-remediation"]' > "$p/vault/.obsidian/community-plugins.json"
    printf '%s\n' '{"cli":true,"vaults":{"0123456789abcdef":{"path":"/work/vault","ts":1,"open":true}}}' > "$p/profile/obsidian.json"
    printf '%s\n' '{"x":0,"y":0,"width":1000,"height":700,"maximized":false}' > "$p/profile/0123456789abcdef.json"
    cp "$p/profile/"*.json "$p/config/obsidian/"
    cat > "$p/vault/.obsidian/plugins/okp-remediation/main.js" <<'PLUGIN'
const {Plugin}=require('obsidian');const fs=require('node:fs');
module.exports=class extends Plugin {async onload(){try{
 if(this.app.vault.adapter.getBasePath()!=='/work/vault')throw Error('wrong vault');
 const result=await require('/work/probe.cjs')('/work',Number(fs.readFileSync('/work/n','utf8')));
 fs.writeFileSync('/work/result.json',JSON.stringify(result));
 }catch(e){fs.writeFileSync('/work/result.json',JSON.stringify({error:String(e)}));}}};
PLUGIN
    timeout -k 3s 48s bwrap --unshare-net --unshare-pid --unshare-ipc --die-with-parent --clearenv --ro-bind /usr /usr --symlink usr/bin /bin --ro-bind /lib /lib --ro-bind /lib64 /lib64 --ro-bind /snap/obsidian/73 /snap/obsidian/73 --ro-bind /etc/fonts /etc/fonts --ro-bind /etc/alternatives /etc/alternatives --ro-bind /etc/ld.so.cache /etc/ld.so.cache --ro-bind /etc/passwd /etc/passwd --ro-bind /etc/group /etc/group --proc /proc --dev /dev --tmpfs /tmp --tmpfs /home --bind "$p" /work --chdir /work --setenv PATH /usr/bin:/bin --setenv LANG C.UTF-8 /usr/bin/python3 /work/monitor.py host /work "$n" "$trial" >> "$root/raw.jsonl"
   fi
   rm -rf -- "$p"
   printf '%s %s trial %s PASS\n' "$mode" "$n" "$trial"
  done
 done
done

```

### tighten.py

SHA-256: `cceb00848140a79351119dabfc11a552bfddb0cc7990aa356c5c6a634c5f70e7`.

```text
from pathlib import Path
src=Path('probe.cjs').read_text()
def replace(a,b):
    global src
    assert src.count(a)==1,a[:80]
    src=src.replace(a,b)
replace('function corpus(n) {\n const result = [...gold];','function* corpus(n) {\n yield* gold;')
replace("result.push([id,i%2?'restricted':'public',{kind:'note',enabled:i%2===0,version:i%5,tags:['generated']},bodies]);","yield [id,i%2?'restricted':'public',{kind:'note',enabled:i%2===0,version:i%5,tags:['generated']},bodies];")
replace(' return result;\n}\nconst predicates','}\nconst predicates')
replace("mark('generate');let t=performance.now();const records=corpus(n);metrics.fixtureHash=digest(records);metrics.fixtureBytes=Buffer.byteLength(JSON.stringify(records));metrics.generateMs=ms(performance.now()-t);","mark('generate');let t=performance.now();const records=corpus(n);const hash=createHash('sha256');hash.update('[');metrics.fixtureBytes=2;metrics.generateMs=ms(performance.now()-t);await sleep(15);")
replace("metrics.oracleHash=digest(oracle);metrics.rows=records.reduce((a,r)=>a+r[3].length,0);","metrics.oracleHash=digest(oracle);metrics.rows=0;")
replace("db.exec(ddl);metrics.createMs=ms(performance.now()-t);","db.exec(ddl.replace('CREATE TABLE s','PRAGMA wal_autocheckpoint=128;BEGIN;CREATE TABLE s')+'COMMIT;');db.exec(\"INSERT INTO f(f,rank) VALUES('automerge',2)\");metrics.createMs=ms(performance.now()-t);await sleep(15);")
replace("for(let i=0;i<records.length;){const b=performance.now();db.exec('BEGIN');let count=0;do {const [id,scope,props,bodies]=records[i++];ins.run(id,id+'.md',scope,JSON.stringify(props),digest(bodies));bodies.forEach((text,j)=>ev.run(id,'h'+(j+1),text));count++;}while(i<records.length&&count<50&&performance.now()-b<4);db.exec('COMMIT');batches.push(performance.now()-b);await sleep(0);}",
"for(let i=0;i<n;){const b=performance.now();db.exec('BEGIN');let count=0;do {const record=records.next().value;const [id,scope,props,bodies]=record;const serialized=JSON.stringify(record);if(i++) {hash.update(',');metrics.fixtureBytes++;}hash.update(serialized);metrics.fixtureBytes+=Buffer.byteLength(serialized);metrics.rows+=bodies.length;ins.run(id,id+'.md',scope,JSON.stringify(props),digest(bodies));bodies.forEach((text,j)=>ev.run(id,'h'+(j+1),text));count++;}while(i<n&&count<8&&performance.now()-b<2);db.exec('COMMIT');batches.push(performance.now()-b);await sleep(0);}hash.update(']');metrics.fixtureHash=hash.digest('hex');await sleep(15);")
replace("await sleep(0);mark('rebuild');t=performance.now();db.exec(\"INSERT INTO f(f) VALUES('rebuild');INSERT INTO f(f,rank) VALUES('integrity-check',1)\");metrics.rebuildMs=ms(performance.now()-t);assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');await sleep(0);",
"await sleep(15);mark('rebuild-reset');t=performance.now();db.exec(\"INSERT INTO f(f) VALUES('delete-all')\");metrics.resetMs=ms(performance.now()-t);await sleep(15);mark('rebuild-batches');t=performance.now();let cursor=0;const rebuildBatches=[];const select=db.prepare('SELECT id,body FROM e WHERE id>? ORDER BY id LIMIT 16');const put=db.prepare('INSERT INTO f(rowid,body) VALUES(?,?)');for(;;){const b=performance.now();const rows=select.all(cursor);if(!rows.length)break;db.exec('BEGIN');for(const row of rows){put.run(row.id,row.body);cursor=row.id;}db.exec('COMMIT');rebuildBatches.push(performance.now()-b);await sleep(0);}metrics.rebuildMs=ms(performance.now()-t)+metrics.resetMs;metrics.rebuildBatch=stats(rebuildBatches);await sleep(15);assert.deepEqual(query(db,'ERR-420'),['g02:h1']);assert.deepEqual(query(db,'NEW-42'),[]);mark('maintenance-check');t=performance.now();db.exec(\"INSERT INTO f(f,rank) VALUES('integrity-check',1)\");assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');metrics.maintenanceCheckMs=ms(performance.now()-t);await sleep(15);")
replace("metrics.activeLag=stats(lag.filter(x=>!['baseline','idle'].includes(x[0])).map(x=>x[1]));","metrics.activeLag=stats(lag.filter(x=>!['baseline','idle'].includes(x[0])).map(x=>x[1]));metrics.interactiveLag=stats(lag.filter(x=>!['baseline','idle','maintenance-check'].includes(x[0])).map(x=>x[1]));")
Path('tightened.cjs').write_text(src)
runner=Path('run.sh').read_text().replace('for n in 100 1000 10000; do','for n in 10000; do').replace('for mode in cli host; do','for mode in host; do').replace('cp "$root"/{oracle.json,probe.cjs,monitor.py} "$p/"','cp "$root"/{oracle.json,monitor.py} "$p/"\n   cp "$root/tightened.cjs" "$p/probe.cjs"').replace('monitor.py host /work','monitor.py host /work').replace('48s bwrap','90s bwrap').replace('raw.jsonl','tightened-raw.jsonl')
Path('tightened-run.sh').write_text(runner)
mon=Path('monitor.py').read_text().replace('time.monotonic()-start<40','time.monotonic()-start<80')
Path('tightened-monitor.py').write_text(mon)
# Use the exact separate sampler in the tightened runner; retain original sampler.
p=Path('tightened-run.sh')
p.write_text(p.read_text().replace('cp "$root"/{oracle.json,monitor.py} "$p/"','cp "$root/oracle.json" "$p/"\n   cp "$root/tightened-monitor.py" "$p/monitor.py"'))
```

### child-variant.py

SHA-256: `85425659fa41dbe2d2323cdfb7d36217af855b4436a57dadfb40cb6c093797f2`.

```text
from pathlib import Path
src=Path('probe.cjs').read_text()
def replace(a,b):
    global src
    assert src.count(a)==1,a[:80]
    src=src.replace(a,b)
replace("const phase=p=>fs.writeFileSync(path.join(dir,'phase'),p);","const phase=p=>{fs.writeFileSync(path.join(dir,'phase'),p);if(process.send)process.send({type:'phase',phase:p});};")
replace("let db;\n try {","let db;\n if(process.send)process.on('message',m=>{if(m.type!=='query')return;try{if(current!=='warm')throw Error('not-ready');process.send({type:'reply',id:m.id,hits:query(db,...m.args)});}catch(e){process.send({type:'reply',id:m.id,error:String(e)});}});\n try {")
replace("if(require.main===module)run(process.argv[2],Number(process.argv[3])).then(x=>fs.writeFileSync(path.join(process.argv[2],'result.json'),JSON.stringify(x))).catch(e=>{console.error(e);process.exitCode=1;});","if(require.main===module)run(process.argv[2],Number(process.argv[3])).then(x=>{fs.writeFileSync(path.join(process.argv[2],'result.json'),JSON.stringify(x));if(process.send)process.send({type:'result',result:x},()=>process.disconnect());}).catch(e=>{console.error(e);if(process.send)process.send({type:'error',error:String(e)},()=>process.disconnect());process.exitCode=1;});")
Path('child-probe.cjs').write_text(src)
mon=Path('monitor.py').read_text()
mon=mon.replace("return sum(p.stat().st_size for p in root.glob('index.sqlite*') if p.is_file())","return sum(p.stat().st_size for directory in (root,root/'child') for p in directory.glob('index.sqlite*') if p.is_file())")
mon=mon.replace("x=None\nif mode",'''def scratch():
    total=0
    for directory in (root,pathlib.Path('/tmp')):
        for p,_,names in os.walk(directory,followlinks=False):
            for name in names:
                try:
                    v=(pathlib.Path(p)/name).lstat()
                    if not (pathlib.Path(p)/name).is_symlink():total+=v.st_blocks*512
                except OSError:pass
    return total
x=None
if mode''')
mon=mon.replace("samples=[]; cpu={}; activation=None","samples=[]; cpu={}; activation=None; scratch_samples=[]; swap_samples=[]; next_scratch=0")
mon=mon.replace("samples.append((elapsed,phase,rss,swap,files()))","samples.append((elapsed,phase,rss,swap,files()))\n            if elapsed>=next_scratch:\n                scratch_samples.append((phase,scratch()));swap_samples.append(hostswap()[0]);next_scratch=elapsed+.25")
mon=mon.replace("print(json.dumps(result,ensure_ascii=False),flush=True)","result.update(scratchBaseline=int(statistics.median(v for phase,v in scratch_samples if phase=='baseline')),scratchPeak=max(v for _,v in scratch_samples),scratchEnd=scratch(),hostSwapPeak=max(swap_samples),scratchSamples=len(scratch_samples))\nprint(json.dumps(result,ensure_ascii=False),flush=True)")
Path('child-monitor.py').write_text(mon)
runner=Path('run.sh').read_text().replace('for n in 100 1000 10000; do','for n in 10000; do').replace('for mode in cli host; do','for mode in host; do').replace('cp "$root"/{oracle.json,probe.cjs,monitor.py} "$p/"','cp "$root/oracle.json" "$p/"\n   cp "$root/child-probe.cjs" "$p/probe.cjs"\n   cp "$root/child-monitor.py" "$p/monitor.py"\n   mkdir "$p/child";cp "$root/oracle.json" "$p/child/"').replace('node_bin=$(command -v node)','node_bin=$(readlink -f "$(command -v node)")').replace('raw.jsonl','child-raw.jsonl').replace('--bind "$p" /work --chdir','--bind "$p" /work --ro-bind "$node_bin" /work/node-bin --chdir')
start=runner.index("    cat > \"$p/vault/.obsidian/plugins/okp-remediation/main.js\" <<'PLUGIN'")
end=runner.index('\nPLUGIN\n',start)
runner=runner[:start]+'    cp "$root/child-plugin.js" "$p/vault/.obsidian/plugins/okp-remediation/main.js"'+runner[end+len('\nPLUGIN'):]
Path('child-run.sh').write_text(runner)
```

### child-plugin.js

SHA-256: `a86549b493a5f9aa4c9a9ae0745c74c975ba3c9b3680a7c106cdadad94b91920`.

```text
const {Plugin}=require('obsidian');
const fs=require('node:fs');
const {fork}=require('node:child_process');
const {performance}=require('node:perf_hooks');
const a=require('node:assert/strict');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const stats=xs=>{const s=[...xs].sort((a,b)=>a-b);return {p50:s[Math.ceil(s.length*.5)-1]||0,p95:s[Math.ceil(s.length*.95)-1]||0,max:s.at(-1)||0}};
module.exports=class extends Plugin {async onload(){
 let child,timer;
 try {
  if(this.app.vault.adapter.getBasePath()!=='/work/vault')throw Error('wrong vault');
  fs.writeFileSync('/work/phase','baseline');await sleep(600);
  let current='child-start',last=performance.now();const lag=[],rpc=[];
  fs.writeFileSync('/work/phase',current);
  timer=setInterval(()=>{const t=performance.now();lag.push([current,Math.max(0,t-last-10)]);last=t;},10);
  const started=performance.now();
  child=fork('/work/probe.cjs',['/work/child',fs.readFileSync('/work/n','utf8').trim()],{execPath:'/work/node-bin',env:{PATH:'/usr/bin:/bin',HOME:'/work/home',LANG:'C.UTF-8'},stdio:['ignore','ignore','pipe','ipc']});
  let stderr='';child.stderr.on('data',x=>stderr=(stderr+x).slice(-2000));
  const tests=[['ERR-42','public','num2',['g01:h1']],['ERR-420','public','str2',['g02:h1']],['BG-000042','public','any',['b000042:h1']],['ERR-42','restricted','any',['g03:h1']],['not-present','public','any',[]]];
  let index=0,waiting=null,childReadyMs;
  const send=()=>{if(index>=15)return;const q=tests[index%tests.length];waiting={id:index,t:performance.now(),expected:q[3]};child.send({type:'query',id:index,args:q.slice(0,3)});};
  const result=await new Promise((resolve,reject)=>{
   child.on('error',reject);child.on('exit',(c,s)=>reject(Error('child exited '+c+' '+s+' '+stderr)));
   child.on('message',m=>{try{
    if(m.type==='phase'){
     if(childReadyMs===undefined)childReadyMs=performance.now()-started;
     current=m.phase==='baseline'?'child-baseline':m.phase;fs.writeFileSync('/work/phase',current);
     if(m.phase==='warm'&&index===0&&waiting===null)send();
    }else if(m.type==='reply'){
     a.equal(m.id,waiting.id);a.equal(m.error,undefined);a.deepEqual(m.hits,waiting.expected);
     rpc.push(performance.now()-waiting.t);index++;waiting=null;send();
    }else if(m.type==='result'){a.equal(index,15);resolve(m.result);}
    else if(m.type==='error')reject(Error(m.error));
   }catch(e){reject(e)}});
  });
  clearInterval(timer);timer=null;
  result.rendererNode=process.versions.node;result.electron=process.versions.electron;result.childReadyMs=childReadyMs;
  result.rpc={...stats(rpc),count:rpc.length};
  result.rendererLag=stats(lag.map(x=>x[1]));result.rendererLagByPhase=Object.fromEntries([...new Set(lag.map(x=>x[0]))].map(p=>[p,stats(lag.filter(x=>x[0]===p).map(x=>x[1]))]));
  fs.writeFileSync('/work/result.json',JSON.stringify(result));
 }catch(e){fs.writeFileSync('/work/result.json',JSON.stringify({error:String(e)}));}
 finally{if(timer)clearInterval(timer);if(child&&child.exitCode===null&&child.connected)child.kill();}
}};
```
