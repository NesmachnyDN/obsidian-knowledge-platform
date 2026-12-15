# Shared core

Keep the canonical evidence and retrieval engine independent of host UI, AI,
KMM and synthetic tooling. Preserve scope, revision, generation and typed
original locators across admission, writes and disclosure; no parallel index.
For storage changes read the [versioned schema policy](storage/schema/README.md)
and [P1 contract](../docs/contracts/p1-basic-search.md). Never silently upgrade,
delete or overwrite an incompatible index or its authoritative identity data.
