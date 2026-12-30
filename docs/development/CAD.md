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

| Model tier | Reasoning effort | Typical task                                                                           |
| ---------- | ---------------- | -------------------------------------------------------------------------------------- |
| Luna       | low / medium     | Straightforward bounded edits, tests or investigation                                  |
| Sol        | medium / high    | Typical engineering changes and technical review                                       |
| Astra      | high / xhigh     | Difficult concurrency, security, architecture-related investigation or critical review |

These are selection guidelines. Verify the current catalog, supported
efforts and available included capacity before dispatch; no specific model
or effort is guaranteed available. Escalate only for a documented need
arising from complexity, risk or inadequate results. If the required
capacity is unavailable, exhausted or insufficient, hold the affected
task or select an eligible sufficient route within existing authority.
Record the reason and continue other eligible work. No paid fallback or
blind retries after confirmed limits/timeouts.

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

## Proportionate engineering and evidence reuse

Optimize cost per accepted result, not review volume. Before model dispatch,
deterministically validate permitted scope, exact remote HEAD/base and ancestry,
required evidence identity and availability, and local/hosted check results.
Prepare evidence while CI runs; do not ask a reviewer to evaluate an incomplete
candidate. Do not retrigger CI for unchanged code or repeat accepted checks
without a changed input; required Ready and post-merge CI remain mandatory.
Use immutable context blobs, bounded task/context packets, and the least costly
sufficient admitted model. No paid fallback without explicit approval.

Independent read-only full-diff review and all eight dimensions remain mandatory
for every new HEAD/base or changed contract, authority or scope. Reuse an exact
accepted receipt only when all bound inputs and evidence remain current. For an
evidence-only REQUEST CHANGES with scope PASS, all dimensions PASS/N/A and no
code findings, a distinct reviewer may reassess only the missing or changed
evidence against the unchanged exact HEAD/base, contract, authority, scope and
prior complete review. Record both receipts; no automatic approval, no narrowing
when any code or contract concern remains. A changed candidate requires fresh
full-diff review. Evidence refresh and infrastructure CI retry are not author
repair rounds.

Allow at most two automated author repair rounds per task across workflow
restarts and candidate HEAD changes. On exhaustion, hold the affected task,
perform root-cause analysis and require a new explicit bounded dispatch/authority
before resetting the budget. Do not block unrelated approved product work.
Preserve local quick, hosted required CI, scope and Vault safeguards, expected-
HEAD protected merge, post-merge CI and Product Alignment. Measure actual
attempts, latency and usage per accepted result; do not claim unmeasured savings.

## Minimal sufficient scope and AI economics

[Owner decision, 2026-12-29](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/248), coordinated with [KMM](https://github.com/NesmachnyDN/knowledge-metamodel/issues/50). Apply the [SDD minimal sufficient change policy](SDD.md#minimal-sufficient-change) to new dispatches; do not disrupt active protected delivery. Use existing issue/PR and immutable packet mechanism, no second workflow or ledger. The supervising architect defines the bounded contract; the developer implements it; the independent reviewer evaluates traceability and scope against the complete candidate. Missing decisive context requires retrieval, not relaxed acceptance.

Measure lead time and actual attempts/calls, input/output/cache usage and cost when available, repair/review cycles, changed files, scope drift and reopened defects using existing receipts/dashboard. Report unknown rather than zero, record provider/effort/currency/cache provenance, and compare equivalent acceptance scopes. Never publish private content or invent savings. Baseline first, then evaluate changes in shadow/read-only mode, with tests and rollback before enabling any new pipeline behavior under a separate bounded task. Current OKP pilot priority, existing CI authority and review gates remain unchanged.

## Independent KMM engineering lane

[Owner decision, 2026-12-30](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-8215885167): KMM has one exclusive independently eligible author slot even while OKP pilot work or acceptance is active or blocked. Continue the existing KMM owner and concrete remediation first, then an approved ready product/IAC prerequisite, then approved bounded discovery/research when its actual prerequisites and scope allow. Preserve actual KMM phase, contract, IAC, package-pin and consumer-acceptance dependencies; research does not close a product phase or change normative semantics. Keep separate repositories, authority and acceptance, exact full-diff review, protected delivery and all existing admission safeguards. OKP's two-stream target requires separately qualified activation; this decision does not activate a second OKP author slot, change the exclusive delivery/PREPROD owner or permit competing work.

## Four landscapes and proportionate promotion

[Joint owner decision (2026-12-28)](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-8141760549) applies to OKP and KMM. Maintain four logical, reusable landscapes, not four mandatory separate machines or new installations:

| Landscape | Purpose and reusable assets                                                                                                                                                 |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DEV       | Source checkouts, focused development, automated tests and standard disposable CI; no additional persistent product installation required.                                  |
| TEST      | Existing synthetic Obsidian corpus (14 files at adoption) and test profile; reproducible functional, negative, regression, recovery and change/delete tests where relevant. |
| PREPROD   | Existing full copied production-data corpus with its canonical index and isolated Obsidian; representative performance, UX, operational and manual acceptance.              |
| PROD      | Working knowledge Vault; production deployment/use only after separate explicit owner admission and applicable release, recovery and protection checks.                     |

- **Choose evidence by risk and value, not mandatory sequential promotion.** Record the selected landscape(s), rationale, applicable acceptance and remaining evidence in the existing task/PR. DOCS_ONLY needs no runtime deployment; a bounded UI change may go from DEV to authorized PREPROD after applicable checks when TEST provides no additional value. Changes to indexing, storage, security or integration contracts use existing TEST for relevant regressions and PREPROD for representative host/operational acceptance where required. Do not replay accepted evidence merely to pass through every landscape.
- **Reuse before provisioning.** One persistent application/profile and one canonical active index/data store per applicable landscape. Reuse existing TEST and PREPROD data, grants, extraction, index and evidence; update/reconcile rather than recopy or rebuild without reason. No additional persistent Obsidian instances, Vault copies, duplicate databases/indexes or development infrastructure solely for promotion. Reproducible ephemeral CI/scratch and necessary recovery backups are not additional operational landscapes; keep them bounded and retired under SDD. Document the concrete need, alternatives, ownership and closure, and obtain explicit owner approval before creating another persistent environment or duplicate data store. Never delete or overwrite unknown or unique data to enforce this rule.
- **KMM is independent, not a second knowledge platform.** KMM DEV/TEST use public/synthetic model, package, conformance and consumer-contract fixtures. For representative validation, consume the exact KMM candidate/package pin in the existing OKP TEST/PREPROD integration as applicable; preserve separate normative ownership, repository, version, acceptance and consumer pins. Do not create a separate private KMM Vault or duplicate knowledge/index store by default. No real data in public CI or review; production use only through separately authorized release/consumer admission.
- **No gate or safety relaxation.** Gitflow, applicable local quick checks, required hosted CI, independent exact-base/HEAD full-diff review, protected delivery, post-merge CI, Product Alignment, Workspace Closure and relevant host/security/product acceptance remain mandatory. A skipped irrelevant environment is not a waived applicable check. PREPROD authorization does not authorize PROD, real data export, new integrations or changed normative requirements.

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
