# P1b.5a — bounded native DOCX candidate

CAP-01/02/08; AC-01/02/08. [Bounded decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7653146033)
and [pre-extraction oracle freeze](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7653182985).
No production admission, new dependency, KMM change, second index, general DOCX engine,
Office rendering, pagination, OCR or real Vault access.

## Scope and evidence

Read-only transitional OOXML: ordered direct body paragraphs and rectangular
tables (gridSpan horizontal merge, one physical cell identity), paragraph-local
text spans and directly referenced header/footer parts. Heading/list labels
are conventional explicit HeadingN/ListBullet/ListNumber style IDs or direct
numPr, not rendered style/numbering semantics. Text projection is direct w:t,
w:tab and w:br, with half-open Unicode code-point offsets in that paragraph's
projection. The original part name and zero-based element-child path resolve
the physical paragraph, including table/row/cell; cellRange is the half-open
grid row/column rectangle. No byte offsets or pages. Body order is separate
from furniture; furniture placement remains unqualified. Unsupported run
or paragraph is omitted with an explicit partial reason; unsupported table
geometry (including vertical merges) is omitted, not guessed; unknown package
content, nested blocks and unreferenced furniture are partial. No positive
emptiness claim. This is a bounded structural subset, not complete OOXML
validation or semantic fidelity.

The exact public donor policy.docx (38045 bytes) is available at the original
OKS revision; preserve its original manifest hash. The authored ZIP_STORED
nested-v2.docx is a distinct 1890-byte synthetic replacement, not historical
nested.docx. [Authority](../../tests/fixtures/p1b-docx/authority.json)
fixes 12 + 9 text occurrences, 11 + 8 structural judgments, outcomes, cell
ranges and body order before extraction; replacement also fixes original XML
paths. Test oracle resolves paths against original bytes separately, not
against a generated extraction representation. Full physical witness still
requires exact original donor and both outcomes.

## Safety and candidate disposition

Adapt OKS MIT preflight and OPC name/target checks (see attribution below).
All archive entries are read in memory, never extracted or executed. Refuse
unsafe names, case aliases, nonregular/encrypted records, unknown compression,
CRC/size failures, excessive declared/observed expansion and all external
relationships. Refuse active part/type/relationship indicators. Parse every
XML/relationships part, strict UTF-8 only; refuse DTD/entity declarations
and non-declaration processing instructions. No relationship dereference
outside the package or model/network calls. Bounds: source 64 KiB, 256 entries,
8 MiB expanded total, 200:1 ratio, 1 MiB per XML, 64 levels and 50,000 nodes per
XML, 128 text units. ZIP library bounds delivered bytes and checks CRC; this is
not an independent validator of every local/central-directory metadata claim.
Unknown XML elements and layout are not generalized. Per-document hard
supervision (5s wall/CPU, 2 GiB maximum and no swap) is an external worker
obligation; the candidate functions alone do not provide isolation or a
time limit. Do not activate on arbitrary user documents.

Candidate Ubuntu noble Python 3.12.3-1ubuntu0.18
([USN-9293-1](https://ubuntu.com/security/notices/USN-9293-1)),
Expat 2.6.1-2ubuntu0.9
([USN-9720-1](https://ubuntu.com/security/notices/USN-9720-1)),
zlib 1:1.3.dfsg-3.1ubuntu2.3
([CVE-2026-85091](https://ubuntu.com/security/CVE-2026-85091)).
CVE-2025-66382 remains deferred; bounded availability risk, not a claim of
security clearance. Use only a reviewed disposable hosted synthetic
activation with fresh signed package inventory, no network/real Vault and
hard worker resource limits. No unapproved native lxml/libxml2/libxslt
closure. The opt-in public native DOCX workflow reuses the already approved
official Ubuntu amd64 image digest, checks exact installed/signed candidate
versions and copyright receipts (also glibc USN-9730-1, OpenSSL USN-9466-1,
bzip2 USN-8685-1, XZ Utils USN-8945-1), records native library hashes and
compares mapped libraries before/after conversion. ZIP_BZIP2 and ZIP_LZMA
remain refused even though the standard ZIP module imports their bindings.
No claim of a full dynamic resource access attestation. Production runtime qualification and full security review are
separate. No inference from local engineering tests to operational approval.

## Reuse and attribution

Adapt (not import) the MIT OKS functions at
[85fdb98](https://github.com/NesmachnyDN/obsidian-knowledge-search/tree/85fdb98a391375dbeef1c2086bae039fae1fb923):
engine/extraction.py (bounded ZIP preflight, actual delivered bytes, CRC,
ratio) and engine/practical_ooxml.py (canonical part names, internal
relative targets). Unlike donor routes, reject all external relationships,
do not sanitize a second copy or invoke Docling, and add strict XML bounds.
Reference original generator and frozen P0 oracle; original donor fixture
is fetched read-only, not copied into this repository.

MIT License

Copyright (c) 2026 Dmitry Nesmachny

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
