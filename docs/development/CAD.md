# CAD v4.0 — Manual Orchestration

Status: **Owner-approved and effective 2026-12-15**, for OKP and KMM. Authority:
[owner decision](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7722660905).
OKP is the single orchestration point; this is the shared execution policy,
not a shared product specification or a change to either metamodel or runtime.

## Authority and precedence

Consolidates the standing develop merge authority of
[CAD v2.3](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7555187918),
[manual orchestration](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7615457159),
[architectural delegation](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7642064972),
[review-only model routing](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7720091978)
and [workspace lifecycle](https://github.com/NesmachnyDN/obsidian-knowledge-platform/issues/7#issuecomment-7640954202).
Supersedes conflicting author routing, automated dispatch and procedural pauses
in v2.3–v3.0; preserves applicable substantive controls and historical evidence.
No new scheduler, automated dispatcher, T3 promotion, paid fallback, or
retrospective invalidation of accepted evidence.

## Roles and execution

- The supervising ChatGPT in the main OKP chat is the single dispatcher,
  lead architect, designated T2 EM and implementation author for both repositories. Use
  Remote Desktop Commander on the permanent ZenBook checkouts and normal
  GitHub tools for architecture/SDD, code (including complex and large work),
  tests, remediation, benchmarks and Git/CI orchestration.
- Never delegate implementation, patch generation, test writing, remediation
  or routine exploration to Codex, GigaChat, OpenCode or local models.
- Independent review only, in order: distinct read-only Codex session with
  included subscription capacity; verified free cloud GigaChat; installed
  local model; independent ChatGPT in a separate chat. Move to the next
  eligible reviewer when the preceding route is unavailable, exhausted or
  inadequate. No paid fallback, blind retry after confirmed limits/timeouts,
  or acceptance of inadequate reviews. Reviewers report findings, not fixes.
  Independent human review is also eligible under SDD.
- A requested review-only audit stays read-only except the requested review
  receipt. No self-approval; a same-account agent review is not a native
  GitHub approving review. The author remediates and obtains fresh review.

## Bounded decisions and delivery

The architect records alternatives, rationale, bounded scope, constraints and
acceptance before implementation, and independently decides within accepted
goals and invariants (including technology, architecture, normative
elaboration, package contracts, resource design and priorities, including
earlier owner-reserved choices held solely for decision authority).
Reversible draft proposals remain provisional until bounded disposition.
Architectural disposition is not technical acceptance, proof of preflight or a waiver.

Follow each repository's SPEC, ADRs, ROADMAP, execution contract and SDD.
Run unchanged local Quality Gates and hosted CI, obtain independent exact
base/HEAD full-diff APPROVE (digest where applicable), revalidate remote
refs, clean diff, resolved findings, required checks and verified noreply,
then mark ready and merge eligible PRs to develop without another owner
approval. Merge must atomically match the independently reviewed HEAD SHA
using the supported GitHub expected-HEAD condition (merge API `sha` or
`gh pr merge --match-head-commit`). Refuse a mismatch; never fall back to
an unconditional merge. Revalidate BASE and all gates, and obtain a fresh
independent receipt for a changed candidate. Record CAD v4.0, exact
review/CI links and merge commit. Verify post-merge CI, perform Product
Alignment Review and Workspace Closure, and proceed to
the next eligible product slice in the available session. REQUEST CHANGES
requires remediation and independent exact-candidate re-review. If
post-merge CI fails, hold dependent work and remediate by normal PR.

Prioritize usable Obsidian search on ZenBook and the independent KMM contract.
Separate preparation, execution and acceptance; hold only affected scope on
actual blockers. Record evidence, owner, required exit/trigger and next
eligible independent task. Avoid status polling as work, repeated unchanged
external failures, and stops merely for signatures. Do not promise
background progress between sessions.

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
