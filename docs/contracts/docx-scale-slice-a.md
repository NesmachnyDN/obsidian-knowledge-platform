# DOCX-SCALE-01 slice A — bounded structural producer

Candidate for [#142](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/142), CAP/AC-01/02/08, exact accepted develop base
`cfc3add178f315b75c92c9aacf0ef45bdfeba465`. The bounded author dispatch specifies Sol high, the existing isolated feature checkout, a provisional 32 MiB practical input target, synthetic producer/resource evidence and a stop before commit or independent acceptance. The supervising session owns dispatch/capacity verification and subsequent delivery under CAD v4.1.

## Producer contract

`worker/docx_scale.py` exports `extract_scale(raw: bytes)` with fixed profile
`docx-zip-xml-structural-scale-v2`. The trusted caller supplies an immutable
original byte snapshot. The result binds the exact SHA-256 revision, profile,
empty Properties, coverage outcome/reasons and ordered units. On any failure
it includes zero units, including a failure after earlier evidence was built.
No external paths, tools, parameters or request-selected bounds are accepted.
The existing `docx_native.extract` v1 profile, callers and accepted P1 product
behavior retain their original contract.

A unit identifies a physical paragraph by original part and zero-based
XML element-child path (body, table, row, cell, recursively nested table,
paragraph). The ID is `part:path.indices`. For a supported table paragraph,
`cellRange` is the half-open grid rectangle in the **immediately enclosing
table**, including a supported horizontal grid span. The full path identifies
that table unambiguously. There is one unit per nonblank supported paragraph,
with the existing heading/list/furniture labels. `startChar=0` and `endChar`
is the count of Unicode code points in the original direct-run projection of
`w:t`, `w:tab` and supported `w:br`. There is no invented pagination, word
normalization or inferred semantic ordering. Furniture has its own part and
structural addresses, with page placement unqualified. The owner-approved
[P1 DOCX handoff](p1-basic-search.md#native-docx-handoff) continues to require
the canonical original in Obsidian, address and exact excerpt visible.
Automatic visual positioning is P2.

Coverage is complete only for the existing supported structural subset
(including the newly supported recursively nested rectangular tables) when no
partial reason applies. Unknown package/block/run content, unsupported table
geometry, unreferenced furniture and placement uncertainty retain explicit
partial reasons. Images are outside the textual projection. A paragraph
containing a drawing, including a drawing between supported text runs, is
omitted **in its entirety** with `unsupported-paragraph-content`, even if the
before/after text is otherwise valid. The fixture fixes both omitted markers
`MIXED-BEFORE-142` and `MIXED-AFTER-142`. Both spans are omitted from
searchable evidence, so the producer cannot fabricate a joined phrase. An independently qualified span locator contract
for these mixed paragraphs remains follow-up work. Empty output from a valid
source is partial (`empty-content-unverified`). Image-only content also
receives partial coverage. No OCR or raster text interpretation is attempted.

## Bounded admission and resource envelope

All limits are inclusive, fixed for this producer, and provisional pending
independent and integrated resource qualification. MiB means 1,048,576 bytes.

| Limit                                  |   Existing v1 | Scale v2 |
| -------------------------------------- | ------------: | -------: |
| Original ZIP bytes                     |        64 KiB |   32 MiB |
| Central-directory bytes before parsing |  source bound |  512 KiB |
| Members                                |           256 |    1,024 |
| ASCII part name bytes                  |  source bound |      255 |
| Expanded bytes per member              |         8 MiB |   32 MiB |
| Declared and observed expansion total  |         8 MiB |   64 MiB |
| Expansion/compressed bytes per member  |         200:1 |    200:1 |
| UTF-8 bytes per XML/relationships part |         1 MiB |    4 MiB |
| Aggregate XML source bytes             |         8 MiB |   12 MiB |
| Retained extraction XML source bytes   |         8 MiB |    8 MiB |
| XML element depth                      |            64 |       64 |
| XML elements per part                  |        50,000 |  100,000 |
| Aggregate XML elements                 | archive bound |  200,000 |
| Retained structural text units         |           128 |    8,192 |
| Total UTF-8 excerpt bytes              | archive bound |    4 MiB |
| ZIP payload processing chunk           |   full member |   64 KiB |

The 32 MiB source target comes from #142. The authored near-limit archive
below expands to 33.95 MB, predominantly already-compressed raster content.
64 MiB aggregate allows documents with additional compressible XML and
media while bounding aggregate inflation to twice the input ceiling. A
single member is limited to the input allowance and retains the v1 ratio
ceiling. A 512 KiB central-directory cap allows 1,024 conventional records
with up to 255-byte ASCII names and metadata headroom, and bounds allocation
even for a forged directory count. The separately generated 3.28 MB XML
text-heavy case contains 6,408 evidence paragraphs and a 3.06 MB excerpt
sum. Four MiB per XML and per evidence result, 8,192 units, 8 MiB retained
XML and 12 MiB total XML allow headroom over that case including multiple
furniture/metadata parts, while limiting aggregate text/tree amplification.
100,000 elements per part and 200,000 total bound dense markup independently
of bytes and evidence-unit count. This gives headroom over roughly three
nodes per ordinary paragraph, plus drawing, table and style nodes. The v1
64-level depth remains conservative for recursive table traversal. Actual-limit
controls exercise the independent byte, node, count and output ceilings.
These are candidate ceilings with measured representative shapes and refusal
checks. Simultaneous adversarial maxima and mixed-corpus RSS/latency still
require characterization before operational admission.

The producer accepts ordinary single-disk transitional DOCX with a bounded
central directory and conventional non-ZIP64 local records. The EOCD is
checked before `ZipFile` allocation. ZIP prefixes, concatenations, ambiguous
or unlisted local-record gaps, overlapping records, ZIP64, encryption and
unsupported methods/flags are refused. Ordinary data descriptors are checked
against the central identity, with or without a signature. The standard
library handles central directory parsing, local signature/name and its
available overlap checks. Shared v1 admission checks enforce canonical safe
names, duplicates/case aliases, regular files, member/aggregate limits and
ratio. Candidate local metadata, offsets, compressed size and CRC are
verified. Raw STORED/DEFLATE payloads are consumed with bounded chunks and
independent size/CRC accounting. In particular, standard `ZipExtFile` can end
at the declared uncompressed length even if a forged prefix size and CRC
mask extra inflated bytes. The scale reader therefore uses bounded stdlib
zlib raw inflation with an exact stream terminator and no trailing compressed
payload. A bounded empty-input drain handles pending output after the final
compressed input byte. Each member is inflated once. The original byte snapshot
is retained by the caller. Raster ZIP payloads are verified, retaining only
an eight-byte prefix temporarily for PNG/JPEG/GIF signature checks and no
payload in the result. Full raster decoding/validation remains outside the
scope of this text profile.

For copied-corpus recovery (#203), the scale producer may also admit an opaque
conventional `word/media/*.emf` member with an exact `image/emf` or the legacy
`image/x-emf` declaration ([RFC 7903](https://www.rfc-editor.org/rfc/rfc7903)).
The existing bounded size/CRC pass retains at most 88 initial bytes to check
the fixed [MS-EMF header](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-emf/e4a35c41-e8e3-43f9-bc07-a18e99bb866d),
including signature, header and declared byte length. It does not interpret
any records, decode, render, export, or incorporate graphics into evidence.
The part must have an actual internal DrawingML image reference and no
non-image relationship. All other binary parts and all existing active,
external, archive and XML rejections remain unchanged. Such a document retains
explicit partial coverage through the existing unknown-package/drawing rules;
its separately supported textual units and locators are unchanged. This is not
EMF safety certification or an image extraction feature. The v1 profile
remains unchanged; any same-revision failed source needs a separately approved
canonical repair operation, not implicit promotion or a second index.

The trusted local copied owner (#237) admits an explicit bounded selection
only for the scale-v2 singleton certified `part-content-type-mismatch`
failure of the same original revision, canonical path and generation.
It reuses the restricted lease, stage/claim and publication transaction
from the selected PDF repair. Only a validated partial result with
textual units commits; a still-failed or textless result restores the
original certification and generation; other results, interruption,
changed identity or authority fail closed. No ordinary reconciliation
retry, desktop IPC selector, new profile/index or security relaxation.
Actual copied-source publication requires separate isolated acceptance.

Every admitted XML/relationship part, including styles and unused parts,
passes the shared strict UTF-8, encoding declaration, DTD/entity/processing
instruction, depth and element count checks. Shared OPC content-type,
relationship owner/ID/target and external/active part/type/relationship
restrictions apply across the package. Scale candidate checks additionally
require resolvable `r:id`, `r:embed` and `r:link` attributes, internal
DrawingML image relationships and raster target/type consistency. Unsupported
XML constructs remain partial where the structural traversal cannot safely
qualify them. Comprehensive OPC/OOXML schema or Office behavior validation
remains outside the supported structural subset. The main XML and potential
header/footer trees survive the package pass. Unreferenced furniture supplies
truthful coverage metadata. The content-types and other XML trees are discarded
after verification. Validated part/relationship/reference identities are
bounded by the archive/name/XML budgets. Current XML parsing can temporarily
hold the current part's encoded bytes, decoded Unicode and parsed tree, in
addition to previously retained trees. These source-byte counts are logical
bounds. Heap usage is measured separately. Node, depth, unit, name and excerpt bounds
also constrain locator/object amplification. JSON escaping and transport
frames need their own qualified bounds. Refusal reasons are fixed codes,
including source/entry/XML/retained/unit/excerpt limits and malformed or unsafe
package causes. No unverified evidence escapes on failure.

The reuse decision adapts the Apache-2.0 repository adapter and its MIT-attributed
OKS donor at `85fdb98a391375dbeef1c2086bae039fae1fb923` (`engine/extraction.py`,
`engine/practical_ooxml.py`). The original attribution and complete MIT
notice remain in [P1b DOCX discovery](../discovery/p1b-docx-structure.md).
Both profiles share the name/ratio, XML and relationship/type validation,
paragraph projection, grid and evidence-traversal algorithms. The additional
strict archive checks address the larger source and bounded observed stream.
The producer uses the existing runtime and dependencies. General registration/format extensibility remains [ADR-0002](../adr/0002-format-independent-document-extraction.md)
and #153 work.

## Frozen fixture authority and observations

[Fixture authority](../../tests/fixtures/docx-scale/authority.json) fixes
source SHA-256, bytes, original part/count/size inventory, the SHA-256 of
authored ordered path/rectangle/label/excerpt judgments, repeated-term count
and late/nested paths. [Generator](../../tests/docx_scale_fixtures.py) uses
only Python's standard library. The positive archives contain authored
DrawingML pictures with real OPC image relationships and declared content
types, seeded RGB technical sensor visualizations (48×40 or 1118×840 pixels
with calibration grid and traces), and an authored baseline grayscale 8×8
JPEG swatch. Both ZIP_STORED and ZIP_DEFLATED payloads are covered. PNG chunk
CRC, exact decompressed scanline lengths, filter bytes and varied pixels plus
the JPEG baseline segment/entropy construction are independently checked
in the witness. There is no inert ballast in the positive inputs. Prose
combines varied RU/EN passages, explicit technical identifiers, repeated
terms, long paragraphs and late evidence. The nested table has a two-column
spanned outer cell and two distinct inner cells with separate rectangles.
All supported gold units are checked, including original path resolution
against the source XML outside the producer, exact text/code-point range,
coverage and revision. The mixed-graphics paragraph and image-only paragraphs
are predeclared omissions. No large binary fixtures are committed.

| Frozen shape | Original bytes | ZIP members / images | Expanded bytes | All XML bytes / nodes | Retained XML source bytes | Evidence units / excerpt bytes | UTF-8 JSON result bytes |
| ------------ | -------------: | -------------------: | -------------: | --------------------: | ------------------------: | -----------------------------: | ----------------------: |
| small        |         14,523 |                9 / 3 |         21,225 |           9,723 / 193 |                     7,808 |                     20 / 2,908 |                   6,881 |
| large        |     33,520,747 |              19 / 13 |     33,948,880 |       451,798 / 5,787 |                   448,526 |                1,808 / 375,855 |                 708,487 |
| text-heavy   |         86,452 |                9 / 3 |      3,291,426 |    3,279,924 / 19,357 |                 3,278,009 |              6,408 / 3,062,305 |               4,245,938 |
| overflow     |     36,313,157 |              20 / 14 |     36,741,305 |       452,814 / 5,810 |                         0 |                          0 / 0 |                     197 |

The first three candidates return partial for image/unsupported paragraph
content and unqualified furniture. All 20/20, 1,808/1,808 and 6,408/6,408
supported original units match gold, with all three repeated occurrences
and the late and nested markers. The large source is 33,685 bytes below
32 MiB. The overflow source adds a real PNG and fails `source-limit` before
ZIP verification. Its archive inventory is from the independent synthetic
fixture, with zero verified expansion and evidence. A separate bit flip in
its valid large counterpart's late `sensor9.png` compressed member changes
the source revision to
`baf94fb02d6989a8f49b94abf80c41ad1893c425c33841b31ef8164d21deef7d`
and fails `archive-crc-or-size-mismatch` with no units. Successful measured
scale reads verified the full expanded count and discarded all raster
payloads. Instrumentation checks zero retained raster payload bytes, actual
XML bytes, node count and retained XML source-byte counters. The v1 baseline
small fixture retains all 21,225 expanded bytes during package admission
(including 11,502 image bytes), yields 18/18 v1-supported units, 2,844 excerpt
bytes, 9,723 XML source bytes and a 6,418-byte JSON result. It omits both nested
cell paragraphs and correctly discloses `unsupported-cell-content`.

### Reproducible author resource characterization

Use an empty disposable synthetic scratch directory, the provisioned locked
Python 3.12.3 / zlib 1.3 / Expat 2.6.1 environment, and separate generation and
measurement processes. Run from repository root with the approved local
synthetic author isolation. `scratch` below is the disposable directory.

```sh
for case in small large text-heavy overflow; do
  python -B -m tests.check_docx_scale generate "$case" "$scratch"
  for trial in 1 2 3; do
    timeout 20 prlimit --as=536870912 --cpu=10:10 -- \
      python -B -m tests.check_docx_scale check "$case" "$scratch"
  done
done
timeout 20 prlimit --as=536870912 --cpu=10:10 -- \
  python -B -m tests.check_docx_scale corrupt large "$scratch"
for case in xml_bytes xml_nodes retained units excerpts archive_expansion entries; do
  timeout 20 prlimit --as=536870912 --cpu=10:10 -- \
    python -B -m tests.check_docx_scale_bounds "$case"
done
```

The `baseline small` action is legal under v1's source/unit bounds. The
recorded baseline uses just the two exact-base adapter files from `git show`,
placed in a disposable `worker/` module directory and selected first on the
module search path. The current v1 entry point independently matches the
same gold in routine tests. The larger test archives exceed v1 source or
unit bounds, so no expanded-v1 baseline is claimed. No worktree or gate was
created for baseline measurement.

Author observations, 2026-12-22, in fresh processes under the 20-second
outer wall, 10 CPU-second and 512 MiB address-space developer guard above.
Times are producer elapsed wall / process CPU seconds (including SHA-256,
scale module import and lightweight read/parse-counter instrumentation for
v2). RSS is absolute self high-water KiB at producer return, including
interpreter, input byte snapshot and result, captured before the independent
oracle, raster checks or JSON serialization. These are local synthetic
measurements and logical retained source-byte counters. Incremental host
RSS, cgroup/tree and full native security qualification remain separate. Generation and source
file loading are outside the timed interval. Failure hashes the provided
snapshot even when overbound. Future source admission must bound reading it.

| Shape/profile |     Trial 1 wall / CPU / RSS |     Trial 2 wall / CPU / RSS |     Trial 3 wall / CPU / RSS |
| ------------- | ---------------------------: | ---------------------------: | ---------------------------: |
| small v1 base | 0.002245 / 0.001968 / 25,588 | 0.002054 / 0.001987 / 25,588 | 0.002301 / 0.003000 / 25,600 |
| small v2      | 0.003942 / 0.004001 / 24,936 | 0.004023 / 0.004001 / 24,808 | 0.003599 / 0.003000 / 24,940 |
| large v2      | 0.111378 / 0.110889 / 61,328 | 0.165512 / 0.164975 / 61,328 | 0.114319 / 0.113962 / 61,456 |
| text-heavy v2 | 0.132866 / 0.131969 / 46,260 | 0.121967 / 0.122000 / 46,264 | 0.123126 / 0.123001 / 46,388 |
| overflow v2   | 0.086874 / 0.086988 / 60,144 | 0.068625 / 0.068001 / 60,144 | 0.070905 / 0.070966 / 60,012 |

All 12 v2 and 3 exact-base v1 trials exited 0 with the authored outcomes.
Small v2 executes additional validation and two additional supported units.
The small timing comparison includes measurement overhead. Peak observed
RSS for the large v2 case was 61,456 KiB. The text-heavy case illustrates
that XML/evidence volume and compressed original size are distinct budgets.
No peak allocation, swap, concurrent process-tree or native worker timing
claim is inferred from these measurements.

The seven separate actual-ceiling cases exited 0. They exercise XML per-part
4 MiB+1 and aggregate >12 MiB, >100,000 per-part and >200,000 aggregate
elements, >8 MiB retained XML, 8,192 exact supported units and refusal at
8,193, and 4 MiB exact UTF-8 excerpts with refusal at +1 byte. Expansion
probes exercise one >32 MiB member and >64 MiB aggregate (both below 200:1
per-member expansion, deliberately hostile non-image probes). Entry controls
accept 1,024 members and refuse 1,025, plus >512 KiB central-directory metadata. Focused routine tests cover v1 gold,
malformed/unsafe XML in nonretained parts, external/dangling/active
relationships, type/signature mismatch, names/case/duplicates/overlap,
archive flags/special files, ratio, forged lengths and CRC, data descriptors,
truncated DEFLATE, bounded final buffered output and trailing-byte denial,
empty and partial outcomes, exact code-point locators and
atomic refusal with reduced byte/count budgets. No gate change or new
routine large binary materialization is required.

## Remaining integration and authorization

The candidate is producer-only. Existing product/peer source and result
allowlists, 64 KiB per-source and applicable mixed-corpus bounds, synchronous
snapshot transport, fixed native worker limits, v1 locator validators and
coverage codecs need reviewed profile-specific admission, bounded transport
and cancellation/retirement proof. A 4 MiB excerpt result plus thousands of
locators exceeds current frame limits. The text-heavy synthetic example
serializes above four MiB. Validate full result or staged batches and exact
revision, profile and generation at publication using the existing canonical
evidence/FTS transaction and recovery boundary. Coordinate format registration
with ADR-0002/#153, storage and WAL/scratch measurement with #134, and use the
existing one-index owner model. Review per-format native closure, hard worker
resource/time controls and separate process-tree/representative mixed-corpus
measurement. The developer guard above leaves installed limits unchanged.
Retain current original resolver semantics, qualify practical-source read,
selected structural evidence, verified original open and UI/CLI parity on
the dedicated synthetic profile. Browser/viewer layout, real Vault access,
real-corpus quality, operational install, production admission and P2 visual
positioning require separate qualification. The main orchestrator retains
full accept, independent review, CI/merge and next slice.
