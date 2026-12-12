# P1b.1 — native PDF page-evidence qualification

[Bounded decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7647591629);
[pre-conversion freeze](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7647591977).
CAP-01/02/08; AC-01/02/08. The earlier failed physical PDF attempts are
historical evidence, not reproduced. The [frozen authority](../../tests/fixtures/p1b-pdf/authority.json)
pins the three public MIT OKS donor PDFs at exact revision
[85fdb98](https://github.com/NesmachnyDN/obsidian-knowledge-search/tree/85fdb98a391375dbeef1c2086bae039fae1fb923/benchmarks/extraction)
and two independently generated replacement fixtures with distinct names and
hashes. The new columns fixture uses ASCII; the original donor policy
preserves the Russian anchors, including exact page-specific furniture.
No external fixture generator, OCR, font distribution, private data,
or conversion-derived expectations.

The single native-text candidate is Ubuntu noble Poppler 24.02.0-1ubuntu9.11
([USN-8950-1](https://ubuntu.com/security/notices/USN-8950-1));
[USN-9670-1](https://ubuntu.com/security/notices/USN-9670-1) covers older
Ubuntu series. The optional public disposable runner uses official signed
APT and the existing patched libc6 floor (USN-9730-1). It records exact
resolved ELF library hashes/owners, installed and signed candidate versions,
and checks the actual package copyright notices. If resolved package owners
are stale, only those packages are upgraded to their signed candidates in
the disposable VM before rechecking the closure. No broad host upgrade,
distribution or production closure claim. This is native loaded-library
inventory in the hosted trust boundary, not a complete dynamic resource
access attestation. Poppler utilities are GPL-family software; this trial
uses distro-installed executables as separate processes and redistributes
neither executable nor library. Product integration and distribution rights
will be reviewed separately.

The witness admits only the five exact fixture byte identities, at most
64 KiB and two pages each. After page-count/encryption preflight it invokes
fixed pdfinfo/pdftotext/pdfimages, with 5s wall/10s CPU per process, 1 MiB
output per command, sequential nonroot private network, 2 GiB/no swap,
2 CPUs, 128 tasks, 180s service, owned 1 GiB scratch. Unexpected result,
warning, nonzero exit, digest mismatch or locator ambiguity refuses the
affected case. Nonzero stdout is not evidence. The checked locator is
original 1-based page plus 1-based Poppler line and half-open word range
within that line, with finite in-page top-left geometry. No cross-column
reading order, semantic table/heading structure, pixel-perfect layout or
OCR claim. Scan is partial with confirmed image and no native text.
Only the independently constructed blank fixture can be empty in this
witness; malformed input fails. All original bytes are rechecked.

Normal tests validate frozen fixture bytes, exact geometry/selector logic,
and refusal controls using synthetic XML. The opt-in workflow
`chore/okp-public-pdf-run` exercises the actual native candidate only
after independent source/activation review, once per exact approved
candidate; retire activation ref after terminal outcome. Do not equate
the witness with a product parser, index integration, actual PDF
navigation in Obsidian, representative resource acceptance or P1 close.
