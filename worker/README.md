# Optional worker

Candidate isolated document processing, OCR and heavy operations. No mandatory background service or separate search store. Runtime is selected during discovery.

## P1b.3 — native PDF line evidence

The reusable `pdf_native.extract(raw, scratch, execute)` adapter uses the
qualified distro Poppler subprocess route. It consumes an immutable byte
snapshot (at most 64 KiB) and returns source SHA-256, the explicit
`pdf-poppler-24.02.0-noble.11-native-lines-v1` extraction profile,
outcome/reason, empty Properties, and at most 128 native line units with
page/line/word-range and top-left geometry. Words are joined with one
space; this is native-text evidence, not PDF file byte offsets or semantic
reading order. No OCR. Absence of native text is partial, including a
valid blank whose emptiness is not independently established.

The executor and scratch parent are trusted internal worker coordinates,
not user request fields. Actual execution requires the previously qualified
Poppler package/native closure and isolated nonroot offline worker with
the external CPU/file/scratch/memory limits. No local host execution or
automatic dependency installation is enabled. The existing public PDF
workflow invokes the native adapter on the frozen five-file corpus and
checks exact evidence against the separate page-anchor oracle. The test
repeats extraction solely to compare the adapter against the original
qualification; product processing must use one admitted extraction.
No product index admission or Obsidian navigation is exposed yet.
