# P0 remediation — auditable extraction oracle and results

F-03/F-05, Issue #1. [Pre-execution frozen oracle](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/1#issuecomment-7535844961). No product code or real Vault. Public OKS MIT donor at exact revision [85fdb98a391375dbeef1c2086bae039fae1fb923](https://github.com/NesmachnyDN/obsidian-knowledge-search/tree/85fdb98a391375dbeef1c2086bae039fae1fb923/benchmarks/extraction). Read-only reuse of four synthetic source files, exact [manifest](https://github.com/NesmachnyDN/obsidian-knowledge-search/blob/85fdb98a391375dbeef1c2086bae039fae1fb923/benchmarks/extraction/manifest.json), [expected oracle](https://github.com/NesmachnyDN/obsidian-knowledge-search/blob/85fdb98a391375dbeef1c2086bae039fae1fb923/benchmarks/extraction/expected.json), [model-free results](https://github.com/NesmachnyDN/obsidian-knowledge-search/blob/85fdb98a391375dbeef1c2086bae039fae1fb923/benchmarks/extraction/results-model-free.json), and [generator](https://github.com/NesmachnyDN/obsidian-knowledge-search/blob/85fdb98a391375dbeef1c2086bae039fae1fb923/benchmarks/extraction/generate.py). The generator establishes page assignments and repeated header/footer instances. Donor evidence is not relabeled OKP runtime proof; actual OKP temporary converter reran exact four source bytes and eight additional files, without donor runtime import or heavyweight model/OCR rerun.

## Predeclared scope and method

- 12 total fixtures (four pinned donor, eight generated). The expected oracle lists exact original-representation fragments, expected PDF page (both header/footer occurrences), supported structural elements, cell row/column ranges including merge, order of body text and outcome. Source/expected donor hashes verified before conversion. Supplemental oracle frozen before conversion; generated source hashes recorded in raw results. Native original text compared after whitespace normalization; original text retained in output. MD exact unique UTF-8 byte/line span verified against file bytes; native DOCX item ref resolves and cell ranges are verified, not invented pagination or binary byte positions; native PDF item ref resolves, expected page and in-page geometry verified (not pixel-level exact localization). Table cell text is distinct from row serialization. Hierarchical chunk source refs checked. No full arbitrary-document or semantic coverage claim.
- 53 supported gold text occurrences: all donor DOCX 12 (including 5 cells), donor PDF 13 (11 unique fragments plus repeated header/footer on second page), outline MD 9, sections MD 5, supplemental DOCX 9, columns PDF 5. PDF native semantic heading/table/reading order and the two scan lines without OCR excluded **before execution**; scan has actual picture item and no text, explicitly partial. 32 supported structural judgments (heading/list/furniture layer/cell ranges and body order) across DOCX and MD. Donor DOCX remains conservatively partial because complete header/footer/furniture semantics not separately qualified. Empty status only claimed for known independently constructed blank fixtures; lack of converter output in an arbitrary input is not proof of emptiness. Malformed PDF and invalid UTF-8 fail; unsupported binary explicit unsupported. Converter SUCCESS is not coverage. Pending/stale are future application lifecycle outcomes, not conversion states.
- Docling Slim/Core with explicit native PDF/MD/DOCX format extras, no Torch, no model weights, network-denied during conversion, isolated temporary HOME/cache, one process, thread limits. Earlier fresh offline Unstructured 0.27.39 attempted automatic spaCy model provisioning and failed; no need to redo that experiment. Model-free result qualified for this bounded supported subset, not packaged dependencies or exact user navigation. Compare python-docx/Poppler lighter text-only routes on same gold; their text matches do not establish equivalent structure, locators or complete coverage. Select single per-format/profile route in P1b before implementation; do not run both in production. No heavy model or OCR requirement for native text.
- The evaluator is a discovery script, not a production outcome classifier or parser, and the redundant identical text lookup retry in its exact executed source has no effect on results. Full input safety/preflight, bounded archive/page limits, actual unsupported content detection, SBOM/transitive license review and application navigation remain P1b. P0 peak is single-process RSS, not full worker-tree or cold/idle budget.

## Results

| Fixture         | Expected / actual outcome | Supported text | Supported structure | Conversion + evaluation ms | Lightweight baseline             |
| --------------- | ------------------------- | -------------- | ------------------- | -------------------------: | -------------------------------- |
| policy.docx     | partial / partial         | 12/12          | 11/11               |                     32.852 | python-docx 12/12 text; 8.304 ms |
| policy.pdf      | partial / partial         | 13/13          | 0/0                 |                    135.614 | poppler 13/13 text; 8.871 ms     |
| scan.pdf        | partial / partial         | 0/0            | 0/0                 |                     35.026 | poppler 0/0 text; 6.945 ms       |
| malformed.pdf   | failed / failed           | 0/0            | 0/0                 |                     24.653 | —                                |
| outline.md      | complete / complete       | 9/9            | 9/9                 |                      5.135 | —                                |
| sections.md     | complete / complete       | 5/5            | 4/4                 |                      1.665 | —                                |
| empty.md        | empty / empty             | 0/0            | 0/0                 |                      0.049 | —                                |
| invalid.md      | failed / failed           | 0/0            | 0/0                 |                      0.041 | —                                |
| unsupported.bin | unsupported / unsupported | 0/0            | 0/0                 |                      0.053 | —                                |
| nested.docx     | complete / complete       | 9/9            | 8/8                 |                     17.922 | python-docx 9/9 text; 6.763 ms   |
| columns.pdf     | partial / partial         | 5/5            | 0/0                 |                     51.203 | poppler 5/5 text; 7.821 ms       |
| blank.pdf       | empty / empty             | 0/0            | 0/0                 |                     37.857 | poppler 0/0 text; 8.124 ms       |

Total: **53/53 supported gold text locators, 32/32 structural judgments, 12/12 outcomes**. Process peak RSS 228872 KiB (223.51 MiB); installed temporary environment including fixture tooling 334 MiB (du -sm). Single offline run. Actual versions: docling-slim 2.151.1, docling-core 2.110.0, docling-parse 7.29.0, pypdfium2 5.15.2, marko 2.2.6, reportlab 5.1.3, python-docx 1.2.0. No general accuracy claim. PDF native status partial despite SUCCESS; blank PDF empty verified for its known fixture. OCR donor evidence retained as reference only.

## Reproduction

Save exact blocks below in a fresh authorized temp directory; preserve LF and final newline and verify SHA-256. Obtain exact public donor files from GitHub with gh, verify manifest and hashes inside the evaluator. Provision public wheels in separate venv, no host-level install; the observed version inventory below is not a hash-pinned distribution approval. Run offline conversion only after provisioning. No model downloads, no working Vault. Remove temporary directory after verifying output.

```text
set -eu
ROOT=$(pwd)
rev=85fdb98a391375dbeef1c2086bae039fae1fb923
mkdir -p fixtures extraction-home
for f in expected.json manifest.json; do
  gh api "repos/NesmachnyDN/obsidian-knowledge-search/contents/benchmarks/extraction/$f?ref=$rev" --jq .content | base64 -d > "donor-$f"
done
for f in policy.docx policy.pdf scan.pdf malformed.pdf; do
  gh api "repos/NesmachnyDN/obsidian-knowledge-search/contents/benchmarks/extraction/fixtures/$f?ref=$rev" --jq .content | base64 -d > "fixtures/$f"
done
export UV_CACHE_DIR="$ROOT/extraction-cache" UV_NO_PROGRESS=1
uv venv --python /usr/bin/python3 "$ROOT/extraction-venv"
timeout -k 5s 110s uv pip install --python "$ROOT/extraction-venv/bin/python" 'docling-slim[format-docx,format-markdown,format-pdf]==2.151.1' 'docling-core[chunking]==2.110.0' 'docling-parse==7.29.0' 'pypdfium2==5.15.2' 'marko==2.2.6' 'reportlab==5.1.3' 'python-docx==1.2.0'
uv pip freeze --python "$ROOT/extraction-venv/bin/python" > "$ROOT/extraction-lock.txt"
timeout -k 5s 90s unshare -Urn env HOME="$ROOT/extraction-home" XDG_CACHE_HOME="$ROOT/extraction-home/cache" OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 "$ROOT/extraction-venv/bin/python" "$ROOT/extraction.py" "$ROOT"
```

For version-exact reproduction install the observed inventory (below) in the fresh venv instead of re-resolving transitive versions; verify the new inventory and font digest. PyPI metadata for direct candidates: Docling Slim/Core/Parse and Marko MIT, Unstructured Apache-2.0, pypdfium2 BSD-3-Clause/Apache-2.0 plus dependency notices; python-docx, reportlab and transitive artifacts need exact distribution notices/rights before adoption. No dependency change in this PR.

## Exact oracle, evaluator, observed versions and raw results

### extraction-oracle.json

SHA-256: `eb98a882cc49346ba193033e5dd49c7811afbe7e90a2aef5b8effe6adff737eb`.

```text
{"policy.docx":{"outcome":"partial","text":[["Synthetic control policy","heading"],["1. Storage","heading"],["REQ-EX-101: Retain records for 30 days.","text"],["2. Восстановление","heading"],["REQ-EX-102: Восстановление за 15 минут.","text"],["Synthetic header","furniture"],["Synthetic footer","furniture"]],"cells":[["Control",0,1,0,1],["Limit",0,1,1,2],["Retention",1,2,0,1],["30 days",1,2,1,2],["Exception: test only",2,3,0,2]],"order":["Synthetic control policy","1. Storage","REQ-EX-101: Retain records for 30 days.","2. Восстановление","REQ-EX-102: Восстановление за 15 минут."]},"policy.pdf":{"outcome":"partial","pdf":[["Synthetic header",1],["Synthetic control policy",1],["1. Storage",1],["REQ-EX-101: Retain records for 30 days.",1],["Control",1],["Limit",1],["Retention",1],["30 days",1],["Synthetic footer",1],["Synthetic header",2],["2. Восстановление",2],["REQ-EX-102: Восстановление за 15 минут.",2],["Synthetic footer",2]],"excludedStructure":["semantic headings","table cells","cross-column reading order"]},"scan.pdf":{"outcome":"partial","excludedText":["REQ-OCR-301: Keep records for 30 days.","REQ-OCR-302: Хранить записи 15 суток."],"picture":true},"malformed.pdf":{"outcome":"failed"},"outline.md":{"outcome":"complete","text":[["Архитектура","heading"],["REQ-MD-17: Сервис хранит доказательства.","text"],["Scope","heading"],["Unique bullet alpha","list_item"],["Unique bullet beta","list_item"]],"cells":[["ControlKey",0,1,0,1],["ControlValue",0,1,1,2],["RetentionKey",1,2,0,1],["ThirtyDays",1,2,1,2]],"order":["Архитектура","REQ-MD-17: Сервис хранит доказательства.","Scope","Unique bullet alpha","Unique bullet beta"]},"sections.md":{"outcome":"complete","text":[["System","heading"],["Nested architecture","heading"],["ID-MD-42: original text.","text"],["Отказы","heading"],["ID-MD-420: другой текст.","text"]],"order":["System","Nested architecture","ID-MD-42: original text.","Отказы","ID-MD-420: другой текст."]},"empty.md":{"outcome":"empty"},"invalid.md":{"outcome":"failed"},"unsupported.bin":{"outcome":"unsupported"},"nested.docx":{"outcome":"complete","text":[["Solution architecture","heading"],["Граница","heading"],["REQ-DOC-43: Exact evidence.","text"],["Distinct list item","list_item"],["End section","heading"],["REQ-DOC-430: Second evidence.","text"]],"cells":[["AlphaKey",0,1,0,1],["AlphaValue",0,1,1,2],["Merged unique value",1,2,0,2]],"order":["Solution architecture","Граница","REQ-DOC-43: Exact evidence.","Distinct list item","End section","REQ-DOC-430: Second evidence."]},"columns.pdf":{"outcome":"partial","pdf":[["COLUMN-LEFT-1",1],["Левая колонка",1],["COLUMN-RIGHT-1",1],["Правая колонка",1],["PAGE-TWO-42",2]],"excludedStructure":["cross-column reading order"]},"blank.pdf":{"outcome":"empty"}}
```

### extraction.py

SHA-256: `2c42eaac3d32a3173a1346c1b7e6613d964a0608ab4caf40ef40a6d9bc429eed`.

```text
from pathlib import Path
import hashlib,json,resource,socket,sys,time,subprocess
from docx import Document
from reportlab.pdfgen.canvas import Canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from docling.document_converter import DocumentConverter, PdfFormatOption
from docling.datamodel.base_models import InputFormat
from docling.pipeline.native_pdf_pipeline import NativePdfPipeline
from docling_core.types.doc import ContentLayer,TableItem,TextItem,RefItem
from docling_core.transforms.chunker import HierarchicalChunker
import importlib.metadata as m

root=Path(sys.argv[1]); fixtures=root/'fixtures'
assert {name for _,name in socket.if_nameindex()} <= {'lo'}
oracle=json.loads((root/'extraction-oracle.json').read_text())
manifest=json.loads((root/'donor-manifest.json').read_text())
def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()
for name,meta in manifest['sources'].items():
    assert sha(fixtures/name)==meta['sha256'] and (fixtures/name).stat().st_size==meta['bytes']
assert sha(root/'donor-expected.json')==manifest['expectations_sha256']
(fixtures/'outline.md').write_text('# Архитектура\n\nREQ-MD-17: Сервис хранит доказательства.\n\n## Scope\n\n- Unique bullet alpha\n- Unique bullet beta\n\n| ControlKey | ControlValue |\n|---|---|\n| RetentionKey | ThirtyDays |\n',encoding='utf-8')
(fixtures/'sections.md').write_text('# System\n\n## Nested architecture\n\nID-MD-42: original text.\n\n## Отказы\n\nID-MD-420: другой текст.\n',encoding='utf-8')
(fixtures/'empty.md').write_bytes(b'')
(fixtures/'invalid.md').write_bytes(b'# Invalid UTF-8\n\xff')
(fixtures/'unsupported.bin').write_bytes(b'synthetic unsupported format')
d=Document();d.add_heading('Solution architecture',1);d.add_heading('Граница',2);d.add_paragraph('REQ-DOC-43: Exact evidence.');d.add_paragraph('Distinct list item',style='List Bullet')
t=d.add_table(rows=2,cols=2);t.cell(0,0).text='AlphaKey';t.cell(0,1).text='AlphaValue';t.cell(1,0).merge(t.cell(1,1)).text='Merged unique value'
d.add_heading('End section',2);d.add_paragraph('REQ-DOC-430: Second evidence.')
from datetime import datetime
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
from io import BytesIO
d.core_properties.created=d.core_properties.modified=datetime(2020,1,1)
d.core_properties.author='Synthetic fixture'
buf=BytesIO();d.save(buf)
with ZipFile(buf) as src, ZipFile(fixtures/'nested.docx','w',ZIP_DEFLATED) as out:
    for name in sorted(src.namelist()):
        info=ZipInfo(name,(2020,1,1,0,0,0));info.compress_type=ZIP_DEFLATED;out.writestr(info,src.read(name))
pdfmetrics.registerFont(TTFont('SyntheticSans','/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'))
c=Canvas(str(fixtures/'columns.pdf'),pagesize=(595,842),invariant=1);c.setFont('SyntheticSans',12)
for x,y,text in [(50,740,'COLUMN-LEFT-1'),(50,710,'Левая колонка'),(320,740,'COLUMN-RIGHT-1'),(320,710,'Правая колонка')]:c.drawString(x,y,text)
c.showPage();c.setFont('SyntheticSans',12);c.drawString(50,740,'PAGE-TWO-42');c.showPage();c.save()
c=Canvas(str(fixtures/'blank.pdf'),pagesize=(595,842),invariant=1);c.showPage();c.save()
converter=DocumentConverter(allowed_formats=[InputFormat.DOCX,InputFormat.PDF,InputFormat.MD],format_options={InputFormat.PDF:PdfFormatOption(pipeline_cls=NativePdfPipeline)})
def norm(t): return ' '.join(t.split())
def native_text(item): return getattr(item,'orig',None) or getattr(item,'text','')
def check_ref(doc,item):
    return bool(item.self_ref) and RefItem(cref=item.self_ref).resolve(doc)==item
def span(raw,txt):
    needle=txt.encode('utf-8')
    start=raw.find(needle)
    if start<0 or raw.find(needle,start+1)>=0:return None
    return {'byteStart':start,'byteEnd':start+len(needle),'line':raw[:start].count(b'\n')+1}
def page_locs(doc,item,page):
    out=[]
    for p in item.prov:
        if p.page_no!=page:continue
        size=doc.pages[page].size; b=p.bbox
        if not (0<=b.l<=b.r<=size.width+.1 and 0<=min(b.t,b.b)<=max(b.t,b.b)<=size.height+.1):continue
        out.append({'page':page,'box':[b.l,b.t,b.r,b.b],'origin':b.coord_origin.value})
    return out
def labels_match(item,kind):
    if kind=='heading':return item.label.value in ('title','section_header')
    if kind=='furniture':return item.content_layer.value=='furniture'
    if kind=='list_item':return item.label.value=='list_item'
    return isinstance(item,TextItem)
def evaluate(path,spec):
    t=time.perf_counter();raw=path.read_bytes();result={'file':path.name,'sha256':sha(path),'expectedOutcome':spec['outcome'],'textGold':[],'structureGold':[],'orderPass':None,'excluded':spec.get('excludedStructure',[])+spec.get('excludedText',[])}
    if path.suffix not in ('.md','.pdf','.docx'):result['outcome']='unsupported'
    elif path.suffix=='.md' and not raw:result['outcome']='empty'
    else:
        try:
            if path.suffix=='.md':raw.decode('utf-8','strict')
            res=converter.convert(path)
            doc=res.document;items=[x for x,_ in doc.iterate_items(included_content_layers=set(ContentLayer),traverse_pictures=True)]
            result['converterStatus']=str(res.status)
            text_items=[x for x in items if isinstance(x,TextItem) and norm(native_text(x))]
            pictures=[x for x in items if x.label.value=='picture']
            tables=[x for x in items if isinstance(x,TableItem)]
            result['nativeRefs']=[len([x for x in items if check_ref(doc,x)]),len(items)]
            result['pictures']=len(pictures)
            result['pageCount']=len(doc.pages)
            result['outcome']='partial' if path.suffix=='.pdf' or any(x.content_layer.value=='furniture' for x in items) else 'complete'
            if not text_items and not tables and not pictures:result['outcome']='empty'
            if 'FAIL' in str(res.status):result['outcome']='failed'
            for txt,kind in spec.get('text',[]):
                hits=[x for x in text_items if norm(native_text(x))==norm(txt) and check_ref(doc,x)]
                if not hits: hits=[x for x in text_items if norm(native_text(x))==norm(txt) and check_ref(doc,x)]
                hit=hits[0] if hits else None
                loc={'ref':hit.self_ref,'original':native_text(hit)} if hit else None
                if loc and path.suffix=='.md':
                    loc.update(span(raw,txt) or {})
                    if 'byteStart' not in loc:loc=None
                result['textGold'].append({'text':txt,'locator':loc})
                if kind in ('heading','list_item','furniture'):result['structureGold'].append({'element':txt,'kind':kind,'pass':bool(loc and labels_match(hit,kind))})
            for txt,r0,r1,c0,c1 in spec.get('cells',[]):
                found=[]
                for table in tables:
                    for cell in table.data.table_cells:
                        coords=[cell.start_row_offset_idx,cell.end_row_offset_idx,cell.start_col_offset_idx,cell.end_col_offset_idx]
                        if norm(cell.text)==norm(txt) and coords==[r0,r1,c0,c1] and check_ref(doc,table):
                            found.append({'ref':table.self_ref,'cellRange':coords,'original':cell.text})
                loc=found[0] if len(found)==1 else None
                if loc and path.suffix=='.md':
                    loc.update(span(raw,txt) or {})
                    if 'byteStart' not in loc:loc=None
                result['textGold'].append({'text':txt,'locator':loc})
                result['structureGold'].append({'element':txt,'kind':'cell','pass':loc is not None})
            for txt,page in spec.get('pdf',[]):
                matches=[{'ref':x.self_ref,'original':native_text(x),'pages':page_locs(doc,x,page)} for x in text_items if norm(native_text(x))==norm(txt) and check_ref(doc,x) and page_locs(doc,x,page)]
                result['textGold'].append({'text':txt,'expectedPage':page,'locator':matches[0] if len(matches)==1 else None})
            if 'order' in spec:
                order=[norm(native_text(x)) for x in text_items]
                inds=[order.index(norm(txt)) if norm(txt) in order else -1 for txt in spec['order']]
                result['orderPass']=all(x>=0 for x in inds) and inds==sorted(set(inds))
                result['structureGold'].append({'element':'body order','kind':'order','pass':result['orderPass']})
            chunks=list(HierarchicalChunker().chunk(dl_doc=doc))
            result['chunks']=[sum(bool(c.meta.doc_items) and all(check_ref(doc,x) for x in c.meta.doc_items) for c in chunks),len(chunks)]
            if spec.get('picture'):result['pictureEvidencePass']=bool(pictures) and not text_items and result['outcome']=='partial'
            if result['outcome']=='complete' and (not all(x['locator'] for x in result['textGold']) or not all(x['pass'] for x in result['structureGold'])):result['outcome']='partial'
        except Exception as e:
            result['outcome']='failed';result['errorType']=type(e).__name__
    result['ms']=round((time.perf_counter()-t)*1000,3)
    result['textCount']=[sum(x['locator'] is not None for x in result['textGold']),len(spec.get('text',[]))+len(spec.get('cells',[]))+len(spec.get('pdf',[]))]
    result['structureCount']=[sum(x['pass'] for x in result['structureGold']),sum(k in ('heading','list_item','furniture') for _,k in spec.get('text',[]))+len(spec.get('cells',[]))+int('order' in spec)]
    result['outcomePass']=result['outcome']==spec['outcome']
    if path.name in ('policy.docx','nested.docx'):
        t=time.perf_counter();alt=Document(path)
        parts=[p.text for p in alt.paragraphs]+[p.text for s in alt.sections for p in s.header.paragraphs+s.footer.paragraphs]+[c.text for table in alt.tables for row in table.rows for c in row.cells]
        gold=[a[0] for a in spec['text']+spec['cells']]
        result['lightweight']={'engine':'python-docx','text':[sum(norm(v) in map(norm,parts) for v in gold),len(gold)],'ms':round((time.perf_counter()-t)*1000,3)}
    elif path.name in ('policy.pdf','columns.pdf','scan.pdf','blank.pdf'):
        t=time.perf_counter();p=subprocess.run(['pdftotext','-layout',str(path),'-'],capture_output=True,timeout=10,check=True)
        text=p.stdout.decode();gold=spec.get('pdf',[])
        result['lightweight']={'engine':'poppler','text':[sum(norm(v) in norm(text.split('\f')[page-1]) for v,page in gold),len(gold)],'ms':round((time.perf_counter()-t)*1000,3)}
    return result
rows=[]
for name,spec in oracle.items():
    row=evaluate(fixtures/name,spec);rows.append(row)
    print(json.dumps({k:v for k,v in row.items() if k not in ('textGold','structureGold')},ensure_ascii=False),flush=True)
result={'versions':{p:m.version(p) for p in ['docling-slim','docling-core','docling-parse','pypdfium2','marko','reportlab','python-docx']},'oracleSha256':sha(root/'extraction-oracle.json'),'fontSha256':sha(Path('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')),'peakRssKiB':resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,'results':rows}
(root/'extraction-results.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
print('RESULT',json.dumps({'outcomes':[sum(x['outcomePass'] for x in rows),len(rows)],'text':[sum(x['textCount'][0] for x in rows),sum(x['textCount'][1] for x in rows)],'structure':[sum(x['structureCount'][0] for x in rows),sum(x['structureCount'][1] for x in rows)],'peakRssKiB':result['peakRssKiB']}),flush=True)

```

### extraction-lock.txt

SHA-256: `d6b0779414ddaa25acff8136ffcf066aec83880e078486cd442fc1726ed7eba1`.

```text
annotated-doc==0.0.7
annotated-types==0.8.0
anyio==4.16.0
attrs==26.1.0
certifi==2026.11.20
charset-normalizer==3.5.3
click==8.5.1
defusedxml==0.7.1
dill==0.4.1
doclang==0.11.0
docling-core==2.110.0
docling-parse==7.29.0
docling-slim==2.151.1
filelock==4.3.3
filetype==1.2.0
fsspec==2026.9.0
h11==0.16.0
hf-xet==1.8.2
httpcore2==2.18.1
httpx2==2.18.1
huggingface-hub==2.6.0
idna==3.21
jsonref==1.1.0
jsonschema==4.26.0
jsonschema-specifications==2025.9.1
kernels==0.19.1
langcodes==3.5.1
latex2mathml==3.81.1
lxml==6.2.1
markdown-it-py==4.3.0
marko==2.2.6
mdurl==0.1.2
mpire==2.10.2
multiprocess==0.70.19
numpy==2.5.5
packaging==26.4
pandas==3.1.2
pillow==13.0.0
pluggy==1.7.0
pydantic==2.14.4
pydantic-core==2.50.5
pydantic-settings==2.16.4
pygments==2.21.0
pypdfium2==5.15.2
python-dateutil==4.0.0
python-docx==1.2.0
python-dotenv==1.2.4
pyyaml==6.0.4
referencing==0.37.0
regex==2026.12.8
reportlab==5.1.3
requests==2.34.2
rich==15.0.0
rpds-py==2026.9.1
safetensors==0.8.0
semchunk==3.2.5
shellingham==1.5.4
tabulate==0.10.0
tokenizers==0.23.3
tomlkit==0.15.3
tqdm==4.70.1
transformers==5.27.0
tree-sitter==0.26.1
tree-sitter-c==0.24.2
tree-sitter-javascript==0.25.0
tree-sitter-python==0.25.0
tree-sitter-typescript==0.23.2
truststore==0.10.5
typer==0.27.3
typing-extensions==4.16.0
typing-inspection==0.4.5
tzdata==2026.6
urllib3==2.8.0
```

### extraction-results.json

SHA-256 (original file without trailing LF): `5eda259d51082ada16452391daeb07102e8c559c6b2a427fa30c093499486a07`. Remove the single final LF from extracted block to verify the original bytes.

```text
{
  "versions": {
    "docling-slim": "2.151.1",
    "docling-core": "2.110.0",
    "docling-parse": "7.29.0",
    "pypdfium2": "5.15.2",
    "marko": "2.2.6",
    "reportlab": "5.1.3",
    "python-docx": "1.2.0"
  },
  "oracleSha256": "eb98a882cc49346ba193033e5dd49c7811afbe7e90a2aef5b8effe6adff737eb",
  "fontSha256": "ae7b7855e115a5966d8b1b3f80f254ccc117ec86f9965e202ee2940453837280",
  "peakRssKiB": 228872,
  "results": [
    {
      "file": "policy.docx",
      "sha256": "aca912bc63baa793f79e5e8a787e8c9d8d934a2a0a76295d5be79d677b6f807c",
      "expectedOutcome": "partial",
      "textGold": [
        {
          "text": "Synthetic control policy",
          "locator": {
            "ref": "#/texts/0",
            "original": "Synthetic control policy"
          }
        },
        {
          "text": "1. Storage",
          "locator": {
            "ref": "#/texts/1",
            "original": "1. Storage"
          }
        },
        {
          "text": "REQ-EX-101: Retain records for 30 days.",
          "locator": {
            "ref": "#/texts/2",
            "original": "REQ-EX-101: Retain records for 30 days."
          }
        },
        {
          "text": "2. Восстановление",
          "locator": {
            "ref": "#/texts/4",
            "original": "2. Восстановление"
          }
        },
        {
          "text": "REQ-EX-102: Восстановление за 15 минут.",
          "locator": {
            "ref": "#/texts/5",
            "original": "REQ-EX-102: Восстановление за 15 минут."
          }
        },
        {
          "text": "Synthetic header",
          "locator": {
            "ref": "#/texts/6",
            "original": "Synthetic header"
          }
        },
        {
          "text": "Synthetic footer",
          "locator": {
            "ref": "#/texts/7",
            "original": "Synthetic footer"
          }
        },
        {
          "text": "Control",
          "locator": {
            "ref": "#/tables/0",
            "cellRange": [
              0,
              1,
              0,
              1
            ],
            "original": "Control"
          }
        },
        {
          "text": "Limit",
          "locator": {
            "ref": "#/tables/0",
            "cellRange": [
              0,
              1,
              1,
              2
            ],
            "original": "Limit"
          }
        },
        {
          "text": "Retention",
          "locator": {
            "ref": "#/tables/0",
            "cellRange": [
              1,
              2,
              0,
              1
            ],
            "original": "Retention"
          }
        },
        {
          "text": "30 days",
          "locator": {
            "ref": "#/tables/0",
            "cellRange": [
              1,
              2,
              1,
              2
            ],
            "original": "30 days"
          }
        },
        {
          "text": "Exception: test only",
          "locator": {
            "ref": "#/tables/0",
            "cellRange": [
              2,
              3,
              0,
              2
            ],
            "original": "Exception: test only"
          }
        }
      ],
      "structureGold": [
        {
          "element": "Synthetic control policy",
          "kind": "heading",
          "pass": true
        },
        {
          "element": "1. Storage",
          "kind": "heading",
          "pass": true
        },
        {
          "element": "2. Восстановление",
          "kind": "heading",
          "pass": true
        },
        {
          "element": "Synthetic header",
          "kind": "furniture",
          "pass": true
        },
        {
          "element": "Synthetic footer",
          "kind": "furniture",
          "pass": true
        },
        {
          "element": "Control",
          "kind": "cell",
          "pass": true
        },
        {
          "element": "Limit",
          "kind": "cell",
          "pass": true
        },
        {
          "element": "Retention",
          "kind": "cell",
          "pass": true
        },
        {
          "element": "30 days",
          "kind": "cell",
          "pass": true
        },
        {
          "element": "Exception: test only",
          "kind": "cell",
          "pass": true
        },
        {
          "element": "body order",
          "kind": "order",
          "pass": true
        }
      ],
      "orderPass": true,
      "excluded": [],
      "converterStatus": "ConversionStatus.SUCCESS",
      "nativeRefs": [
        9,
        9
      ],
      "pictures": 0,
      "pageCount": 0,
      "outcome": "partial",
      "chunks": [
        3,
        3
      ],
      "ms": 32.852,
      "textCount": [
        12,
        12
      ],
      "structureCount": [
        11,
        11
      ],
      "outcomePass": true,
      "lightweight": {
        "engine": "python-docx",
        "text": [
          12,
          12
        ],
        "ms": 8.304
      }
    },
    {
      "file": "policy.pdf",
      "sha256": "6d36ed05151b90aa4e8e5f3caf5283eff50fafc6a7c754f28244b1ddea686be7",
      "expectedOutcome": "partial",
      "textGold": [
        {
          "text": "Synthetic header",
          "expectedPage": 1,
          "locator": {
            "ref": "#/texts/0",
            "original": "Synthetic header",
            "pages": [
              {
                "page": 1,
                "box": [
                  50.0,
                  817.597656,
                  135.620118,
                  807.597656
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        },
        {
          "text": "Synthetic control policy",
          "expectedPage": 1,
          "locator": {
            "ref": "#/texts/1",
            "original": "Synthetic control policy",
            "pages": [
              {
                "page": 1,
                "box": [
                  50.0,
                  775.195312,
                  285.78124800000006,
                  755.195312
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        },
        {
          "text": "1. Storage",
          "expectedPage": 1,
          "locator": {
            "ref": "#/texts/2",
            "original": "1. Storage",
            "pages": [
              {
                "page": 1,
                "box": [
                  50.0,
                  732.1562496,
                  132.95312479999998,
                  716.1562496
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        },
        {
          "text": "REQ-EX-101: Retain records for 30 days.",
          "expectedPage": 1,
          "locator": {
            "ref": "#/texts/3",
            "original": "REQ-EX-101: Retain records for 30 days.",
            "pages": [
              {
                "page": 1,
                "box": [
                  50.0,
                  699.1171872,
                  293.53320440000005,
                  687.1171872
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        },
        {
          "text": "Control",
          "expectedPage": 1,
          "locator": {
            "ref": "#/texts/4",
            "original": "Control",
            "pages": [
              {
                "page": 1,
                "box": [
                  55.0,
                  642.1171872,
                  98.6406244,
                  630.1171872
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        },
        {
          "text": "Limit",
          "expectedPage": 1,
          "locator": {
            "ref": "#/texts/5",
            "original": "Limit",
            "pages": [
              {
                "page": 1,
                "box": [
                  205.0,
                  642.1171872,
                  234.74804559999998,
                  630.1171872
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        },
        {
          "text": "Retention",
          "expectedPage": 1,
          "locator": {
            "ref": "#/texts/6",
            "original": "Retention",
            "pages": [
              {
                "page": 1,
                "box": [
                  55.0,
                  617.1171872,
                  113.40039039999999,
                  605.1171872
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        },
        {
          "text": "30 days",
          "expectedPage": 1,
          "locator": {
            "ref": "#/texts/7",
            "original": "30 days",
            "pages": [
              {
                "page": 1,
                "box": [
                  205.0,
                  617.1171872,
                  252.40820440000005,
                  605.1171872
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        },
        {
          "text": "Synthetic footer",
          "expectedPage": 1,
          "locator": {
            "ref": "#/texts/8",
            "original": "Synthetic footer",
            "pages": [
              {
                "page": 1,
                "box": [
                  50.0,
                  37.59765600000003,
                  130.33203099999997,
                  27.59765600000003
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        },
        {
          "text": "Synthetic header",
          "expectedPage": 2,
          "locator": {
            "ref": "#/texts/9",
            "original": "Synthetic header",
            "pages": [
              {
                "page": 2,
                "box": [
                  50.0,
                  817.597656,
                  135.620118,
                  807.597656
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        },
        {
          "text": "2. Восстановление",
          "expectedPage": 2,
          "locator": {
            "ref": "#/texts/10",
            "original": "2. Восстановление",
            "pages": [
              {
                "page": 2,
                "box": [
                  50.0,
                  772.1562496,
                  208.28906560000004,
                  756.1562496
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        },
        {
          "text": "REQ-EX-102: Восстановление за 15 минут.",
          "expectedPage": 2,
          "locator": {
            "ref": "#/texts/11",
            "original": "REQ-EX-102: Восстановление за 15 минут.",
            "pages": [
              {
                "page": 2,
                "box": [
                  50.0,
                  729.1171872,
                  317.0937524,
                  717.1171872
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        },
        {
          "text": "Synthetic footer",
          "expectedPage": 2,
          "locator": {
            "ref": "#/texts/12",
            "original": "Synthetic footer",
            "pages": [
              {
                "page": 2,
                "box": [
                  50.0,
                  37.59765600000003,
                  130.33203099999997,
                  27.59765600000003
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        }
      ],
      "structureGold": [],
      "orderPass": null,
      "excluded": [
        "semantic headings",
        "table cells",
        "cross-column reading order"
      ],
      "converterStatus": "ConversionStatus.SUCCESS",
      "nativeRefs": [
        13,
        13
      ],
      "pictures": 0,
      "pageCount": 2,
      "outcome": "partial",
      "chunks": [
        13,
        13
      ],
      "ms": 135.614,
      "textCount": [
        13,
        13
      ],
      "structureCount": [
        0,
        0
      ],
      "outcomePass": true,
      "lightweight": {
        "engine": "poppler",
        "text": [
          13,
          13
        ],
        "ms": 8.871
      }
    },
    {
      "file": "scan.pdf",
      "sha256": "6bfe0ed877419c3377b06b53e5a395dc538f398b71441344b07055f37c1548fc",
      "expectedOutcome": "partial",
      "textGold": [],
      "structureGold": [],
      "orderPass": null,
      "excluded": [
        "REQ-OCR-301: Keep records for 30 days.",
        "REQ-OCR-302: Хранить записи 15 суток."
      ],
      "converterStatus": "ConversionStatus.SUCCESS",
      "nativeRefs": [
        1,
        1
      ],
      "pictures": 1,
      "pageCount": 1,
      "outcome": "partial",
      "chunks": [
        0,
        0
      ],
      "pictureEvidencePass": true,
      "ms": 35.026,
      "textCount": [
        0,
        0
      ],
      "structureCount": [
        0,
        0
      ],
      "outcomePass": true,
      "lightweight": {
        "engine": "poppler",
        "text": [
          0,
          0
        ],
        "ms": 6.945
      }
    },
    {
      "file": "malformed.pdf",
      "sha256": "fdb1d2a2b0b97713b2d78e2883ebae8660af974760188ca01919d263d02a08af",
      "expectedOutcome": "failed",
      "textGold": [],
      "structureGold": [],
      "orderPass": null,
      "excluded": [],
      "outcome": "failed",
      "errorType": "ConversionError",
      "ms": 24.653,
      "textCount": [
        0,
        0
      ],
      "structureCount": [
        0,
        0
      ],
      "outcomePass": true
    },
    {
      "file": "outline.md",
      "sha256": "ef849a439379f29a74ae0e80d9fec2fdd5ff822a7d3e701f824505d14be568c0",
      "expectedOutcome": "complete",
      "textGold": [
        {
          "text": "Архитектура",
          "locator": {
            "ref": "#/texts/0",
            "original": "Архитектура",
            "byteStart": 2,
            "byteEnd": 24,
            "line": 1
          }
        },
        {
          "text": "REQ-MD-17: Сервис хранит доказательства.",
          "locator": {
            "ref": "#/texts/1",
            "original": "REQ-MD-17: Сервис хранит доказательства.",
            "byteStart": 26,
            "byteEnd": 92,
            "line": 3
          }
        },
        {
          "text": "Scope",
          "locator": {
            "ref": "#/texts/2",
            "original": "Scope",
            "byteStart": 97,
            "byteEnd": 102,
            "line": 5
          }
        },
        {
          "text": "Unique bullet alpha",
          "locator": {
            "ref": "#/texts/3",
            "original": "Unique bullet alpha",
            "byteStart": 106,
            "byteEnd": 125,
            "line": 7
          }
        },
        {
          "text": "Unique bullet beta",
          "locator": {
            "ref": "#/texts/4",
            "original": "Unique bullet beta",
            "byteStart": 128,
            "byteEnd": 146,
            "line": 8
          }
        },
        {
          "text": "ControlKey",
          "locator": {
            "ref": "#/tables/0",
            "cellRange": [
              0,
              1,
              0,
              1
            ],
            "original": "ControlKey",
            "byteStart": 150,
            "byteEnd": 160,
            "line": 10
          }
        },
        {
          "text": "ControlValue",
          "locator": {
            "ref": "#/tables/0",
            "cellRange": [
              0,
              1,
              1,
              2
            ],
            "original": "ControlValue",
            "byteStart": 163,
            "byteEnd": 175,
            "line": 10
          }
        },
        {
          "text": "RetentionKey",
          "locator": {
            "ref": "#/tables/0",
            "cellRange": [
              1,
              2,
              0,
              1
            ],
            "original": "RetentionKey",
            "byteStart": 190,
            "byteEnd": 202,
            "line": 12
          }
        },
        {
          "text": "ThirtyDays",
          "locator": {
            "ref": "#/tables/0",
            "cellRange": [
              1,
              2,
              1,
              2
            ],
            "original": "ThirtyDays",
            "byteStart": 205,
            "byteEnd": 215,
            "line": 12
          }
        }
      ],
      "structureGold": [
        {
          "element": "Архитектура",
          "kind": "heading",
          "pass": true
        },
        {
          "element": "Scope",
          "kind": "heading",
          "pass": true
        },
        {
          "element": "Unique bullet alpha",
          "kind": "list_item",
          "pass": true
        },
        {
          "element": "Unique bullet beta",
          "kind": "list_item",
          "pass": true
        },
        {
          "element": "ControlKey",
          "kind": "cell",
          "pass": true
        },
        {
          "element": "ControlValue",
          "kind": "cell",
          "pass": true
        },
        {
          "element": "RetentionKey",
          "kind": "cell",
          "pass": true
        },
        {
          "element": "ThirtyDays",
          "kind": "cell",
          "pass": true
        },
        {
          "element": "body order",
          "kind": "order",
          "pass": true
        }
      ],
      "orderPass": true,
      "excluded": [],
      "converterStatus": "ConversionStatus.SUCCESS",
      "nativeRefs": [
        6,
        6
      ],
      "pictures": 0,
      "pageCount": 0,
      "outcome": "complete",
      "chunks": [
        3,
        3
      ],
      "ms": 5.135,
      "textCount": [
        9,
        9
      ],
      "structureCount": [
        9,
        9
      ],
      "outcomePass": true
    },
    {
      "file": "sections.md",
      "sha256": "3e98370ab00ffd9d0a656aa5fcb086210f9da3e1b6cc68b8a12636ae2c60a8d2",
      "expectedOutcome": "complete",
      "textGold": [
        {
          "text": "System",
          "locator": {
            "ref": "#/texts/0",
            "original": "System",
            "byteStart": 2,
            "byteEnd": 8,
            "line": 1
          }
        },
        {
          "text": "Nested architecture",
          "locator": {
            "ref": "#/texts/1",
            "original": "Nested architecture",
            "byteStart": 13,
            "byteEnd": 32,
            "line": 3
          }
        },
        {
          "text": "ID-MD-42: original text.",
          "locator": {
            "ref": "#/texts/2",
            "original": "ID-MD-42: original text.",
            "byteStart": 34,
            "byteEnd": 58,
            "line": 5
          }
        },
        {
          "text": "Отказы",
          "locator": {
            "ref": "#/texts/3",
            "original": "Отказы",
            "byteStart": 63,
            "byteEnd": 75,
            "line": 7
          }
        },
        {
          "text": "ID-MD-420: другой текст.",
          "locator": {
            "ref": "#/texts/4",
            "original": "ID-MD-420: другой текст.",
            "byteStart": 77,
            "byteEnd": 112,
            "line": 9
          }
        }
      ],
      "structureGold": [
        {
          "element": "System",
          "kind": "heading",
          "pass": true
        },
        {
          "element": "Nested architecture",
          "kind": "heading",
          "pass": true
        },
        {
          "element": "Отказы",
          "kind": "heading",
          "pass": true
        },
        {
          "element": "body order",
          "kind": "order",
          "pass": true
        }
      ],
      "orderPass": true,
      "excluded": [],
      "converterStatus": "ConversionStatus.SUCCESS",
      "nativeRefs": [
        5,
        5
      ],
      "pictures": 0,
      "pageCount": 0,
      "outcome": "complete",
      "chunks": [
        2,
        2
      ],
      "ms": 1.665,
      "textCount": [
        5,
        5
      ],
      "structureCount": [
        4,
        4
      ],
      "outcomePass": true
    },
    {
      "file": "empty.md",
      "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      "expectedOutcome": "empty",
      "textGold": [],
      "structureGold": [],
      "orderPass": null,
      "excluded": [],
      "outcome": "empty",
      "ms": 0.049,
      "textCount": [
        0,
        0
      ],
      "structureCount": [
        0,
        0
      ],
      "outcomePass": true
    },
    {
      "file": "invalid.md",
      "sha256": "b9c415eb6ba3a96b972353950dc1a320f25afea293eab77bae1ff4946abb0506",
      "expectedOutcome": "failed",
      "textGold": [],
      "structureGold": [],
      "orderPass": null,
      "excluded": [],
      "outcome": "failed",
      "errorType": "UnicodeDecodeError",
      "ms": 0.041,
      "textCount": [
        0,
        0
      ],
      "structureCount": [
        0,
        0
      ],
      "outcomePass": true
    },
    {
      "file": "unsupported.bin",
      "sha256": "30f2a065d085a3f780b04b7d2de9f94fb9de16264740c236b1cdc5b76ab792eb",
      "expectedOutcome": "unsupported",
      "textGold": [],
      "structureGold": [],
      "orderPass": null,
      "excluded": [],
      "outcome": "unsupported",
      "ms": 0.053,
      "textCount": [
        0,
        0
      ],
      "structureCount": [
        0,
        0
      ],
      "outcomePass": true
    },
    {
      "file": "nested.docx",
      "sha256": "80b23fd792752fb070e276008efdea032d1f8345174da7f918a5e1aa23df63f1",
      "expectedOutcome": "complete",
      "textGold": [
        {
          "text": "Solution architecture",
          "locator": {
            "ref": "#/texts/0",
            "original": "Solution architecture"
          }
        },
        {
          "text": "Граница",
          "locator": {
            "ref": "#/texts/1",
            "original": "Граница"
          }
        },
        {
          "text": "REQ-DOC-43: Exact evidence.",
          "locator": {
            "ref": "#/texts/2",
            "original": "REQ-DOC-43: Exact evidence."
          }
        },
        {
          "text": "Distinct list item",
          "locator": {
            "ref": "#/texts/3",
            "original": "Distinct list item"
          }
        },
        {
          "text": "End section",
          "locator": {
            "ref": "#/texts/4",
            "original": "End section"
          }
        },
        {
          "text": "REQ-DOC-430: Second evidence.",
          "locator": {
            "ref": "#/texts/5",
            "original": "REQ-DOC-430: Second evidence."
          }
        },
        {
          "text": "AlphaKey",
          "locator": {
            "ref": "#/tables/0",
            "cellRange": [
              0,
              1,
              0,
              1
            ],
            "original": "AlphaKey"
          }
        },
        {
          "text": "AlphaValue",
          "locator": {
            "ref": "#/tables/0",
            "cellRange": [
              0,
              1,
              1,
              2
            ],
            "original": "AlphaValue"
          }
        },
        {
          "text": "Merged unique value",
          "locator": {
            "ref": "#/tables/0",
            "cellRange": [
              1,
              2,
              0,
              2
            ],
            "original": "Merged unique value"
          }
        }
      ],
      "structureGold": [
        {
          "element": "Solution architecture",
          "kind": "heading",
          "pass": true
        },
        {
          "element": "Граница",
          "kind": "heading",
          "pass": true
        },
        {
          "element": "Distinct list item",
          "kind": "list_item",
          "pass": true
        },
        {
          "element": "End section",
          "kind": "heading",
          "pass": true
        },
        {
          "element": "AlphaKey",
          "kind": "cell",
          "pass": true
        },
        {
          "element": "AlphaValue",
          "kind": "cell",
          "pass": true
        },
        {
          "element": "Merged unique value",
          "kind": "cell",
          "pass": true
        },
        {
          "element": "body order",
          "kind": "order",
          "pass": true
        }
      ],
      "orderPass": true,
      "excluded": [],
      "converterStatus": "ConversionStatus.SUCCESS",
      "nativeRefs": [
        7,
        7
      ],
      "pictures": 0,
      "pageCount": 0,
      "outcome": "complete",
      "chunks": [
        4,
        4
      ],
      "ms": 17.922,
      "textCount": [
        9,
        9
      ],
      "structureCount": [
        8,
        8
      ],
      "outcomePass": true,
      "lightweight": {
        "engine": "python-docx",
        "text": [
          9,
          9
        ],
        "ms": 6.763
      }
    },
    {
      "file": "columns.pdf",
      "sha256": "6a665f123c3521a44d8d6ea005a4a8d624f4907f46b4012faecb2307bc34e2ff",
      "expectedOutcome": "partial",
      "textGold": [
        {
          "text": "COLUMN-LEFT-1",
          "expectedPage": 1,
          "locator": {
            "ref": "#/texts/0",
            "original": "COLUMN-LEFT-1",
            "pages": [
              {
                "page": 1,
                "box": [
                  50.0,
                  749.1171872,
                  147.41796800000003,
                  737.1171872
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        },
        {
          "text": "Левая колонка",
          "expectedPage": 1,
          "locator": {
            "ref": "#/texts/1",
            "original": "Левая колонка",
            "pages": [
              {
                "page": 1,
                "box": [
                  50.0,
                  719.1171872,
                  143.914064,
                  707.1171872
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        },
        {
          "text": "COLUMN-RIGHT-1",
          "expectedPage": 1,
          "locator": {
            "ref": "#/texts/2",
            "original": "COLUMN-RIGHT-1",
            "pages": [
              {
                "page": 1,
                "box": [
                  320.0,
                  749.1171872,
                  426.44726479999997,
                  737.1171872
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        },
        {
          "text": "Правая колонка",
          "expectedPage": 1,
          "locator": {
            "ref": "#/texts/3",
            "original": "Правая колонка",
            "pages": [
              {
                "page": 1,
                "box": [
                  320.0,
                  719.1171872,
                  421.50195440000005,
                  707.1171872
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        },
        {
          "text": "PAGE-TWO-42",
          "expectedPage": 2,
          "locator": {
            "ref": "#/texts/4",
            "original": "PAGE-TWO-42",
            "pages": [
              {
                "page": 2,
                "box": [
                  50.0,
                  749.1171872,
                  134.8964816,
                  737.1171872
                ],
                "origin": "BOTTOMLEFT"
              }
            ]
          }
        }
      ],
      "structureGold": [],
      "orderPass": null,
      "excluded": [
        "cross-column reading order"
      ],
      "converterStatus": "ConversionStatus.SUCCESS",
      "nativeRefs": [
        5,
        5
      ],
      "pictures": 0,
      "pageCount": 2,
      "outcome": "partial",
      "chunks": [
        5,
        5
      ],
      "ms": 51.203,
      "textCount": [
        5,
        5
      ],
      "structureCount": [
        0,
        0
      ],
      "outcomePass": true,
      "lightweight": {
        "engine": "poppler",
        "text": [
          5,
          5
        ],
        "ms": 7.821
      }
    },
    {
      "file": "blank.pdf",
      "sha256": "cd38fe904f8aa8a211a1b3c1cb0e025e47c1765b795c0720da08cb02b1033e1d",
      "expectedOutcome": "empty",
      "textGold": [],
      "structureGold": [],
      "orderPass": null,
      "excluded": [],
      "converterStatus": "ConversionStatus.SUCCESS",
      "nativeRefs": [
        0,
        0
      ],
      "pictures": 0,
      "pageCount": 1,
      "outcome": "empty",
      "chunks": [
        0,
        0
      ],
      "ms": 37.857,
      "textCount": [
        0,
        0
      ],
      "structureCount": [
        0,
        0
      ],
      "outcomePass": true,
      "lightweight": {
        "engine": "poppler",
        "text": [
          0,
          0
        ],
        "ms": 8.124
      }
    }
  ]
}
```
