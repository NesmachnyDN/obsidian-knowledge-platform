# Engineering contract

Read README.md, SPEC.md, ARCHITECTURE.md, ROADMAP.md, REUSE.md and docs/development/SDD.md and CODE_QUALITY_STANDARDS.md before editing. Read applicable ADRs and the current issue/PR. The product is public: only public or synthetic inputs, no personal or corporate material, credentials, actual vaults, private logs, or unreviewed donor code.

Use spec-driven development (SDD), Product Value First and Reuse First, Build Last. Trace each change to a requirement and a bounded roadmap slice. Inspect relevant existing implementations and established libraries first; record source revision, license, disposition, limitations and tests. Do not invent infrastructure without a demonstrated need. Keep decisions and technical ownership explicit. Do not treat proposed architecture or technology candidates as accepted.

Use feature branches from develop, draft PRs to develop, and separately authorized release PRs from develop to main. Run make setup once per clone, make quick during implementation and make accept before review. No bypass of hooks, CI, branch protection, tests, coverage or suppressions. Changes to gate rules, exclusions, thresholds and tools require a dedicated owner-authorized PR. No self-approval. Independent exact-HEAD full-diff review is mandatory; a green check is not independent review. Verify remote base/head, CI and merge authorization before merge. After merge and post-merge CI, perform Product Alignment Review and select the next smallest useful slice.

No product implementation until the applicable discovery decision and acceptance contract are approved. Do not modify the other product or legacy repositories merely because they are accessible. GitHub is the authoritative execution history.
