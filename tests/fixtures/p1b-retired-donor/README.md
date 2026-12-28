# Retained native qualification inputs

Four previously public, generated synthetic fixtures retained byte-for-byte
from OKS commit `85fdb98a391375dbeef1c2086bae039fae1fb923`,
`benchmarks/extraction/fixtures/`. The donor's generator, manifest and README
establish synthetic origin; no Vault or private input was used. The existing
[PDF authority](../p1b-pdf/authority.json) and
[DOCX authority](../p1b-docx/authority.json) remain the sole fixture hash and
oracle authorities; all four files match their exact size and SHA-256. No
generator, dependency, repository history or runtime code is imported.

The retained fixture material was published under MIT; the original notice
is included in [LICENSE-MIT.txt](LICENSE-MIT.txt). The embedded/subset
DejaVu Sans font used for policy.pdf has the accompanying
[FONT-NOTICE.txt](FONT-NOTICE.txt). The source font SHA-256 matches the
historical generation manifest. The same font was rasterized for scan.pdf.
The original DOCX was generated with python-docx 1.2.0's standard blank
template ([license](PYTHON-DOCX-LICENSE.txt)); the retained archive contains
no macro or external relationship.

The native qualification jobs copy these inputs from their own exact
Git archive. Normal CI verifies the original frozen bytes; synthetic
new-load modes still receive an empty input directory. Historical donor
links are provenance only, not runtime or network requirements.
