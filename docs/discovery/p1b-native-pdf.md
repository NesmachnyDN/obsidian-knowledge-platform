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
Ubuntu series. The [first hosted activation](https://github.com/NesmachnyDN/obsidian-knowledge-platform/actions/runs/48950400349)
stopped before conversion when APT's stale native-library upgrade would
remove unrelated preinstalled compiler/venv packages. No PDF results were
obtained. Use a standard minimal official Ubuntu 24.04 OCI image pinned by
linux/amd64 manifest and config digest in the same disposable hosted runner.
Refresh its own minimal base using signed official APT and the existing
libc6 floor (USN-9730-1), no removals or runner-host upgrades. Install exact
Poppler, distro Python and the signed Liberation font fallback. Record actual
resolved ELF library hashes/owners, installed and signed candidate versions,
and check package copyright notices. This is native loaded-library inventory
inside the disposable trust boundary, not a complete dynamic resource
access attestation. Poppler utilities are GPL-family software; this trial
uses distro-installed executables as separate processes and redistributes
neither executable nor library. Product integration and distribution rights
will be reviewed separately.

The witness admits only the five exact fixture byte identities, at most
64 KiB and two pages each. After page-count/encryption preflight it invokes
fixed pdfinfo/pdftotext/pdfimages, with 5s wall/10s CPU per process, 1 MiB
output per command, sequential nonroot Docker with no network, read-only root/source/input,
2 GiB/no swap, 2 CPUs, 128 tasks, 180s deadline, owned 1 GiB scratch tmpfs. Unexpected result,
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
candidate; retire activation ref after terminal outcome. Only the owned
container, image tag and scratch are removed; the hosted VM and any Docker
build cache are disposable. No packages or containers installed on ZenBook. Do not equate
the witness with a product parser, index integration, actual PDF
navigation in Obsidian, representative resource acceptance or P1 close.
