# Engineering contract

- Read the [documentation index](docs/README.md), product SPEC/ROADMAP/acceptance,
  architecture, reuse, applicable ADRs/contracts, and the current issue/PR before
  editing. Read [CAD](docs/development/CAD.md), [SDD](docs/development/SDD.md) and
  [quality standards](docs/development/CODE_QUALITY_STANDARDS.md).
- Follow [CAD v4.3](docs/development/CAD.md). The main OKP ChatGPT session is
  the T2 EM and lead architect; Windmill may orchestrate approved tasks and protected delivery. Use any eligible sufficient engineering route, including direct RDC,
  Codex, GigaChat, OpenCode or local models, for implementation, tests,
  remediation and focused technical investigation. Record the bounded architecture/acceptance
  decision and task-specific dispatch before implementation, including verified
  model/effort, included capacity, scope and isolation. Keep independent review
  in a distinct non-authoring read-only session. GitHub is the execution
  history. Preserve separate KMM ownership.
- Product Value First, Reuse First, Build Last. Trace each change to accepted
  scope; record reuse provenance/license, limitations and tests. Do not treat
  proposals as approved architecture. Prioritize usable Markdown/Properties
  search, without making lexical search depend on KMM.
- Public/synthetic inputs only in this repository and public evidence. Never
  expose credentials, private/corporate material, real Vaults or unreviewed
  donor code. Follow the applicable host/native execution boundary.
- Use the existing Gitflow, unchanged make quick/accept and hosted CI,
  independent exact-base/HEAD full-diff review, all mandatory review dimensions,
  protected merge, post-merge CI, Product Alignment and Workspace Closure.
  No self-approval, bypass or gate changes without separate authorization.
- Follow the SDD [commit identity](docs/development/SDD.md#commit-identity),
  [workspace lifecycle](docs/development/SDD.md#workspace-lifecycle) and
  [synthetic smoke/pilot progression](docs/development/SDD.md#proportionate-synthetic-smoke-and-pilot-progression).
  Do not invent preflight infrastructure or write to unrelated repositories.
- Reuse the four established DEV/TEST/PREPROD/PROD landscapes under the
  [shared proportionate-promotion policy](docs/development/CAD.md#four-landscapes-and-proportionate-promotion);
  no additional persistent profiles, Vault copies or duplicate indexes without
  explicit owner approval. Preserve applicable checks and PROD boundaries.
- Directory-level AGENTS.md files add only local invariants. Follow the nearest
  applicable instructions in addition to this file.

- Apply [proportionate engineering and evidence reuse](docs/development/CAD.md#proportionate-engineering-and-evidence-reuse): deterministic preflight, exact-evidence reuse and two bounded author repair rounds; no Quality Gate waiver.

- Apply Simplicity First, No Unrequested Features and AI Cost Awareness under the [minimal sufficient change policy](docs/development/SDD.md#minimal-sufficient-change). Meet accepted requirements and quality controls; do not introduce speculative abstractions or functionality.
