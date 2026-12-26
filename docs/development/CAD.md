# CAD v4.3 — Autonomous Engineering

Status: **Owner-approved 2026-12-25**, for OKP and KMM. Authority:
[owner decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-8061068617).
OKP is the single orchestration point; this is the shared execution policy,
not a shared product specification or a change to either metamodel or runtime.

## Authority and precedence

[CAD v4.0](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7722660905)
consolidated the standing develop merge authority of
[CAD v2.3](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7555187918),
[manual orchestration](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7615457159),
[architectural delegation](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7642064972),
[review-only model routing](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7720091978)
and [workspace lifecycle](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7640954202).
CAD v4.0 superseded conflicting author routing, automated dispatch and
procedural pauses in v2.3–v3.0. CAD v4.1 supersedes only the v4.0 sole-author
and review-only model routing. All applicable substantive controls remain
in force and historical evidence is retained. CAD v4.2 supersedes restrictive author and reviewer routing only.
CAD v4.3 authorizes Windmill orchestration and bounded automatic develop merge. No retrospective invalidation of accepted evidence.

## Roles and execution

- The supervising ChatGPT in the main OKP chat is the supervising architect, designated T2 EM and owner liaison for both
  repositories. It retains responsibility for analysis, bounded decisions,
  task scope, evidence, Git/CI orchestration and gate-controlled delivery.
  Use Remote Desktop Commander for authorized work on the permanent ZenBook
  checkouts and normal GitHub tools for execution history and delivery.
- The supervising ChatGPT may author directly through RDC or delegate to any eligible model or engineering tool, including Codex, GigaChat, OpenCode and local models. Select the least costly sufficient available route. Developer and Reviewer may not independently expand scope, decide architecture or merge. Windmill may execute authorized delivery.
- Independent review remains mandatory in a distinct non-authoring, read-only session. Select any eligible sufficient model or independent human reviewer by competence, available capacity and cost. No paid fallback, blind retry after confirmed limits/timeouts, or acceptance of inadequate reviews. Reviewers report findings, not fixes.
- A requested review-only audit stays read-only except the requested review
  receipt. No self-approval; a same-account agent review is not a native
  GitHub approving review. The author remediates and obtains fresh review.

## Task dispatch and model selection

ChatGPT or Windmill records each bounded dispatch in the existing issue/PR
history, including:

- Task and requirement/decision reference, exact base (and candidate HEAD
  where applicable), permitted scope, non-goals, acceptance checks and
  stopping condition.
- Explicit selected model and reasoning effort with task-specific rationale,
  current catalog availability and verified included-subscription capacity
  (including applicable usage limits).
- Scoped repository/checkout, owner, isolation and applicable execution
  boundaries, with workspace lifecycle as defined in SDD.
- On return, result, intended diff or findings, exact candidate identity
  where applicable, actual checks and evidence, limitations, blockers and
  any required follow-up. The supervising architect or deterministic orchestration verifies the result before
  advancing delivery.

Choose the least costly sufficient actually available model and reasoning
effort for each task. Use the following tiers as guidance for both execution
and independent review:

| Reasoning effort | Typical task                                                |
| ---------------- | ----------------------------------------------------------- |
| Low              | Bounded routine engineering and tests                       |
| Medium           | Functional slices and independent review                    |
| High             | Documented complexity, risk or inadequate lower-tier result |
| Extra High       | Exceptional critical investigation                          |

These are selection guidelines. Verify the current catalog, supported
efforts and available included capacity before dispatch; no specific model
or effort is guaranteed available. Escalate only for a documented need
arising from complexity, risk or inadequate results. If the required
capacity is unavailable, exhausted or insufficient, hold the affected
task or select an eligible sufficient route within existing authority.
Record the reason and continue other eligible work. No paid fallback or
blind retries after confirmed limits/timeouts.

## Resource efficiency

[Owner decision 2026-12-23](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7975730576)
applies to OKP and KMM without changing accepted requirements or authority.

- Product Value First: prioritize accepted usable increments and operational blockers.
- Deterministic First: use existing scripts and CI for inventory, hashes, builds, tests and aggregation.
- Cheapest Sufficient Model: use eligible GigaChat, local models or other routes by competence, capacity and permitted data class. For Codex, the indicative Low/Medium/High mix is 60/35/5, not a quota; Extra High is exceptional. Record escalation rationale. No unauthorized data transfer or paid fallback.
- Context Reuse First: compact task contracts and existing checkpoints; reuse unchanged evidence only where applicability is established. Keep full logs locally or in CI and return bounded summaries.
- Cost per Accepted Result: record available usage, retries and accepted outcomes in existing task history; cached tokens are not subscription cost. Do not invent a separate optimization service.
- Execute successive useful packages within available session capacity. Inventory and planning alone are not delivery. Preserve independent exact-HEAD review, all mandatory gates and Vault protection.

## Bounded decisions and delivery

The architect records alternatives, rationale, bounded scope, constraints and
acceptance before implementation, and independently decides within accepted
goals and invariants (including technology, architecture, normative
elaboration, package contracts, resource design and priorities, including
earlier owner-reserved choices held solely for decision authority).
Reversible draft proposals remain provisional until bounded disposition.
Architectural disposition is not technical acceptance, proof of preflight or a waiver.

Follow each repository's SPEC, ADRs, ROADMAP, execution contract and SDD.
Windmill may control delivery and protected merge only from an approved task branch into develop; refuse every other target, including main. Windmill may record and verify evidence deterministically against approved scope but may not make architectural decisions, expand scope or waive gates.
Run mandatory Quality Gates with GitHub Actions as authoritative CI; retain required local quick checks without duplicating full CI, obtain independent exact
base/HEAD full-diff APPROVE (digest where applicable) with all eight mandatory
[review dimensions](CODE_QUALITY_STANDARDS.md#mandatory-architecture-and-code-review),
revalidate remote refs, clean diff, resolved findings, required checks and verified noreply,
then mark ready and merge eligible PRs to develop without another owner
approval. Merge must atomically match the independently reviewed HEAD SHA
using the supported GitHub expected-HEAD condition (merge API `sha` or
`gh pr merge --match-head-commit`). Refuse a mismatch; never fall back to
an unconditional merge. Revalidate BASE and all gates, and obtain a fresh
independent receipt for a changed candidate. Automatic feature-to-develop merge is authorized only after all stated conditions. Record
CAD v4.3, exact review/CI links and merge commit. Verify post-merge CI, perform Product
Alignment Review and Workspace Closure, and proceed to
the next eligible approved product slice. REQUEST CHANGES
requires remediation and independent exact-candidate re-review. If
post-merge CI fails, hold dependent work and remediate by normal PR.

Prioritize usable Obsidian search on ZenBook and the independent KMM contract.
Separate preparation, execution and acceptance; hold only affected scope on
actual blockers. Record evidence, owner, required exit/trigger and next
eligible independent task. Avoid status polling as work, repeated unchanged
external failures, and stops merely for signatures. Windmill may execute approved tasks asynchronously.

## Non-negotiable boundaries

- Preserve separate repositories, specifications, roadmaps and acceptance;
  KMM owns its normative model and integration contract.
- No implied material change to accepted requirements or normative
  invariants, gate/security/privacy waiver, incremental expenditure,
  out-of-scope work, main or release. Separate authorization is required.
  The owner may revoke standing delegation.
- Public or synthetic inputs only in public evidence; protect Vault and
  private data, verify provenance and rights, preserve resource budgets and
  honest acceptance status. No new host, real Vault or PHASE_CLOSE permission.
- Keep one permanent checkout per repository; inspect active owners, preserve
  unknown/private/unique data, classify before cleanup and record Workspace
  Closure. No uncontrolled parallel author worktrees.
- Retain all mandatory SDD and quality controls, branch protections and
  independent acceptance. No fabricated PASS or qualification by implication.

See [SDD](SDD.md) and [engineering contract](../../AGENTS.md) for the
repository-local workflow. The owner decision above applies immediately;
documentation synchronization is reviewed separately.

## Autonomous execution boundaries

Owner approval is exceptional; independent non-authoring review remains
mandatory for every candidate. CAD v4.3 supersedes the former unattended merge
prohibition only for the authorized task-branch-to-develop path. Changes to
approved architecture, requirements or KMM, gate waivers, dangerous Vault
operations and main releases remain owner-reserved. Windmill must fail closed on
missing evidence, preserve independent review and record exact results. GitHub
Actions is authoritative for CI; do not duplicate full CI without demonstrated
need.
